/**
 * Customer privacy for technicians. While a job is open the technician sees what the work needs. Once it is
 * completed (or cancelled) only the vehicle, the place, the status and other non-personal facts remain.
 * This is applied on the server to everything the technician portal sends, so a direct API call gets the same answer.
 */
export const CLOSED_STATUSES = ['completed', 'cancelled'];
const REMOVED_NOTE = '';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);

/** An object that describes a piece of finished work: a job, a removal record, an earning line. */
function isFinishedRecord(obj) {
  if (!('customerName' in obj) && !('phone' in obj) && !('customer' in obj) && !('sentTo' in obj)) return false;
  if (CLOSED_STATUSES.includes(obj.status) || obj.status === 'removed') return true;
  if ('earnedAt' in obj || 'removedAt' in obj) return true;
  return false;
}

/** Removes personal customer details from one finished record. */
export function scrubRecord(obj) {
  const out = { ...obj, privacyRestricted: true };
  for (const key of ['customerName', 'phone', 'loginId', 'secondaryPhone', 'whatsapp', 'email', 'contactName']) if (key in out) out[key] = '';
  if ('customer' in out) out.customer = null;
  if ('notes' in out) out.notes = '';
  if ('note' in out) out.note = REMOVED_NOTE;
  if ('soldBy' in out) out.soldBy = null;
  if ('createdBy' in out) out.createdBy = undefined;
  if (isObject(out.agent)) out.agent = { source: out.agent.source ?? 'direct' };
  if (isObject(out.microphone)) out.microphone = { ...out.microphone, sentTo: '' };
  if (Array.isArray(out.history)) out.history = out.history.map((entry) => ({ ...entry, note: '' }));
  return out;
}

/** Walks a response body and scrubs every finished record in it. */
export function scrubForTechnician(value) {
  if (Array.isArray(value)) return value.map(scrubForTechnician);
  if (!isObject(value)) return value;
  const base = isFinishedRecord(value) ? scrubRecord(value) : value;
  const out = {};
  for (const [key, inner] of Object.entries(base)) out[key] = scrubForTechnician(inner);
  return out;
}

/** Express middleware: every JSON body leaving the technician portal passes through the filter. */
export function technicianPrivacy(req, res, next) {
  const original = res.json.bind(res);
  res.json = (body) => original(scrubForTechnician(body));
  next();
}
