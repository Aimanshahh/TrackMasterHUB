import mongoose from 'mongoose';

import Complaint from '../../models/Complaint.js';
import Device from '../../models/Device.js';
import Invoice from '../../models/Invoice.js';
import Job, { REDO_STAGES, redoStageLabels } from '../../models/Job.js';
import RedoPhoto, { PHOTO_LABELS } from '../../models/RedoPhoto.js';
import Sim from '../../models/Sim.js';
import Technician from '../../models/Technician.js';
import TechnicianEarning from '../../models/TechnicianEarning.js';
import TimelineEvent from '../../models/TimelineEvent.js';
import User from '../../models/User.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { sendWhatsAppUpdate } from '../../utils/whatsappGateway.js';
import { recordActivity } from '../activity/activity.log.js';
import { createInvoice } from '../billing/billing.service.js';
import { queueComplaintMessages } from '../messaging/messaging.service.js';
import { notifyUser } from '../notifications/notifications.service.js';

export const WORK_CATEGORIES = [
  'Wiring repaired', 'Loose connection fixed', 'Power supply connection corrected', 'Ground connection repaired',
  'Ignition wiring corrected', 'Relay checked', 'Relay replaced', 'Fuse checked', 'Fuse replaced', 'Device repositioned',
  'Device connections secured', 'Antenna or placement checked', 'General inspection', 'Other',
];
export const OUTCOMES = ['completed', 'unable_to_resolve', 'requires_further_visit'];
const OPEN_STAGES = ['pending_scheduling', 'scheduled', 'in_progress'];
const REVIEWABLE = ['completed', 'unable_to_resolve', 'requires_further_visit'];
const COMPLAINT_OPEN = ['open', 'assigned', 'in_progress', 'waiting_customer'];
const MAX_PHOTOS = 12;
const MAX_PHOTO_CHARS = 900_000;

const nameOf = (user) => String(user?.name ?? user?.email ?? '').trim();
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const iso = (value) => (value ? new Date(value).toISOString() : null);
const redoLink = (job) => `/operations/redos?open=${job._id}`;

/* ---------------------------------------------------------------- shapes */

export function reportOf(job) {
  const r = job.redo?.report ?? {};
  return {
    startedAt: iso(r.startedAt), startedByName: r.startedByName ?? '', workCategories: r.workCategories ?? [], problem: r.problem ?? '',
    findings: r.findings ?? '', workPerformed: r.workPerformed ?? '', actionsTaken: r.actionsTaken ?? '', finalResult: r.finalResult ?? '',
    remarks: r.remarks ?? '', outcome: r.outcome ?? null, submittedAt: iso(r.submittedAt),
    deviceReplaced: Boolean(r.deviceReplaced), oldImei: r.oldImei ?? '', newImei: r.newImei ?? '', deviceReason: r.deviceReason ?? '', deviceRemarks: r.deviceRemarks ?? '',
    simReplaced: Boolean(r.simReplaced), oldSim: r.oldSim ?? '', newSim: r.newSim ?? '', simReason: r.simReason ?? '', simRemarks: r.simRemarks ?? '',
  };
}

export function redoRow(job) {
  const redo = job.redo ?? {};
  return {
    id: job._id.toString(),
    reference: job.reference,
    complaintId: redo.complaint?.toString() ?? null,
    complaintReference: redo.complaintReference ?? '',
    complaint: redo.complaintText ?? '',
    installationJobId: job.redoFor?.toString() ?? null,
    customerId: job.customer?.toString() ?? null,
    customerName: job.customerName ?? '',
    phone: job.phone ?? '',
    registration: job.vehicle?.registration ?? '',
    vehicleLabel: job.vehicle?.label ?? '',
    reason: redo.reason ?? '',
    fault: redo.fault ?? 'company',
    pushedAt: iso(redo.pushedAt),
    pushedByName: redo.pushedByName ?? '',
    stage: redo.stage ?? 'pending_scheduling',
    stageLabel: redoStageLabels[redo.stage ?? 'pending_scheduling'] ?? '',
    technician: job.technician?.name ? { id: job.technician._id.toString(), name: job.technician.name } : null,
    scheduledAt: iso(job.scheduledAt),
    scheduledByName: redo.scheduledByName ?? '',
    scheduledOn: iso(redo.scheduledOn),
    scheduleRemarks: redo.scheduleRemarks ?? '',
    cancelRemarks: redo.cancelRemarks ?? '',
    deviceImei: job.deviceImei ?? '',
    simNumber: job.simNumber ?? '',
    review: redo.review?.decision ? { decision: redo.review.decision, remarks: redo.review.remarks ?? '', byName: redo.review.byName ?? '', at: iso(redo.review.at) } : null,
    previousRedoId: redo.previousRedo?.toString() ?? null,
  };
}

async function deviceSimHistory(installationId) {
  if (!installationId) return { devices: [], sims: [] };
  const [devices, sims] = await Promise.all([
    Device.find({ 'history.job': installationId }).select('imei status history'),
    Sim.find({ 'history.job': installationId }).select('number status history'),
  ]);
  const pick = (rows, key) => rows.flatMap((row) => row.history.filter((h) => String(h.job) === String(installationId)).map((h) => ({ [key]: row[key], status: row.status, action: h.action, other: h.other ?? '', note: h.note ?? '', at: iso(h.at), byName: h.byName ?? '' })));
  return { devices: pick(devices, 'imei'), sims: pick(sims, 'number') };
}

async function photosOf(jobId) {
  const rows = await RedoPhoto.find({ job: jobId }).sort({ createdAt: 1 }).select('-dataUrl');
  return rows.map((row) => row.toApiJson());
}

const claimReason = (message) => makeError(errorCodes.CONFLICT, message, 409);

/* ---------------------------------------------------------------- Operations: push a complaint for REDO */

