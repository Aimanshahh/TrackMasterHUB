import Device from '../../models/Device.js';
import Technician from '../../models/Technician.js';
import { getCustomerPortalDevice, isInTechnicianStock } from '../tracking/tracking.service.js';
import { isTechnicianTestName } from '../../utils/technicianMatch.js';

/**
 * The customer vehicle the portal shows a device working on, or null.
 * A technician's own test object on the portal ("SHOAIB1", "Yaqoob 2") is not a customer's vehicle:
 * the device is still the technician's stock, so it is not reported as fitted.
 */
export function vehicleOnPortal(imei, technicians) {
  /* Still listed under the technician-stock account = still the technician's stock, whatever name it carries. */
  if (isInTechnicianStock(imei)) return null;
  const live = getCustomerPortalDevice(imei);
  if (!live) return null;
  if (isTechnicianTestName(live.plate, technicians) || isTechnicianTestName(live.name, technicians)) return null;
  return live;
}

/**
 * Puts back into the technician's stock any device that was earlier tagged "used on" a technician's test name.
 * Only devices with no Hub job are touched. Safe to run again and again.
 */
export async function releaseTestNamedDevices(technicians) {
  const people = technicians ?? await Technician.find({}).select('name aliases');
  const tagged = await Device.find({ job: null, status: 'installed', 'usedOn.vrn': { $nin: ['', null] } }).select('technician usedOn');
  let released = 0;
  for (const device of tagged) {
    if (!isTechnicianTestName(device.usedOn?.vrn, people)) continue;
    device.status = device.technician ? 'assigned' : 'in_stock';
    device.usedOn = { vrn: '', portalSource: '', markedAt: undefined };
    await device.save();
    released += 1;
  }
  return released;
}
