import mongoose from 'mongoose';

import Activity from '../../models/Activity.js';
import Invoice, { INVOICE_STATUSES, LINE_TYPES } from '../../models/Invoice.js';
import Job from '../../models/Job.js';
import Customer, { phoneKeysOf } from '../../models/Customer.js';
import InvoiceAdjustment from '../../models/InvoiceAdjustment.js';
import RefundRequest from '../../models/RefundRequest.js';
import Payment, { PAYMENT_METHODS, paymentMethodLabels } from '../../models/Payment.js';
import { invoiceFigures, paymentStateOf, round2 as roundMoney } from '../../utils/invoiceMath.js';
import { packageCatalog } from '../../models/Package.js';
import { amcInvoiceIds, consolidatedShare, installationRows, stillRelevant, vrnKey } from '../../utils/paymentRules.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { queuePaymentEmail } from '../notifications/paymentEmail.service.js';

export const CURRENCY = 'PKR';

const money = (value) => `${CURRENCY} ${Number(value ?? 0).toLocaleString()}`;
const round2 = (value) => Math.round(Number(value) * 100) / 100;

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pageParams(page, limit, maxLimit = 100) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(maxLimit, Math.max(1, Number.parseInt(limit, 10) || 20));
  return { page: safePage, limit: safeLimit, skip: (safePage - 1) * safeLimit };
}

