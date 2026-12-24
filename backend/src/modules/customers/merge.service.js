import mongoose from 'mongoose';

import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import Activity from '../../models/Activity.js';
import Customer, { phoneKeysOf } from '../../models/Customer.js';

/** Every record that points at a customer. `name` marks the ones that also keep a copy of the customer's name. */
const LINKED = [
  ['Job', 'customer', true], ['Invoice', 'customer', true], ['Payment', 'customer', true], ['Quotation', 'customer', true],
  ['Certificate', 'customer'], ['CallLog', 'customer'], ['Approval', 'customer'], ['Complaint', 'customer'],
  ['DeviceRemoval', 'customer'], ['MessageDelivery', 'customer'], ['DirectMessage', 'customer'], ['RefundRequest', 'customer'],
  ['InvoiceAdjustment', 'customer'], ['TimelineEvent', 'customer'], ['MicrophoneNumber', 'customer'], ['Activity', 'recordId'],
];

const blank = (value) => value === undefined || value === null || String(value).trim() === '';

/**
 * Moves everything that belongs to `fromId` (vehicles, jobs, invoices, payments, calls, certificates, history) onto `intoId`,
 * then removes the emptied duplicate. The customer being kept keeps its own details; blanks are filled from the duplicate,
 * and the duplicate's phone number is added to the kept record so calls and messages to either number still match.
 */
export async function mergeCustomers(fromId, intoId, actor) {
  if (String(fromId) === String(intoId)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose a different customer to merge into.');
  const [from, into] = await Promise.all([Customer.findById(fromId), Customer.findById(intoId)]);
  if (!from || !into) throw makeError(errorCodes.NOT_FOUND, 'One of the customers could not be found.');

  const moved = {};
  for (const [modelName, field, keepsName] of LINKED) {
    const Model = mongoose.models[modelName] ?? (await import(`../../models/${modelName}.js`)).default;
    const set = { [field]: into._id };
    if (keepsName) set.customerName = into.name;
    const result = await Model.updateMany({ [field]: from._id }, { $set: set });
    if (result.modifiedCount) moved[modelName] = result.modifiedCount;
  }
  // Number assignment history on microphone numbers keeps a nested customer reference too.
  const Mic = mongoose.models.MicrophoneNumber;
  if (Mic) {
    for (const number of await Mic.find({ 'history.customer': from._id })) {
      for (const entry of number.history) if (String(entry.customer) === String(from._id)) { entry.customer = into._id; entry.customerName = into.name; }
      await number.save();
    }
  }

  // Fill blanks on the kept record from the duplicate, and keep both phone numbers.
  for (const field of ['email', 'company', 'address', 'category']) {
    if (blank(into[field]) && !blank(from[field])) into[field] = from[field];
  }
  if (!into.owner && from.owner) into.owner = from.owner;
  if (!into.packageKey && from.packageKey) { into.packageKey = from.packageKey; into.packagePrice = from.packagePrice; into.packageFeatures = from.packageFeatures; }
  if (!into.briefingCompleted && from.briefingCompleted) { into.briefingCompleted = true; into.briefing = from.briefing; }
  const known = new Set(into.phoneKeys ?? phoneKeysOf(into.phone));
  if (phoneKeysOf(from.phone).some((key) => !known.has(key))) into.phone = [into.phone, from.phone].filter((p) => !blank(p)).join(' / ');
  into.notes = [into.notes, `Merged with ${from.name}${from.phone ? ` (${from.phone})` : ''}.`].filter((n) => !blank(n)).join('\n');
  await into.save();

  await Customer.deleteOne({ _id: from._id });
  await Activity.create({ actor: actor?.id, type: 'customer.updated', label: `Merged customers: ${from.name} → ${into.name}`, description: `Everything moved to ${into.name}.`, recordId: into._id }).catch(() => {});
  return { merged: true, intoId: String(into._id), moved };
}

/** What a customer has on record, so the person merging can see what will move before confirming. */
export async function customerCounts(id) {
  const customer = await Customer.findById(id);
  if (!customer) throw makeError(errorCodes.NOT_FOUND, 'No customer matches that id.');
  const count = async (name, field = 'customer') => {
    const Model = mongoose.models[name] ?? (await import(`../../models/${name}.js`)).default;
    return Model.countDocuments({ [field]: customer._id });
  };
  const jobs = await count('Job');
  return {
    id: customer._id.toString(),
    name: customer.name,
    phone: customer.phone ?? '',
    vehicles: jobs,
    invoices: await count('Invoice'),
    payments: await count('Payment'),
    calls: await count('CallLog'),
  };
}

export async function mergePreview(fromId, intoId) {
  return { from: await customerCounts(fromId), into: await customerCounts(intoId) };
}
