import Device from '../../models/Device.js';
import Technician from '../../models/Technician.js';
import TestName from '../../models/TestName.js';
import { getCustomerPortalDevice } from '../tracking/tracking.service.js';
import { isTechnicianTestName } from '../../utils/technicianMatch.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';

/** "SKORANGI MIC-2" and "skorangimic2" are the same name. */
export const testNameKey = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** The names people have marked as test objects, as a Set of keys. */
export async function loadTestNames() {
  const rows = await TestName.find({}).select('key').lean();
  return new Set(rows.map((row) => row.key));
}

/** Remembers portal names as test objects; returns how many were new. */
export async function rememberTestNames(names, actor) {
  let added = 0;
  for (const name of new Set(names.map((value) => String(value ?? '').trim()).filter(Boolean))) {
    const key = testNameKey(name);
    if (!key) continue;
    const result = await TestName.updateOne({ key }, { $setOnInsert: { key, label: name.slice(0, 80), createdBy: actor?.id } }, { upsert: true });
    if (result.upsertedCount) added += 1;
  }
  return added;
}

const isTest = (value, technicians, testNames) =>
  Boolean(value) && (isTechnicianTestName(value, technicians) || (testNames?.has(testNameKey(value)) ?? false));

/**
 * The customer vehicle the portal shows a device working on, or null.
 * A technician's own test object ("SHOAIB1") or a name operations marked as a test object is not a customer's
 * vehicle: the device is still stock, so it is not reported as fitted.
 */
export function vehicleOnPortal(imei, technicians, testNames) {
  const live = getCustomerPortalDevice(imei);
  if (!live) return null;
  if (isTest(live.plate, technicians, testNames) || isTest(live.name, technicians, testNames)) return null;
  return live;
}

/**
 * Puts back into the technician's stock any device that was earlier tagged "used on" a test name.
 * Only devices with no Hub job are touched. Safe to run again and again.
 */
export async function releaseTestNamedDevices(technicians, testNames) {
  const people = technicians ?? await Technician.find({}).select('name aliases');
  const names = testNames ?? await loadTestNames();
  const tagged = await Device.find({ job: null, 'usedOn.vrn': { $nin: ['', null] } }).select('technician usedOn status');
  let released = 0;
  for (const device of tagged) {
    if (!isTest(device.usedOn?.vrn, people, names)) continue;
    device.status = stockStatusAfter(device);
    device.usedOn = { vrn: '', portalSource: '', markedAt: undefined };
    await device.save();
    released += 1;
  }
  return released;
}

/** Back in stock: a device the Hub counted as fitted becomes stock again; any other status (faulty, out of service...) is kept. */
const stockStatusAfter = (device) => (device.status === 'installed' ? (device.technician ? 'assigned' : 'in_stock') : device.status);

/** Devices marked "used on" a vehicle outside the Hub (no job), for a one-time clean-up review. */
export async function listFittedOutside() {
  const devices = await Device.find({ job: null, 'usedOn.vrn': { $nin: ['', null] } })
    .populate('technician', 'name').sort({ 'usedOn.vrn': 1 }).limit(1000).lean();
  return devices.map((device) => ({
    id: device._id.toString(),
    imei: device.imei,
    vrn: device.usedOn?.vrn ?? '',
    technician: device.technician?.name ?? '',
    markedAt: device.usedOn?.markedAt ?? null,
  }));
}

/**
 * Takes devices back out of "used on a vehicle" into stock. With remember, the portal names they were tagged with
 * are saved as test names so the Hub never tags them again.
 */
export async function sendBackToStock({ deviceIds = [], remember = true } = {}, actor) {
  const ids = [...new Set((Array.isArray(deviceIds) ? deviceIds : []).map(String))];
  if (!ids.length) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose at least one device.');
  const devices = await Device.find({ _id: { $in: ids }, job: null, 'usedOn.vrn': { $nin: ['', null] } });
  const names = [];
  for (const device of devices) {
    names.push(device.usedOn.vrn);
    device.status = stockStatusAfter(device);
    device.usedOn = { vrn: '', portalSource: '', markedAt: undefined };
    await device.save();
  }
  const remembered = remember ? await rememberTestNames(names, actor) : 0;
  return { moved: devices.length, skipped: ids.length - devices.length, rememberedNames: remembered };
}