function startOfMonth(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function startOfDay(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/* ------------------------------------------------------------------ invoices */

const STATE_FILTERS = ['unpaid', 'partial', 'paid', 'overdue', 'credited', 'refund_due'];

async function listInvoices({ q, status, paymentState, customer, job, page = 1, limit = 20 } = {}) {
  const filter = {};

  if (status && INVOICE_STATUSES.includes(status)) filter.status = status;
  if (customer) filter.customer = customer;
  const clauses = [];
  if (job) clauses.push({ $or: [{ job }, { 'lines.job': job }] });

  if (q) {
    const regex = new RegExp(escapeRegex(q.trim()), 'i');
    clauses.push({ $or: [{ reference: regex }, { customerName: regex }, { jobReference: regex }, { 'lines.registration': regex }] });
  }
  if (clauses.length) filter.$and = clauses;

  const { page: safePage, limit: safeLimit, skip } = pageParams(page, limit);

  const populate = (query) => query.populate('customer', 'name phone').populate('job', 'reference status');

  // A payment-state filter depends on credit notes and refunds as well as on
  // payments, so it is worked out per invoice rather than in the query.
  if (STATE_FILTERS.includes(paymentState)) {
    const all = await populate(Invoice.find(filter).sort({ createdAt: -1 }));
    const matching = all.filter((invoice) => invoice.status !== 'cancelled' && paymentStateOf(invoice) === paymentState);

    return {
      data: matching.slice(skip, skip + safeLimit).map((row) => row.toApiJson()),
      meta: { total: matching.length, page: safePage, limit: safeLimit, pages: Math.ceil(matching.length / safeLimit), currency: CURRENCY },
    };
  }

  const [rows, total] = await Promise.all([
    populate(Invoice.find(filter).sort({ createdAt: -1 }).skip(skip).limit(safeLimit)),
    Invoice.countDocuments(filter),
  ]);

  return {
    data: rows.map((row) => row.toApiJson()),
    meta: { total, page: safePage, limit: safeLimit, pages: Math.ceil(total / safeLimit), currency: CURRENCY },
  };
}

/** One invoice with its instalment history, for the printable invoice view. */
async function getInvoiceDetail(id) {
  const invoice = await Invoice.findById(id)
    .populate('customer', 'name phone')
    .populate('job', 'reference status');

  if (!invoice) throw makeError(errorCodes.NOT_FOUND, 'No invoice matches that id.');

  return {
    invoice: invoice.toApiJson(),
    payments: await listInvoicePayments(invoice._id),
    adjustments: await listInvoiceAdjustments(invoice._id),
  };
}

/**
 * A hand-made invoice still belongs to a customer record, so payments and the
 * customer history keep working. An existing customer with the same phone number
 * is reused; otherwise a plain record is created from the name and phone typed in.
 */
async function customerForManualInvoice(manual, actor) {
  const name = String(manual.customerName ?? '').trim().slice(0, 200);
  const phone = String(manual.phone ?? '').trim().slice(0, 60);
  if (!name) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the customer name.');
  if (phoneKeysOf(phone).length === 0) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the customer phone number.');
  if (!String(manual.registration ?? '').trim()) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the vehicle number.');
  if (!String(manual.packageName ?? '').trim()) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the package.');

  const existing = await Customer.findOne({ phoneKeys: { $in: phoneKeysOf(phone) } });
  if (existing) return existing;
  return Customer.create({ name, phone, owner: actor.id });
}

/**
 * Draft an invoice. The manager owns this step; the amount starts at what the
 * installation was actually sold for so nobody retypes a price from memory.
 */
async function createInvoice(input, actor) {
  let job = null;
  let customer = null;

  if (input.jobId) {
    job = await Job.findById(input.jobId);
    if (!job) throw makeError(errorCodes.VALIDATION_ERROR, 'That installation does not exist.');

    const existing = await Invoice.findOne({ job: job._id, status: { $ne: 'cancelled' } });
    if (existing) {
      throw makeError(
        errorCodes.CONFLICT,
        `This installation already has invoice ${existing.reference}. Record a payment against it instead.`,
        409,
      );
    }

    customer = await Customer.findById(job.customer);
    if (!customer) throw makeError(errorCodes.VALIDATION_ERROR, 'The customer for this installation no longer exists.');
  } else if (input.manual) {
    customer = await customerForManualInvoice(input.manual, actor);
  } else if (input.customerId) {
    customer = await Customer.findById(input.customerId);
    if (!customer) throw makeError(errorCodes.VALIDATION_ERROR, 'That customer record does not exist.');
  } else {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the installation or customer this invoice bills.');
  }

  const fallbackAmount = job?.quotedPrice ?? null;
  const gross = round2(input.amount ?? fallbackAmount);
  const discount = input.discount === undefined || input.discount === '' || input.discount === null ? 0 : round2(input.discount);
  if (!Number.isFinite(discount) || discount < 0) throw makeError(errorCodes.VALIDATION_ERROR, 'The discount must be zero or more.');
  if (Number.isFinite(gross) && gross > 0 && discount >= gross) throw makeError(errorCodes.VALIDATION_ERROR, 'The discount must be less than the price billed.');
  const amount = Number.isFinite(gross) ? round2(gross - discount) : gross;

  if (!Number.isFinite(amount) || amount <= 0) {
    throw makeError(
      errorCodes.VALIDATION_ERROR,
      job
        ? 'This installation has no agreed price, so enter the invoice amount.'
        : 'Enter the amount this invoice bills.',
    );
  }

  let dueDate = null;
  if (input.dueDate) {
    dueDate = new Date(input.dueDate);
    if (Number.isNaN(dueDate.getTime())) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid due date.');
  }

  const invoice = await Invoice.create({
    customer: customer._id,
    customerName: customer.name,
    job: job?._id,
    jobReference: job?.reference,
    vehicle: input.manual
      ? { registration: String(input.manual.registration ?? '').trim().toUpperCase().slice(0, 60), label: String(input.manual.vehicleLabel ?? '').trim().slice(0, 120) }
      : job?.vehicle ?? {},
    kind: ['installation', 'redo', 'removal', 'amc', 'other'].includes(input.kind) ? input.kind : 'installation',
    packageKey: job?.packageKey ?? null,
    packageLabel: input.manual ? String(input.manual.packageName ?? '').trim().slice(0, 120) : undefined,
    manual: Boolean(input.manual),
    listPrice: job?.listPrice ?? null,
    amount,
    discount,
    dueDate,
    notes: String(input.notes ?? '').trim().slice(0, 1000),
    status: 'draft',
  });

  await Activity.create({
    actor: actor.id,
    type: 'invoice.created',
    label: `Invoice ${invoice.reference} drafted at ${money(amount)}`,
    description: `${customer.name}${job ? ` · job ${job.reference}` : ''}`,
  });

  return (await Invoice.findById(invoice._id).populate('customer', 'name phone').populate('job', 'reference status')).toApiJson();
}

/** Issuing fixes the invoice: from this point payments can be recorded. */
async function issueInvoice(id, actor) {
  const invoice = await Invoice.findById(id).populate('customer', 'name phone').populate('job', 'reference status');
  if (!invoice) throw makeError(errorCodes.NOT_FOUND, 'No invoice matches that id.');

  if (invoice.status === 'issued') return invoice.toApiJson();
  if (invoice.status === 'cancelled') {
    throw makeError(errorCodes.CONFLICT, 'A cancelled invoice cannot be issued again. Draft a new one.', 409);
  }

  invoice.status = 'issued';
  invoice.issuedAt = new Date();
  invoice.issuedBy = actor.id;
  if (!invoice.dueDate) invoice.dueDate = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

  await invoice.save();

  await Activity.create({
    actor: actor.id,
    type: 'invoice.issued',
    label: `Invoice ${invoice.reference} issued for ${money(invoice.amount)}`,
    description: `${invoice.customerName ?? 'Customer'}${invoice.jobReference ? ` · job ${invoice.jobReference}` : ''}`,
  });

  const job = invoice.job?._id ? await Job.findById(invoice.job._id).select('createdBy reference') : null;
  if (job?.createdBy) {
    await notifyUser({
      userId: job.createdBy,
      type: 'invoice.issued',
      title: `Invoice issued · ${invoice.reference}`,
      body: `${invoice.customerName ?? 'Your customer'} · ${money(invoice.amount)}${invoice.dueDate ? ` due ${invoice.dueDate.toLocaleDateString('en-GB')}` : ''}.`,
      link: '/salesperson/sales',
      meta: { reference: invoice.reference, status: 'issued', station: invoice.vehicle?.registration ?? '' },
    });
  }

  return invoice.toApiJson();
}

async function cancelInvoice(id, input, actor) {
  const invoice = await Invoice.findById(id);
  if (!invoice) throw makeError(errorCodes.NOT_FOUND, 'No invoice matches that id.');
  if (invoice.status === 'cancelled') return invoice.toApiJson();
  if (invoice.paidAmount > 0 || invoice.creditedAmount > 0) {
    throw makeError(
      errorCodes.CONFLICT,
      'This invoice already has payments or credit notes against it. Issue a credit note and refund instead of cancelling it.',
      409,
    );
  }

  invoice.status = 'cancelled';
  invoice.cancelledAt = new Date();
  invoice.cancelReason = String(input.reason ?? '').trim().slice(0, 400);
  await invoice.save();

  await Activity.create({
    actor: actor.id,
    type: 'invoice.cancelled',
    label: `Invoice ${invoice.reference} cancelled`,
    description: invoice.cancelReason || 'No reason recorded.',
  });

  return (await Invoice.findById(invoice._id).populate('customer', 'name phone').populate('job', 'reference status')).toApiJson();
}

/**
 * Permanently removes an invoice together with the payments, credit notes and refund requests recorded
 * against it. The removal itself is written to the activity log with the figures, so the trail survives.
 */
async function deleteInvoice(id, input, actor) {
  const invoice = await Invoice.findById(id);
  if (!invoice) throw makeError(errorCodes.NOT_FOUND, 'No invoice matches that id.');

  const payments = await Payment.find({ invoice: invoice._id });
  const removed = {
    payments: payments.length,
    adjustments: (await InvoiceAdjustment.deleteMany({ invoice: invoice._id })).deletedCount ?? 0,
    refunds: (await RefundRequest.deleteMany({ invoice: invoice._id })).deletedCount ?? 0,
  };
  await Payment.deleteMany({ invoice: invoice._id });
  await Invoice.deleteOne({ _id: invoice._id });

  const received = round2(payments.reduce((sum, row) => sum + (row.amount ?? 0), 0));
  await Activity.create({
    actor: actor.id,
    type: 'invoice.deleted',
    label: `Invoice ${invoice.reference} deleted`,
    description: `${invoice.customerName} · billed ${money(invoice.amount)}, ${money(received)} received across ${removed.payments} payment(s) removed with it. ${String(input?.reason ?? '').trim().slice(0, 300)}`.trim(),
  });

  return { id: String(invoice._id), reference: invoice.reference, ...removed };
}

/* ------------------------------------------------------------------ payments */

/**
 * Record one instalment. Partial payment is normal, so the amount is checked
 * against the remaining balance rather than the invoice total; the invoice's
 * paidAmount is then recalculated from the payment rows.
 */
/** A payment screenshot is optional; when present it must be a small JPG, PNG or WebP image. */
/**
 * One invoice for several vehicles of the same customer. Each vehicle brings its own charge lines; the total is
 * worked out here from the lines, never trusted from the client.
 */
async function createConsolidatedInvoice(input, actor) {
  const customer = mongoose.isValidObjectId(input.customerId) ? await Customer.findById(input.customerId) : null;
  if (!customer) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the customer this invoice is for.');

  const vehicles = Array.isArray(input.vehicles) ? input.vehicles : [];
  if (vehicles.length < 2) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose at least two vehicles for a multi-vehicle invoice. For one vehicle, use a normal invoice.');

  const seen = new Set();
  const lines = [];
  for (const entry of vehicles) {
    const jobId = String(entry?.jobId ?? '');
    if (!mongoose.isValidObjectId(jobId)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose only this customer\'s vehicles.');
    if (seen.has(jobId)) throw makeError(errorCodes.VALIDATION_ERROR, 'A vehicle can only appear once on the invoice.');
    seen.add(jobId);

    const job = await Job.findOne({ _id: new mongoose.Types.ObjectId(jobId), customer: customer._id });
    if (!job) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose only this customer\'s vehicles.');

    const rows = Array.isArray(entry.lines) ? entry.lines : [];
    if (!rows.length) throw makeError(errorCodes.VALIDATION_ERROR, `Add at least one charge for ${job.vehicle?.registration || job.reference}.`);
    for (const row of rows) {
      const type = LINE_TYPES.includes(row?.type) ? row.type : null;
      const amount = round2(row?.amount);
      if (!type) throw makeError(errorCodes.VALIDATION_ERROR, 'Pick a charge type for every line.');
      if (!Number.isFinite(amount) || amount <= 0) throw makeError(errorCodes.VALIDATION_ERROR, `Enter an amount above zero for every charge on ${job.vehicle?.registration || job.reference}.`);
      lines.push({
        job: job._id,
        registration: job.vehicle?.registration ?? '',
        vehicleLabel: job.vehicle?.label ?? '',
        type,
        description: String(row.description ?? '').trim().slice(0, 200),
        amount,
      });
    }
  }

  let dueDate = null;
  if (input.dueDate) {
    dueDate = new Date(input.dueDate);
    if (Number.isNaN(dueDate.getTime())) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid due date.');
  }

  const gross = round2(lines.reduce((sum, line) => sum + line.amount, 0));
  /* A discount (for example the agent's commission) lowers what the customer is billed; it is shared across the vehicles by their parts. */
  const discount = input.discount === undefined || input.discount === '' || input.discount === null ? 0 : round2(input.discount);
  if (!Number.isFinite(discount) || discount < 0) throw makeError(errorCodes.VALIDATION_ERROR, 'The discount must be zero or more.');
  if (discount >= gross) throw makeError(errorCodes.VALIDATION_ERROR, 'The discount must be less than the total of the charges.');
  const total = round2(gross - discount);
  const invoice = await Invoice.create({
    customer: customer._id,
    customerName: customer.name,
    kind: 'consolidated',
    consolidated: true,
    lines,
    amount: total,
    discount,
    discountReason: String(input.discountReason ?? '').trim().slice(0, 200),
    dueDate,
    notes: String(input.notes ?? '').trim().slice(0, 1000),
    status: 'draft',
  });

  await Activity.create({
    actor: actor.id,
    type: 'invoice.created',
    label: `Invoice ${invoice.reference} drafted at ${money(total)} for ${seen.size} vehicles`,
    description: `${customer.name} · ${[...new Set(lines.map((line) => line.registration))].join(', ')}`,
  });

  await issueInvoice(invoice._id, actor);

  let payment = null;
  if (input.payment && Number(input.payment.amount) > 0) {
    payment = await recordPayment(invoice._id, input.payment, actor);
  }

  const fresh = await Invoice.findById(invoice._id).populate('customer', 'name phone');
  return { invoice: fresh.toApiJson(), payment: payment?.payment ?? null };
}

function readProof(raw) {
  if (!raw?.dataUrl) return null;
  const dataUrl = String(raw.dataUrl);
  const match = /^data:(image\/(?:jpeg|png|webp));base64,[A-Za-z0-9+/=\r\n]+$/.exec(dataUrl);
  if (!match || dataUrl.length > 700000) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Payment proof must be a JPG, PNG or WebP image smaller than 500 KB.');
  }
  return { name: String(raw.name ?? 'Payment proof').trim().slice(0, 200), mimeType: match[1], dataUrl };
}