export async function pushComplaintForRedo(complaintId, input, actor) {
  if (!mongoose.isValidObjectId(String(complaintId))) throw makeError(errorCodes.NOT_FOUND, 'No complaint matches that id.', 404);
  const reason = text(input?.reason, 500);
  if (reason.length < 5) throw makeError(errorCodes.VALIDATION_ERROR, 'Say why the vehicle needs a physical inspection.');
  const fault = input?.fault === 'customer' ? 'customer' : input?.fault === 'company' ? 'company' : null;
  if (!fault) throw makeError(errorCodes.VALIDATION_ERROR, 'Say whose fault the REDO is: ours (free) or the customer’s (charged).');
  let charge = 0;
  if (fault === 'customer') {
    charge = Math.round(Number(input?.charge) * 100) / 100;
    if (!Number.isFinite(charge) || charge <= 0) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the amount to charge the customer for this REDO.');
  }

  const complaint = await Complaint.findById(complaintId);
  if (!complaint) throw makeError(errorCodes.NOT_FOUND, 'No complaint matches that id.', 404);
  if (!complaint.customer) throw makeError(errorCodes.VALIDATION_ERROR, 'This complaint is not linked to a customer record, so a REDO cannot be created.');

  /* Older complaints were logged without a vehicle; the person pushing picks it. */
  let installation = complaint.job ? await Job.findById(complaint.job) : null;
  if (!installation && input?.jobId) installation = await Job.findOne({ _id: input.jobId, customer: complaint.customer, requestType: 'new_installation' }).catch(() => null);
  if (!installation) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the vehicle this complaint is about first.');
  if (installation.deviceRemoval?.removal) throw makeError(errorCodes.CONFLICT, 'The device on this vehicle was already removed, so there is nothing to inspect.', 409);

  const who = nameOf(actor);
  const now = new Date();

  /* Claim the complaint in one step so a double click or two people cannot push it twice. */
  const claimed = await Complaint.findOneAndUpdate(
    { _id: complaint._id, status: { $in: COMPLAINT_OPEN } },
    { $set: { status: 'pending_redo', job: installation._id, vehicleRegistration: installation.vehicle?.registration ?? '', vehicleLabel: installation.vehicle?.label ?? '' } },
    { new: true },
  );
  if (!claimed) throw claimReason(complaint.status === 'resolved' || complaint.status === 'closed' ? 'This complaint is already resolved.' : 'This complaint is already in the REDO workflow.');

  let job;
  try {
    job = await Job.create({
      customer: installation.customer,
      customerName: installation.customerName,
      phone: complaint.phone || installation.phone,
      requestType: 'redo',
      redoFor: installation._id,
      redo: {
        fault, reason, charge: fault === 'customer' ? charge : 0,
        complaint: complaint._id, complaintReference: complaint.reference, complaintText: [complaint.title, complaint.description].filter(Boolean).join(' — ').slice(0, 3000),
        stage: 'pending_scheduling', pushedBy: actor.id, pushedByName: who, pushedAt: now,
      },
      vehicle: { label: installation.vehicle?.label, registration: installation.vehicle?.registration, station: installation.vehicle?.station },
      deviceImei: installation.deviceImei,
      simNumber: installation.simNumber,
      status: 'unassigned',
      createdBy: actor.id,
      history: [{ status: 'unassigned', note: `Pushed for REDO from complaint ${complaint.reference} by ${who}. Reason: ${reason}`, at: now, by: actor.id, byName: who }],
    });
    if (fault === 'customer') {
      const invoice = await createInvoice({ jobId: job._id.toString(), amount: charge, kind: 'redo', notes: `REDO: ${reason}` }, actor);
      await Job.updateOne({ _id: job._id }, { $set: { 'redo.invoice': invoice.id } });
    }
  } catch (error) {
    if (job) await Job.deleteOne({ _id: job._id });
    await Complaint.updateOne({ _id: complaint._id }, { $set: { status: complaint.status } });
    throw error;
  }

  const historyNote = `Pushed for REDO / physical inspection by ${who}. Reason: ${reason}`;
  await Complaint.updateOne({ _id: complaint._id }, {
    $set: { 'redo.job': job._id, 'redo.reason': reason, 'redo.pushedBy': actor.id, 'redo.pushedByName': who, 'redo.pushedAt': now },
    $push: { history: { status: 'pending_redo', note: historyNote, at: now, by: actor.id, byName: who } },
  });

  /* The customer is told once, from the complaint's own message log, so a failure shows and can be retried there. */
  const fresh = await Complaint.findById(complaint._id);
  const message = `Dear Customer, your vehicle ${installation.vehicle?.registration ?? ''} has been registered for REDO/Physical Inspection. Our team will coordinate the inspection schedule with you. Thank you for choosing TrackMaster.`;
  const sent = await sendWhatsAppUpdate(fresh.phone, fresh.customerName, message);
  await queueComplaintMessages(fresh, 'whatsapp_only', fresh.history.length - 1, { whatsappSent: sent, whatsappText: message });

  await recordActivity({ actor, type: 'job.status_changed', label: `REDO requested · ${installation.vehicle?.registration ?? ''}`, description: `${complaint.reference}: ${reason}`, recordId: installation.customer });
  return { complaint: (await Complaint.findById(complaint._id).populate('assignedTo', 'name').populate('createdBy', 'name')).toApiJson(), redo: redoRow(await Job.findById(job._id).populate('technician', 'name')), whatsappSent: sent };
}

/* ---------------------------------------------------------------- Operations: list, schedule, cancel, review */

const FILTER_STAGES = { pending_scheduling: ['pending_scheduling'], scheduled: ['scheduled'], in_progress: ['in_progress'], completed: ['completed'], requires_further_visit: ['requires_further_visit'], unable_to_resolve: ['unable_to_resolve'], cancelled: ['cancelled'] };

