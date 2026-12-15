import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import Device, { USABLE_DEVICE_STATUSES } from '../../models/Device.js';
import Technician from '../../models/Technician.js';
import { matchTechnician } from '../../utils/technicianMatch.js';
import { refreshPortals } from '../technician/portalCheck.js';
import { getTechnicianStockGroups } from '../tracking/tracking.service.js';
import { loadTestNames, releaseTestNamedDevices, rememberTestNames, vehicleOnPortal } from './portalVehicle.js';
import { bindPortalSim } from './simBinding.js';

const validImei = (imei) => /^\d{14,17}$/.test(String(imei ?? ''));

/**
 * Compares the technicians' stock in the Hub with the tracking portal, changing nothing:
 *  - used:   devices the Hub still counts as technician stock, but a customer account on the portal already
 *            shows them working on a vehicle, so they are not stock any more;
 *  - extras: devices the technician-stock account lists for a technician that the Hub does not have yet.
 * A person decides which extras to add.
 */
export async function previewStockCheck({ refresh = true } = {}) {
  if (refresh) await refreshPortals();
  const stock = getTechnicianStockGroups();
  const technicians = await Technician.find({ active: true }).sort({ name: 1 });
  const byId = new Map(technicians.map((t) => [t._id.toString(), t]));
  const testNames = await loadTestNames();
  await releaseTestNamedDevices(technicians, testNames);

  const stockDevices = await Device.find({ technician: { $ne: null }, status: { $in: USABLE_DEVICE_STATUSES }, job: null })
    .select('imei technician status usedOn').lean();
  const used = [];
  for (const device of stockDevices) {
    if (device.usedOn?.vrn) continue;
    const live = vehicleOnPortal(device.imei, technicians, testNames);
    if (!live) continue;
    used.push({
      deviceId: device._id.toString(),
      imei: device.imei,
      technician: byId.get(String(device.technician))?.name ?? '',
      vrn: live.plate || live.name,
      portalSource: live.portalSource,
      lastSeenAt: live.lastSeenAt,
    });
  }

  const known = new Set((await Device.find({}).select('imei').lean()).map((d) => d.imei));
  const perTechnician = new Map();
  const extras = [];
  const unmatched = [];
  for (const group of stock.groups) {
    const match = matchTechnician(group.title, technicians);
    if (!match.technician) {
      if (group.devices.length) unmatched.push({ title: group.title || '(no name)', devices: group.devices.length });
      continue;
    }
    const id = match.technician._id.toString();
    const row = perTechnician.get(id) ?? { technicianId: id, technician: match.technician.name, portal: 0, inHub: 0, extra: 0 };
    for (const device of group.devices) {
      if (!validImei(device.imei)) continue;
      row.portal += 1;
      if (known.has(device.imei)) { row.inHub += 1; continue; }
      const live = vehicleOnPortal(device.imei, technicians, testNames);
      row.extra += 1;
      extras.push({
        imei: device.imei,
        technicianId: id,
        technician: match.technician.name,
        name: device.name ?? '',
        simNumber: device.simNumber ?? '',
        usedVrn: live ? (live.plate || live.name) : '',
        how: match.how,
      });
    }
    perTechnician.set(id, row);
  }

  return {
    configured: stock.configured,
    syncedAt: stock.syncedAt,
    error: stock.error,
    used,
    extras,
    unmatched,
    technicians: [...perTechnician.values()].sort((a, b) => a.technician.localeCompare(b.technician)),
  };
}

/**
 * Applies what a person ticked: devices to mark as used, and extras to add.
 * Everything is re-read from the portal first, so a stale screen can not mark the wrong thing.
 */
export async function applyStockCheck({ markUsed = [], addExtras = [], notFitted = [] } = {}, actor) {
  const preview = await previewStockCheck({ refresh: false });
  const usedById = new Map(preview.used.map((row) => [row.deviceId, row]));
  const extraByImei = new Map(preview.extras.map((row) => [row.imei, row]));
  const summary = { markedUsed: 0, added: 0, addedAsUsed: 0, skipped: 0, simBound: 0, testNamesRemembered: 0 };

  /* Unticked on the review = a test object: stays in stock, and its portal name is remembered. */
  const testSeen = (Array.isArray(notFitted) ? notFitted : []).map((id) => usedById.get(String(id))?.vrn).filter(Boolean);
  if (testSeen.length) summary.testNamesRemembered = await rememberTestNames(testSeen, actor);

  for (const id of markUsed) {
    const row = usedById.get(String(id));
    if (!row) { summary.skipped += 1; continue; }
    await Device.updateOne(
      { _id: row.deviceId, job: null },
      { $set: { status: 'installed', usedOn: { vrn: row.vrn, portalSource: row.portalSource, markedAt: new Date() } } },
    );
    summary.markedUsed += 1;
  }

  for (const imei of addExtras) {
    const row = extraByImei.get(String(imei));
    if (!row) { summary.skipped += 1; continue; }
    const technician = await Technician.findById(row.technicianId);
    if (!technician) throw makeError(errorCodes.VALIDATION_ERROR, `The technician for ${row.imei} no longer exists.`);
    const used = Boolean(row.usedVrn);
    const device = await Device.create({
      imei: row.imei,
      model: row.name || undefined,
      station: technician.station || undefined,
      technician: technician._id,
      status: used ? 'installed' : 'assigned',
      ...(used ? { usedOn: { vrn: row.usedVrn, portalSource: 'Tracking portal', markedAt: new Date() } } : {}),
      notes: used
        ? `Added from the tracking portal; it is already working on ${row.usedVrn}.`
        : 'Added from the tracking portal (technician stock account).',
      createdBy: actor?.id,
    });
    if (used) summary.addedAsUsed += 1; else summary.added += 1;
    if (!used && row.simNumber) {
      const result = await bindPortalSim(device, technician, row.simNumber);
      if (result.outcome === 'bound') summary.simBound += 1;
    }
  }
  return summary;
}