/** Each vehicle's slice of a multi-vehicle invoice, as a share of its own charge lines. */
function vehicleTotals(invoice) {
  const map = new Map();
  for (const line of invoice.lines ?? []) {
    const key = String(line.job);
    const row = map.get(key) ?? { job: line.job, registration: line.registration ?? '', total: 0 };
    row.total = round2(row.total + line.amount);
    map.set(key, row);
  }
  return [...map.values()];
}

/** Splits one payment across the vehicles by share; the last vehicle takes the rounding remainder so the parts always add up. */
export function allocatePayment(invoice, amount) {
  const rows = vehicleTotals(invoice);
  const sum = round2(rows.reduce((total, row) => total + row.total, 0));
  let left = round2(amount);
  return rows.map((row, index) => {
    const part = index === rows.length - 1 ? left : round2((amount * row.total) / sum);
    left = round2(left - part);
    return { job: row.job, registration: row.registration, amount: part };
  });
}

async function recordPayment(invoiceId, input, actor, { notify = true, forJob = null } = {}) {
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) throw makeError(errorCodes.NOT_FOUND, 'No invoice matches that id.');

  const requestId = String(input.requestId ?? '').trim().slice(0, 80);
  if (requestId) {
    const again = await Payment.findOne({ invoice: invoice._id, requestId });
    if (again) {
      const current = await Invoice.findById(invoice._id).populate('customer', 'name phone').populate('job', 'reference status');
      return { payment: again.toApiJson(), invoice: current.toApiJson(), duplicate: true };
    }
  }

  if (invoice.status === 'draft') {
    throw makeError(errorCodes.CONFLICT, 'Issue this invoice before recording money against it.', 409);
  }
  if (invoice.status === 'cancelled') {
    throw makeError(errorCodes.CONFLICT, 'This invoice was cancelled, so it cannot take a payment.', 409);
  }

  const amount = round2(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the amount the customer paid.');
  }

  let receivedAt = new Date();
  if (input.receivedAt) {
    receivedAt = new Date(input.receivedAt);
    if (Number.isNaN(receivedAt.getTime())) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid date received.');
    if (receivedAt.getTime() > Date.now() + 60_000) {
      throw makeError(errorCodes.VALIDATION_ERROR, 'The date received cannot be in the future.');
    }
  }

  const method = PAYMENT_METHODS.includes(input.method) ? input.method : 'cash';
  const proof = readProof(input.proof);

  if (invoice.consolidated) {
    const due = Math.max(0, round2(invoice.balance()));
    if (amount > due && input.confirmOverpay !== true) {
      throw makeError(errorCodes.OVERPAYMENT_CONFIRM, `This is ${round2(amount - due)} more than the ${due} still due. Confirm to record it anyway.`, 409, { due, received: amount, extra: round2(amount - due) });
    }
    /* The same amount, method and reference twice within half a minute is a double click, not a second payment. */
    const recent = await Payment.findOne({
      invoice: invoice._id,
      amount,
      method,
      transactionRef: String(input.transactionRef ?? '').trim().slice(0, 120),
      createdAt: { $gt: new Date(Date.now() - 30_000) },
    });
    if (recent && input.confirmDuplicate !== true) {
      throw makeError(errorCodes.CONFLICT, 'The same payment was just recorded for this invoice, so this one was not saved again.', 409);
    }
  }

  const payment = await Payment.create({
    requestId: requestId || undefined,
    allocations: !invoice.consolidated ? undefined
      : forJob ? [{ job: forJob._id, registration: forJob.vehicle?.registration ?? '', amount }]
        : allocatePayment(invoice, amount),
    invoice: invoice._id,
    customer: invoice.customer,
    customerName: invoice.customerName,
    amount,
    method,
    transactionRef: String(input.transactionRef ?? '').trim().slice(0, 120),
    receivedAt,
    note: String(input.note ?? '').trim().slice(0, 400),
    proof,
    recordedBy: actor.id,
  });

  // Recalculate from the rows themselves so a retried request can never double
  // count a payment or leave the cached total out of step with the ledger.
  const [totals] = await Payment.aggregate([
    { $match: { invoice: invoice._id } },
    { $group: { _id: null, paid: { $sum: '$amount' } } },
  ]);

  invoice.paidAmount = round2(totals?.paid ?? amount);
  invoice.paidAt = invoiceFigures(invoice).balance === 0 ? receivedAt : null;
  await invoice.save();

  if (notify) await queuePaymentEmail(payment._id);

  await Activity.create({
    actor: actor.id,
    type: 'payment.recorded',
    label: `${money(amount)} received for invoice ${invoice.reference}`,
    description: `${invoice.customerName ?? 'Customer'} · ${paymentMethodLabels[method]}${invoice.balance() > 0 ? ` · ${money(invoice.balance())} still owed` : ' · settled in full'}`,
  });

  const job = invoice.job ? await Job.findById(invoice.job).select('createdBy reference') : null;
  if (job?.createdBy) {
    await notifyUser({
      userId: job.createdBy,
      type: 'payment.recorded',
      title: `${money(amount)} received · ${invoice.reference}`,
      body: `${invoice.customerName ?? 'Your customer'} paid ${money(amount)}${invoice.balance() > 0 ? `; ${money(invoice.balance())} remains.` : '; the invoice is settled.'}`,
      link: '/salesperson/sales',
      meta: { reference: invoice.reference, status: invoice.balance() > 0 ? 'partial' : 'paid', station: invoice.vehicle?.registration ?? '' },
    });
  }

  const refreshed = await Invoice.findById(invoice._id).populate('customer', 'name phone').populate('job', 'reference status');

  return { payment: payment.toApiJson(), invoice: refreshed.toApiJson() };
}