export async function listRedoRequests({ stage, technicianAssigned, q } = {}) {
  const filter = { requestType: 'redo', 'redo.complaint': { $exists: true } };
  if (stage && FILTER_STAGES[stage]) filter['redo.stage'] = { $in: FILTER_STAGES[stage] };
  if (technicianAssigned === 'true') filter.technician = { $exists: true, $ne: null };
  if (q) {
    const regex = new RegExp(String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ customerName: regex }, { 'vehicle.registration': regex }, { phone: regex }, { reference: regex }];
  }
  const rows = await Job.find(filter).sort({ 'redo.pushedAt': -1 }).limit(300).populate('technician', 'name');
  const all = await Job.find({ requestType: 'redo', 'redo.complaint': { $exists: true } }).select('redo.stage technician');
  const counts = Object.fromEntries(REDO_STAGES.map((key) => [key, all.filter((row) => row.redo.stage === key).length]));
  counts.technician_assigned = all.filter((row) => row.technician && OPEN_STAGES.includes(row.redo.stage)).length;
  return { data: rows.map(redoRow), meta: { counts } };
}

export async function redoRequestDetail(id) {
  const job = await Job.findById(id).populate('technician', 'name station');
  if (!job || job.requestType !== 'redo' || !job.redo?.complaint) throw makeError(errorCodes.NOT_FOUND, 'No REDO request matches that id.', 404);
  const complaint = await Complaint.findById(job.redo.complaint);
  return {
    ...redoRow(job),
    report: reportOf(job),
    previousReports: job.redo.previousReports ?? [],
    photos: await photosOf(job._id),
    scheduleHistory: (job.scheduleHistory ?? []).map((e) => ({ kind: e.kind, from: e.from, to: e.to, reason: e.reason, at: iso(e.at), byName: e.byName })),
    history: (job.history ?? []).map((e) => ({ status: e.status, note: e.note, at: iso(e.at), byName: e.byName })),
    complaintHistory: (complaint?.history ?? []).map((e) => ({ status: e.status, note: e.note, at: iso(e.at), byName: e.byName ?? '' })),
    hardware: await deviceSimHistory(job.redoFor),
  };
}

export async function scheduleRedo(id, input, actor) {
  const job = await Job.findById(id);
  if (!job || job.requestType !== 'redo' || !job.redo?.complaint) throw makeError(errorCodes.NOT_FOUND, 'No REDO request matches that id.', 404);
  if (!['pending_scheduling', 'scheduled'].includes(job.redo.stage)) throw claimReason('Only a REDO that is waiting or already scheduled can be scheduled or moved.');

  const when = new Date(input?.scheduledAt);
  if (Number.isNaN(when.getTime())) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the inspection date and time.');
  if (!mongoose.isValidObjectId(String(input?.technicianId ?? ''))) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the technician for this inspection.');
  const technician = await Technician.findById(input.technicianId);
  if (!technician || !technician.active) throw makeError(errorCodes.VALIDATION_ERROR, 'That technician is not available.');
  const remarks = text(input?.remarks, 500);

  const now = new Date();
  const who = nameOf(actor);
  const rescheduling = job.redo.stage === 'scheduled';
  const previousWhen = job.scheduledAt?.toISOString?.() ?? '';
  const previousTechId = job.technician?.toString() ?? '';
  const previousTech = previousTechId ? await Technician.findById(previousTechId).select('name') : null;

  const entries = [];
  if (when.toISOString() !== previousWhen) entries.push({ kind: 'schedule', from: previousWhen, to: when.toISOString(), reason: remarks, at: now, by: actor.id, byName: who });
  if (technician._id.toString() !== previousTechId) entries.push({ kind: 'technician', from: previousTech?.name ?? '', to: technician.name, reason: remarks, at: now, by: actor.id, byName: who });
  if (rescheduling && !entries.length && !remarks) throw makeError(errorCodes.VALIDATION_ERROR, 'Nothing changed. Pick a different date, time or technician.');

  const updated = await Job.findOneAndUpdate(
    { _id: job._id, 'redo.stage': { $in: ['pending_scheduling', 'scheduled'] } },
    {
      $set: {
        technician: technician._id, scheduledAt: when, status: 'scheduled', 'redo.stage': 'scheduled',
        'redo.scheduledBy': actor.id, 'redo.scheduledByName': who, 'redo.scheduledOn': now, 'redo.scheduleRemarks': remarks,
      },
      $push: {
        ...(entries.length ? { scheduleHistory: { $each: entries } } : {}),
        history: { status: 'scheduled', note: `${rescheduling ? 'Rescheduled' : 'Scheduled'} for ${when.toISOString()} with ${technician.name} by ${who}.${remarks ? ` ${remarks}` : ''}`, at: now, by: actor.id, byName: who },
      },
    },
    { new: true },
  );
  if (!updated) throw claimReason('This REDO changed while you were editing it. Reload and try again.');

  await Complaint.updateOne({ _id: job.redo.complaint, status: { $in: ['pending_redo', 'redo_scheduled'] } }, {
    $set: { status: 'redo_scheduled' },
    $push: { history: { status: 'redo_scheduled', note: `REDO ${rescheduling ? 'rescheduled' : 'scheduled'} for ${when.toISOString()} with ${technician.name}.`, at: now, by: actor.id, byName: who } },
  });

  if (technician.user) {
    await notifyUser({
      userId: technician.user, type: 'installation.assigned', title: `REDO · ${job.vehicle?.registration ?? ''}`,
      body: `${job.customerName ?? 'Customer'}: ${job.redo.reason} — ${when.toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })}`,
      link: `/technician/installations/${job._id}`, meta: { reference: job.reference, recordId: job._id.toString(), status: 'scheduled', station: job.vehicle?.station ?? '' },
    }).catch(() => {});
  }
  return redoRow(await Job.findById(job._id).populate('technician', 'name'));
}

