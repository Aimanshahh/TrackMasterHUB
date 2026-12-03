import mongoose from 'mongoose';

import Customer from '../../models/Customer.js';
import Invoice from '../../models/Invoice.js';
import Job from '../../models/Job.js';
import RefundRequest from '../../models/RefundRequest.js';
import User from '../../models/User.js';
import { PAYMENT_METHODS } from '../../models/Payment.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { invoiceFigures, round2 } from '../../utils/invoiceMath.js';
import { recordActivity } from '../activity/activity.log.js';
import { issueCreditNote, recordRefund } from '../billing/billing.service.js';
import { notifyUser } from '../notifications/notifications.service.js';

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameOf = (user) => String(user?.name ?? user?.email ?? '').trim();
const money = (value) => `PKR ${Number(value ?? 0).toLocaleString()}`;

/** Issued invoices that hold money, so Operations can pick the one being refunded. */
export async function searchRefundableInvoices(q) {
  const text = String(q ?? '').trim();
  if (text.length < 2) return [];
  const regex = new RegExp(escapeRegex(text), 'i');
  const customers = await Customer.find({ $or: [{ name: regex }, { phone: regex }] }).select('_id').limit(30).lean();
  const invoices = await Invoice.find({
    status: 'issued',
    paidAmount: { $gt: 0 },
    $or: [{ reference: regex }, { 'vehicle.registration': regex }, { customerName: regex }, { customer: { $in: customers.map((c) => c._id) } }],
  }).sort({ createdAt: -1 }).limit(20);
  const open = await RefundRequest.find({ invoice: { $in: invoices.map((i) => i._id) }, status: 'requested' }).select('invoice').lean();
  const pending = new Set(open.map((row) => row.invoice.toString()));
  return invoices
    .map((invoice) => ({ invoice, figures: invoiceFigures(invoice) }))
    .filter(({ figures }) => figures.netReceived > 0)
    .map(({ invoice, figures }) => ({
      id: invoice._id.toString(),
      reference: invoice.reference,
      kind: invoice.kind ?? 'installation',
      customerId: invoice.customer.toString(),
      customerName: invoice.customerName ?? '',
      registration: invoice.vehicle?.registration ?? '',
      vehicleLabel: invoice.vehicle?.label ?? '',
      amount: figures.amount,
      netAmount: figures.netAmount,
      received: figures.netReceived,
      refundPending: pending.has(invoice._id.toString()),
    }));
}

function readDeductions(input, limit) {
  const lines = (Array.isArray(input) ? input : [])
    .map((line) => ({ label: String(line?.label ?? '').trim().slice(0, 120), amount: round2(line?.amount) }))
    .filter((line) => line.label || (Number.isFinite(line.amount) && line.amount > 0));
  for (const line of lines) {
    if (!line.label) throw makeError(errorCodes.VALIDATION_ERROR, 'Every deduction needs a name, for example “Installation charge”.');
    if (!Number.isFinite(line.amount) || line.amount <= 0) throw makeError(errorCodes.VALIDATION_ERROR, `Enter an amount for “${line.label}”.`);
  }
  const total = round2(lines.reduce((sum, line) => sum + line.amount, 0));
  if (total > limit) throw makeError(errorCodes.VALIDATION_ERROR, `The deductions come to ${money(total)}, which is more than the ${money(limit)} the company is holding on this invoice.`);
  return { lines, total };
}