/** One row per finished installation of a customer: what was billed, received and is left (for the salesperson screen). */
async function customerPaymentRows(customerId) {
  const [jobs, invoices, payments] = await Promise.all([
    Job.find({ customer: customerId, requestType: 'new_installation', status: 'completed' }).lean(),
    Invoice.find({ customer: customerId, status: { $ne: 'cancelled' } }).lean(),
    Payment.find({ customer: customerId }).sort({ receivedAt: -1 }).lean(),
  ]);
  const amcIds = amcInvoiceIds(payments);
  const invoiceById = new Map(invoices.map((invoice) => [String(invoice._id), invoice]));
  const proofOf = (row) => (row.proof?.dataUrl ? { name: row.proof.name, dataUrl: row.proof.dataUrl } : null);

  return installationRows(jobs, invoices, payments).filter(stillRelevant).map((row) => {
    const history = [];
    for (const payment of payments) {
      const invoice = invoiceById.get(String(payment.invoice));
      if (!invoice) continue;
      if (invoice.consolidated) {
        const part = (payment.allocations ?? []).find((item) => String(item.job) === row.jobId);
        if (part) history.push({ at: payment.receivedAt, amount: part.amount, kind: 'installation', method: payment.method, shared: true, proof: proofOf(payment) });
        continue;
      }
      const mine = invoice.job ? String(invoice.job) === row.jobId : vrnKey(invoice.vehicle?.registration) === vrnKey(row.registration) && vrnKey(row.registration) !== '';
      if (!mine) continue;
      const isAmc = payment.type === 'amc' || invoice.kind === 'amc' || amcIds.has(String(invoice._id));
      history.push({ at: payment.receivedAt, amount: payment.amount, kind: isAmc ? 'amc' : 'installation', method: payment.method, proof: proofOf(payment) });
    }
    return { ...row, history };
  });
}