export async function cancelRedo(id, input, actor) {
  const remarks = text(input?.remarks, 500);
  if (remarks.length < 5) throw makeError(errorCodes.VALIDATION_ERROR, 'Cancelling needs remarks saying why.');
  const now = new Date();
  const who = nameOf(actor);
  const job = await Job.findOneAndUpdate(
    { _id: id, requestType: 'redo', 'redo.complaint': { $exists: true }, 'redo.stage': { $in: ['pending_scheduling', 'scheduled'] } },
    { $set: { status: 'cancelled', 'redo.stage': 'cancelled', 'redo.cancelRemarks': remarks }, $push: { history: { status: 'cancelled', note: `REDO cancelled by ${who}: ${remarks}`, at: now, by: actor.id, byName: who } } },
    { new: true },
  );
  if (!job) throw claimReason('That REDO cannot be cancelled now (it has started, finished or does not exist).');
  if (job.redo?.invoice) await Invoice.updateOne({ _id: job.redo.invoice, status: 'draft' }, { $set: { status: 'cancelled', cancelledAt: now, cancelReason: 'The REDO was cancelled.' } });
  /* The complaint is not resolved by cancelling; it goes back to the queue. */
  await Complaint.updateOne({ _id: job.redo.complaint }, { $set: { status: 'open' }, $push: { history: { status: 'open', note: `REDO cancelled by ${who}: ${remarks}. The complaint is open again.`, at: now, by: actor.id, byName: who } } });
  return redoRow(await Job.findById(job._id).populate('technician', 'name'));
}

