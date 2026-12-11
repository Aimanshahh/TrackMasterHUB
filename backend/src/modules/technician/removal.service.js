import mongoose from 'mongoose';

import Device from '../../models/Device.js';
import DeviceRemoval from '../../models/DeviceRemoval.js';
import Job, { jobStatusLabels } from '../../models/Job.js';
import Sim from '../../models/Sim.js';
import Technician from '../../models/Technician.js';
import TechnicianEarning from '../../models/TechnicianEarning.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { recordActivity } from '../activity/activity.log.js';
import { notifyUser } from '../notifications/notifications.service.js';

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameOf = (user) => String(user?.name ?? user?.email ?? '').trim();
const OPEN = ['unassigned', 'assigned', 'scheduled', 'in_progress'];

/** A device counts as on the vehicle once the technician has submitted it, until it is removed. */
const ON_VEHICLE = {
  requestType: 'new_installation',
  'deviceRemoval.removal': { $exists: false },
  'deviceRemoval.transferredTo': { $exists: false },
  deviceImei: { $exists: true, $ne: '' },
  $or: [{ status: 'completed' }, { status: 'in_progress', 'testing.submittedAt': { $exists: true } }],
};

export async function currentTechnician(user) {
  const technician = await Technician.findOne({ user: user?.id });
  if (!technician || !technician.active) {
    throw makeError(errorCodes.FORBIDDEN, 'This login is not linked to an active technician record.', 403);
  }
  return technician;
}

const vehicleRow = (job) => ({
  jobId: job._id.toString(),
  reference: job.reference,
  registration: job.vehicle?.registration ?? '',
  vehicleLabel: job.vehicle?.label ?? '',
  customerName: job.customerName ?? '',
  phone: job.phone ?? '',
  imei: job.deviceImei ?? '',
  simNumber: job.simNumber ?? '',
  installedAt: (job.completedAt ?? job.testing?.submittedAt ?? job.updatedAt)?.toISOString?.() ?? null,
});

/* ------------------------------------------------ Operations: log a removal */

/** Vehicles that currently carry one of our devices, found by plate, customer, phone or IMEI. */
export async function searchInstalledVehicles(q) {
  const text = String(q ?? '').trim();
  if (text.length < 2) return [];
  const loose = [...text.replace(/[^A-Za-z0-9]/g, '')].map(escapeRegex).join('[^A-Za-z0-9]*');
  const regex = new RegExp(escapeRegex(text), 'i');
  const jobs = await Job.find({
    ...ON_VEHICLE,
    $and: [{ $or: [
      { 'vehicle.registration': new RegExp(loose, 'i') },
      { customerName: regex }, { phone: regex }, { deviceImei: regex }, { 'vehicle.label': regex },
    ] }],
  }).sort({ completedAt: -1 }).limit(20);
  const ids = jobs.map((j) => j._id);
  const openTransfers = await Job.find({ 'transfer.from': { $in: ids }, status: { $in: OPEN } }).select('transfer.from').lean();
  const withOpenTransfer = new Set(openTransfers.map((row) => row.transfer.from.toString()));
  const open = await Job.find({ requestType: 'removal', status: { $in: OPEN }, removalFor: { $in: ids } }).select('removalFor').lean();
  const openRedo = await Job.find({ requestType: 'redo', status: { $in: OPEN }, redoFor: { $in: ids } }).select('redoFor').lean();
  const withOpenRemoval = new Set(open.map((row) => row.removalFor.toString()));
  const withOpenRedo = new Set(openRedo.map((row) => row.redoFor.toString()));
  return jobs.map((job) => ({ ...vehicleRow(job), removalLogged: withOpenRemoval.has(job._id.toString()) || withOpenTransfer.has(job._id.toString()), redoLogged: withOpenRedo.has(job._id.toString()) }));
}

const removalJobRow = (job) => ({
  id: job._id.toString(),
  reference: job.reference,
  installationJobId: job.removalFor?.toString() ?? null,
  registration: job.vehicle?.registration ?? '',
  vehicleLabel: job.vehicle?.label ?? '',
  customerName: job.customerName ?? '',
  phone: job.phone ?? '',
  imei: job.deviceImei ?? '',
  simNumber: job.simNumber ?? '',
  technician: job.technician?.name ? { id: job.technician._id.toString(), name: job.technician.name } : null,
  status: job.status,
  statusLabel: jobStatusLabels[job.status] ?? job.status,
  note: job.notes ?? '',
  loggedAt: job.createdAt?.toISOString?.() ?? null,
  completedAt: job.completedAt?.toISOString?.() ?? null,
});