/**
 * The bill a payment from the form belongs on when the vehicle has no invoice of its own for it: a hand-made
 * invoice for the same vehicle number, a multi-vehicle invoice, or an open charge that has no vehicle.
 */
async function findExistingBill(customer, job, kind, input) {
  const open = (list) => list.find((row) => row.balance() > 0) ?? null;
  if (!job) {
    if (input.billAmount !== undefined && input.billAmount !== '') return null; // a new charge is being entered
    return open(await Invoice.find({ customer: customer._id, job: null, kind: 'other', consolidated: { $ne: true }, status: { $ne: 'cancelled' } }).sort({ createdAt: 1 }));
  }
  const own = await Invoice.find({ customer: customer._id, job: job._id, kind, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 });
  if (open(own)) return open(own);

  const key = vrnKey(job.vehicle?.registration);
  const byNumber = key
    ? (await Invoice.find({ customer: customer._id, job: null, kind, consolidated: { $ne: true }, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }))
      .filter((row) => vrnKey(row.vehicle?.registration) === key)
    : [];
  if (open(byNumber)) return open(byNumber);

  if (kind === 'installation') {
    /* Only multi-vehicle invoices that bill this vehicle for more than AMC. */
    const shared = (await Invoice.find({ customer: customer._id, consolidated: true, 'lines.job': job._id, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }))
      .filter((row) => row.lines.some((line) => String(line.job) === String(job._id) && line.type !== 'amc'));
    if (shared.length) {
      const payments = await Payment.find({ invoice: { $in: shared.map((row) => row._id) } }).select('invoice allocations').lean();
      const owing = shared.find((row) => {
        const part = consolidatedShare(row, String(job._id), payments);
        return part.billed - part.paid > 0;
      });
      if (owing) return owing;
      if (!own.length && !byNumber.length) return shared[0];
    }
  }
  return own[0] ?? byNumber[0] ?? null;
}

/**
 * Takes any payment for a customer: the installation, a redo, a removal or anything else. The vehicle's invoice is
 * used if it has one; otherwise it is created and issued first. Paying more than the bill is allowed.
 */
async function recordCustomerPayment(customerId, input, actor) {
  const customer = await Customer.findById(customerId);
  if (!customer) throw makeError(errorCodes.NOT_FOUND, 'No customer matches that id.');

  const kind = ['installation', 'redo', 'removal', 'other'].includes(input.kind) ? input.kind : 'installation';
  const jobId = input.jobId ? String(input.jobId) : '';
  if (jobId && !mongoose.isValidObjectId(jobId)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose one of this customer\'s vehicles.');
  const job = jobId ? await Job.findOne({ _id: new mongoose.Types.ObjectId(jobId), customer: customer._id }) : null;
  if (jobId && !job) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose one of this customer\'s vehicles.');
  if (!job && kind !== 'other') throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the vehicle this payment is for.');

  const received = round2(input.amount);
  if (!Number.isFinite(received) || received <= 0) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the amount the customer paid.');
  readProof(input.proof); // refuse a bad screenshot before anything is created

  let invoice = null;
  if (input.invoiceId) {
    const invoiceId = String(input.invoiceId);
    if (!mongoose.isValidObjectId(invoiceId)) throw makeError(errorCodes.VALIDATION_ERROR, 'That invoice does not belong to this customer.');
    invoice = await Invoice.findOne({ _id: new mongoose.Types.ObjectId(invoiceId), customer: customer._id });
    if (!invoice) throw makeError(errorCodes.VALIDATION_ERROR, 'That invoice does not belong to this customer.');
  } else {
    invoice = await findExistingBill(customer, job, kind, input);
  }

  if (!invoice) {
    const planned = input.billAmount === undefined || input.billAmount === '' ? (kind === 'installation' ? job?.quotedPrice ?? received : received) : Number(input.billAmount) - (Number(input.discount) || 0);
    if (Number.isFinite(planned) && received > round2(planned) && input.confirmOverpay !== true) {
      throw makeError(errorCodes.OVERPAYMENT_CONFIRM, `This is ${round2(received - planned)} more than the ${round2(planned)} due. Confirm to record it anyway.`, 409, { due: round2(planned), received, extra: round2(received - planned) });
    }
    const bill = input.billAmount === undefined || input.billAmount === '' ? (kind === 'installation' ? job?.quotedPrice ?? received : received) : input.billAmount;
    const base = { amount: bill, discount: input.discount, kind, notes: String(input.note ?? '').slice(0, 1000) };
    if (kind === 'installation' && job && !(await Invoice.findOne({ job: job._id, status: { $ne: 'cancelled' } }))) {
      invoice = await createInvoice({ ...base, jobId: job._id }, actor);
    } else {
      invoice = await createInvoice({ ...base, customerId: customer._id }, actor);
      if (job) await Invoice.updateOne({ _id: invoice.id }, { $set: { job: job._id, jobReference: job.reference, vehicle: job.vehicle ?? {} } });
    }
    invoice = await Invoice.findById(invoice.id);
  }
  /* More than is due is allowed, but only once the person has been asked and said yes. */
  let due = Math.max(0, round2(invoice.balance()));
  if (invoice.consolidated && job) {
    /* Only this vehicle's share is due, and the money goes to this vehicle. */
    const part = consolidatedShare(invoice, String(job._id), await Payment.find({ invoice: invoice._id }).select('invoice allocations').lean());
    due = Math.max(0, round2(part.billed - part.paid));
  }
  if (received > due && input.confirmOverpay !== true) {
    throw makeError(errorCodes.OVERPAYMENT_CONFIRM, `This is ${round2(received - due)} more than the ${due} still due. Confirm to record it anyway.`, 409, { due, received, extra: round2(received - due) });
  }
  if (invoice.status === 'draft') await issueInvoice(invoice._id, actor);

  return recordPayment(invoice._id, { amount: received, method: input.method, receivedAt: input.receivedAt, transactionRef: input.transactionRef, note: input.note, proof: input.proof }, actor, { forJob: invoice.consolidated ? job : null });
}

