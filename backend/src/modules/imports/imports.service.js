import crypto from 'node:crypto';

import Activity from '../../models/Activity.js';
import User from '../../models/User.js';
import Customer, { CUSTOMER_CATEGORIES } from '../../models/Customer.js';
import Counter from '../../models/Counter.js';
import ImportBatch from '../../models/ImportBatch.js';
import Invoice from '../../models/Invoice.js';
import Job from '../../models/Job.js';
import TimelineEvent from '../../models/TimelineEvent.js';
import { coreVrn } from '../../utils/vrn.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { phoneKey } from '../../utils/phone.js';
import { suggestMapping } from './automap.js';
import { FIELD_KEYS, IMPORT_FIELDS } from './fields.js';
import { normalizeRow, plateKey } from './normalize.js';
import { relinkCalls } from '../calls/calls.service.js';
import { MASTER_KIND } from './master.js';
import { parseUpload } from './parse.js';

const bad = (message) => makeError(errorCodes.VALIDATION_ERROR, message);
const STALE_IMPORT_MS = 2 * 60 * 1000;

const isMaster = (batch) => batch.kind === MASTER_KIND;

const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');

export const importFields = () => IMPORT_FIELDS.map(({ key, label, group, required }) => ({ key, label, group, required }));

/** "  Ali   KHAN " and "ali khan" are the same person. */
export const salespersonKey = (name) => String(name ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Match a name from the sheet to a salesperson account: the admin's correction
 * first, then an exact name, then a first name that only one salesperson has.
 */
export function resolveSalesperson(sheetName, salespeople, map = {}) {
  const key = salespersonKey(sheetName);
  if (!key) return { status: 'missing', sheetName: '', userId: null, userName: '' };
  if (Object.hasOwn(map, key)) {
    const chosen = map[key] ? salespeople.find((user) => user.id === map[key]) : null;
    return chosen
      ? { status: 'corrected', sheetName, userId: chosen.id, userName: chosen.name }
      : { status: 'unassigned', sheetName, userId: null, userName: '' };
  }
  const exact = salespeople.filter((user) => salespersonKey(user.name) === key);
  if (exact.length === 1) return { status: 'matched', sheetName, userId: exact[0].id, userName: exact[0].name };
  const partial = salespeople.filter((user) => salespersonKey(user.name).split(' ')[0] === key.split(' ')[0] && (key.split(' ').length === 1 || salespersonKey(user.name).startsWith(key)));
  if (exact.length === 0 && partial.length === 1) return { status: 'matched', sheetName, userId: partial[0].id, userName: partial[0].name };
  return { status: 'unmatched', sheetName, userId: null, userName: '' };
}

function cleanMapping(input, headers) {
  const mapping = {};
  const used = new Set();
  for (const key of FIELD_KEYS) {
    const header = input?.[key];
    if (!header) continue;
    if (!headers.includes(header)) throw bad(`The column "${header}" is not in the file.`);
    if (used.has(header)) throw bad(`The column "${header}" is used for two different fields.`);
    used.add(header);
    mapping[key] = header;
  }
  if (!mapping.name) throw bad('Choose which column holds the customer name.');
  if (!mapping.phone) throw bad('Choose which column holds the phone number.');
  return mapping;
}

function cleanOptions(input, headers, mapping) {
  const mappedHeaders = new Set(Object.values(mapping ?? {}).filter(Boolean));
  const availableExtras = headers.filter((header) => !mappedHeaders.has(header) && !header.startsWith('__'));
  const requestedExtras = input?.extraHeaders;
  const extraHeaders = requestedExtras === undefined
    ? availableExtras
    : [...new Set(requestedExtras)].filter((header) => availableExtras.includes(header));

  /* The admin's corrections to the salesperson names found in the file: sheet name -> account id ('' leaves the customer unassigned). */
  const salespersonMap = {};
  for (const [name, userId] of Object.entries(input?.salespersonMap ?? {})) {
    const key = salespersonKey(name);
    if (key) salespersonMap[key] = String(userId ?? '');
  }

  return {
    onExisting: input?.onExisting === 'skip' ? 'skip' : 'attach',
    extraHeaders,
    salespersonMap,
  };
}

/* ------------------------------------------------------------------ upload */

export async function createBatchFromUpload(buffer, fileName, actor) {
  const parsed = await parseUpload(buffer, fileName);
  const fileHash = sha(buffer);
  const earlier = await ImportBatch.findOne({ fileHash, status: 'completed' }).select('_id createdAt fileName');

  const batch = await ImportBatch.create({
    fileName: String(fileName || 'upload').slice(0, 200),
    fileType: parsed.type,
    fileHash,
    kind: parsed.kind ?? '',
    activity: parsed.activity ?? [],
    headers: parsed.headers,
    rows: parsed.rows,
    rowCount: parsed.rows.length,
    mapping: suggestMapping(parsed.headers),
    createdBy: actor.id,
  });

  return {
    batch: batch.toApiJson({ withHeaders: true }),
    sample: parsed.rows.slice(0, 5).map((row) => row.cells),
    alreadyImported: earlier ? { id: earlier._id.toString(), at: earlier.createdAt.toISOString(), fileName: earlier.fileName } : null,
    fields: importFields(),
  };
}


const identityOf = (values, n) => (values.legacyId
  ? `L:${values.legacyId}`
  : values.phoneKey
    ? `P:${values.phoneKey}`
    : values.name
      ? `N:${values.name.toLowerCase().replace(/\s+/g, ' ')}`
      : `R:${n}`);

/** History lines the master workbook cleaning prepared for a row, plus a "needs review" line when the sheet flagged it. */
function masterLines(values) {
  const lines = [...(values.history ?? [])];
  if (values.review) lines.push({ kind: 'note', action: 'Needs review', detail: values.review, date: null });
  return lines;
}

function eventDoc(base, line, batchId) {
  const date = line.date ? new Date(`${line.date}T00:00:00Z`) : null;
  return {
    ...base,
    kind: line.kind,
    action: String(line.action ?? '').slice(0, 200),
    detail: String(line.detail ?? '').slice(0, 400),
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    isHistoricalData: true,
    batch: batchId,
  };
}

/* -------------------------------------------------------------------- plan */

/**
 * Decide, for every row, what would happen. Reads the database but writes nothing.
 * The same function runs for the preview and again right before the real import,
 * so what is imported is always checked against the data as it is at that moment.
 */
async function buildPlan(batch) {
  const { headers, mapping } = batch;
  const options = batch.options ?? {};
  const batchId = batch._id.toString();

  const salespeople = (await User.find({ role: 'salesperson', active: true }).select('name').lean()).map((user) => ({ id: user._id.toString(), name: user.name }));
  const salespersonFound = new Map(); // key -> { sheetName, count, ...resolution }
  const customers = await Customer.find({}).select('name phone legacy').lean();
  const byLegacy = new Map();
  const byPhone = new Map();
  for (const customer of customers) {
    if (customer.legacy?.legacyId) byLegacy.set(String(customer.legacy.legacyId), customer);
    const key = phoneKey(customer.phone);
    if (key) byPhone.set(key, [...(byPhone.get(key) ?? []), customer]);
  }

  const jobs = await Job.find({ requestType: 'new_installation', status: { $ne: 'cancelled' } }).select('vehicle.registration customer customerName legacy').lean();
  const byPlate = new Map();
  for (const job of jobs) {
    const plate = String(coreVrn(job.vehicle?.registration)).toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (plate) byPlate.set(plate, job);
  }

  const fileCustomers = new Map(); // identity -> { kind, customerId?, name }
  const filePlates = new Map(); // plate -> first row number
  const results = [];
  const prepared = [];
  const selectedExtraHeaders = new Set(options.extraHeaders ?? headers);

  for (const row of batch.rows) {
    const { values, errors, warnings, extra } = normalizeRow(row.cells, headers, mapping);
    const keptExtra = Object.fromEntries(Object.entries(extra).filter(([header]) => selectedExtraHeaders.has(header)));
    const result = {
      n: row.n, status: 'ok', outcome: '', message: '', warnings: [...warnings],
      customerName: values.name, phone: values.phone, legacyId: values.legacyId, registration: values.registration,
      ...(values.review ? { review: values.review } : {}),
    };
    prepared.push({ values, extra: keptExtra });

    /* The salesperson named in the sheet owns the customer; the person importing does not. */
    const seller = resolveSalesperson(values.salesperson, salespeople, options.salespersonMap);
    result.salesperson = seller.userName || seller.sheetName;
    result.salespersonId = seller.userId;
    result.salespersonStatus = seller.status;
    if (seller.status !== 'missing') {
      const key = salespersonKey(values.salesperson);
      const entry = salespersonFound.get(key) ?? { ...seller, count: 0 };
      entry.count += 1;
      salespersonFound.set(key, entry);
    }
    if (mapping.salesperson) {
      if (seller.status === 'missing') result.warnings.push('No salesperson name on this row, so a new customer will have no owner until the admin assigns one.');
      else if (seller.status === 'unmatched') result.warnings.push(`"${seller.sheetName}" does not match any salesperson account, so a new customer will have no owner until you pick one.`);
      else if (seller.status === 'unassigned') result.warnings.push(`"${seller.sheetName}" was left unassigned on purpose.`);
    }

    if (errors.length) {
      Object.assign(result, { status: 'error', outcome: 'error', message: errors.join(' ') });
      results.push(result);
      continue;
    }

    // Who is this customer? Legacy ID first, then phone number.
    const identity = values.legacyId
      ? `L:${values.legacyId}`
      : values.phoneKey
        ? `P:${values.phoneKey}`
        : values.name
          ? `N:${values.name.toLowerCase().replace(/\s+/g, ' ')}`
          : `R:${row.n}`;
    let customer = fileCustomers.get(identity);

    if (!customer) {
      const legacyMatch = values.legacyId ? byLegacy.get(values.legacyId) : null;
      const phoneMatches = byPhone.get(values.phoneKey) ?? [];

      if (legacyMatch) {
        customer = { kind: legacyMatch.legacy?.batch?.toString() === batchId ? 'created_earlier' : 'existing', customerId: legacyMatch._id.toString(), name: legacyMatch.name };
        if (phoneMatches.length && !phoneMatches.some((m) => String(m._id) === String(legacyMatch._id))) {
          result.warnings.push('The phone number belongs to a different customer record. The legacy ID was used.');
        }
      } else if (phoneMatches.length === 1) {
        const match = phoneMatches[0];
        customer = { kind: match.legacy?.batch?.toString() === batchId ? 'created_earlier' : 'existing', customerId: match._id.toString(), name: match.name };
        if (values.legacyId && customer.kind === 'existing') result.warnings.push('Matched an existing customer by phone number. The legacy ID is not added to existing records.');
      } else if (phoneMatches.length > 1) {
        Object.assign(result, { status: 'error', outcome: 'error', message: `The phone number matches ${phoneMatches.length} existing customers (${phoneMatches.slice(0, 3).map((m) => m.name).join(', ')}). Fix it in the file or merge the customers first.` });
        results.push(result);
        continue;
      } else {
        customer = { kind: 'create', name: values.name, firstRow: row.n };
      }
      fileCustomers.set(identity, customer);
    }

    result.customerKind = customer.kind;
    if (customer.customerId) result.customerId = customer.customerId;

    if (customer.kind === 'existing' && options.onExisting === 'skip') {
      Object.assign(result, { status: 'skipped', outcome: 'skip_existing', message: `Existing customer ${customer.name} was left untouched.` });
      results.push(result);
      continue;
    }

    // The vehicle on this row.
    let vehicle = 'none';
    if (values.hasVehicle) {
      const existingJob = byPlate.get(values.plateKey);
      if (existingJob) {
        if (existingJob.legacy?.batch?.toString() === batchId) {
          vehicle = 'done';
        } else if (values.inspectionStatus || values.packageRaw || values.appLogin || values.appPassword) {
          // Already in the system, but the sheet knows its past (Redo, Removal, package): keep that as history only.
          vehicle = 'history';
          result.existingJobId = existingJob._id.toString();
          if (existingJob.customer) result.customerId = existingJob.customer.toString();
        } else {
          Object.assign(result, {
            status: 'skipped', outcome: 'duplicate_vehicle',
            message: `${values.registration} is already recorded${existingJob.customerName ? ` for ${existingJob.customerName}` : ''}.`,
          });
          vehicle = 'duplicate';
        }
      } else if (filePlates.has(values.plateKey)) {
        const first = filePlates.get(values.plateKey);
        // The (LOC) row and the (IMB) row of one vehicle belong together: the second becomes the vehicle's second device.
        const secondDevice = values.deviceRole && first.role && values.deviceRole !== first.role && first.identity === identity;
        if (secondDevice) {
          vehicle = 'device';
        } else if (isMaster(batch) && first.identity === identity) {
          // The same vehicle listed again for the same customer (a repeat or re-installation): keep it as history on that vehicle.
          vehicle = 'file_history';
          result.historyOfRow = first.n;
        } else if (isMaster(batch)) {
          // The same plate under a different customer: the vehicle changed hands, so it is kept as its own record.
          result.warnings.push(`${values.registration} also appears on row ${first.n} under a different customer; kept as a separate vehicle record.`);
          vehicle = 'create';
        } else {
          Object.assign(result, { status: 'skipped', outcome: 'duplicate_in_file', message: `${values.registration} also appears on row ${first.n} of this file.` });
          vehicle = 'duplicate';
        }
      } else {
        filePlates.set(values.plateKey, { n: row.n, role: values.deviceRole, identity });
        vehicle = 'create';
      }
    }
    result.vehicle = vehicle;

    // A duplicate vehicle means the row is probably a repeat or a data mix-up: skip the whole row for review.
    if (vehicle === 'duplicate') { results.push(result); continue; }

    if (vehicle === 'history') {
      Object.assign(result, { outcome: 'add_history', customerPlan: 'existing', message: `${values.registration} is already recorded. Its history from the sheet is added; nothing else is changed.` });
      results.push(result);
      continue;
    }

    if (vehicle === 'file_history') {
      Object.assign(result, { outcome: 'add_history', customerPlan: customer.kind === 'create' ? 'create' : customer.kind, message: `${values.registration} is listed again (row ${result.historyOfRow}). Added to that vehicle's history.` });
      results.push(result);
      continue;
    }

    if (vehicle === 'device') {
      Object.assign(result, { outcome: 'add_device', customerPlan: customer.kind === 'create' ? 'create' : customer.kind, message: `Second device (${values.deviceRole}) added to ${values.registration}.` });
      results.push(result);
      continue;
    }

    const makesCustomer = customer.kind === 'create' && !customer.planned;
    if (makesCustomer) customer.planned = true;

    if (makesCustomer && vehicle === 'create') result.outcome = 'new_customer_vehicle';
    else if (makesCustomer) result.outcome = 'new_customer';
    else if (vehicle === 'create') result.outcome = 'add_vehicle';
    else if (vehicle === 'done') result.outcome = 'already_imported';
    else Object.assign(result, { status: 'skipped', outcome: 'no_change', message: 'The customer already exists and this row adds no new vehicle.' });

    result.customerPlan = makesCustomer ? 'create' : customer.kind;
    results.push(result);
  }

  return { results, prepared, fileCustomers, salespeople: [...salespersonFound.values()].sort((a, b) => b.count - a.count), accounts: salespeople };
}

/** The security-briefing details the sheet knew. Imported customers skip the briefing, but what is known is kept. */
function briefingFor(values) {
  const briefing = {};
  if (values.cnic) briefing.cnic = values.cnic.slice(0, 20);
  if (values.dobDate) briefing.dob = values.dobDate;
  if (values.ePin) briefing.ePin = values.ePin.slice(0, 12);
  if (values.tPin) briefing.tPin = values.tPin.slice(0, 40);
  if (values.secondaryPhone) briefing.secondaryPhone = values.secondaryPhone.slice(0, 60);
  if (values.secondaryRelation) briefing.secondaryRelation = values.secondaryRelation.slice(0, 80);
  if (values.geofence) briefing.geofenceAddress = values.geofence.slice(0, 400);
  return Object.keys(briefing).length ? briefing : null;
}


/**
 * Work out where each activity row belongs. A row the sheet matched to a master record goes to that
 * record's vehicle; any other row goes to a customer only when its phone number belongs to exactly
 * one customer. Anything else is left unattached and listed in the activity report.
 */
function planActivity(batch, results) {
  const byRow = new Map();
  const byPhone = new Map();
  for (const result of results) {
    if (result.status === 'error' || result.status === 'skipped') continue;
    byRow.set(result.n, result);
    const key = phoneKey(result.phone);
    if (!key) continue;
    const customers = byPhone.get(key) ?? new Set();
    customers.add(result.customerId ?? `row:${result.n}`);
    byPhone.set(key, customers);
  }
  const plan = [];
  for (const activity of batch.activity ?? []) {
    const row = activity.masterRow ? byRow.get(activity.masterRow) : null;
    if (row) { plan.push({ activity, how: 'vehicle', row }); continue; }
    const key = phoneKey(activity.phone);
    const customers = key ? byPhone.get(key) : null;
    if (customers?.size === 1) {
      const result = results.find((candidate) => phoneKey(candidate.phone) === key && candidate.status !== 'error' && candidate.status !== 'skipped');
      if (result) { plan.push({ activity, how: 'customer', row: result }); continue; }
    }
    plan.push({ activity, how: 'none', row: null });
  }
  return plan;
}

function activityCounts(plan) {
  const counts = { total: plan.length, onVehicle: 0, onCustomer: 0, notAttached: 0 };
  for (const item of plan) {
    if (item.how === 'vehicle') counts.onVehicle += 1;
    else if (item.how === 'customer') counts.onCustomer += 1;
    else counts.notAttached += 1;
  }
  return counts;
}

async function attachActivity(batch, results, jobByPlate) {
  const plan = planActivity(batch, results);
  const docs = [];
  const seen = new Set();
  const outcomes = new Array(batch.activity.length).fill('none');
  for (const { activity, how, row } of plan) {
    if (how === 'none' || !row.customerId) continue;
    const vehicleJob = how === 'vehicle' ? (row.jobId ?? row.existingJobId ?? jobByPlate.get(plateKey(row.registration))) : null;
    const base = { customer: row.customerId, job: vehicleJob ?? undefined, vrn: activity.vrn || row.registration || '' };
    const note = how === 'customer' ? ' · Vehicle not confirmed' : '';
    const lines = [{ kind: activity.kind, action: activity.action, detail: `${activity.detail}${note}`.replace(/^ · /, ''), date: activity.date }];
    if (activity.payment) lines.push({ kind: 'payment', action: 'Payment status', detail: activity.payment, date: activity.date });
    for (const line of lines) {
      const key = `${row.customerId}|${base.vrn}|${line.kind}|${line.action}|${line.date ?? ''}|${line.detail}`;
      if (seen.has(key)) continue;
      seen.add(key);
      docs.push(eventDoc(base, line, batch._id));
    }
    outcomes[activity.i] = how;
  }
  for (let at = 0; at < docs.length; at += 500) await TimelineEvent.insertMany(docs.slice(at, at + 500));
  batch.activity = batch.activity.map((activity, index) => ({ ...activity, outcome: outcomes[index] ?? 'none' }));
  batch.markModified('activity');
  return { ...activityCounts(plan), events: docs.length };
}

/** Fill the app login and password on a customer that already exists, but never overwrite what is there. */
async function fillAppLogin(customerId, values) {
  if (!customerId) return;
  if (values.appLogin) await Customer.updateOne({ _id: customerId, appLogin: { $in: [null, ''] } }, { $set: { appLogin: values.appLogin } });
  if (values.appPassword) await Customer.updateOne({ _id: customerId, appPassword: { $in: [null, ''] } }, { $set: { appPassword: values.appPassword } });
}

const COUNTED = {
  new_customer_vehicle: { customers: 1, vehicles: 1 },
  new_customer: { customers: 1, vehicles: 0 },
  add_vehicle: { customers: 0, vehicles: 1 },
  add_device: { customers: 0, vehicles: 0 },
  add_history: { customers: 0, vehicles: 0 },
};

function summarize(results) {
  const summary = { rows: results.length, newCustomers: 0, newVehicles: 0, addedToExisting: 0, duplicates: 0, addedDevices: 0, addedHistory: 0, skipped: 0, errors: 0, alreadyImported: 0, warnings: 0 };
  for (const r of results) {
    if (r.warnings?.length) summary.warnings += 1;
    if (r.status === 'error') { summary.errors += 1; continue; }
    if (r.outcome === 'duplicate_vehicle' || r.outcome === 'duplicate_in_file') summary.duplicates += 1;
    if (r.outcome === 'already_imported') summary.alreadyImported += 1;
    if (r.status === 'skipped') { summary.skipped += 1; continue; }
    if (r.outcome === 'add_device') summary.addedDevices += 1;
    if (r.outcome === 'add_history') summary.addedHistory += 1;
    const c = COUNTED[r.outcome];
    if (c) { summary.newCustomers += c.customers; summary.newVehicles += c.vehicles; }
    if (r.outcome === 'add_vehicle') summary.addedToExisting += 1;
  }
  return summary;
}

/* ------------------------------------------------------------------ preview */

export async function previewBatch(id, { mapping, options } = {}) {
  const batch = await ImportBatch.findById(id);
  if (!batch) throw makeError(errorCodes.NOT_FOUND, 'No import matches that id.');
  if (['importing', 'completed'].includes(batch.status)) throw makeError(errorCodes.CONFLICT, 'This import has already been started and can no longer be changed.', 409);

  batch.mapping = cleanMapping(mapping ?? batch.mapping, batch.headers);
  batch.options = cleanOptions(options ?? batch.options, batch.headers, batch.mapping);

  const { results, salespeople, accounts } = await buildPlan(batch);
  batch.results = results;
  batch.summary = {
    ...summarize(results),
    salespeople,
    salespersonUnmatched: salespeople.filter((entry) => entry.status === 'unmatched').length,
    ...(isMaster(batch) ? { activity: activityCounts(planActivity(batch, results)), needsReview: results.filter((r) => r.status !== 'error' && r.review).length } : {}),
  };
  batch.status = 'previewed';
  batch.previewHash = sha(JSON.stringify({ m: batch.mapping, o: batch.options, f: batch.fileHash, s: batch.summary }));
  batch.markModified('mapping');
  batch.markModified('options');
  await batch.save();

  return {
    batch: batch.toApiJson({ withHeaders: true }),
    salespeople,
    accounts,
    rows: results.filter((r) => r.status === 'error').slice(0, 100).concat(results.filter((r) => r.status !== 'error').slice(0, 100)),
  };
}

/* ------------------------------------------------------------------ confirm */

export async function confirmBatch(id, { previewHash } = {}, actor, { background = false } = {}) {
  const current = await ImportBatch.findById(id).select('status previewHash updatedAt startedAt summary');
  if (!current) throw makeError(errorCodes.NOT_FOUND, 'No import matches that id.');

  // Retrying a finished import returns the same result and changes nothing.
  if (current.status === 'completed') return { batch: (await ImportBatch.findById(id)).toApiJson({ withHeaders: true }), repeated: true };

  const stale = current.status === 'importing' && Date.now() - current.updatedAt.getTime() > STALE_IMPORT_MS;
  if (current.status === 'importing' && !stale) throw makeError(errorCodes.CONFLICT, 'This import is already running.', 409);
  if (!['previewed', 'importing'].includes(current.status)) throw bad('Preview the import before confirming it.');
  if (!previewHash || previewHash !== current.previewHash) throw bad('The preview is out of date. Review the preview again, then confirm.');

  // Only one request may run an import. The claim is a unique-key insert, which every
  // database enforces atomically; the loser gets a duplicate-key error and stops.
  const claimKey = `import:${id}:${current.startedAt?.getTime?.() ?? 0}`;
  try {
    await Counter.create({ _id: claimKey, seq: 1 });
  } catch (error) {
    if (error?.code === 11000) throw makeError(errorCodes.CONFLICT, 'This import is already running.', 409);
    throw error;
  }
  await ImportBatch.updateOne({ _id: id }, { $set: { status: 'importing', startedAt: new Date(), error: '' } });

  // The import can take minutes, so a browser or proxy timeout must not decide whether it finishes.
  // With `background` the request answers at once and the screen polls the batch until it is done.
  if (background) {
    runImport(id, actor).catch(() => { /* the batch stores the error; the screen shows it */ });
    return { batch: (await ImportBatch.findById(id)).toApiJson({ withHeaders: true }), repeated: false, running: true };
  }
  return runImport(id, actor);
}

async function runImport(id, actor) {
  const batch = await ImportBatch.findById(id);
  try {
    const { results, prepared, fileCustomers } = await buildPlan(batch);
    const now = new Date();
    const jobByPlate = new Map(); // plate -> job id created by this import, so a (LOC)/(IMB) pair shares one vehicle
    const seenEvents = new Set();

    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      if (i % 20 === 0) await ImportBatch.updateOne({ _id: id }, { $set: { progress: i } }); // keeps the import from looking stuck
      if (result.status !== 'ok' || !COUNTED[result.outcome]) continue;
      const { values, extra } = prepared[i];

      // A vehicle that was already in the system, or listed twice in this file: add only its history, and fill an empty AMC date. Nothing else is touched.
      if (result.outcome === 'add_history') {
        try {
          const group = fileCustomers.get(identityOf(values, result.n));
          const customerId = result.customerId ?? group?.customerId;
          const jobId = result.existingJobId ?? jobByPlate.get(values.plateKey);
          if (!customerId) throw new Error('The customer for this vehicle could not be saved.');
          result.customerId = customerId;
          if (jobId) result.jobId = jobId.toString();
          const fresh = [];
          const wanted = [];
          if (values.packageRaw) wanted.push({ kind: 'package', action: values.packageRaw, detail: values.packagePrice === '' ? '' : `Price ${values.packagePrice}`, date: null });
          if (values.inspectionStatus) wanted.push({ kind: 'inspection', action: values.inspectionStatus, detail: values.registration, date: null });
          if (result.historyOfRow) {
            const bits = [values.deviceImei && `IMEI ${values.deviceImei}`, values.simNumber && `SIM ${values.simNumber}`].filter(Boolean).join(', ');
            wanted.push({ kind: 'installation', action: 'Listed again on the sheet', detail: bits, date: values.installedDate ? values.installedDate.toISOString().slice(0, 10) : null });
          }
          wanted.push(...masterLines(values));
          for (const line of wanted) {
            const key = `${customerId}|${values.plateKey}|${line.kind}|${line.action}|${line.date ?? ''}|${line.detail}`;
            if (seenEvents.has(key)) continue;
            seenEvents.add(key);
            if (!isMaster(batch)) {
              const already = await TimelineEvent.exists({ customer: customerId, vrn: values.registration, kind: line.kind, action: line.action, isHistoricalData: true });
              if (already) continue;
            }
            fresh.push(eventDoc({ customer: customerId, job: jobId ?? undefined, vrn: values.registration }, line, batch._id));
          }
          if (fresh.length) await TimelineEvent.insertMany(fresh);
          await fillAppLogin(customerId, values);
          if (values.amcExpiryDate && jobId) await Job.updateOne({ _id: jobId, amcExpiryDate: null }, { $set: { amcExpiryDate: values.amcExpiryDate } });
        } catch (error) {
          Object.assign(result, { status: 'error', outcome: 'error', message: `Could not save this row: ${String(error.message).slice(0, 200)}` });
        }
        continue;
      }

      const identity = identityOf(values, result.n);
      const group = fileCustomers.get(identity);

      try {
        if (result.outcome !== 'add_vehicle' && !group.customerId) {
          const customer = await Customer.create({
            name: values.name || `Imported customer row ${result.n}`,
            owner: result.salespersonId || undefined,
            phone: values.phone,
            email: values.email,
            company: values.company,
            category: CUSTOMER_CATEGORIES.includes(values.category) ? values.category : '',
            address: values.address,
            appLogin: values.appLogin,
            appPassword: values.appPassword,
            notes: values.notes,
            packageKey: values.packageKey || null,
            packagePrice: values.packagePrice === '' ? null : values.packagePrice,
            packageFeatures: values.packageFeatures ?? [],
            deviceOwnership: values.deviceOwnership || 'company',
            registeredAt: values.installedDate ?? undefined,
            source: 'Legacy import',
            accountStatus: 'active',
            briefingCompleted: false,
            ...(briefingFor(values) ? { briefing: briefingFor(values) } : {}),
            legacy: { imported: true, legacyId: values.legacyId || undefined, batch: batch._id, importedAt: now, extra: Object.keys(extra).length ? extra : undefined },
          });
          group.customerId = customer._id.toString();
          group.name = customer.name;
        }
        result.customerId = group.customerId;
        if (values.installedDate) await Customer.updateOne({ _id: group.customerId }, { $min: { registeredAt: values.installedDate } });
        await fillAppLogin(group.customerId, values);
        if (group.customerId && values.packageKey) {
          await Customer.updateOne({ _id: group.customerId }, {
            $set: {
              packageKey: values.packageKey,
              packagePrice: values.packagePrice === '' ? null : values.packagePrice,
              packageFeatures: values.packageFeatures ?? [],
              deviceOwnership: values.deviceOwnership || 'company',
            },
          });
        }

        const device = (values.deviceImei || values.simNumber)
          ? { role: values.deviceRole ?? 'tracker', imei: values.deviceImei, simNumber: values.simNumber, network: values.network }
          : null;

        let jobId = null;
        if (COUNTED[result.outcome].vehicles && result.vehicle === 'create') {
          const job = await Job.create({
            customer: group.customerId,
            customerName: group.name,
            phone: values.phone,
            requestType: 'new_installation',
            status: 'completed',
            vehicle: {
              label: values.makeModel, registration: values.registration, engineNo: values.engineNo, chassisNo: values.chassisNo, colour: values.colour,
            },
            deviceImei: values.deviceImei,
            simNumber: values.simNumber,
            network: values.network,
            devices: device ? [device] : [],
            // The AMC date from the sheet is the source of truth; the tracking portal is only asked when this is empty.
            amcExpiryDate: values.amcExpiryDate ?? null,
            completedAt: values.installedDate ?? undefined,
            createdBy: actor.id,
            history: [{ status: 'completed', note: `Imported from legacy records (${batch.fileName}).`, at: now }],
            legacy: { imported: true, legacyId: values.legacyId || (values.sourceRow ? `row ${values.sourceRow}` : undefined), batch: batch._id },
          });
          result.jobId = job._id.toString();
          jobId = job._id;
          if (values.plateKey) jobByPlate.set(values.plateKey, job._id.toString());
        } else if (result.outcome === 'add_device') {
          const firstJobId = jobByPlate.get(values.plateKey);
          const job = firstJobId ? await Job.findById(firstJobId) : null;
          if (!job) throw new Error('The first row of this vehicle could not be saved, so its second device cannot be attached.');
          if (device) {
            job.devices.push(device);
            // The locator is the primary device shown everywhere a single IMEI/SIM is expected.
            if (device.role === 'locator' && (job.devices[0]?.role !== 'locator')) {
              job.deviceImei = device.imei || job.deviceImei;
              job.simNumber = device.simNumber || job.simNumber;
              job.network = device.network || job.network;
            }
          }
          if (values.amcExpiryDate && !job.amcExpiryDate) job.amcExpiryDate = values.amcExpiryDate;
          await job.save();
          result.jobId = job._id.toString();
          jobId = job._id;
        }

        // Legacy sheets carry no dates for past actions: keep each one as a dateless historical event.
        const legacyEvents = [];
        const addEvent = (kind, action, detail = '', date = null) => {
          const key = `${group.customerId}|${values.plateKey}|${kind}|${action}|${date ?? ''}|${detail}`;
          if (!action || seenEvents.has(key)) return;
          seenEvents.add(key);
          legacyEvents.push(eventDoc({ customer: group.customerId, job: jobId ?? undefined, vrn: values.registration }, { kind, action, detail, date }, batch._id));
        };
        if (values.packageRaw) addEvent('package', values.packageRaw, values.packagePrice === '' ? '' : `Price ${values.packagePrice}`);
        if (values.inspectionStatus) addEvent('inspection', values.inspectionStatus, values.registration);
        for (const line of masterLines(values)) addEvent(line.kind, line.action, line.detail, line.date);
        if (legacyEvents.length) await TimelineEvent.insertMany(legacyEvents);
      } catch (error) {
        Object.assign(result, { status: 'error', outcome: 'error', message: `Could not save this row: ${String(error.message).slice(0, 200)}` });
      }
    }

    const activity = isMaster(batch) ? await attachActivity(batch, results, jobByPlate) : null;
    // Robocalls received before these customers existed can now be tied to them by phone number.
    try { await relinkCalls(); } catch { /* the import itself is done; calls can be relinked later */ }

    batch.results = results;
    batch.markModified('results');
    batch.summary = { ...summarize(results), salespeople: batch.summary?.salespeople ?? [], finished: true, ...(activity ? { activity, needsReview: batch.summary?.needsReview ?? 0 } : {}) };
    batch.status = 'completed';
    batch.completedAt = new Date();
    await batch.save();

    await Activity.create({
      actor: actor.id,
      type: 'import.completed',
      label: `Customer import finished: ${batch.summary.newCustomers} customers, ${batch.summary.newVehicles} vehicles`,
      description: `${batch.fileName} · ${batch.summary.errors} errors, ${batch.summary.skipped} skipped`,
    });
  } catch (error) {
    batch.status = 'failed';
    batch.error = String(error.message).slice(0, 400);
    await batch.save();
    throw error;
  }

  return { batch: batch.toApiJson({ withHeaders: true }), repeated: false };
}

