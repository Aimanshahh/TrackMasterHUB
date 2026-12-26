import mongoose from 'mongoose';

import Invoice from '../../models/Invoice.js';
import Job, { jobStatusLabels } from '../../models/Job.js';
import Technician from '../../models/Technician.js';
import TechnicianEarning from '../../models/TechnicianEarning.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { recordActivity } from '../activity/activity.log.js';
import { createInvoice } from '../billing/billing.service.js';
import { notifyUser } from '../notifications/notifications.service.js';

const nameOf = (user) => String(user?.name ?? user?.email ?? '').trim();
const OPEN = ['unassigned', 'assigned', 'scheduled', 'in_progress'];

export const redoJobRow = (job, { withMoney = true } = {}) => ({
  id: job._id.toString(),
  reference: job.reference,
  installationJobId: job.redoFor?.toString() ?? null,
  registration: job.vehicle?.registration ?? '',
  vehicleLabel: job.vehicle?.label ?? '',
  customerName: job.customerName ?? '',
  phone: job.phone ?? '',
  imei: job.deviceImei ?? '',
  technician: job.technician?.name ? { id: job.technician._id.toString(), name: job.technician.name } : null,
  status: job.status,
  statusLabel: jobStatusLabels[job.status] ?? job.status,
  fault: job.redo?.fault ?? 'company',
  reason: job.redo?.reason ?? '',
  workDone: job.redo?.workDone ?? '',
  note: job.notes ?? '',
  ...(withMoney ? { charge: job.redo?.charge ?? 0, invoiceId: job.redo?.invoice?.toString?.() ?? null } : {}),
  loggedAt: job.createdAt?.toISOString?.() ?? null,
  completedAt: job.completedAt?.toISOString?.() ?? null,
});

/**
 * Operations sends a technician back to an installed vehicle. A redo caused by us
 * (fault: company) is free. One caused by the customer is charged: an invoice for
 * the charge is drafted for the manager to issue, like any other invoice.
 */