async function recordAmcPayment(customerId, input, actor) {
  const customer = await Customer.findById(customerId);
  if (!customer) throw makeError(errorCodes.NOT_FOUND, 'No customer matches that id.');

  const job = await Job.findOne({
    _id: input.jobId,
    customer: customer._id,
    status: 'completed',
  });
  if (!job) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose one of the vehicles of this customer.');

  const oldExpiry = job.amcExpiryDate ? new Date(job.amcExpiryDate) : null;

  const amount = round2(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the AMC amount the customer paid.');
  }

  const parsedExpiry = input.amcExpiryDate ? new Date(input.amcExpiryDate) : null;
  const newExpiry = parsedExpiry && !Number.isNaN(parsedExpiry.getTime()) ? parsedExpiry : null;

  const method = PAYMENT_METHODS.includes(input.method) ? input.method : 'cash';
  const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();
  if (Number.isNaN(receivedAt.getTime()) || receivedAt.getTime() > Date.now() + 60_000) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid date received.');
  }

  const proof = readProof(input.proof);

  const invoice = await Invoice.create({
    customer: customer._id,
    customerName: customer.name,
    job: job._id,
    jobReference: job.reference,
    vehicle: job.vehicle ?? {},
    packageKey: job.packageKey ?? null,
    listPrice: job.listPrice ?? null,
    kind: 'amc',
    amount,
    paidAmount: amount,
    paidAt: receivedAt,
    currency: CURRENCY,
    status: 'issued',
    issuedAt: receivedAt,
    issuedBy: actor.id,
    dueDate: receivedAt,
    notes: `AMC payment${newExpiry ? ` · covers until ${newExpiry.toISOString().slice(0, 10)}` : ''}${input.note ? ` · ${String(input.note).trim().slice(0, 1000)}` : ''}`,
  });

  const payment = await Payment.create({
    invoice: invoice._id,
    customer: customer._id,
    customerName: customer.name,
    amount,
    method,
    transactionRef: String(input.transactionRef ?? '').trim().slice(0, 120),
    receivedAt,
    note: String(input.note ?? '').trim().slice(0, 400),
    type: 'amc',
    amcJob: job._id,
    amcExpiryDate: newExpiry,
    previousAmcExpiry: oldExpiry ?? undefined,
    proof,
    recordedBy: actor.id,
  });

  await queuePaymentEmail(payment._id);

  /* The vehicle's AMC expiry date belongs to the portal and is refreshed from it; recording a payment (often a late one) never changes it. */

  await Activity.create({
    actor: actor.id,
    type: 'payment.recorded',
    label: `${money(amount)} AMC payment received from ${customer.name}`,
    description: `${paymentMethodLabels[method]} · AMC payment${newExpiry ? ` (covers until ${newExpiry.toLocaleDateString('en-GB')})` : ''} · ${invoice.reference}`,
  });

  const refreshed = await Invoice.findById(invoice._id).populate('customer', 'name phone').populate('job', 'reference status');
  return { payment: payment.toApiJson(), invoice: refreshed.toApiJson(), job: job.toApiJson() };
}

/* ------------------------------------------------- credit notes and refunds */

async function listInvoiceAdjustments(invoiceId) {
  const rows = await InvoiceAdjustment.find({ invoice: invoiceId }).sort({ issuedAt: 1, createdAt: 1 });
  return rows.map((row) => row.toApiJson());
}

/** Recalculate both totals from the records themselves, never by incrementing. */
async function syncAdjustmentTotals(invoice) {
  const rows = await InvoiceAdjustment.find({ invoice: invoice._id }).lean();
  const sum = (kind) => round2(rows.filter((row) => row.kind === kind).reduce((total, row) => total + row.amount, 0));
  invoice.creditedAmount = sum('credit_note');
  invoice.refundedAmount = sum('refund');
}

async function loadIssuedInvoice(invoiceId, what) {
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) throw makeError(errorCodes.NOT_FOUND, 'No invoice matches that id.');
  if (invoice.status === 'draft') {
    throw makeError(errorCodes.CONFLICT, `Issue this invoice before recording ${what} against it.`, 409);
  }
  if (invoice.status === 'cancelled') {
    throw makeError(errorCodes.CONFLICT, `This invoice was cancelled, so it cannot take ${what}.`, 409);
  }
  return invoice;
}

function readReason(input) {
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 3) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Write the reason. It is printed on the document and kept in the audit trail.');
  }
  return reason.slice(0, 400);
}

function readAmount(input) {
  const amount = round2(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Enter an amount greater than zero.');
  }
  return amount;
}

async function respondWithInvoice(invoiceId, adjustment) {
  const refreshed = await Invoice.findById(invoiceId).populate('customer', 'name phone').populate('job', 'reference status');
  return { adjustment: adjustment.toApiJson(), invoice: refreshed.toApiJson() };
}

/**
 * Lower what the customer owes. The invoice amount itself never changes; the
 * credit note is a separate record and the net amount is worked out from it.
 * A credit larger than what was still creditable is refused.
 */
async function issueCreditNote(invoiceId, input, actor) {
  const invoice = await loadIssuedInvoice(invoiceId, 'a credit note');
  const amount = readAmount(input);
  const reason = readReason(input);

  const figures = invoiceFigures(invoice);
  if (amount > figures.creditable) {
    throw makeError(
      errorCodes.VALIDATION_ERROR,
      figures.creditable > 0
        ? `A credit note cannot be more than the ${money(figures.creditable)} that can still be credited on this invoice.`
        : 'This invoice has already been credited in full.',
    );
  }

  const adjustment = await InvoiceAdjustment.create({
    kind: 'credit_note',
    invoice: invoice._id,
    invoiceReference: invoice.reference,
    customer: invoice.customer,
    customerName: invoice.customerName,
    amount,
    currency: invoice.currency,
    reason,
    issuedBy: actor.id,
  });

  await syncAdjustmentTotals(invoice);
  invoice.paidAt = invoiceFigures(invoice).balance === 0 && invoice.paidAmount > 0 ? invoice.paidAt ?? new Date() : invoice.paidAt;
  await invoice.save();

  await Activity.create({
    actor: actor.id,
    type: 'credit_note.issued',
    label: `Credit note ${adjustment.reference} for ${money(amount)} on ${invoice.reference}`,
    description: `${invoice.customerName ?? 'Customer'} · ${reason}`.slice(0, 1000),
  });

  return respondWithInvoice(invoice._id, adjustment);
}

