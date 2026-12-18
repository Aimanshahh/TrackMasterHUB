import CallLog, { CALL_STATUSES } from '../../models/CallLog.js';
import Customer from '../../models/Customer.js';
import { phoneKey, phoneRegexFor } from '../../utils/phone.js';
import { parseCallPayload } from './payload.js';

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function findCustomerId(key) {
  const regex = phoneRegexFor(key);
  if (!regex) return null;
  // The number can be the customer's main phone, one of their stored phone keys, or the secondary contact from the security briefing.
  const matches = await Customer.find({ $or: [{ phoneKeys: key }, { phone: regex }, { 'briefing.secondaryPhone': regex }] }).select('_id').limit(2);
  // Two customers sharing a number is ambiguous: leave the call unmatched rather than guess.
  return matches.length === 1 ? matches[0]._id : null;
}

/** Calls that arrived before their customer existed (e.g. before an import) get linked now. */
export async function relinkCalls() {
  const rows = await CallLog.find({ customer: null, phoneKey: { $ne: '' } }).select('phoneKey').limit(20000);
  const cache = new Map();
  let linked = 0;
  for (const row of rows) {
    if (!cache.has(row.phoneKey)) cache.set(row.phoneKey, await findCustomerId(row.phoneKey));
    const id = cache.get(row.phoneKey);
    if (id) { await CallLog.updateOne({ _id: row._id }, { $set: { customer: id } }); linked += 1; }
  }
  return linked;
}

/** Store one delivery. Repeats of the same call id are ignored, so the provider can safely retry. */
export async function recordCall(body) {
  const mapped = parseCallPayload(body);
  if (!mapped) return { stored: false, reason: 'no call id or number in payload' };

  const key = phoneKey(mapped.calledNumber);
  const existing = await CallLog.findOne({ callId: mapped.callId }).select('_id');
  if (existing) return { stored: false, duplicate: true };

  try {
    await CallLog.create({ ...mapped, phoneKey: key, customer: await findCustomerId(key), raw: body });
  } catch (error) {
    if (error?.code === 11000) return { stored: false, duplicate: true };
    throw error;
  }
  return { stored: true };
}

export async function listCalls({ status, q, customer, page = 1, limit = 50 } = {}) {
  const filter = {};
  if (CALL_STATUSES.includes(status)) filter.status = status;
  if (customer) filter.customer = customer;

  const term = String(q ?? '').trim();
  if (term) {
    const digits = term.replace(/\D/g, '');
    const regex = new RegExp(escapeRegex(term), 'i');
    filter.$or = [{ alertId: regex }, { alertType: regex }, { callId: regex }];
    if (digits.length >= 4) filter.$or.push({ calledNumber: new RegExp(escapeRegex(digits)) });
  }

  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));

  const [rows, total, answered] = await Promise.all([
    CallLog.find(filter).sort({ calledAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).populate('customer', 'name'),
    CallLog.countDocuments(filter),
    CallLog.countDocuments({ ...filter, status: 'answered' }),
  ]);

  return {
    data: rows.map((row) => row.toApiJson()),
    meta: { total, answered, page: safePage, limit: safeLimit, pages: Math.ceil(total / safeLimit) },
  };
}

/**
 * Every call made to this customer: calls already linked to them, plus any call to one of their numbers (main phone,
 * stored numbers, the briefing's secondary contact) that has not been linked yet.
 */
export async function listCallsForCustomer(customerId) {
  const customer = await Customer.findById(customerId).select('phone phoneKeys briefing.secondaryPhone').lean();
  const keys = new Set([...(customer?.phoneKeys ?? []), phoneKey(customer?.phone), phoneKey(customer?.briefing?.secondaryPhone)].filter(Boolean));
  const rows = await CallLog.find({ $or: [{ customer: customerId }, ...(keys.size ? [{ customer: null, phoneKey: { $in: [...keys] } }] : [])] })
    .sort({ calledAt: -1 }).limit(300);
  return rows.map((row) => row.toApiJson());
}
