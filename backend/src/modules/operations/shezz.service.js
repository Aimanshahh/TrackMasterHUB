import { env } from '../../config/env.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import Sim from '../../models/Sim.js';
import Device from '../../models/Device.js';
import Technician from '../../models/Technician.js';
import { bindPortalSim } from './simBinding.js';
import { refreshPortals } from '../technician/portalCheck.js';
import { loadTestNames, releaseTestNamedDevices, rememberTestNames, vehicleOnPortal } from './portalVehicle.js';
import { matchTechnician, normalizeName } from '../../utils/technicianMatch.js';

const FETCH_LIMIT = 2000;
const TIMEOUT_MS = 15000;

async function fetchHandovers() {
  if (!env.shezzApiUrl || !env.shezzApiKey) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'The Shezz connection is not set up. Add SHEZZ_API_URL and SHEZZ_API_KEY to the server settings.', 503);
  }

  let response;
  try {
    response = await fetch(`${env.shezzApiUrl}/integrations/handovers?limit=${FETCH_LIMIT}`, {
      headers: { 'x-api-key': env.shezzApiKey },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw makeError(errorCodes.VALIDATION_ERROR, `Shezz Traders could not be reached: ${error.cause?.code ?? error.message}`, 502);
  }

  if (response.status === 401) throw makeError(errorCodes.FORBIDDEN, 'Shezz Traders refused the key. Check SHEZZ_API_KEY.', 502);
  if (!response.ok) throw makeError(errorCodes.VALIDATION_ERROR, `Shezz Traders answered with an error (${response.status}).`, 502);

  const body = await response.json();
  return { rows: body.data ?? [], hasMore: Boolean(body.hasMore) };
}

/** Last handover per IMEI wins; rows arrive oldest first. */
function latestPerImei(rows) {
  const byImei = new Map();
  for (const row of rows) {
    if (row.imei && row.recipient?.name) byImei.set(String(row.imei).trim(), row);
  }
  return [...byImei.values()];
}

function groupByRecipient(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.recipient.id || normalizeName(row.recipient.name);
    if (!groups.has(key)) groups.set(key, { key, shezzName: row.recipient.name, rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

const validImei = (imei) => /^\d{14,17}$/.test(imei);

/** Which handover Shezz sent last, so a person can see whether yesterday's devices arrived at all. */
function newestHandover(rows) {
  const dateOf = (row) => row.handedOverAt ?? row.handoverDate ?? row.date ?? row.createdAt ?? null;
  const dated = rows.filter((row) => dateOf(row) && !Number.isNaN(new Date(dateOf(row)).getTime()));
  const newest = dated.length
    ? dated.reduce((best, row) => (new Date(dateOf(row)) > new Date(dateOf(best)) ? row : best))
    : rows.at(-1);
  if (!newest) return {};
  return { newestAt: dateOf(newest) ? new Date(dateOf(newest)).toISOString() : null, newestRecipient: newest.recipient?.name ?? '', newestImei: String(newest.imei ?? '') };
}

/** What importing would do, without changing anything. */
export async function previewShezzSync() {
  const { rows, hasMore } = await fetchHandovers();
  return previewHandovers(rows, hasMore);
}

/** Preview for any source that can say which technician holds which IMEI. */
export async function previewHandovers(rows, hasMore = false) {
  await refreshPortals();
  const handovers = latestPerImei(rows);
  const technicians = await Technician.find({ active: true }).sort({ name: 1 });
  const testNames = await loadTestNames();
  await releaseTestNamedDevices(technicians, testNames);
  const existing = await Device.find({ imei: { $in: handovers.map((row) => String(row.imei).trim()) } }).select('imei technician job');
  const existingByImei = new Map(existing.map((device) => [device.imei, device]));

  const groups = groupByRecipient(handovers).map((group) => {
    const match = matchTechnician(group.shezzName, technicians);
    const technicianId = match.technician?._id.toString() ?? '';
    let fresh = 0;
    let move = 0;
    let same = 0;
    let fitted = 0;
    let invalid = 0;
    let onVehicle = 0;
    const onVehicleDevices = [];
    for (const row of group.rows) {
      const imei = String(row.imei).trim();
      const device = existingByImei.get(imei);
      if (!validImei(imei)) invalid += 1;
      else if (!device?.job && vehicleOnPortal(imei, technicians, testNames)) {
        onVehicle += 1;
        const live = vehicleOnPortal(imei, technicians, testNames);
        onVehicleDevices.push({ imei, vrn: live.plate || live.name });
      } else if (!device) fresh += 1;
      else if (device.job || device.usedOn?.vrn) fitted += 1;
      else if (technicianId && device.technician?.toString() === technicianId) same += 1;
      else move += 1;
    }
    return {
      key: group.key,
      shezzName: group.shezzName,
      deviceCount: group.rows.length,
      newDevices: fresh,
      toReassign: move,
      alreadyThere: same,
      fitted,
      onVehicle,
      onVehicleDevices,
      invalid,
      match: match.technician ? { technicianId, name: match.technician.name, how: match.how } : null,
    };
  });

  return {
    groups: groups.sort((a, b) => a.shezzName.localeCompare(b.shezzName)),
    technicians: technicians.map((t) => ({ id: t._id.toString(), name: t.name, station: t.station ?? '' })),
    totals: {
      devices: handovers.length,
      rows: rows.length,
      ...newestHandover(rows),
    },
    truncated: hasMore,
  };
}

/**
 * Brings the devices in. mappings is { groupKey: technicianId } for the people
 * who chose a technician by hand; exact and remembered matches apply by themselves.
 * Suggested matches and unknown names are only imported when mapped.
 */
export async function applyShezzSync({ mappings = {}, notFitted = [] } = {}, actor) {
  const { rows } = await fetchHandovers();
  return applyHandovers(rows, { mappings, notFitted }, actor, 'Shezz Traders');
}

export async function applyHandovers(rows, { mappings = {}, notFitted = [] } = {}, actor, sourceLabel = 'Shezz Traders') {
  await refreshPortals();
  const technicians = await Technician.find({ active: true });
  const testNames = await loadTestNames();
  await releaseTestNamedDevices(technicians, testNames);
  /* Devices the person unticked on the review are test objects: stay in stock, and their portal names are remembered. */
  const keepInStock = new Set((Array.isArray(notFitted) ? notFitted : []).map((value) => String(value).trim()));
  const testSeen = [];
  const byId = new Map(technicians.map((t) => [t._id.toString(), t]));

  const summary = { created: 0, reassigned: 0, unchanged: 0, fitted: 0, invalid: 0, skippedNames: [], simBound: 0, simNotes: [], usedOnVehicle: 0 };

  for (const group of groupByRecipient(latestPerImei(rows))) {
    let technician = null;
    const chosen = mappings[group.key];
    if (chosen) {
      technician = byId.get(String(chosen)) ?? null;
      if (!technician) throw makeError(errorCodes.VALIDATION_ERROR, `Choose an active technician for ${group.shezzName}.`);
    } else {
      const match = matchTechnician(group.shezzName, technicians);
      if (match.how === 'exact' || match.how === 'alias') technician = match.technician;
    }

    if (!technician) {
      summary.skippedNames.push(group.shezzName);
      continue;
    }

    for (const row of group.rows) {
      const imei = String(row.imei).trim();
      if (!validImei(imei)) { summary.invalid += 1; continue; }

      const source = [row.invoiceNumber && `Shezz invoice ${row.invoiceNumber}`, row.boxCode && `box ${row.boxCode}`].filter(Boolean).join(', ');
      let device = await Device.findOne({ imei });

      if (!device) {
        device = await Device.create({
          imei,
          model: row.productName || undefined,
          station: technician.station || undefined,
          technician: technician._id,
          status: 'assigned',
          notes: source ? `Imported from ${sourceLabel} (${source}).` : `Imported from ${sourceLabel}.`,
          createdBy: actor?.id,
        });
        summary.created += 1;
      } else if (device.job || device.usedOn?.vrn) {
        summary.fitted += 1;
      } else if (device.technician?.toString() === technician._id.toString() && device.status === 'assigned') {
        summary.unchanged += 1;
      } else {
        device.technician = technician._id;
        device.status = 'assigned';
        await device.save();
        if (device.simNumber) {
          await Sim.updateOne({ number: device.simNumber, job: { $in: [null, undefined] } }, { $set: { technician: technician._id, status: 'assigned' } });
        }
        summary.reassigned += 1;
      }

      /* A device the portal already shows working on a customer's vehicle is not stock: tag it with that VRN. */
      if (!device.job && !device.usedOn?.vrn) {
        const live = vehicleOnPortal(imei, technicians, testNames);
        if (live && keepInStock.has(imei)) {
          testSeen.push(live.plate || live.name);
        } else if (live) {
          device.status = 'installed';
          device.usedOn = { vrn: live.plate || live.name, portalSource: live.portalSource, markedAt: new Date() };
          await device.save();
          summary.usedOnVehicle += 1;
        }
      }

      /* The SIM the portal has for this device, bound only where that is safe. */
      if (row.sim && !device.job && !device.usedOn?.vrn) {
        const result = await bindPortalSim(device, technician, row.sim);
        if (result.outcome === 'bound') summary.simBound += 1;
        else if (result.detail) summary.simNotes.push(`${imei}: ${result.detail}`);
      }
    }

    // Remember a hand-picked spelling so the same name matches by itself next time.
    if (chosen) {
      const alias = normalizeName(group.shezzName);
      const known = [technician.name, ...(technician.aliases ?? [])].map(normalizeName);
      if (alias && !known.includes(alias)) {
        technician.aliases = [...(technician.aliases ?? []), group.shezzName];
        await technician.save();
      }
    }
  }

  if (testSeen.length) summary.testNamesRemembered = await rememberTestNames(testSeen, actor);
  return summary;
}