export async function createRedoJob(input, actor) {
  const jobId = String(input?.jobId ?? '');
  if (!mongoose.isValidObjectId(jobId)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the vehicle that needs the redo.');
  if (!mongoose.isValidObjectId(String(input?.technicianId ?? ''))) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the technician who will do the redo.');
  const fault = input?.fault === 'customer' ? 'customer' : input?.fault === 'company' ? 'company' : null;
  if (!fault) throw makeError(errorCodes.VALIDATION_ERROR, 'Say whose fault the redo is: ours (free) or the customer’s (charged).');
  const reason = String(input?.reason ?? '').trim().slice(0, 300);
  if (reason.length < 3) throw makeError(errorCodes.VALIDATION_ERROR, 'Write what the redo is for.');
  let charge = 0;
  if (fault === 'customer') {
    charge = Math.round(Number(input?.charge) * 100) / 100;
    if (!Number.isFinite(charge) || charge <= 0) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the amount to charge the customer for this redo.');
  }

  const technician = await Technician.findById(input.technicianId);
  if (!technician || !technician.active) throw makeError(errorCodes.VALIDATION_ERROR, 'That technician is not available.');
  const install = await Job.findById(jobId);
  if (!install || install.requestType !== 'new_installation') throw makeError(errorCodes.NOT_FOUND, 'No vehicle matches that record.', 404);
  if (install.deviceRemoval?.removal) throw makeError(errorCodes.CONFLICT, 'The device on this vehicle was already removed, so there is nothing to redo.', 409);
  if (await Job.exists({ requestType: 'redo', redoFor: install._id, status: { $in: OPEN } })) {
    throw makeError(errorCodes.CONFLICT, 'A redo is already open for this vehicle.', 409);
  }

  const now = new Date();
  const job = await Job.create({
    customer: install.customer,
    customerName: install.customerName,
    phone: install.phone,
    requestType: 'redo',
    redoFor: install._id,
    redo: { fault, reason, charge: fault === 'customer' ? charge : 0 },
    vehicle: { label: install.vehicle?.label, registration: install.vehicle?.registration, station: install.vehicle?.station },
    deviceImei: install.deviceImei,
    simNumber: install.simNumber,
    technician: technician._id,
    status: 'assigned',
    notes: String(input?.note ?? '').trim().slice(0, 500),
    createdBy: actor.id,
    history: [{ status: 'assigned', note: `Redo (${fault === 'customer' ? 'customer’s fault, charged' : 'our fault, free'}) logged by ${nameOf(actor)} and assigned to ${technician.name}. Reason: ${reason}`, at: now, by: actor.id, byName: nameOf(actor) }],
  });

  if (fault === 'customer') {
    try {
      const invoice = await createInvoice({ jobId: job._id.toString(), amount: charge, kind: 'redo', notes: `Redo: ${reason}` }, actor);
      await Job.updateOne({ _id: job._id }, { $set: { 'redo.invoice': invoice.id } });
    } catch (error) {
      await Job.deleteOne({ _id: job._id });
      throw error;
    }
  }

  if (technician.user) {
    await notifyUser({
      userId: technician.user,
      type: 'installation.assigned',
      title: `Redo · ${job.vehicle?.registration ?? ''}`,
      body: `${job.customerName ?? 'Customer'}: ${reason}`,
      link: `/technician/installations/${job._id}`,
      meta: { reference: job.reference, recordId: job._id.toString(), status: 'assigned', station: job.vehicle?.station ?? '' },
    }).catch(() => {});
  }
  return redoJobRow(await Job.findById(job._id).populate('technician', 'name'));
}

export async function listRedoJobs() {
  const rows = await Job.find({ requestType: 'redo', 'redo.complaint': { $exists: false } }).sort({ createdAt: -1 }).limit(200).populate('technician', 'name').populate('createdBy', 'name role');
  return rows.map((row) => redoJobRow(row));
}

/** An open redo can be cancelled; its draft invoice (if any) is cancelled with it. */
export async function cancelRedoJob(id, actor) {
  const job = await Job.findOneAndUpdate(
    { _id: id, requestType: 'redo', status: { $in: OPEN } },
    { $set: { status: 'cancelled' }, $push: { history: { status: 'cancelled', note: `Redo cancelled by ${nameOf(actor)}.`, at: new Date(), by: actor.id, byName: nameOf(actor) } } },
    { new: true },
  ).populate('technician', 'name');
  if (!job) throw makeError(errorCodes.CONFLICT, 'That redo is already done or does not exist.', 409);
  if (job.redo?.invoice) {
    await Invoice.updateOne({ _id: job.redo.invoice, status: 'draft' }, { $set: { status: 'cancelled', cancelledAt: new Date(), cancelReason: 'The redo was cancelled.' } });
  }
  return redoJobRow(job);
}

/** The technician says what was done and closes the redo; they are paid the redo rate. */
export async function confirmRedo(user, jobId, input, technician) {
  if (!mongoose.isValidObjectId(String(jobId))) throw makeError(errorCodes.NOT_FOUND, 'No redo matches that id.', 404);
  const job = await Job.findById(jobId);
  if (!job || job.requestType !== 'redo') throw makeError(errorCodes.NOT_FOUND, 'No redo matches that id.', 404);
  if (job.technician?.toString() !== technician._id.toString()) throw makeError(errorCodes.FORBIDDEN, 'That redo is not assigned to you.', 403);
  if (job.redo?.complaint) throw makeError(errorCodes.CONFLICT, 'This REDO comes from a complaint. Submit the full inspection report instead.', 409);
  if (job.status === 'completed') throw makeError(errorCodes.CONFLICT, 'This redo is already confirmed.', 409);
  if (job.status === 'cancelled') throw makeError(errorCodes.CONFLICT, 'This redo was cancelled.', 409);

  const workDone = String(input?.workDone ?? '').trim().slice(0, 500);
  if (workDone.length < 3) throw makeError(errorCodes.VALIDATION_ERROR, 'Write briefly what you did on the vehicle.');

  const now = new Date();
  const claimed = await Job.findOneAndUpdate(
    { _id: job._id, status: { $in: OPEN } },
    { $set: { status: 'completed', completedAt: now, 'redo.workDone': workDone } },
  );
  if (!claimed) throw makeError(errorCodes.CONFLICT, 'This redo is already confirmed.', 409);

  const rate = Number(technician.rates?.redo);
  let earned = null;
  if (Number.isFinite(rate) && rate > 0) {
    earned = await TechnicianEarning.create({
      technician: technician._id,
      job: job._id,
      customerName: job.customerName ?? '',
      vehicleRegistration: job.vehicle?.registration ?? '',
      type: 'redo',
      rate,
      amount: rate,
      approvedBy: user.id,
      approvedByName: nameOf(user),
      earnedAt: now,
    });
  }
  await Job.updateOne({ _id: job._id }, { $push: { history: { status: 'completed', note: earned ? `Redo done by the technician: ${workDone}. Earning ${rate} recorded.` : `Redo done by the technician: ${workDone}. No redo rate is set for this technician, so no earning was created.`, at: now, by: user.id, byName: nameOf(user) } } });

  await recordActivity({
    actor: user.id,
    type: 'job.status_changed',
    label: `Redo done · ${job.vehicle?.registration ?? ''}`,
    description: `${technician.name}: ${workDone}`,
    recordId: job.customer,
  });
  return { id: job._id.toString(), earned: Boolean(earned) };
}