export async function reviewRedo(id, input, actor) {
  const decision = String(input?.decision ?? '');
  if (!['close', 'schedule_again', 'request_work', 'escalate'].includes(decision)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose what to do with this report.');
  const remarks = text(input?.remarks, 1000);
  if (remarks.length < 5) throw makeError(errorCodes.VALIDATION_ERROR, 'Write your remarks for this decision.');
  const job = await Job.findById(id).populate('technician', 'name user');
  if (!job || job.requestType !== 'redo' || !job.redo?.complaint) throw makeError(errorCodes.NOT_FOUND, 'No REDO request matches that id.', 404);
  if (!REVIEWABLE.includes(job.redo.stage)) throw claimReason('There is no submitted report to review on this REDO.');
  if (job.redo.review?.decision && job.redo.review.decision !== 'escalate') throw claimReason('This report was already reviewed.');

  const complaint = await Complaint.findById(job.redo.complaint);
  if (!complaint) throw makeError(errorCodes.NOT_FOUND, 'The complaint for this REDO was not found.', 404);
  const now = new Date();
  const who = nameOf(actor);
  const review = { decision, remarks, byName: who, at: now };

  if (decision === 'close') {
    const claimed = await Job.findOneAndUpdate({ _id: job._id, 'redo.review.decision': { $in: [null, 'escalate'] } }, { $set: { 'redo.review': review } });
    if (!claimed) throw claimReason('This report was already reviewed.');
    const summary = `${job.redo.report.outcome === 'completed' ? 'Physical inspection done' : 'Closed after inspection'} by ${job.technician?.name ?? 'the technician'}: ${job.redo.report.workPerformed ?? ''}. Operations: ${remarks}`.slice(0, 2000);
    await Complaint.updateOne({ _id: complaint._id }, {
      $set: { status: 'resolved', resolutionMethod: 'REDO / Physical Inspection', resolutionRemarks: summary, resolution: summary, resolvedBy: actor.id, resolvedByName: who, resolvedAt: now },
      $push: { history: { status: 'resolved', note: `Closed by ${who} after verifying the REDO report. ${remarks}`.slice(0, 1000), at: now, by: actor.id, byName: who } },
    });
    const body = `Hi ${complaint.customerName}, your complaint ${complaint.reference} has been resolved.`;
    const sent = await sendWhatsAppUpdate(complaint.phone, complaint.customerName, body);
    const fresh = await Complaint.findById(complaint._id);
    await queueComplaintMessages(fresh, 'resolved', fresh.history.length - 1, { whatsappSent: sent, whatsappText: body });
  } else if (decision === 'schedule_again') {
    const claimed = await Job.findOneAndUpdate({ _id: job._id, 'redo.review.decision': { $in: [null, 'escalate'] } }, { $set: { 'redo.review': review } });
    if (!claimed) throw claimReason('This report was already reviewed.');
    const next = await Job.create({
      customer: job.customer, customerName: job.customerName, phone: job.phone, requestType: 'redo', redoFor: job.redoFor,
      redo: {
        fault: 'company', reason: remarks, charge: 0, complaint: job.redo.complaint, complaintReference: job.redo.complaintReference, complaintText: job.redo.complaintText,
        stage: 'pending_scheduling', pushedBy: actor.id, pushedByName: who, pushedAt: now, previousRedo: job._id,
      },
      vehicle: job.vehicle, deviceImei: (await Job.findById(job.redoFor))?.deviceImei ?? job.deviceImei, simNumber: (await Job.findById(job.redoFor))?.simNumber ?? job.simNumber,
      status: 'unassigned', createdBy: actor.id,
      history: [{ status: 'unassigned', note: `Further visit requested by ${who} after REDO ${job.reference}: ${remarks}`, at: now, by: actor.id, byName: who }],
    });
    await Complaint.updateOne({ _id: complaint._id }, {
      $set: { status: 'pending_redo', 'redo.job': next._id, 'redo.reason': remarks, 'redo.pushedAt': now, 'redo.pushedByName': who },
      $push: { history: { status: 'pending_redo', note: `Another REDO visit requested by ${who}: ${remarks}`, at: now, by: actor.id, byName: who } },
    });
  } else if (decision === 'request_work') {
    const snapshot = { ...reportOf(job), review, reference: job.reference, technician: job.technician?.name ?? '' };
    const updated = await Job.findOneAndUpdate(
      { _id: job._id, 'redo.stage': { $in: REVIEWABLE }, 'redo.review.decision': { $in: [null, 'escalate'] } },
      { $set: { status: 'scheduled', 'redo.stage': 'scheduled', 'redo.report': { workCategories: [] }, 'redo.review': {}, completedAt: null }, $push: { 'redo.previousReports': snapshot, history: { status: 'scheduled', note: `More work requested by ${who}: ${remarks}`, at: now, by: actor.id, byName: who } } },
      { new: true },
    );
    if (!updated) throw claimReason('This report was already reviewed.');
    await Complaint.updateOne({ _id: complaint._id }, { $set: { status: 'redo_scheduled' }, $push: { history: { status: 'redo_scheduled', note: `More work requested on the REDO by ${who}: ${remarks}`, at: now, by: actor.id, byName: who } } });
    if (job.technician?.user) await notifyUser({ userId: job.technician.user, type: 'installation.assigned', title: `More work needed · ${job.vehicle?.registration ?? ''}`, body: remarks, link: `/technician/installations/${job._id}`, meta: { reference: job.reference, recordId: job._id.toString(), status: 'scheduled' } }).catch(() => {});
  } else {
    await Job.updateOne({ _id: job._id }, { $set: { 'redo.review': review } });
    await Complaint.updateOne({ _id: complaint._id }, { $set: { priority: 'urgent' }, $push: { history: { status: complaint.status, note: `Escalated by ${who}: ${remarks}`, at: now, by: actor.id, byName: who } } });
    const admins = await User.find({ role: 'admin', active: true }).select('_id');
    await Promise.all(admins.map((admin) => notifyUser({ userId: admin._id, type: 'complaint.status_changed', title: `Complaint ${complaint.reference} escalated`, body: `${complaint.customerName || 'Customer'} · ${job.vehicle?.registration ?? ''}: ${remarks}`, link: redoLink(job), meta: { reference: complaint.reference, recordId: complaint._id.toString(), status: 'escalated' } }).catch(() => {})));
  }
  await recordActivity({ actor, type: 'job.status_changed', label: `REDO report reviewed (${decision}) · ${job.vehicle?.registration ?? ''}`, description: remarks, recordId: job.customer });
  return redoRequestDetail(job._id);
}

/* ---------------------------------------------------------------- Technician */

async function technicianFor(user) {
  const technician = await Technician.findOne({ user: user.id });
  if (!technician) throw makeError(errorCodes.FORBIDDEN, 'This login is not linked to a technician record. Ask the admin to link it.', 403);
  if (!technician.active) throw makeError(errorCodes.FORBIDDEN, 'This technician account is deactivated.', 403);
  return technician;
}

async function ownRedo(user, id) {
  const technician = await technicianFor(user);
  if (!mongoose.isValidObjectId(String(id))) throw makeError(errorCodes.NOT_FOUND, 'No REDO matches that id.', 404);
  const job = await Job.findById(id);
  if (!job || job.requestType !== 'redo' || !job.redo?.complaint) throw makeError(errorCodes.NOT_FOUND, 'No REDO matches that id.', 404);
  if (job.technician?.toString() !== technician._id.toString()) throw makeError(errorCodes.FORBIDDEN, 'That REDO is not assigned to you.', 403);
  return { technician, job };
}

export async function technicianRedoDetail(user, id) {
  const { technician, job } = await ownRedo(user, id);
  const installation = job.redoFor ? await Job.findById(job.redoFor) : null;
  const complaint = await Complaint.findById(job.redo.complaint);
  const [devices, sims] = await Promise.all([
    Device.find({ technician: technician._id, status: { $in: ['in_stock', 'assigned'] } }).sort({ imei: 1 }).select('imei model status simNumber job'),
    Sim.find({ technician: technician._id, status: { $in: ['in_stock', 'assigned'] } }).sort({ number: 1 }).select('number operator status deviceImei job'),
  ]);
  return {
    ...redoRow(job),
    deviceImei: installation?.deviceImei ?? job.deviceImei ?? '',
    simNumber: installation?.simNumber ?? job.simNumber ?? '',
    report: reportOf(job),
    previousReports: job.redo.previousReports ?? [],
    photos: await photosOf(job._id),
    troubleshooting: (complaint?.history ?? []).map((e) => ({ status: e.status, note: e.note, at: iso(e.at), byName: e.byName ?? '' })),
    hardware: await deviceSimHistory(job.redoFor),
    options: { categories: WORK_CATEGORIES, photoLabels: PHOTO_LABELS },
    stock: {
      devices: devices.filter((d) => !d.job).map((d) => ({ imei: d.imei, model: d.model ?? '', simNumber: d.simNumber ?? '' })),
      sims: sims.filter((s) => !s.job).map((s) => ({ number: s.number, operator: s.operator ?? '', pairedImei: s.deviceImei ?? '' })),
    },
  };
}

export async function startRedo(user, id) {
  const { technician, job } = await ownRedo(user, id);
  if (job.redo.stage === 'in_progress') return technicianRedoDetail(user, id);
  if (job.redo.stage !== 'scheduled') throw claimReason('This REDO is not scheduled for you to start.');
  const now = new Date();
  const updated = await Job.findOneAndUpdate(
    { _id: job._id, 'redo.stage': 'scheduled' },
    { $set: { status: 'in_progress', 'redo.stage': 'in_progress', 'redo.report.startedAt': now, 'redo.report.startedByName': technician.name }, $push: { history: { status: 'in_progress', note: `Inspection started by ${technician.name}.`, at: now, by: user.id, byName: technician.name } } },
    { new: true },
  );
  if (updated) await Complaint.updateOne({ _id: job.redo.complaint, status: { $in: ['redo_scheduled', 'pending_redo'] } }, { $set: { status: 'redo_in_progress' }, $push: { history: { status: 'redo_in_progress', note: `Inspection started by ${technician.name}.`, at: now, by: user.id, byName: technician.name } } });
  return technicianRedoDetail(user, id);
}

const FIELD_LIMITS = { problem: 1000, findings: 2000, workPerformed: 2000, actionsTaken: 2000, finalResult: 1000, remarks: 2000 };

/** Saves what the technician has typed so far, so nothing is lost before they submit. */
export async function saveRedoDraft(user, id, input) {
  const { job } = await ownRedo(user, id);
  if (job.redo.stage !== 'in_progress') throw claimReason('Start the inspection before saving the report.');
  const set = {};
  for (const [key, max] of Object.entries(FIELD_LIMITS)) if (input?.[key] !== undefined) set[`redo.report.${key}`] = text(input[key], max);
  if (Array.isArray(input?.workCategories)) set['redo.report.workCategories'] = input.workCategories.filter((c) => WORK_CATEGORIES.includes(c));
  await Job.updateOne({ _id: job._id }, { $set: set });
  return { saved: true };
}

function readPhoto(input) {
  const url = String(input?.dataUrl ?? '');
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url);
  if (!match) throw makeError(errorCodes.VALIDATION_ERROR, 'Photos must be JPG, PNG or WebP pictures.');
  if (url.length > MAX_PHOTO_CHARS) throw makeError(errorCodes.VALIDATION_ERROR, 'That photo is too large. Try again; photos are shrunk before upload.');
  return { mimeType: match[1], dataUrl: url, size: Math.round((match[2].length * 3) / 4) };
}

