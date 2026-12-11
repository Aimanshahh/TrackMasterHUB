import mongoose from 'mongoose';

import Device from '../../models/Device.js';
import Job, { jobStatusLabels } from '../../models/Job.js';
import Sim from '../../models/Sim.js';
import Technician from '../../models/Technician.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { recordActivity } from '../activity/activity.log.js';
import { notifyUser } from '../notifications/notifications.service.js';

const nameOf = (user) => String(user?.name ?? user?.email ?? '').trim();
const OPEN = ['unassigned', 'assigned', 'scheduled', 'in_progress'];
const clean = (value, max) => String(value ?? '').trim().slice(0, max);

const transferRow = (job) => ({
  id: job._id.toString(),
  reference: job.reference,
  customerName: job.customerName ?? '',
  phone: job.phone ?? '',
  from: { jobId: job.transfer?.from?.toString() ?? null, registration: job.transfer?.fromRegistration ?? '', label: job.transfer?.fromLabel ?? '' },
  to: { registration: job.vehicle?.registration ?? '', label: job.vehicle?.label ?? '' },
  imei: job.deviceImei ?? '',
  simNumber: job.simNumber ?? '',
  fee: job.quotedPrice ?? null,
  technician: job.technician?.name ? { id: job.technician._id.toString(), name: job.technician.name } : null,
  status: job.status,
  statusLabel: jobStatusLabels[job.status] ?? job.status,
  note: job.notes ?? '',
  loggedAt: job.createdAt?.toISOString?.() ?? null,
  completedAt: job.completedAt?.toISOString?.() ?? null,
});

/**
 * Moves one customer's device from the vehicle it is on to another vehicle, as a single job. The device and SIM
 * never go back to stock: they are handed to the new job, and the old vehicle shows "moved". The technician takes
 * the device off, fits it on the new vehicle and tests it like any installation, and Operations approves it.
 */
export async function createTransferJob(input, actor) {
  const jobId = String(input?.jobId ?? '');
  if (!mongoose.isValidObjectId(jobId)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the vehicle the device is on now.');
  if (!mongoose.isValidObjectId(String(input?.technicianId ?? ''))) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the technician who will do the transfer.');
  const registration = clean(input?.registration, 60).toUpperCase();
  if (!registration) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the registration number of the vehicle it is moving to.');

  const fee = input?.fee === undefined || input.fee === '' || input.fee === null ? null : Number(input.fee);
  if (fee !== null && (!Number.isFinite(fee) || fee < 0)) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid transfer charge, or leave it empty.');

  const technician = await Technician.findById(input.technicianId);
  if (!technician || !technician.active) throw makeError(errorCodes.VALIDATION_ERROR, 'That technician is not available.');
  const from = await Job.findById(jobId);
  if (!from || from.requestType !== 'new_installation') throw makeError(errorCodes.NOT_FOUND, 'No vehicle matches that record.', 404);
  if (from.deviceRemoval?.removal || from.deviceRemoval?.transferredTo) throw makeError(errorCodes.CONFLICT, 'The device is no longer on this vehicle.', 409);
  if (!from.deviceImei) throw makeError(errorCodes.VALIDATION_ERROR, 'This vehicle has no device recorded, so there is nothing to move.');
  if (String(from.vehicle?.registration ?? '').trim().toUpperCase() === registration) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'The new vehicle has the same registration as the old one.');
  }
  const busy = await Job.exists({ status: { $in: OPEN }, $or: [{ removalFor: from._id }, { redoFor: from._id }, { 'transfer.from': from._id }] });
  if (busy) throw makeError(errorCodes.CONFLICT, 'A removal, redo or transfer is already open for this vehicle.', 409);

  const now = new Date();
  const who = nameOf(actor);
  const job = await Job.create({
    customer: from.customer,
    customerName: from.customerName,
    phone: from.phone,
    requestType: 'new_installation',
    transfer: { from: from._id, fromRegistration: from.vehicle?.registration, fromLabel: from.vehicle?.label },
    vehicle: { registration, label: clean(input?.label, 120), station: technician.station || from.vehicle?.station },
    deviceImei: from.deviceImei,
    simNumber: from.simNumber,
    technician: technician._id,
    status: 'assigned',
    packageKey: from.packageKey,
    packageChecklist: from.packageChecklist,
    quotedPrice: fee,
    notes: clean(input?.note, 500),
    createdBy: actor.id,
    history: [{ status: 'assigned', note: `Transfer from ${from.vehicle?.registration ?? 'the old vehicle'} to ${registration}, logged by ${who} and assigned to ${technician.name}.`, at: now, by: actor.id, byName: who }],
  });

  await Device.updateOne({ imei: from.deviceImei }, { $set: { job: job._id, status: 'assigned', technician: technician._id } });
  if (from.simNumber) await Sim.updateOne({ number: from.simNumber }, { $set: { job: job._id, status: 'assigned', technician: technician._id } });
  await Job.updateOne({ _id: from._id }, { $set: { 'deviceRemoval.imei': from.deviceImei, 'deviceRemoval.at': now, 'deviceRemoval.byName': who, 'deviceRemoval.transferredTo': job._id } });

  if (technician.user) {
    await notifyUser({
      userId: technician.user,
      type: 'installation.assigned',
      title: `Device transfer · ${from.vehicle?.registration ?? ''} → ${registration}`,
      body: `${job.customerName ?? 'Customer'}: take the device off ${from.vehicle?.registration ?? 'the old vehicle'} and fit it on ${registration}.`,
      link: `/technician/installations/${job._id}`,
      meta: { reference: job.reference, recordId: job._id.toString(), status: 'assigned', station: job.vehicle?.station ?? '' },
    }).catch(() => {});
  }
  await recordActivity({
    actor: actor.id,
    type: 'job.status_changed',
    label: `Device transfer · ${from.vehicle?.registration ?? ''} → ${registration}`,
    description: `${who} moved ${from.deviceImei} for ${job.customerName ?? 'the customer'} to a new vehicle.`,
    recordId: job.customer,
  });
  return transferRow(await Job.findById(job._id).populate('technician', 'name'));
}

export async function listTransferJobs() {
  const rows = await Job.find({ 'transfer.from': { $exists: true } }).sort({ createdAt: -1 }).limit(200).populate('technician', 'name').populate('createdBy', 'name role');
  return rows.map(transferRow);
}

/** An open transfer can be called off: the device goes back to the old vehicle exactly as it was. */
export async function cancelTransferJob(id, actor) {
  const job = await Job.findOne({ _id: id, 'transfer.from': { $exists: true }, status: { $in: ['unassigned', 'assigned', 'scheduled'] } });
  if (!job) throw makeError(errorCodes.CONFLICT, 'That transfer has already started, is done, or does not exist.', 409);
  const from = await Job.findById(job.transfer.from);
  if (from) {
    await Device.updateOne({ imei: job.deviceImei }, { $set: { job: from._id, status: 'installed', technician: from.technician ?? null } });
    if (job.simNumber) await Sim.updateOne({ number: job.simNumber }, { $set: { job: from._id, status: 'installed', technician: from.technician ?? null } });
    await Job.updateOne({ _id: from._id }, { $unset: { deviceRemoval: 1 } });
  }
  job.status = 'cancelled';
  job.history.push({ status: 'cancelled', note: `Transfer cancelled by ${nameOf(actor)}; the device stays on ${job.transfer.fromRegistration ?? 'the old vehicle'}.`, at: new Date(), by: actor.id, byName: nameOf(actor) });
  await job.save();
  return transferRow(await Job.findById(job._id).populate('technician', 'name'));
}