/**
 * Hand money back. Only an overpayment can be refunded, so a customer who paid
 * in full and is owed a refund first needs a credit note for the amount. That
 * keeps the invoice, the credit and the cash in step.
 */
async function recordRefund(invoiceId, input, actor) {
  const invoice = await loadIssuedInvoice(invoiceId, 'a refund');
  const amount = readAmount(input);
  const reason = readReason(input);

  const figures = invoiceFigures(invoice);
  if (figures.refundable <= 0) {
    throw makeError(
      errorCodes.CONFLICT,
      'Nothing is owed back to this customer on this invoice. Issue a credit note first, then refund the overpaid amount.',
      409,
    );
  }
  if (amount > figures.refundable) {
    throw makeError(errorCodes.VALIDATION_ERROR, `A refund cannot be more than the ${money(figures.refundable)} owed back to the customer.`);
  }

  const method = PAYMENT_METHODS.includes(input.method) ? input.method : 'cash';

  const adjustment = await InvoiceAdjustment.create({
    kind: 'refund',
    invoice: invoice._id,
    invoiceReference: invoice.reference,
    customer: invoice.customer,
    customerName: invoice.customerName,
    amount,
    currency: invoice.currency,
    reason,
    method,
    transactionRef: String(input.transactionRef ?? '').trim().slice(0, 120),
    issuedBy: actor.id,
  });

  await syncAdjustmentTotals(invoice);
  await invoice.save();

  await Activity.create({
    actor: actor.id,
    type: 'refund.recorded',
    label: `Refund ${adjustment.reference} of ${money(amount)} on ${invoice.reference}`,
    description: `${invoice.customerName ?? 'Customer'} · ${paymentMethodLabels[method]} · ${reason}`.slice(0, 1000),
  });

  return respondWithInvoice(invoice._id, adjustment);
}

/** One credit note or refund with its invoice, for the printable document. */
async function getAdjustmentDetail(id) {
  const adjustment = await InvoiceAdjustment.findById(id);
  if (!adjustment) throw makeError(errorCodes.NOT_FOUND, 'No credit note or refund matches that id.');

  const invoice = await Invoice.findById(adjustment.invoice).populate('customer', 'name phone').populate('job', 'reference status');

  return { adjustment: adjustment.toApiJson(), invoice: invoice ? invoice.toApiJson() : null };
}