export async function addRedoPhoto(user, id, input) {
  const { technician, job } = await ownRedo(user, id);
  if (job.redo.stage !== 'in_progress') throw claimReason('Photos can be added while the inspection is in progress.');
  const picture = readPhoto(input);
  if ((await RedoPhoto.countDocuments({ job: job._id })) >= MAX_PHOTOS) throw makeError(errorCodes.VALIDATION_ERROR, `A REDO can have at most ${MAX_PHOTOS} photos.`);
  const label = PHOTO_LABELS.includes(input?.label) ? input.label : 'Other';
  const photo = await RedoPhoto.create({
    job: job._id, installation: job.redoFor, customer: job.customer, vehicleRegistration: job.vehicle?.registration ?? '', label,
    name: text(input?.name, 120), ...picture, uploadedBy: user.id, uploadedByName: technician.name,
  });
  return photo.toApiJson();
}

export async function removeRedoPhoto(user, id, photoId) {
  const { job } = await ownRedo(user, id);
  if (job.redo.stage !== 'in_progress') throw claimReason('Photos can only be removed while the inspection is in progress.');
  await RedoPhoto.deleteOne({ _id: photoId, job: job._id });
  return { removed: true };
}

export async function readPhotoFile(user, photoId) {
  if (!mongoose.isValidObjectId(String(photoId))) throw makeError(errorCodes.NOT_FOUND, 'No photo matches that id.', 404);
  const photo = await RedoPhoto.findById(photoId);
  if (!photo) throw makeError(errorCodes.NOT_FOUND, 'No photo matches that id.', 404);
  if (user.role === 'technician') {
    const technician = await technicianFor(user);
    const job = await Job.findById(photo.job).select('technician');
    if (job?.technician?.toString() !== technician._id.toString()) throw makeError(errorCodes.FORBIDDEN, 'That photo is not on one of your jobs.', 403);
  }
  const [, base64] = photo.dataUrl.split(',');
  return { mimeType: photo.mimeType, buffer: Buffer.from(base64, 'base64') };
}

export async function customerRedoPhotos(customerId) {
  const rows = await RedoPhoto.find({ customer: customerId }).sort({ createdAt: -1 }).select('-dataUrl');
  return rows.map((row) => ({ ...row.toApiJson(), vehicleRegistration: row.vehicleRegistration ?? '' }));
}

/* ---- hardware ---- */

function supportsTransactions() {
  const type = mongoose.connection.getClient?.()?.topology?.description?.type;
  return type === 'ReplicaSetWithPrimary' || type === 'Sharded';
}

/** Runs the writes as one transaction where the database supports it; otherwise in order after every check has passed. */
async function atomically(work) {
  if (!supportsTransactions()) return work(null);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => { result = await work(session); });
    return result;
  } finally {
    await session.endSession();
  }
}

/** Checks everything first (nothing is written), then returns the plan. */
async function planHardware(job, technician, report) {
  const installation = await Job.findById(job.redoFor);
  if (!installation) throw makeError(errorCodes.NOT_FOUND, 'The vehicle for this REDO was not found.', 404);
  const currentImei = installation.deviceImei ?? '';
  const currentSim = installation.simNumber ?? '';
  const plan = { installation, currentImei, currentSim, device: null, sim: null, finalImei: currentImei, finalSim: currentSim };
  if (!report.deviceReplaced && !report.simReplaced) return plan;

  if (report.deviceReplaced) {
    if (text(report.deviceReason, 500).length < 5) throw makeError(errorCodes.VALIDATION_ERROR, 'Say why the GPS device was replaced.');
    const newImei = text(report.newImei, 20);
    if (!newImei) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the replacement GPS device.');
    if (newImei === currentImei) throw makeError(errorCodes.VALIDATION_ERROR, 'The replacement device is the one already on the vehicle.');
    const device = await Device.findOne({ imei: newImei, technician: technician._id });
    if (!device) throw makeError(errorCodes.VALIDATION_ERROR, 'That device is not in your stock.');
    if (!['in_stock', 'assigned'].includes(device.status) || device.job) throw makeError(errorCodes.CONFLICT, 'That device is not available (it is installed, reserved or out of service).', 409);
    plan.device = device;
    plan.finalImei = newImei;
  }
  if (report.simReplaced) {
    if (text(report.simReason, 500).length < 5) throw makeError(errorCodes.VALIDATION_ERROR, 'Say why the SIM was replaced.');
    const newSim = text(report.newSim, 40);
    if (!newSim) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the replacement SIM.');
    if (newSim === currentSim) throw makeError(errorCodes.VALIDATION_ERROR, 'The replacement SIM is the one already on the vehicle.');
    const sim = await Sim.findOne({ number: newSim, technician: technician._id });
    if (!sim) throw makeError(errorCodes.VALIDATION_ERROR, 'That SIM is not in your stock.');
    if (!['in_stock', 'assigned'].includes(sim.status) || sim.job) throw makeError(errorCodes.CONFLICT, 'That SIM is not available (it is installed, reserved or out of service).', 409);
    if (sim.deviceImei && sim.deviceImei !== plan.finalImei) throw makeError(errorCodes.CONFLICT, `That SIM is paired with device ${sim.deviceImei}. Choose another SIM.`, 409);
    plan.sim = sim;
    plan.finalSim = newSim;
  }

  /* The device and SIM that end up on the vehicle must make sense together. */
  if (plan.device && !report.simReplaced) {
    const own = plan.device.simNumber ?? '';
    if (own && own !== currentSim) throw makeError(errorCodes.CONFLICT, `The replacement device is paired with SIM ${own}. Mark the SIM as replaced and choose ${own}, or choose an unpaired device. The vehicle's SIM ${currentSim || '(none)'} is not moved automatically.`, 409);
  }
  if (plan.device && report.simReplaced) {
    const own = plan.device.simNumber ?? '';
    if (own && own !== plan.finalSim) throw makeError(errorCodes.CONFLICT, `The replacement device is paired with SIM ${own}, not ${plan.finalSim}. Choose the matching SIM.`, 409);
  }
  return plan;
}

