import Job from '../../models/Job.js';
import PaymentProof from '../../models/PaymentProof.js';
import Technician from '../../models/Technician.js';
import TechnicianEarning from '../../models/TechnicianEarning.js';
import TechnicianPayment from '../../models/TechnicianPayment.js';
import { PAYMENT_METHODS } from '../../models/TechnicianPayment.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';

const round = (value) => Math.round(Number(value ?? 0) * 100) / 100;
const nameOf = (actor) => String(actor?.name ?? actor?.email ?? '').trim();

/**
 * The technician payment ledger. Totals are always derived from the earning and
 * payment records; nothing is stored twice, so a balance cannot drift from the
 * transactions behind it.
 */
/** Adds up what payments clear from the ledger (their own amount for older plain payments), per technician. */
export async function settledTotals(match) {
  const rows = await TechnicianPayment.find(match).select('technician amount settles');
  const map = new Map();
  for (const row of rows) {
    const key = String(row.technician);
    const entry = map.get(key) ?? { _id: row.technician, amount: 0, count: 0 };
    entry.amount += row.settles ?? row.amount;
    entry.count += 1;
    map.set(key, entry);
  }
  return [...map.values()];
}

async function totalsFor(technicianIds) {
  const [earnings, payments, pending] = await Promise.all([
    TechnicianEarning.aggregate([
      { $match: { technician: { $in: technicianIds }, reversed: { $ne: true } } },
      { $group: { _id: { technician: '$technician', type: '$type' }, amount: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
    settledTotals({ technician: { $in: technicianIds }, status: { $nin: ['pending', 'cancelled'] } }),
    settledTotals({ technician: { $in: technicianIds }, status: 'pending' }),
  ]);

  const map = new Map(technicianIds.map((id) => [id.toString(), {
    earned: 0, paid: 0, installations: 0, normalCount: 0, redoCount: 0, removalCount: 0,
    normalAmount: 0, redoAmount: 0, removalAmount: 0, payments: 0, reserved: 0,
  }]));

  for (const row of earnings) {
    const key = row._id.technician.toString();
    const entry = map.get(key);
    if (!entry) continue;
    entry.earned += row.amount;
    if (row._id.type === 'removal') {
      entry.removalCount += row.count;
      entry.removalAmount += row.amount;
      continue;
    }
    entry.installations += row.count;
    if (row._id.type === 'redo') {
      entry.redoCount += row.count;
      entry.redoAmount += row.amount;
    } else {
      entry.normalCount += row.count;
      entry.normalAmount += row.amount;
    }
  }

  for (const row of payments) {
    const entry = map.get(row._id.toString());
    if (!entry) continue;
    entry.paid += row.amount;
    entry.payments += row.count;
  }

  for (const row of pending) {
    const entry = map.get(row._id.toString());
    if (entry) entry.reserved = row.amount;
  }

  for (const entry of map.values()) {
    entry.reserved = round(entry.reserved);
    entry.earned = round(entry.earned);
    entry.paid = round(entry.paid);
    entry.balance = round(entry.earned - entry.paid);
  }

  return map;
}

async function listAccounts() {
  const technicians = await Technician.find().sort({ active: -1, name: 1 });
  const totals = await totalsFor(technicians.map((technician) => technician._id));

  return {
    data: technicians.map((technician) => ({
      technician: technician.toApiJson(),
      totals: totals.get(technician._id.toString()),
    })),
    meta: {
      technicians: technicians.length,
      outstanding: round([...totals.values()].reduce((sum, entry) => sum + Math.max(0, entry.balance), 0)),
      paid: round([...totals.values()].reduce((sum, entry) => sum + entry.paid, 0)),
      earned: round([...totals.values()].reduce((sum, entry) => sum + entry.earned, 0)),
    },
  };
}

async function getAccount(id) {
  const technician = await Technician.findById(id);
  if (!technician) throw makeError(errorCodes.NOT_FOUND, 'No technician matches that id.');

  const [earnings, payments, totals] = await Promise.all([
    TechnicianEarning.find({ technician: id }).sort({ earnedAt: -1, createdAt: -1 }).limit(200),
    TechnicianPayment.find({ technician: id }).sort({ paidAt: -1, createdAt: -1 }).limit(200),
    totalsFor([technician._id]),
  ]);

  const proofs = await PaymentProof.find({ payment: { $in: payments.map((p) => p._id) } }).select('-dataUrl').sort({ createdAt: 1 });
  const byPayment = new Map();
  for (const proof of proofs) {
    const key = String(proof.payment);
    byPayment.set(key, [...(byPayment.get(key) ?? []), proof.toApiJson()]);
  }

  return {
    technician: technician.toApiJson(),
    totals: totals.get(technician._id.toString()),
    earnings: earnings.map((row) => row.toApiJson()),
    payments: payments.map((row) => ({ ...row.toApiJson(), proofs: byPayment.get(row._id.toString()) ?? [] })),
    eligible: await eligibleInstallations(technician._id),
    methods: PAYMENT_METHODS,
    additionCategories: ADDITION_CATEGORIES,
    deductionCategories: DEDUCTION_CATEGORIES,
  };
}

async function recordPayment(id, input, actor) {
  const technician = await Technician.findById(id);
  if (!technician) throw makeError(errorCodes.NOT_FOUND, 'No technician matches that id.');

  const amount = round(input?.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the amount paid as a number greater than zero.');
  }

  const totals = (await totalsFor([technician._id])).get(technician._id.toString());
  const balance = round(totals.earned - totals.paid - totals.reserved);
  if (amount > balance) {
    throw makeError(
      errorCodes.VALIDATION_ERROR,
      `This payment is more than the outstanding balance of PKR ${balance.toLocaleString()}. Record the amount actually owed.`,
    );
  }

  const paidAt = input?.paidAt ? new Date(input.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime())) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid payment date.');
  if (paidAt.getTime() > Date.now() + 5 * 60 * 1000) throw makeError(errorCodes.VALIDATION_ERROR, 'The payment date cannot be in the future.');

  const method = PAYMENT_METHODS.includes(input?.method) ? input.method : 'cash';

  const proofs = await stagedProofs(technician._id, input?.proofIds);
  requireProof({ status: 'paid', method, count: proofs.length });

  const payment = await TechnicianPayment.create({
    technician: technician._id,
    kind: 'account',
    status: 'paid',
    settles: amount,
    amount,
    paidAt,
    method,
    referenceNumber: String(input?.referenceNumber ?? '').trim().slice(0, 80),
    remarks: String(input?.remarks ?? '').trim().slice(0, 500),
    recordedBy: actor.id,
    recordedByName: nameOf(actor),
  });

  await attachProofs(payment._id, proofs);
  return { payment: payment.toApiJson(), account: await getAccount(id) };
}

/** A reversed earning stays on record with its reason; it is never deleted. */
async function reverseEarning(earningId, input, actor) {
  const earning = await TechnicianEarning.findById(earningId);
  if (!earning) throw makeError(errorCodes.NOT_FOUND, 'No earning matches that id.');
  if (earning.reversed) throw makeError(errorCodes.CONFLICT, 'That earning is already reversed.', 409);

  const note = String(input?.note ?? '').trim().slice(0, 500);
  if (!note) throw makeError(errorCodes.VALIDATION_ERROR, 'Record why this earning is being reversed.');

  earning.reversed = true;
  earning.reversedAt = new Date();
  earning.reversalNote = `${note}${actor?.name ? ` (${nameOf(actor)})` : ''}`;
  await earning.save();

  return { earning: earning.toApiJson(), account: await getAccount(earning.technician) };
}


/* ------------------------------------------------------------------ Bulk and individual installation payments */

export const ADDITION_CATEGORIES = ['Fuel Expenses', 'Transportation Expenses', 'Parking Charges', 'Additional Equipment Expenses', 'Other Approved Expense'];
export const DEDUCTION_CATEGORIES = ['Advance Recovery', 'Penalty', 'Damaged or Lost Equipment', 'Equipment Cost Recovery', 'Other Deduction'];
const PROOF_MAX_CHARS = 950000;
const PROOF_MAX_PER_PAYMENT = 10;

const money = (value) => round(Number(value));

/** Installations a payment can still be made for: approved, not reversed, not already in another payment. */
async function eligibleInstallations(technicianId) {
  const earnings = await TechnicianEarning.find({ technician: technicianId, type: 'normal', reversed: { $ne: true }, settledBy: null }).sort({ earnedAt: 1, createdAt: 1 });
  const jobs = new Map((await Job.find({ _id: { $in: earnings.map((e) => e.job) } }).select('vehicle completedAt')).map((j) => [String(j._id), j]));
  return earnings.map((e) => {
    const job = jobs.get(String(e.job));
    return {
      earningId: e._id.toString(), jobId: String(e.job), reference: e.reference, registration: e.vehicleRegistration || job?.vehicle?.registration || '',
      station: job?.vehicle?.station ?? '', earnedAmount: e.amount, earnedAt: e.earnedAt?.toISOString?.() ?? null,
    };
  });
}

/** Validates rate slabs: positions are 1-based within the selected installations; the last slab may be open-ended. */
export function cleanSlabs(raw) {
  const slabs = (Array.isArray(raw) ? raw : []).map((s) => ({
    from: Number(s?.from),
    to: s?.to === null || s?.to === undefined || s?.to === '' ? null : Number(s.to),
    rate: money(s?.rate),
    remarks: String(s?.remarks ?? '').trim().slice(0, 200),
  }));
  slabs.sort((a, b) => a.from - b.from);
  slabs.forEach((slab, i) => {
    if (!Number.isInteger(slab.from) || slab.from < 1) throw makeError(errorCodes.VALIDATION_ERROR, 'A rate slab must start at vehicle 1 or higher.');
    if (slab.to !== null && (!Number.isInteger(slab.to) || slab.to < slab.from)) throw makeError(errorCodes.VALIDATION_ERROR, `Slab ${i + 1} ends before it starts.`);
    if (!Number.isFinite(slab.rate) || slab.rate < 0) throw makeError(errorCodes.VALIDATION_ERROR, `Enter a rate for slab ${i + 1}.`);
    const prev = slabs[i - 1];
    if (prev && (prev.to === null || slab.from <= prev.to)) throw makeError(errorCodes.VALIDATION_ERROR, 'Rate slabs cannot overlap.');
  });
  return slabs;
}

/**
 * The installation part of a payment. Each selected installation takes, in this order: its own override, the slab its position
 * falls in, or (when no slabs are given) the rate it was approved at. Every slab is calculated on its own.
 */
export function calcInstallation(earnings, slabs, overrides = new Map()) {
  const lines = earnings.map((earning, index) => {
    const position = index + 1;
    const override = overrides.get(String(earning._id ?? earning.id));
    let rate;
    let overridden = false;
    if (override !== undefined && override !== null && override !== '') {
      rate = money(override);
      if (!Number.isFinite(rate) || rate < 0) throw makeError(errorCodes.VALIDATION_ERROR, `The rate for vehicle ${position} must be zero or more.`);
      overridden = true;
    } else if (slabs.length) {
      const slab = slabs.find((s) => position >= s.from && (s.to === null || position <= s.to));
      if (!slab) throw makeError(errorCodes.VALIDATION_ERROR, `Vehicle ${position} is not covered by any rate slab.`);
      rate = slab.rate;
    } else {
      rate = earning.amount;
    }
    return { earning: earning._id, job: earning.job, position, earnedAmount: earning.amount, rate, overridden };
  });
  const summary = slabs.map((slab) => {
    const used = lines.filter((l) => !l.overridden && l.position >= slab.from && (slab.to === null || l.position <= slab.to));
    return { from: slab.from, to: slab.to, rate: slab.rate, remarks: slab.remarks, quantity: used.length, subtotal: round(used.reduce((sum, l) => sum + l.rate, 0)) };
  });
  const overridden = lines.filter((l) => l.overridden);
  return {
    lines,
    summary,
    overrides: { quantity: overridden.length, subtotal: round(overridden.reduce((sum, l) => sum + l.rate, 0)) },
    installationTotal: round(lines.reduce((sum, l) => sum + l.rate, 0)),
    settles: round(lines.reduce((sum, l) => sum + l.earnedAmount, 0)),
  };
}

function cleanAdjustments(raw, categories, label, actor, { withRemarks = false } = {}) {
  const now = new Date();
  return (Array.isArray(raw) ? raw : []).filter((row) => row && (row.amount !== '' && row.amount !== undefined)).map((row, i) => {
    const amount = money(row.amount);
    const category = String(row.category ?? '').trim();
    const reason = String(row.reason ?? '').trim();
    if (!categories.includes(category)) throw makeError(errorCodes.VALIDATION_ERROR, `Choose a category for ${label} ${i + 1}.`);
    if (!Number.isFinite(amount) || amount <= 0) throw makeError(errorCodes.VALIDATION_ERROR, `Enter an amount greater than zero for ${label} ${i + 1}.`);
    if (reason.length < 3) throw makeError(errorCodes.VALIDATION_ERROR, `Explain ${label} ${i + 1}: a reason is required.`);
    return { category, amount, reason: reason.slice(0, 300), ...(withRemarks ? { remarks: String(row.remarks ?? '').trim().slice(0, 300) } : {}), addedByName: nameOf(actor), addedAt: now };
  });
}

async function loadSelection(technician, input) {
  const picked = (Array.isArray(input?.jobs) ? input.jobs : []).map((j) => (typeof j === 'string' ? { earningId: j } : j));
  if (!picked.length) throw makeError(errorCodes.VALIDATION_ERROR, 'Select at least one completed, unpaid installation.');
  const ids = picked.map((p) => String(p.earningId ?? ''));
  if (new Set(ids).size !== ids.length) throw makeError(errorCodes.VALIDATION_ERROR, 'An installation was selected twice.');
  if (ids.some((id) => !/^[a-f0-9]{24}$/i.test(id))) throw makeError(errorCodes.VALIDATION_ERROR, 'One of the selected installations is not valid.');
  const found = await TechnicianEarning.find({ _id: { $in: ids }, technician: technician._id, type: 'normal', reversed: { $ne: true }, settledBy: null });
  if (found.length !== ids.length) throw makeError(errorCodes.CONFLICT, 'Some selected installations are not eligible: they are already paid, reversed, or belong to another technician.', 409);
  const byId = new Map(found.map((e) => [String(e._id), e]));
  const overrides = new Map(picked.filter((p) => p.rate !== undefined && p.rate !== null && p.rate !== '').map((p) => [String(p.earningId), p.rate]));
  return { earnings: ids.map((id) => byId.get(id)), overrides };
}

async function buildBreakdown(technician, input, actor) {
  const { earnings, overrides } = await loadSelection(technician, input);
  const slabs = cleanSlabs(input?.slabs);
  const calc = calcInstallation(earnings, slabs, overrides);
  const additions = cleanAdjustments(input?.additions, ADDITION_CATEGORIES, 'additional charge', actor);
  const deductions = cleanAdjustments(input?.deductions, DEDUCTION_CATEGORIES, 'deduction', actor, { withRemarks: true });
  const additionsTotal = round(additions.reduce((s, r) => s + r.amount, 0));
  const deductionsTotal = round(deductions.reduce((s, r) => s + r.amount, 0));
  const net = round(calc.installationTotal + additionsTotal - deductionsTotal);
  if (net < 1) throw makeError(errorCodes.VALIDATION_ERROR, 'The deductions are larger than the amount payable. The net payment must be above zero.');
  const jobs = new Map((await Job.find({ _id: { $in: earnings.map((e) => e.job) } }).select('vehicle')).map((j) => [String(j._id), j]));
  const lines = calc.lines.map((line, i) => ({ ...line, registration: earnings[i].vehicleRegistration || jobs.get(String(earnings[i].job))?.vehicle?.registration || '', station: jobs.get(String(earnings[i].job))?.vehicle?.station ?? '' }));
  return { ...calc, lines, slabs, additions, deductions, additionsTotal, deductionsTotal, net, vehicles: lines.length };
}

const plain = (b) => ({
  vehicles: b.vehicles, installationTotal: b.installationTotal, settles: b.settles, slabSummary: b.summary, overrides: b.overrides,
  lines: b.lines.map((l) => ({ earning: String(l.earning), job: String(l.job), registration: l.registration, station: l.station, position: l.position, earnedAmount: l.earnedAmount, rate: l.rate, overridden: l.overridden })),
  additions: b.additions, deductions: b.deductions, additionsTotal: b.additionsTotal, deductionsTotal: b.deductionsTotal, net: b.net,
});

/** Shows the full breakdown before anything is saved; the same calculation records the payment. */
async function previewPayment(id, input, actor) {
  const technician = await Technician.findById(id);
  if (!technician) throw makeError(errorCodes.NOT_FOUND, 'No technician matches that id.');
  return plain(await buildBreakdown(technician, input, actor));
}

function requireProof({ status, method, count }) {
  if (status === 'paid' && method !== 'cash' && count < 1) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Upload at least one payment screenshot before marking a non-cash payment as paid.');
  }
}

async function stagedProofs(technicianId, ids) {
  const list = (Array.isArray(ids) ? ids : []).map(String).filter((x) => /^[a-f0-9]{24}$/i.test(x));
  if (!list.length) return [];
  const rows = await PaymentProof.find({ _id: { $in: list }, technician: technicianId, payment: null }).select('_id');
  if (rows.length !== new Set(list).size) throw makeError(errorCodes.VALIDATION_ERROR, 'One of the uploaded screenshots is no longer available. Upload it again.');
  return rows.map((r) => r._id);
}

async function attachProofs(paymentId, proofIds) {
  if (proofIds.length) await PaymentProof.updateMany({ _id: { $in: proofIds }, payment: null }, { $set: { payment: paymentId } });
}

async function releaseEarnings(paymentId) {
  await TechnicianEarning.updateMany({ settledBy: paymentId }, { $set: { settledBy: null } });
}

/** One installation (individual) or several (bulk), with slabs, extra charges and deductions. */
async function createInstallationPayment(id, input, actor) {
  const technician = await Technician.findById(id);
  if (!technician) throw makeError(errorCodes.NOT_FOUND, 'No technician matches that id.');

  const requestId = String(input?.requestId ?? '').trim().slice(0, 80) || undefined;
  if (requestId) {
    const again = await TechnicianPayment.findOne({ requestId });
    if (again) return { payment: again.toApiJson(), account: await getAccount(id), repeated: true };
  }

  const status = input?.status === 'pending' ? 'pending' : 'paid';
  const method = PAYMENT_METHODS.includes(input?.method) ? input.method : 'cash';
  const paidAt = input?.paidAt ? new Date(input.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime())) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid payment date.');
  if (paidAt.getTime() > Date.now() + 5 * 60 * 1000) throw makeError(errorCodes.VALIDATION_ERROR, 'The payment date cannot be in the future.');

  const breakdown = await buildBreakdown(technician, input, actor);
  const proofs = await stagedProofs(technician._id, input?.proofIds);
  requireProof({ status, method, count: proofs.length });

  const payment = new TechnicianPayment({
    technician: technician._id,
    kind: breakdown.lines.length === 1 ? 'individual' : 'bulk',
    status,
    settles: breakdown.settles,
    amount: breakdown.net,
    paidAt,
    method,
    referenceNumber: String(input?.referenceNumber ?? '').trim().slice(0, 80),
    remarks: String(input?.remarks ?? '').trim().slice(0, 500),
    requestId,
    lines: breakdown.lines,
    slabs: breakdown.slabs,
    installationTotal: breakdown.installationTotal,
    additions: breakdown.additions,
    deductions: breakdown.deductions,
    additionsTotal: breakdown.additionsTotal,
    deductionsTotal: breakdown.deductionsTotal,
    recordedBy: actor.id,
    recordedByName: nameOf(actor),
  });

  /* Claim the installations first: an installation already in another payment cannot be claimed twice. */
  const ids = breakdown.lines.map((l) => l.earning);
  const claim = await TechnicianEarning.updateMany({ _id: { $in: ids }, technician: technician._id, type: 'normal', reversed: { $ne: true }, settledBy: null }, { $set: { settledBy: payment._id } });
  if (claim.modifiedCount !== ids.length) {
    await releaseEarnings(payment._id);
    throw makeError(errorCodes.CONFLICT, 'An installation in this payment was just paid elsewhere. Reload and try again.', 409);
  }
  try {
    await payment.save();
    await attachProofs(payment._id, proofs);
  } catch (error) {
    await releaseEarnings(payment._id);
    throw error;
  }
  return { payment: payment.toApiJson(), account: await getAccount(id) };
}

/** Turns a pending payment into a paid one; non-cash payments need a screenshot. */
async function markPaymentPaid(paymentId, input, actor) {
  const payment = await TechnicianPayment.findById(paymentId);
  if (!payment) throw makeError(errorCodes.NOT_FOUND, 'No payment matches that id.');
  if (payment.status !== 'pending') throw makeError(errorCodes.CONFLICT, 'Only a pending payment can be marked as paid.', 409);
  const method = PAYMENT_METHODS.includes(input?.method) ? input.method : payment.method;
  const staged = await stagedProofs(payment.technician, input?.proofIds);
  const existing = await PaymentProof.countDocuments({ payment: payment._id });
  requireProof({ status: 'paid', method, count: existing + staged.length });
  const done = await TechnicianPayment.findOneAndUpdate(
    { _id: payment._id, status: 'pending' },
    { $set: { status: 'paid', method, paidAt: input?.paidAt ? new Date(input.paidAt) : new Date(), referenceNumber: String(input?.referenceNumber ?? payment.referenceNumber ?? '').trim().slice(0, 80) } },
    { new: true },
  );
  if (!done) throw makeError(errorCodes.CONFLICT, 'That payment was just updated by someone else.', 409);
  await attachProofs(payment._id, staged);
  return { payment: done.toApiJson(), account: await getAccount(payment.technician) };
}

/** A pending payment can be withdrawn; its installations become payable again. The record stays. */
async function cancelPendingPayment(paymentId, actor) {
  const done = await TechnicianPayment.findOneAndUpdate(
    { _id: paymentId, status: 'pending' },
    { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledByName: nameOf(actor) } },
    { new: true },
  );
  if (!done) throw makeError(errorCodes.CONFLICT, 'Only a pending payment can be cancelled.', 409);
  await releaseEarnings(done._id);
  return { payment: done.toApiJson(), account: await getAccount(done.technician) };
}