async function listPayments({ q, method, from, to, invoice, customer, page = 1, limit = 30 } = {}) {
  const filter = {};

  if (method && PAYMENT_METHODS.includes(method)) filter.method = method;
  if (invoice) filter.invoice = invoice;
  if (customer) filter.customer = customer;

  if (from || to) {
    filter.receivedAt = {};
    if (from) filter.receivedAt.$gte = new Date(from);
    if (to) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      filter.receivedAt.$lte = end;
    }
  }

  if (q) {
    const regex = new RegExp(escapeRegex(q.trim()), 'i');
    filter.$or = [{ reference: regex }, { customerName: regex }, { transactionRef: regex }];
  }

  const { page: safePage, limit: safeLimit, skip } = pageParams(page, limit);

  const [rows, total, totals] = await Promise.all([
    Payment.find(filter)
      .sort({ receivedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .populate('invoice', 'reference amount paidAmount kind vehicle consolidated')
      .populate('customer', 'name phone'),
    Payment.countDocuments(filter),
    Payment.aggregate([{ $match: filter }, { $group: { _id: null, sum: { $sum: '$amount' } } }]),
  ]);

  return {
    data: rows.map((row) => row.toApiJson()),
    meta: {
      total,
      page: safePage,
      limit: safeLimit,
      pages: Math.ceil(total / safeLimit),
      sum: round2(totals[0]?.sum ?? 0),
      currency: CURRENCY,
    },
  };
}

/** Every payment against one invoice, oldest first — the instalment history. */
async function listInvoicePayments(invoiceId) {
  const rows = await Payment.find({ invoice: invoiceId }).sort({ receivedAt: 1, createdAt: 1 });
  return rows.map((row) => row.toApiJson());
}

/* ------------------------------------------------------------------- totals */

async function getBillingSummary() {
  const monthStart = startOfMonth();
  const now = new Date();

  const [issued, draftCount, cancelledCount, monthPayments, monthRefunds, recentPayments] = await Promise.all([
    Invoice.find({ status: 'issued' }).select('amount paidAmount creditedAmount refundedAmount dueDate status').lean(),
    Invoice.countDocuments({ status: 'draft' }),
    Invoice.countDocuments({ status: 'cancelled' }),
    Payment.find({ receivedAt: { $gte: monthStart } }).select('amount').lean(),
    InvoiceAdjustment.find({ kind: 'refund', issuedAt: { $gte: monthStart } }).select('amount').lean(),
    Payment.find({}).sort({ receivedAt: -1 }).limit(5).populate('customer', 'name phone').populate('invoice', 'reference amount'),
  ]);

  // Credit notes lower what is invoiced; refunds lower what is collected.
  const totals = { invoiced: 0, collected: 0, outstanding: 0, credited: 0, refunded: 0, refundDue: 0 };
  const counts = { partial: 0, paid: 0, credited: 0, overdue: 0 };

  for (const invoice of issued) {
    const figures = invoiceFigures(invoice);
    totals.invoiced += figures.netAmount;
    totals.collected += figures.netReceived;
    totals.outstanding += figures.balance;
    totals.credited += figures.credited;
    totals.refunded += figures.refunded;
    totals.refundDue += figures.refundable;

    const state = paymentStateOf(invoice, now);
    if (state === 'paid') counts.paid += 1;
    if (state === 'credited') counts.credited += 1;
    if (figures.balance > 0 && figures.netReceived > 0) counts.partial += 1;
    if (figures.balance > 0 && invoice.dueDate && new Date(invoice.dueDate) < now) counts.overdue += 1;
  }

  const sum = (rows) => round2(rows.reduce((total, row) => total + row.amount, 0));

  return {
    currency: CURRENCY,
    invoiced: round2(totals.invoiced),
    collected: round2(totals.collected),
    outstanding: round2(totals.outstanding),
    creditedTotal: round2(totals.credited),
    refundedTotal: round2(totals.refunded),
    refundDue: round2(totals.refundDue),
    issuedCount: issued.length,
    draftCount,
    cancelledCount,
    partialCount: counts.partial,
    paidCount: counts.paid,
    creditedCount: counts.credited,
    overdueCount: counts.overdue,
    thisMonth: {
      collected: sum(monthPayments),
      payments: monthPayments.length,
      refunded: sum(monthRefunds),
    },
    recentPayments: recentPayments.map((row) => row.toApiJson()),
  };
}

/** Last N months of invoiced versus received, for the reports screens. */
async function getMonthlySeries(months = 6) {
  const from = startOfMonth();
  from.setMonth(from.getMonth() - (months - 1));

  const [invoiced, collected] = await Promise.all([
    Invoice.aggregate([
      { $match: { status: 'issued', issuedAt: { $gte: from } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$issuedAt' } },
          amount: { $sum: '$amount' },
        },
      },
    ]),
    Payment.aggregate([
      { $match: { receivedAt: { $gte: from } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$receivedAt' } },
          amount: { $sum: '$amount' },
        },
      },
    ]),
  ]);

  const invoicedByMonth = new Map(invoiced.map((row) => [row._id, row.amount]));
  const collectedByMonth = new Map(collected.map((row) => [row._id, row.amount]));

  const series = [];
  for (let index = 0; index < months; index += 1) {
    const date = new Date(from.getFullYear(), from.getMonth() + index, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    series.push({
      month: key,
      label: new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(date),
      invoiced: round2(invoicedByMonth.get(key) ?? 0),
      collected: round2(collectedByMonth.get(key) ?? 0),
    });
  }

  return series;
}

/**
 * Installations that are finished but have no live invoice yet, so the manager can take the money
 * straight away. Vehicles imported from the old records are left out: they were fitted and settled long ago.
 */
/**
 * Vehicles billed without an invoice linked to them: on a multi-vehicle invoice, or on one that only
 * carries the vehicle number. They must not be offered for billing again.
 */
async function billedElsewhereJobIds() {
  const customers = await Invoice.distinct('customer', { status: { $ne: 'cancelled' }, $or: [{ consolidated: true }, { job: null }] });
  if (!customers.length) return [];
  const [jobs, invoices, payments] = await Promise.all([
    Job.find({ customer: { $in: customers }, requestType: 'new_installation', status: 'completed' })
      .select('customer requestType status vehicle completedAt quotedPrice legacy').lean(),
    Invoice.find({ customer: { $in: customers }, status: { $ne: 'cancelled' } }).lean(),
    Payment.find({ customer: { $in: customers } }).select('customer invoice type amount allocations').lean(),
  ]);
  return customers.flatMap((customer) => {
    const own = (list) => list.filter((item) => String(item.customer) === String(customer));
    return installationRows(own(jobs), own(invoices), own(payments)).filter((row) => row.installationInvoiced).map((row) => row.jobId);
  });
}

async function listAwaitingPayment() {
  const jobs = await Job.find({ requestType: 'new_installation', status: 'completed', 'legacy.imported': { $ne: true }, $or: [{ 'transfer.from': { $exists: false } }, { quotedPrice: { $gt: 0 } }] })
    .sort({ completedAt: -1, updatedAt: -1 })
    .limit(400)
    .select('reference customer customerName phone vehicle completedAt quotedPrice packageKey technician')
    .populate('technician', 'name')
    .lean();
  if (!jobs.length) return [];
  const invoiced = new Set((await Invoice.find({ job: { $in: jobs.map((job) => job._id) }, status: { $ne: 'cancelled' } }).select('job').lean()).map((row) => String(row.job)));
  for (const id of await billedElsewhereJobIds()) invoiced.add(id);
  return jobs
    .filter((job) => !invoiced.has(String(job._id)))
    .slice(0, 200)
    .map((job) => ({
      id: String(job._id),
      reference: job.reference,
      customerName: job.customerName ?? '',
      phone: job.phone ?? '',
      registration: job.vehicle?.registration ?? '',
      vehicleLabel: job.vehicle?.label ?? '',
      packageName: job.packageKey ? packageCatalog[job.packageKey]?.name ?? job.packageKey : '',
      quotedPrice: job.quotedPrice ?? null,
      technician: job.technician?.name ?? '',
      completedAt: job.completedAt ?? null,
    }));
}

/** Bills a finished installation and records what the customer paid, in one step. */
async function receiveJobPayment(jobId, input, actor) {
  readProof(input.proof); // refuse a bad screenshot before an invoice is created
  if ((await billedElsewhereJobIds()).includes(String(jobId))) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'This vehicle is already billed. Record the payment from the customer\'s page.');
  }
  const created = await createInvoice({ jobId, amount: input.invoiceAmount, discount: input.discount, notes: input.note }, actor);
  const issued = await issueInvoice(created.id, actor);
  const amount = input.amount === undefined || input.amount === '' || input.amount === null ? issued.amount : input.amount;
  const paid = Number(amount) > 0
    ? await recordPayment(issued.id, { amount, method: input.method, receivedAt: input.receivedAt, transactionRef: input.transactionRef, note: input.note, proof: input.proof }, actor)
    : null;
  return { invoice: paid?.invoice ?? issued, payment: paid?.payment ?? null };
}

export {
  deleteInvoice,
  billedElsewhereJobIds,
  listAwaitingPayment,
  receiveJobPayment,
  listInvoices,
  getInvoiceDetail,
  createInvoice,
  createConsolidatedInvoice,
  issueInvoice,
  recordAmcPayment,
  recordCustomerPayment,
  customerPaymentRows,
  cancelInvoice,
  recordPayment,
  listPayments,
  listInvoicePayments,
  listInvoiceAdjustments,
  issueCreditNote,
  recordRefund,
  getAdjustmentDetail,
  getBillingSummary,
  getMonthlySeries,
  packageCatalog,
  money,
};