async function applyHardware(plan, report, job, actor, technician) {
  const { installation } = plan;
  const now = new Date();
  const base = { job: installation._id, registration: installation.vehicle?.registration ?? '', customerName: installation.customerName ?? '', byName: technician.name };
  await atomically(async (session) => {
    const opt = { session };
    if (report.deviceReplaced) {
      if (plan.currentImei) {
        await Device.updateOne({ imei: plan.currentImei }, {
          $set: { status: 'returned' }, $unset: { job: 1, ...(report.simReplaced ? {} : { simNumber: 1 }) },
          $push: { history: { ...base, at: now, action: 'replaced_out', other: plan.finalImei, note: text(report.deviceReason, 500) } },
        }, opt);
      }
      await Device.updateOne({ _id: plan.device._id }, {
        $set: { status: 'installed', job: installation._id, installedAt: now, simNumber: plan.finalSim || undefined },
        $push: { history: { ...base, at: now, action: 'replaced_in', other: plan.currentImei, note: text(report.deviceReason, 500) } },
      }, opt);
    } else if (report.simReplaced && plan.currentImei) {
      await Device.updateOne({ imei: plan.currentImei }, { $set: { simNumber: plan.finalSim }, $push: { history: { ...base, at: now, action: 'sim_changed', other: plan.finalSim, note: text(report.simReason, 500) } } }, opt);
    }
    if (report.simReplaced) {
      if (plan.currentSim) {
        await Sim.updateOne({ number: plan.currentSim }, {
          $set: { status: 'returned', deviceImei: '' }, $unset: { job: 1 },
          $push: { history: { ...base, at: now, action: 'replaced_out', other: plan.finalSim, note: text(report.simReason, 500) } },
        }, opt);
      }
      await Sim.updateOne({ _id: plan.sim._id }, {
        $set: { status: 'installed', job: installation._id, deviceImei: plan.finalImei, installedAt: now },
        $push: { history: { ...base, at: now, action: 'replaced_in', other: plan.currentSim, note: text(report.simReason, 500) } },
      }, opt);
    } else if (report.deviceReplaced && plan.currentSim) {
      /* The same SIM stays on the vehicle; it now rides in the new device. */
      await Sim.updateOne({ number: plan.currentSim }, { $set: { deviceImei: plan.finalImei }, $push: { history: { ...base, at: now, action: 'moved', other: plan.finalImei, note: 'Stayed on the vehicle; fitted in the replacement device.' } } }, opt);
    }
    const note = [report.deviceReplaced ? `Device ${plan.currentImei || '—'} → ${plan.finalImei}` : '', report.simReplaced ? `SIM ${plan.currentSim || '—'} → ${plan.finalSim}` : ''].filter(Boolean).join('; ');
    await Job.updateOne({ _id: installation._id }, {
      $set: { deviceImei: plan.finalImei, simNumber: plan.finalSim },
      $push: { history: { status: installation.status, kind: 'redo_report', note: `REDO hardware change: ${note}.`, at: now, by: actor.id, byName: technician.name, data: { redo: job._id.toString(), oldImei: plan.currentImei, newImei: plan.finalImei, oldSim: plan.currentSim, newSim: plan.finalSim } } },
    }, opt);
    await Job.updateOne({ _id: job._id }, { $set: { deviceImei: plan.finalImei, simNumber: plan.finalSim } }, opt);
  });
}

/* ---- submit ---- */