/* ------------------------------------------------------------------ queries */

export async function listBatches({ page = 1, limit = 20 } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 20));
  const [rows, total] = await Promise.all([
    ImportBatch.find({}).select('-rows -results').sort({ createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).populate('createdBy', 'name'),
    ImportBatch.countDocuments({}),
  ]);
  return { data: rows.map((row) => row.toApiJson()), meta: { total, page: safePage, limit: safeLimit, pages: Math.ceil(total / safeLimit) } };
}

export async function getBatch(id) {
  const batch = await ImportBatch.findById(id).select('-rows').populate('createdBy', 'name');
  if (!batch) throw makeError(errorCodes.NOT_FOUND, 'No import matches that id.');
  return batch.toApiJson({ withHeaders: true });
}

export async function getBatchRows(id, { status, page = 1, limit = 50 } = {}) {
  const batch = await ImportBatch.findById(id).select('results');
  if (!batch) throw makeError(errorCodes.NOT_FOUND, 'No import matches that id.');
  const all = ['error', 'skipped', 'ok'].includes(status) ? batch.results.filter((r) => r.status === status) : batch.results;
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));
  return { data: all.slice((safePage - 1) * safeLimit, safePage * safeLimit), meta: { total: all.length, page: safePage, limit: safeLimit, pages: Math.ceil(all.length / safeLimit) } };
}