export async function createRefundRequest(input, actor) {
  const invoiceId = String(input?.invoiceId ?? '');
  if (!mongoose.isValidObjectId(invoiceId)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the invoice the customer is asking to be refunded.');
  const reason = String(input?.reason ?? '').trim().slice(0, 400);
  if (reason.length < 3) throw makeError(errorCodes.VALIDATION_ERROR, 'Write why the customer is being refunded.');

  const invoice = await Invoice.findById(invoiceId);
  if (!invoice || invoice.status !== 'issued') throw makeError(errorCodes.NOT_FOUND, 'No issued invoice matches that record.', 404);
  const figures = invoiceFigures(invoice);
  if (figures.netReceived <= 0) throw makeError(errorCodes.CONFLICT, 'The company is not holding any money on this invoice, so there is nothing to refund.', 409);
  if (await RefundRequest.exists({ invoice: invoice._id, status: 'requested' })) {
    throw makeError(errorCodes.CONFLICT, 'A refund request is already waiting for approval on this invoice.', 409);
  }

  const { lines, total } = readDeductions(input?.deductions, Math.min(figures.netReceived, figures.netAmount));
  const method = PAYMENT_METHODS.includes(input?.method) ? input.method : 'cash';

  let removal = null;
  if (input?.removalJobId) {
    if (!mongoose.isValidObjectId(String(input.removalJobId))) throw makeError(errorCodes.VALIDATION_ERROR, 'That removal does not exist.');
    removal = await Job.findOne({ _id: input.removalJobId, requestType: 'removal' }).select('reference').lean();
    if (!removal) throw makeError(errorCodes.VALIDATION_ERROR, 'That removal does not exist.');
  }

  const request = await RefundRequest.create({
    customer: invoice.customer,
    customerName: invoice.customerName,
    invoice: invoice._id,
    invoiceReference: invoice.reference,
    vehicle: { label: invoice.vehicle?.label, registration: invoice.vehicle?.registration },
    removalJob: removal?._id,
    removalReference: removal?.reference,
    reason,
    receivedAmount: figures.netReceived,
    deductions: lines,
    deductionsTotal: total,
    refundAmount: round2(figures.netReceived - total),
    method,
    requestedBy: actor.id,
    requestedByName: nameOf(actor),
  });

  await recordActivity({
    actor: actor.id,
    type: 'refund.requested',
    label: `Refund requested on ${invoice.reference}`,
    description: `${invoice.customerName ?? 'Customer'} · refund ${money(request.refundAmount)} after deductions ${money(total)}`,
    recordId: invoice.customer,
  }).catch(() => {});

  const admins = await User.find({ role: 'admin', active: { $ne: false } }).select('_id').lean();
  await Promise.all(admins.map((admin) => notifyUser({
    userId: admin._id,
    type: 'approval.requested',
    title: `Refund to approve · ${invoice.customerName ?? ''}`,
    body: `${money(request.refundAmount)} back to the customer after ${money(total)} deductions.`,
    link: '/admin/refunds',
    meta: { reference: request.reference },
  }).catch(() => {})));

  return request.toApiJson();
}

export async function listRefundRequests({ status } = {}) {
  const filter = status ? { status } : {};
  const rows = await RefundRequest.find(filter).sort({ createdAt: -1 }).limit(200);
  return rows.map((row) => row.toApiJson());
}

export async function getRefundRequest(id) {
  const row = mongoose.isValidObjectId(String(id)) ? await RefundRequest.findById(id) : null;
  if (!row) throw makeError(errorCodes.NOT_FOUND, 'No refund request matches that id.', 404);
  return row.toApiJson();
}

/**
 * Admin approval is the moment money moves on paper: whatever the customer still owes
 * above the retained charges is credited, then the refund is recorded on the invoice.
 * The invoice ends up billing exactly the deductions, which is what the company keeps.
 */
export async function approveRefundRequest(id, input, actor) {
  if (!mongoose.isValidObjectId(String(id))) throw makeError(errorCodes.NOT_FOUND, 'No refund request matches that id.', 404);
  const claimed = await RefundRequest.findOneAndUpdate(
    { _id: id, status: 'requested' },
    { $set: { status: 'approved', decidedBy: actor.id, decidedByName: nameOf(actor), decidedAt: new Date(), decisionNote: String(input?.note ?? '').trim().slice(0, 400), transactionRef: String(input?.transactionRef ?? '').trim().slice(0, 120) } },
    { new: true },
  );
  if (!claimed) throw makeError(errorCodes.CONFLICT, 'This request was already decided or does not exist.', 409);

  try {
    const invoice = await Invoice.findById(claimed.invoice);
    const figures = invoiceFigures(invoice);
    const keep = claimed.deductionsTotal;
    if (figures.netReceived < claimed.receivedAmount) {
      throw makeError(errorCodes.CONFLICT, 'Money was already refunded on this invoice since the request was made. Ask Operations to raise a new request.', 409);
    }
    const credit = round2(figures.netAmount - keep);
    let creditNote = null;
    if (credit > 0) {
      creditNote = (await issueCreditNote(invoice._id, { amount: credit, reason: `Refund ${claimed.reference}: ${claimed.reason}` }, actor)).adjustment;
    }
    let refund = null;
    if (claimed.refundAmount > 0) {
      refund = (await recordRefund(invoice._id, { amount: claimed.refundAmount, reason: `Refund ${claimed.reference}: ${claimed.reason}`, method: claimed.method, transactionRef: claimed.transactionRef }, actor)).adjustment;
    }
    claimed.creditNote = creditNote?.id;
    claimed.refund = refund?.id;
    await claimed.save();
  } catch (error) {
    await RefundRequest.updateOne({ _id: claimed._id, status: 'approved', creditNote: { $exists: false } }, { $set: { status: 'requested' }, $unset: { decidedBy: 1, decidedByName: 1, decidedAt: 1 } });
    throw error;
  }

  if (claimed.requestedBy) {
    await notifyUser({
      userId: claimed.requestedBy,
      type: 'approval.decided',
      title: `Refund approved · ${claimed.customerName ?? ''}`,
      body: `${money(claimed.refundAmount)} to be handed back (${claimed.reference}).`,
      link: '/operations/refunds',
      meta: { reference: claimed.reference },
    }).catch(() => {});
  }
  return claimed.toApiJson();
}

export async function rejectRefundRequest(id, input, actor) {
  const note = String(input?.note ?? '').trim().slice(0, 400);
  if (note.length < 3) throw makeError(errorCodes.VALIDATION_ERROR, 'Write why the refund is being rejected.');
  const row = await RefundRequest.findOneAndUpdate(
    { _id: mongoose.isValidObjectId(String(id)) ? id : null, status: 'requested' },
    { $set: { status: 'rejected', decidedBy: actor.id, decidedByName: nameOf(actor), decidedAt: new Date(), decisionNote: note } },
    { new: true },
  );
  if (!row) throw makeError(errorCodes.CONFLICT, 'This request was already decided or does not exist.', 409);
  if (row.requestedBy) {
    await notifyUser({ userId: row.requestedBy, type: 'approval.decided', title: `Refund rejected · ${row.customerName ?? ''}`, body: note, link: '/operations/refunds', meta: { reference: row.reference } }).catch(() => {});
  }
  return row.toApiJson();
}
