import { env } from '../../config/env.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import Activity from '../../models/Activity.js';
import Customer from '../../models/Customer.js';
import Job from '../../models/Job.js';
import { refreshPortals } from '../technician/portalCheck.js';
import { getCustomerPortalDevice, getPortalLoginCounts } from '../tracking/tracking.service.js';

/** An account that can see this many vehicles is shared (staff, alerts), not one customer's own login. */
export const SHARED_LOGIN_DEVICE_COUNT = 150;

/**
 * The customer's own portal logins for one device: every account that can see it, minus the portal owner, the
 * known shared accounts and any account that sees a great many vehicles.
 */
export function customerLoginsOf(portalDevice, counts = new Map()) {
  if (!portalDevice) return [];
  const shared = new Set(env.portalSharedLogins);
  const seen = new Set();
  const out = [];
  for (const login of portalDevice.logins ?? []) {
    const email = login.email.trim();
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (login.id && login.id === portalDevice.ownerId) continue;
    if (shared.has(key)) continue;
    if ((counts.get(key) ?? 0) > SHARED_LOGIN_DEVICE_COUNT) continue;
    out.push(email);
  }
  return out;
}

/** Vehicles of a customer that still have their device: the completed installations, minus moved or removed devices. */
async function liveInstallations() {
  const jobs = await Job.find({ requestType: 'new_installation', status: 'completed', deviceImei: { $nin: [null, ''] } })
    .select('customer deviceImei vehicle.registration deviceRemoval').lean();
  return jobs.filter((job) => !job.deviceRemoval?.removal && !job.deviceRemoval?.transferredTo);
}

function analyse(jobs, counts) {
  const byCustomer = new Map();
  for (const job of jobs) {
    const key = String(job.customer);
    if (!byCustomer.has(key)) byCustomer.set(key, []);
    const portal = getCustomerPortalDevice(job.deviceImei);
    byCustomer.get(key).push({ vrn: job.vehicle?.registration ?? '', imei: job.deviceImei, onPortal: Boolean(portal), logins: customerLoginsOf(portal, counts) });
  }
  return byCustomer;
}

/** The login most of the customer's vehicles share, and whether the portal gave one clear answer. */
function propose(vehicles) {
  const tally = new Map();
  for (const vehicle of vehicles) for (const login of vehicle.logins) tally.set(login.toLowerCase(), { login, n: (tally.get(login.toLowerCase())?.n ?? 0) + 1 });
  const ranked = [...tally.values()].sort((a, b) => b.n - a.n);
  if (!ranked.length) return { login: '', options: [], clear: false };
  const clear = ranked.length === 1 || ranked[0].n > ranked[1].n;
  return { login: ranked[0].login, options: ranked.map((row) => row.login), clear };
}

/**
 * Compares each customer's login in the Hub with the login the portal shows for their devices (matched by IMEI),
 * changing nothing. Only customers whose login would change are listed.
 */
export async function previewPortalLogins({ refresh = true } = {}) {
  if (refresh) await refreshPortals();
  const counts = getPortalLoginCounts();
  const grouped = analyse(await liveInstallations(), counts);
  const customers = await Customer.find({ _id: { $in: [...grouped.keys()] } }).select('name appLogin').lean();
  const rows = [];
  let same = 0;
  let notOnPortal = 0;
  let noLogin = 0;

  for (const customer of customers) {
    const vehicles = grouped.get(String(customer._id)) ?? [];
    if (!vehicles.some((vehicle) => vehicle.onPortal)) { notOnPortal += 1; continue; }
    const { login, options, clear } = propose(vehicles);
    if (!login) { noLogin += 1; continue; }
    const current = String(customer.appLogin ?? '').trim();
    if (current.toLowerCase() === login.toLowerCase() && clear) { same += 1; continue; }
    if (options.some((option) => option.toLowerCase() === current.toLowerCase())) { same += 1; continue; }
    rows.push({
      customerId: String(customer._id),
      name: customer.name,
      current,
      proposed: login,
      options,
      several: !clear,
      vehicles: vehicles.map((vehicle) => ({ vrn: vehicle.vrn, imei: vehicle.imei, onPortal: vehicle.onPortal, logins: vehicle.logins })),
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return { rows, totals: { customers: customers.length, same, changes: rows.length, notOnPortal, noLogin } };
}

/** Applies the ticked changes. The login must be one the portal really shows for that customer's vehicles. */
export async function applyPortalLogins({ changes = [] } = {}, actor) {
  if (!Array.isArray(changes) || !changes.length) throw makeError(errorCodes.VALIDATION_ERROR, 'Tick at least one customer.');
  const counts = getPortalLoginCounts();
  const grouped = analyse(await liveInstallations(), counts);
  let updated = 0;
  let skipped = 0;
  for (const change of changes) {
    const vehicles = grouped.get(String(change.customerId)) ?? [];
    const allowed = new Set(vehicles.flatMap((vehicle) => vehicle.logins.map((login) => login.toLowerCase())));
    const login = String(change.login ?? '').trim();
    const customer = login && allowed.has(login.toLowerCase()) ? await Customer.findById(change.customerId) : null;
    if (!customer) { skipped += 1; continue; }
    const before = customer.appLogin;
    customer.appLogin = login;
    await customer.save();
    updated += 1;
    await Activity.create({
      actor: actor.id,
      type: 'customer.updated',
      label: `App login matched from the portal · ${customer.name}`,
      description: `${actor.name ?? 'Operations'} set the app login from ${before || 'blank'} to ${login} (read from the tracking portal by device IMEI).`,
      recordId: customer._id,
    }).catch(() => {});
  }
  return { updated, skipped };
}

/**
 * Sets every customer's app login from the portal without anyone reviewing it: wherever the portal shows one clear
 * login for their vehicles, that becomes the customer's login. Unclear cases (several different logins) are left alone.
 */
export async function autoApplyPortalLogins(actor = { id: null, name: 'Automatic sync' }) {
  const { rows } = await previewPortalLogins({ refresh: false });
  const clear = rows.filter((row) => !row.several).map((row) => ({ customerId: row.customerId, login: row.proposed }));
  if (!clear.length) return { updated: 0, skipped: 0, unclear: rows.length };
  const result = await applyPortalLogins({ changes: clear }, actor);
  return { ...result, unclear: rows.length - clear.length };
}

let loginTimer = null;

/** Keeps logins in step with the portal: a few minutes after start, then every hour. */
export function startPortalLoginSync() {
  if (loginTimer || env.nodeEnv === 'test') return;
  const run = async () => {
    try {
      const result = await autoApplyPortalLogins();
      if (result.updated) console.log(`[portal-logins] ${result.updated} customer logins updated from the portal (${result.unclear} need a choice)`);
    } catch (error) {
      console.error('[portal-logins] sync failed:', error.message);
    }
  };
  setTimeout(run, 3 * 60 * 1000).unref?.();
  loginTimer = setInterval(run, 60 * 60 * 1000);
  loginTimer.unref?.();
}