/** Removes everything a finished import created, so the file can be imported again cleanly. */
export async function undoBatch(id) {
  await failStaleImports();
  const batch = await ImportBatch.findById(id).select('status');
  if (!batch) throw makeError(errorCodes.NOT_FOUND, 'No import matches that id.');
  if (batch.status === 'importing') throw makeError(errorCodes.CONFLICT, 'This import is still running. Wait for it to finish first.', 409);
  const customers = await Customer.find({ 'legacy.batch': batch._id }).select('_id');
  const ids = customers.map((c) => c._id);
  if (ids.length && await Invoice.countDocuments({ customer: { $in: ids } })) {
    throw makeError(errorCodes.CONFLICT, 'Some of these customers already have invoices, so this import cannot be undone automatically.', 409);
  }
  const jobs = await Job.deleteMany({ 'legacy.batch': batch._id });
  const events = await TimelineEvent.deleteMany({ batch: batch._id });
  const removed = await Customer.deleteMany({ 'legacy.batch': batch._id });
  batch.status = 'undone';
  batch.summary = { ...(batch.summary ?? {}), undone: true };
  await batch.save();
  return { customers: removed.deletedCount, vehicles: jobs.deletedCount, historyLines: events.deletedCount };
}

export async function deleteBatch(id) {
  const batch = await ImportBatch.findById(id).select('status');
  if (!batch) throw makeError(errorCodes.NOT_FOUND, 'No import matches that id.');
  if (batch.status === 'completed') throw makeError(errorCodes.CONFLICT, 'Completed imports cannot be deleted from history. Undo the import first.', 409);
  await ImportBatch.deleteOne({ _id: id });
  return { deleted: true };
}