/** Operations logs a removal for an installed vehicle and gives it to a technician, like an installation job. */
export async function createRemovalJob(input, actor) {
  const jobId = String(input?.jobId ?? '');
  if (!mongoose.isValidObjectId(jobId)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the vehicle the device will be removed from.');
  if (!mongoose.isValidObjectId(String(input?.technicianId ?? ''))) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the technician who will remove it.');

  const technician = await Technician.findById(input.technicianId);
  if (!technician || !technician.active) throw makeError(errorCodes.VALIDATION_ERROR, 'That technician is not available.');
  const install = await Job.findById(jobId);
  if (!install || install.requestType !== 'new_installation') throw makeError(errorCodes.NOT_FOUND, 'No vehicle matches that record.', 404);
  if (install.deviceRemoval?.removal) throw makeError(errorCodes.CONFLICT, 'The device on this vehicle was already removed.', 409);
  if (install.deviceRemoval?.transferredTo) throw makeError(errorCodes.CONFLICT, 'The device on this vehicle was moved to another vehicle.', 409);
  if (!install.deviceImei) throw makeError(errorCodes.VALIDATION_ERROR, 'This vehicle has no device recorded, so there is nothing to remove.');
  if (await Job.exists({ requestType: 'removal', removalFor: install._id, status: { $in: OPEN } })) {
    throw makeError(errorCodes.CONFLICT, 'A removal is already logged for this vehicle.', 409);
  }

  const now = new Date();
  const job = await Job.create({
    customer: install.customer,
    customerName: install.customerName,
    phone: install.phone,
    requestType: 'removal',
    removalFor: install._id,
    vehicle: { label: install.vehicle?.label, registration: install.vehicle?.registration, station: install.vehicle?.station },
    deviceImei: install.deviceImei,
    simNumber: install.simNumber,
    technician: technician._id,
    status: 'assigned',
    notes: String(input?.note ?? '').trim().slice(0, 500),
    createdBy: actor.id,
    history: [{ status: 'assigned', note: `Removal logged by ${nameOf(actor)} and assigned to ${technician.name}.`, at: now, by: actor.id, byName: nameOf(actor) }],
  });

  if (technician.user) {
    await notifyUser({
      userId: technician.user,
      type: 'installation.assigned',
      title: `Device removal · ${job.vehicle?.registration ?? ''}`,
      body: `${job.customerName ?? 'Customer'}: take the device off this vehicle.`,
      link: `/technician/installations/${job._id}`,
      meta: { reference: job.reference, recordId: job._id.toString(), status: 'assigned', station: job.vehicle?.station ?? '' },
    }).catch(() => {});
  }
  return removalJobRow(await Job.findById(job._id).populate('technician', 'name'));
}

export async function listRemovalJobs() {
  const rows = await Job.find({ requestType: 'removal' }).sort({ createdAt: -1 }).limit(200).populate('technician', 'name').populate('createdBy', 'name role');
  return rows.map(removalJobRow);
}

/** Only an open removal can be cancelled; one the technician confirmed is a record, not a plan. */
export async function cancelRemovalJob(id, actor) {
  const job = await Job.findOneAndUpdate(
    { _id: id, requestType: 'removal', status: { $in: OPEN } },
    { $set: { status: 'cancelled' }, $push: { history: { status: 'cancelled', note: `Removal cancelled by ${nameOf(actor)}.`, at: new Date(), by: actor.id, byName: nameOf(actor) } } },
    { new: true },
  ).populate('technician', 'name');
  if (!job) throw makeError(errorCodes.CONFLICT, 'That removal is already done or does not exist.', 409);
  return removalJobRow(job);
}

/**
 * Undoes a removal that should not have happened (a test, or a mistake): the device and SIM go back on the
 * vehicle they came off, the removal record and the technician's removal earning are deleted, and the
 * removal job disappears. Nothing about the customer or the installation changes.
 */
export async function reverseRemovalJob(id, actor) {
  if (!mongoose.isValidObjectId(String(id))) throw makeError(errorCodes.NOT_FOUND, 'No removal matches that id.', 404);
  const removalJob = await Job.findById(id);
  if (!removalJob || removalJob.requestType !== 'removal') throw makeError(errorCodes.NOT_FOUND, 'No removal matches that id.', 404);

  const removal = await DeviceRemoval.findOne({ removalJob: removalJob._id });
  const result = { restored: false, imei: '', registration: '' };

  if (removal) {
    const install = await Job.findById(removal.job);
    result.imei = removal.imei;
    result.registration = removal.registration ?? '';
    if (install) {
      const device = await Device.findOne({ imei: removal.imei });
      if (device) {
        device.job = install._id;
        device.status = 'installed';
        device.installedAt = install.completedAt ?? device.installedAt;
        if (install.technician) device.technician = install.technician;
        await device.save();
      }
      if (removal.simNumber) {
        const sim = await Sim.findOne({ number: removal.simNumber });
        if (sim) {
          sim.job = install._id;
          sim.status = 'installed';
          sim.installedAt = install.completedAt ?? sim.installedAt;
          if (install.technician) sim.technician = install.technician;
          await sim.save();
        }
      }
      await Job.updateOne({ _id: install._id }, { $unset: { deviceRemoval: 1 } });
      result.restored = true;
    }
    await DeviceRemoval.deleteOne({ _id: removal._id });
  }

  await TechnicianEarning.deleteMany({ job: removalJob._id, type: 'removal' });
  await Job.deleteOne({ _id: removalJob._id });
  await recordActivity({
    actor: actor.id,
    type: 'job.status_changed',
    label: `Removal undone · ${result.registration || removalJob.vehicle?.registration || ''}`,
    description: `${nameOf(actor)} undid a removal${result.imei ? ` of ${result.imei}` : ''}; the device is back on the vehicle.`,
    recordId: removalJob.customer,
  });
  return result;
}

/* ---------------------------------------------- Technician: confirm removal */

/**
 * The technician confirms the device is off the vehicle. The device and its SIM go
 * into that technician's stock, the removal is recorded once and the technician is
 * paid the removal rate. No testing is involved.
 */
export async function confirmRemoval(user, jobId, input) {
  const technician = await currentTechnician(user);
  if (!mongoose.isValidObjectId(String(jobId))) throw makeError(errorCodes.NOT_FOUND, 'No removal matches that id.', 404);
  const removalJob = await Job.findById(jobId);
  if (!removalJob || removalJob.requestType !== 'removal') throw makeError(errorCodes.NOT_FOUND, 'No removal matches that id.', 404);
  if (removalJob.technician?.toString() !== technician._id.toString()) throw makeError(errorCodes.FORBIDDEN, 'That removal is not assigned to you.', 403);
  if (removalJob.status === 'completed') throw makeError(errorCodes.CONFLICT, 'This removal is already confirmed.', 409);
  if (removalJob.status === 'cancelled') throw makeError(errorCodes.CONFLICT, 'This removal was cancelled.', 409);

  const install = await Job.findById(removalJob.removalFor);
  if (!install) throw makeError(errorCodes.NOT_FOUND, 'The installation this removal belongs to no longer exists.', 404);
  if (install.deviceRemoval?.removal) throw makeError(errorCodes.CONFLICT, 'The device on this vehicle was already removed.', 409);

  const typed = String(input?.imei ?? '').trim();
  const imei = install.deviceImei || typed;
  if (!/^\d{14,17}$/.test(imei)) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the IMEI of the device you removed (14 to 17 digits).');
  if (install.deviceImei && typed && typed !== install.deviceImei) {
    throw makeError(errorCodes.VALIDATION_ERROR, `This vehicle carries ${install.deviceImei}, not ${typed}. Check the IMEI on the device.`);
  }
  const simNumber = String(install.simNumber || input?.simNumber || '').trim();
  const now = new Date();

  /* Claim the removal job: only one request can move it to completed. */
  const claimed = await Job.findOneAndUpdate(
    { _id: removalJob._id, status: { $in: OPEN } },
    { $set: { status: 'completed', completedAt: now } },
  );
  if (!claimed) throw makeError(errorCodes.CONFLICT, 'This removal is already confirmed.', 409);
  const priorStatus = claimed.status;

  const removalId = new mongoose.Types.ObjectId();
  let removal;
  try {
    /* One removal per installation, by unique index: a repeat cannot add the device to stock twice. */
    try {
      removal = await DeviceRemoval.create({
        _id: removalId,
        job: install._id,
        removalJob: removalJob._id,
        registration: install.vehicle?.registration,
        vehicleLabel: install.vehicle?.label,
        customer: install.customer,
        customerName: install.customerName,
        phone: install.phone,
        imei,
        simNumber,
        technician: technician._id,
        technicianName: technician.name,
        removedAt: now,
        note: String(input?.note ?? '').trim().slice(0, 500),
      });
    } catch (error) {
      if (error?.code === 11000) throw makeError(errorCodes.CONFLICT, 'The device on this vehicle was already removed.', 409);
      throw error;
    }

    try {
      await Job.updateOne({ _id: install._id }, { $set: { 'deviceRemoval.removal': removalId, 'deviceRemoval.imei': imei, 'deviceRemoval.at': now, 'deviceRemoval.byName': nameOf(user) } });

      /* Stock +1 for the remover. The SIM pairing and the configured flag are kept as they were. */
      const device = await Device.findOne({ imei });
      if (device) {
        device.technician = technician._id;
        device.status = 'assigned';
        device.job = undefined;
        device.installedAt = undefined;
        if (simNumber && !device.simNumber) device.simNumber = simNumber;
        await device.save();
      } else {
        await Device.create({ imei, technician: technician._id, status: 'assigned', simNumber, assignedAt: now });
      }
      if (simNumber) {
        const sim = await Sim.findOne({ number: simNumber });
        if (sim) {
          sim.technician = technician._id;
          sim.status = 'assigned';
          sim.job = undefined;
          sim.installedAt = undefined;
          sim.deviceImei = imei;
          await sim.save();
        } else {
          await Sim.create({ number: simNumber, technician: technician._id, status: 'assigned', deviceImei: imei, assignedAt: now });
        }
      }
    } catch (error) {
      await DeviceRemoval.deleteOne({ _id: removalId });
      await Job.updateOne({ _id: install._id, 'deviceRemoval.removal': removalId }, { $unset: { deviceRemoval: 1 } });
      throw error;
    }
  } catch (error) {
    await Job.updateOne({ _id: removalJob._id }, { $set: { status: priorStatus }, $unset: { completedAt: 1 } });
    throw error;
  }

  /* Pay: the technician's removal rate at this moment is copied onto the earning. */
  const rate = Number(technician.rates?.removal);
  let earned = null;
  if (Number.isFinite(rate) && rate > 0) {
    earned = await TechnicianEarning.create({
      technician: technician._id,
      job: removalJob._id,
      customerName: install.customerName ?? '',
      vehicleRegistration: install.vehicle?.registration ?? '',
      type: 'removal',
      rate,
      amount: rate,
      approvedBy: user.id,
      approvedByName: nameOf(user),
      earnedAt: now,
    });
  }
  await Job.updateOne({ _id: removalJob._id }, { $push: { history: { status: 'completed', note: earned ? `Removal confirmed by the technician; device ${imei} is back in their stock. Earning ${rate} recorded.` : `Removal confirmed by the technician; device ${imei} is back in their stock. No removal rate is set for this technician, so no earning was created.`, at: now, by: user.id, byName: nameOf(user) } } });

  await recordActivity({
    actor: user.id,
    type: 'job.status_changed',
    label: `Device removed · ${install.vehicle?.registration ?? ''}`,
    description: `${technician.name} removed ${imei} from ${install.vehicle?.registration ?? 'a vehicle'}; it is back in their stock.`,
    recordId: install.customer,
  });
  return { ...removal.toApiJson(), earned: Boolean(earned) };
}

/* --------------------------------------------------------- Technician views */

export async function listRemovals(user) {
  const technician = await currentTechnician(user);
  const rows = await DeviceRemoval.find({ technician: technician._id }).sort({ removedAt: -1 }).limit(200);
  return rows.map((row) => row.toApiJson());
}

/** Installations this technician submitted, newest first; the install-side history. */
export async function listInstallations(user) {
  const technician = await currentTechnician(user);
  const jobs = await Job.find({
    technician: technician._id,
    requestType: 'new_installation',
    deviceImei: { $exists: true, $ne: '' },
    'testing.submittedAt': { $exists: true },
  }).sort({ 'testing.submittedAt': -1 }).limit(200);
  return jobs.map((job) => ({
    ...vehicleRow(job),
    submittedAt: job.testing.submittedAt?.toISOString() ?? null,
    approval: job.status === 'completed' ? 'approved' : (job.testing?.review?.status ?? 'pending'),
    removed: Boolean(job.deviceRemoval?.removal),
    removedAt: job.deviceRemoval?.at?.toISOString?.() ?? null,
  }));
}