export async function submitRedoReport(user, id, input) {
  const { technician, job } = await ownRedo(user, id);
  if (job.redo.stage !== 'in_progress') throw claimReason(REVIEWABLE.includes(job.redo.stage) ? 'This report was already submitted.' : 'Start the inspection before submitting a report.');

  const outcome = String(input?.outcome ?? '');
  if (!OUTCOMES.includes(outcome)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the final result: completed, unable to resolve, or requires a further visit.');
  const categories = (Array.isArray(input?.workCategories) ? input.workCategories : []).filter((c) => WORK_CATEGORIES.includes(c));
  const report = {
    workCategories: categories, problem: text(input?.problem, 1000), findings: text(input?.findings, 2000), workPerformed: text(input?.workPerformed, 2000),
    actionsTaken: text(input?.actionsTaken, 2000), finalResult: text(input?.finalResult, 1000), remarks: text(input?.remarks, 2000),
    deviceReplaced: input?.deviceReplaced === true, newImei: text(input?.newImei, 20), deviceReason: text(input?.deviceReason, 500), deviceRemarks: text(input?.deviceRemarks, 500),
    simReplaced: input?.simReplaced === true, newSim: text(input?.newSim, 40), simReason: text(input?.simReason, 500), simRemarks: text(input?.simRemarks, 500),
  };
  if (typeof input?.deviceReplaced !== 'boolean' || typeof input?.simReplaced !== 'boolean') throw makeError(errorCodes.VALIDATION_ERROR, 'Answer both questions: was the GPS device replaced, and was the SIM replaced?');
  if (!categories.length && !report.deviceReplaced && !report.simReplaced) throw makeError(errorCodes.VALIDATION_ERROR, 'Pick at least one kind of work you did.');
  if (categories.includes('Other') && report.actionsTaken.length < 3 && report.workPerformed.length < 3) throw makeError(errorCodes.VALIDATION_ERROR, 'You picked Other, so describe the work.');
  if (report.findings.length < 5) throw makeError(errorCodes.VALIDATION_ERROR, 'Write your inspection findings.');
  if (report.workPerformed.length < 5) throw makeError(errorCodes.VALIDATION_ERROR, 'Write the work you performed.');
  if (report.finalResult.length < 3) throw makeError(errorCodes.VALIDATION_ERROR, 'Write the final result.');
  if (outcome !== 'completed' && report.remarks.length < 10) throw makeError(errorCodes.VALIDATION_ERROR, 'Explain in the remarks why the issue is not resolved.');

  const plan = await planHardware(job, technician, report);
  report.oldImei = report.deviceReplaced ? plan.currentImei : '';
  report.oldSim = report.simReplaced ? plan.currentSim : '';
  if (!report.deviceReplaced) { report.newImei = ''; report.deviceReason = ''; report.deviceRemarks = ''; }
  if (!report.simReplaced) { report.newSim = ''; report.simReason = ''; report.simRemarks = ''; }

  const now = new Date();
  const claimed = await Job.findOneAndUpdate({ _id: job._id, 'redo.stage': 'in_progress' }, { $set: { 'redo.stage': outcome, status: 'completed', completedAt: now } });
  if (!claimed) throw claimReason('This report was already submitted.');

  try {
    if (report.deviceReplaced || report.simReplaced) await applyHardware(plan, report, job, user, technician);
  } catch (error) {
    await Job.updateOne({ _id: job._id }, { $set: { 'redo.stage': 'in_progress', status: 'in_progress' }, $unset: { completedAt: 1 } });
    throw error;
  }

  const set = { 'redo.report.submittedAt': now, 'redo.report.outcome': outcome, 'redo.review': {} };
  for (const [key, value] of Object.entries(report)) set[`redo.report.${key}`] = value;
  await Job.updateOne({ _id: job._id }, { $set: set, $push: { history: { status: 'completed', note: `Inspection report submitted by ${technician.name}: ${outcome.replace(/_/g, ' ')}.`, at: now, by: user.id, byName: technician.name } } });

  const fresh = await Job.findById(job._id);
  const photos = await RedoPhoto.countDocuments({ job: job._id });
  const complaintText = fresh.redo.complaintText ?? '';

  /* One customer/vehicle history entry per report; the claim above means this runs once. */
  const detail = [
    `Complaint: ${complaintText}`, `Findings: ${report.findings}`, `Work: ${report.workPerformed}`,
    `Device replaced: ${report.deviceReplaced ? `Yes (${report.oldImei} → ${report.newImei})` : 'No'}`, `SIM replaced: ${report.simReplaced ? `Yes (${report.oldSim} → ${report.newSim})` : 'No'}`,
    `Result: ${outcome.replace(/_/g, ' ')} — ${report.finalResult}`, `Photos: ${photos}`,
  ].join(' | ').slice(0, 400);
  const event = await TimelineEvent.create({ customer: fresh.customer, job: fresh.redoFor, vrn: fresh.vehicle?.registration ?? '', kind: 'redo', action: 'REDO / Physical Inspection', detail, actorName: technician.name, date: now });
  await Job.updateOne({ _id: job._id }, { $set: { 'redo.historyEvent': event._id } });
  await Job.updateOne({ _id: fresh.redoFor }, { $push: { history: { status: 'completed', kind: 'redo_report', note: `REDO / Physical Inspection by ${technician.name} (${outcome.replace(/_/g, ' ')}): ${report.workPerformed}`.slice(0, 1000), at: now, by: user.id, byName: technician.name, data: { redo: job._id.toString() } } } });

  const complaintStatus = 'redo_review';
  await Complaint.updateOne({ _id: fresh.redo.complaint }, { $set: { status: complaintStatus }, $push: { history: { status: complaintStatus, note: `Inspection report submitted by ${technician.name} (${outcome.replace(/_/g, ' ')}). Waiting for Operations to review.`, at: now, by: user.id, byName: technician.name } } });

  /* The technician is paid the redo rate for the visit, once. */
  const rate = Number(technician.rates?.redo);
  if (Number.isFinite(rate) && rate > 0 && !(await TechnicianEarning.exists({ job: job._id, type: 'redo' }))) {
    await TechnicianEarning.create({ technician: technician._id, job: job._id, customerName: fresh.customerName ?? '', vehicleRegistration: fresh.vehicle?.registration ?? '', type: 'redo', rate, amount: rate, approvedBy: user.id, approvedByName: technician.name, earnedAt: now });
  }

  const operations = await User.find({ role: 'operations', active: true }).select('_id');
  await Promise.all(operations.map((person) => notifyUser({
    userId: person._id, type: 'installation.submitted', title: `REDO report · ${fresh.vehicle?.registration ?? ''}`,
    body: `${technician.name}: ${outcome.replace(/_/g, ' ')} — ${report.finalResult}`, link: redoLink(job), meta: { reference: fresh.reference, recordId: job._id.toString(), status: outcome },
  }).catch(() => {})));
  await recordActivity({ actor: user.id, type: 'job.status_changed', label: `REDO report · ${fresh.vehicle?.registration ?? ''}`, description: `${technician.name}: ${outcome}`, recordId: fresh.customer });
  return technicianRedoDetail(user, id);
}

/** All REDO reports of one customer, newest first, with their photos, for the customer profile. */
export async function customerRedoReports(customerId) {
  const jobs = await Job.find({ customer: customerId, requestType: 'redo', 'redo.complaint': { $exists: true }, 'redo.report.submittedAt': { $exists: true } }).sort({ 'redo.report.submittedAt': -1 }).populate('technician', 'name');
  const photos = await RedoPhoto.find({ customer: customerId }).select('-dataUrl');
  return jobs.map((job) => ({
    ...redoRow(job), report: reportOf(job), previousReports: job.redo.previousReports ?? [],
    photos: photos.filter((p) => String(p.job) === String(job._id)).map((p) => p.toApiJson()),
  }));
}