const csvCell = (value) => {
  const text = String(value ?? '');
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text; // stop spreadsheet formula injection
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export async function batchReportCsv(id) {
  const batch = await ImportBatch.findById(id).select('results fileName');
  if (!batch) throw makeError(errorCodes.NOT_FOUND, 'No import matches that id.');
  const header = ['Row', 'Result', 'Outcome', 'Customer', 'Phone', 'Legacy ID', 'Registration', 'Message', 'Warnings', 'Needs review'];
  const lines = [header.join(',')];
  for (const r of batch.results) {
    lines.push([r.n, r.status, r.outcome, r.customerName, r.phone, r.legacyId, r.registration, r.message, (r.warnings ?? []).join(' '), r.review ?? ''].map(csvCell).join(','));
  }
  return { name: `${batch.fileName.replace(/\.[^.]+$/, '')}-import-report.csv`, csv: lines.join('\r\n') };
}

/** The activity rows that could not be attached to a customer or vehicle, so nothing is lost silently. */
export async function batchActivityReportCsv(id) {
  const batch = await ImportBatch.findById(id).select('activity fileName');
  if (!batch) throw makeError(errorCodes.NOT_FOUND, 'No import matches that id.');
  const header = ['Activity', 'Date', 'Registration', 'Customer', 'Phone', 'IMEI', 'Sheet match', 'Attached to', 'Details'];
  const lines = [header.join(',')];
  for (const a of batch.activity ?? []) {
    if (a.outcome && a.outcome !== 'none') continue;
    lines.push([a.action, a.date ?? '', a.vrn, a.customerName, a.phone, a.imei, a.matchStatus, 'Not attached', [a.detail, a.payment].filter(Boolean).join(' · ')].map(csvCell).join(','));
  }
  return { name: `${batch.fileName.replace(/\.[^.]+$/, '')}-activity-not-attached.csv`, csv: lines.join('\r\n') };
}

/* ------------------------------------------------------------------ clean-up tools */

const STOPPED = 'The import stopped before it finished (the server restarted or the connection was lost).';

/** An import that has shown no progress for 3 minutes is dead; mark it so it no longer blocks anything. */
export async function failStaleImports({ all = false } = {}) {
  const filter = { status: 'importing', ...(all ? {} : { updatedAt: { $lt: new Date(Date.now() - 3 * 60 * 1000) } }) };
  const res = await ImportBatch.updateMany(filter, { $set: { status: 'failed', error: STOPPED } });
  return res.modifiedCount ?? 0;
}

const nameKey = (name) => String(name ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const plateOf = (job) => String(job.vehicle?.registration ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Finds imported customers that exist twice (same phone and same name, usually from an import that ran twice),
 * keeps the first one, moves everything onto it and removes the extra copies, extra vehicles and repeated history lines.
 */
export async function removeImportDuplicates() {
  await failStaleImports();
  const customers = await Customer.find({ 'legacy.imported': true }).select('name phone createdAt').sort({ createdAt: 1, _id: 1 }).lean();
  const groups = new Map();
  for (const c of customers) {
    const key = `${phoneKey(c.phone) || 'none'}|${nameKey(c.name)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }

  const summary = { customersRemoved: 0, vehiclesRemoved: 0, historyLinesRemoved: 0, skipped: 0 };
  const touched = new Set();

  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const [keeper, ...extras] = list;
    for (const extra of extras) {
      const used = await Invoice.countDocuments({ customer: extra._id });
      if (used) { summary.skipped += 1; continue; }
      await Job.updateMany({ customer: extra._id }, { $set: { customer: keeper._id } });
      await TimelineEvent.updateMany({ customer: extra._id }, { $set: { customer: keeper._id } });
      const { default: CallLog } = await import('../../models/CallLog.js');
      await CallLog.updateMany({ customer: extra._id }, { $set: { customer: keeper._id } });
      await Customer.deleteOne({ _id: extra._id });
      summary.customersRemoved += 1;
    }
    touched.add(String(keeper._id));
  }

  // The same vehicle imported twice under one customer: keep the first, drop the copies and their history.
  for (const id of touched) {
    const jobs = await Job.find({ customer: id, 'legacy.imported': true }).sort({ createdAt: 1, _id: 1 });
    const seen = new Map();
    for (const job of jobs) {
      const plate = plateOf(job);
      if (!plate) continue;
      if (!seen.has(plate)) { seen.set(plate, job._id); continue; }
      const gone = await TimelineEvent.deleteMany({ job: job._id });
      summary.historyLinesRemoved += gone.deletedCount ?? 0;
      await Job.deleteOne({ _id: job._id });
      summary.vehiclesRemoved += 1;
    }
    // Identical history lines (same vehicle, kind, action, date and detail) left over from the double run.
    const events = await TimelineEvent.find({ customer: id }).sort({ createdAt: 1, _id: 1 }).select('job kind action date detail').lean();
    const keys = new Set();
    for (const e of events) {
      const key = `${e.job ?? ''}|${e.kind}|${e.action}|${e.date ? new Date(e.date).toISOString().slice(0, 10) : ''}|${e.detail ?? ''}`;
      if (keys.has(key)) { await TimelineEvent.deleteOne({ _id: e._id }); summary.historyLinesRemoved += 1; } else keys.add(key);
    }
  }
  return summary;
}

/** Deletes every imported customer, vehicle and history line (not anything added by hand) so a file can be imported fresh. */
export async function resetImportedData() {
  await failStaleImports();
  if (await ImportBatch.countDocuments({ status: 'importing' })) throw makeError(errorCodes.CONFLICT, 'An import is still running (it has moved in the last 3 minutes). Wait a few minutes and try again.', 409);
  const imported = await Customer.find({ 'legacy.imported': true }).select('_id').lean();
  const ids = imported.map((c) => c._id);
  if (ids.length && await Invoice.countDocuments({ customer: { $in: ids } })) {
    throw makeError(errorCodes.CONFLICT, 'Some imported customers already have invoices, so everything cannot be removed automatically.', 409);
  }
  const jobs = await Job.deleteMany({ 'legacy.imported': true });
  const events = await TimelineEvent.deleteMany({ batch: { $exists: true, $ne: null } });
  const customers = await Customer.deleteMany({ 'legacy.imported': true });
  await ImportBatch.updateMany({ status: { $in: ['completed', 'failed'] } }, { $set: { status: 'undone' } });
  return { customers: customers.deletedCount, vehicles: jobs.deletedCount, historyLines: events.deletedCount };
}