/* ------------------------------------------------------------------ Payment proof screenshots */

function inspectImage(dataUrl) {
  const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
  if (!match) throw makeError(errorCodes.VALIDATION_ERROR, 'Only JPG, JPEG or PNG screenshots can be uploaded.');
  if (String(dataUrl).length > PROOF_MAX_CHARS) throw makeError(errorCodes.VALIDATION_ERROR, 'That screenshot is too large. Use an image under about 700 KB.');
  const bytes = Buffer.from(match[2], 'base64');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if ((match[1] === 'image/jpeg' && !jpeg) || (match[1] === 'image/png' && !png)) throw makeError(errorCodes.VALIDATION_ERROR, 'That file is not a real JPG or PNG image.');
  return { mimeType: match[1], size: bytes.length };
}

/** Stores a screenshot, either staged for a payment about to be recorded or added to an existing payment. */
async function uploadProof(technicianId, input, actor) {
  const technician = await Technician.findById(technicianId);
  if (!technician) throw makeError(errorCodes.NOT_FOUND, 'No technician matches that id.');
  const { mimeType, size } = inspectImage(input?.dataUrl);
  let paymentId = null;
  if (input?.paymentId) {
    const payment = await TechnicianPayment.findOne({ _id: input.paymentId, technician: technician._id });
    if (!payment || payment.status === 'cancelled') throw makeError(errorCodes.NOT_FOUND, 'No such payment for this technician.');
    if ((await PaymentProof.countDocuments({ payment: payment._id })) >= PROOF_MAX_PER_PAYMENT) throw makeError(errorCodes.VALIDATION_ERROR, `A payment can have at most ${PROOF_MAX_PER_PAYMENT} screenshots.`);
    paymentId = payment._id;
  }
  const proof = await PaymentProof.create({
    payment: paymentId, technician: technician._id, name: String(input?.name ?? 'screenshot').slice(0, 160),
    mimeType, size, dataUrl: input.dataUrl, uploadedBy: actor.id, uploadedByName: nameOf(actor),
  });
  return proof.toApiJson();
}

async function readProof(id) {
  if (!/^[a-f0-9]{24}$/i.test(String(id))) throw makeError(errorCodes.NOT_FOUND, 'No screenshot matches that id.');
  const proof = await PaymentProof.findById(id);
  if (!proof) throw makeError(errorCodes.NOT_FOUND, 'No screenshot matches that id.');
  const [, base64] = proof.dataUrl.split(',');
  return { mimeType: proof.mimeType, bytes: Buffer.from(base64, 'base64') };
}

export { listAccounts, getAccount, recordPayment, reverseEarning, previewPayment, createInstallationPayment, markPaymentPaid, cancelPendingPayment, uploadProof, readProof, eligibleInstallations };
