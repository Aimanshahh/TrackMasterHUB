import Complaint, { COMPLAINT_STATUSES, RESOLUTION_METHODS, complaintStatusLabels } from '../../models/Complaint.js';
import Job from '../../models/Job.js';
import Customer from '../../models/Customer.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { queueComplaintMessages } from '../messaging/messaging.service.js';
import { TEMPLATE_FOR_STATUS } from '../messaging/templates.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { sendWhatsAppUpdate } from '../../utils/whatsappGateway.js';

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function listComplaints({ status, priority, q, createdBy, page = 1, limit = 20 }) {
  const filter = {};

  if (status && COMPLAINT_STATUSES.includes(status)) filter.status = status;
  if (priority) filter.priority = priority;
  if (createdBy) filter.createdBy = createdBy;

  if (q) {
    const regex = new RegExp(escapeRegex(q.trim()), 'i');
    filter.$or = [{ reference: regex }, { title: regex }, { customerName: regex }, { phone: regex }];
  }

  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));

  const [rows, total] = await Promise.all([
    Complaint.find(filter)
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .populate('assignedTo', 'name')
      .populate('createdBy', 'name'),
    Complaint.countDocuments(filter),
  ]);

  return {
    data: rows.map((row) => row.toApiJson()),
    meta: { total, page: safePage, limit: safeLimit, pages: Math.ceil(total / safeLimit) },
  };
}

async function createComplaint(input, actor) {
  const title = String(input.title ?? '').trim();
  if (title.length < 3) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Describe the complaint in a short title.');
  }

  let customer = null;
  if (input.customerId) {
    customer = await Customer.findById(input.customerId);
    if (!customer) throw makeError(errorCodes.VALIDATION_ERROR, 'That customer record does not exist.');
  }

  const customerName = customer?.name ?? String(input.customerName ?? '').trim();
  if (!customerName) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the customer this complaint belongs to.');
  }

  /* A complaint is about one vehicle of the customer. */
  let vehicleJob = null;
  if (customer) {
    if (!input.jobId) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose the vehicle this complaint is about.');
    vehicleJob = await Job.findOne({ _id: input.jobId, customer: customer._id, requestType: 'new_installation' }).catch(() => null);
    if (!vehicleJob) throw makeError(errorCodes.VALIDATION_ERROR, 'That vehicle does not belong to this customer.');
  }

  const complaint = new Complaint({
    job: vehicleJob?._id,
    vehicleRegistration: vehicleJob?.vehicle?.registration ?? '',
    vehicleLabel: vehicleJob?.vehicle?.label ?? '',
    createdByName: String(actor.name ?? actor.email ?? '').trim(),
    customer: customer?._id,
    customerName,
    phone: customer?.phone ?? String(input.phone ?? '').trim(),
    title,
    description: String(input.description ?? '').trim(),
    category: String(input.category ?? 'General').trim(),
    priority: input.priority ?? 'normal',
    createdBy: actor.id,
    history: [{ status: 'open', note: 'Ticket logged.', at: new Date(), by: actor.id, byName: String(actor.name ?? actor.email ?? '').trim() }],
  });

  await complaint.save();
  const whatsappText = `Hi ${complaint.customerName}, your complaint ${complaint.reference} has been logged.`;
  const whatsappSent = await sendWhatsAppUpdate(complaint.phone, complaint.customerName, whatsappText);
  await queueComplaintMessages(complaint, 'logged', 0, { whatsappSent, whatsappText });
  return complaint.toApiJson();
}

async function updateComplaint(id, input, actor) {
  const complaint = await Complaint.findById(id);
  if (!complaint) throw makeError(errorCodes.NOT_FOUND, 'No complaint matches that id.');

  const previousStatus = complaint.status;

  /* Resolving and REDO have their own actions, so the status can't be jumped to by hand. */
  if (input.status === 'resolved') {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Use "Resolve online" and pick how it was resolved, with remarks. A REDO is closed from the REDO review.');
  }
  if (['pending_redo', 'redo_scheduled', 'redo_in_progress', 'redo_review'].includes(input.status)) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'REDO statuses are set by the REDO workflow, not by hand.');
  }
  if (['pending_redo', 'redo_scheduled', 'redo_in_progress', 'redo_review'].includes(previousStatus)) {
    throw makeError(errorCodes.CONFLICT, 'This complaint is in the REDO workflow. Manage it from the REDO section.', 409);
  }

  if (input.status !== undefined && !COMPLAINT_STATUSES.includes(input.status)) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Choose a valid complaint status.');
  }

  if (input.assignToSelf === true) complaint.assignedTo = actor.id;
  if (input.assignToSelf === false) complaint.assignedTo = null;

  if (input.resolution !== undefined) complaint.resolution = String(input.resolution).trim();
  if (input.priority !== undefined) complaint.priority = input.priority;

  const nextStatus = input.status ?? complaint.status;
  complaint.status = nextStatus;

  const statusChanged = nextStatus !== previousStatus;

  if (statusChanged || input.note) {
    complaint.history.push({
      status: nextStatus,
      note: String(input.note ?? '').trim() || (statusChanged ? `Status moved to ${complaintStatusLabels[nextStatus]}.` : ''),
      at: new Date(),
      by: actor.id,
    });
  }

  await complaint.save();

  if (statusChanged) {
    const whatsappText = `Hi ${complaint.customerName}, the status of your complaint ${complaint.reference} has been updated to ${complaintStatusLabels[nextStatus]}.`;
    const whatsappSent = await sendWhatsAppUpdate(complaint.phone, complaint.customerName, whatsappText);
    await queueComplaintMessages(
      complaint,
      TEMPLATE_FOR_STATUS[nextStatus] ?? 'whatsapp_only',
      complaint.history.length - 1,
      { whatsappSent, whatsappText },
    );
  }

  if (statusChanged && complaint.createdBy && String(complaint.createdBy) !== String(actor.id)) {
    await notifyUser({
      userId: complaint.createdBy,
      type: 'complaint.status_changed',
      title: `Complaint ${complaint.reference} · ${complaintStatusLabels[nextStatus]}`,
      body: `${complaint.customerName || 'Customer'} — ${complaint.title}`,
      link: '/salesperson/complaints',
      meta: { reference: complaint.reference, recordId: complaint._id.toString(), status: nextStatus },
    });
  }

  const populated = await Complaint.findById(complaint._id).populate('assignedTo', 'name').populate('createdBy', 'name');
  return populated.toApiJson();
}

/**
 * Operations fixes a complaint without visiting the vehicle. It cannot be marked resolved without
 * saying how (a listed method) and what was done (real remarks).
 */
async function resolveComplaintOnline(id, input, actor) {
  const complaint = await Complaint.findById(id);
  if (!complaint) throw makeError(errorCodes.NOT_FOUND, 'No complaint matches that id.');
  if (['resolved', 'closed'].includes(complaint.status)) throw makeError(errorCodes.CONFLICT, 'This complaint is already resolved.', 409);
  if (['pending_redo', 'redo_scheduled', 'redo_in_progress', 'redo_review'].includes(complaint.status)) {
    throw makeError(errorCodes.CONFLICT, 'This complaint is in the REDO workflow. Close it from the REDO review.', 409);
  }

  const method = String(input?.method ?? '').trim();
  if (!RESOLUTION_METHODS.includes(method)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose how the complaint was resolved.');
  const remarks = String(input?.remarks ?? '').trim();
  const detail = String(input?.otherText ?? '').trim();
  if (method === 'Other' && detail.length < 5) throw makeError(errorCodes.VALIDATION_ERROR, 'You chose Other, so explain what the resolution method was.');
  if (remarks.length < 10) throw makeError(errorCodes.VALIDATION_ERROR, 'Write what was done to resolve it (at least a short sentence).');
  if (remarks.length > 2000) throw makeError(errorCodes.VALIDATION_ERROR, 'The remarks are too long (2000 characters at most).');

  const who = String(actor.name ?? actor.email ?? '').trim();
  const now = new Date();
  const fullRemarks = method === 'Other' ? `${detail}. ${remarks}` : remarks;
  complaint.status = 'resolved';
  complaint.resolutionMethod = method;
  complaint.resolutionRemarks = fullRemarks;
  complaint.resolution = `${method}: ${fullRemarks}`.slice(0, 2000);
  complaint.resolvedBy = actor.id;
  complaint.resolvedByName = who;
  complaint.resolvedAt = now;
  complaint.history.push({ status: 'resolved', note: `Resolved online by ${who} (${method}): ${fullRemarks}`.slice(0, 1000), at: now, by: actor.id, byName: who });
  await complaint.save();

  const text = `Hi ${complaint.customerName}, your complaint ${complaint.reference} has been resolved.`;
  const sent = await sendWhatsAppUpdate(complaint.phone, complaint.customerName, text);
  await queueComplaintMessages(complaint, 'resolved', complaint.history.length - 1, { whatsappSent: sent, whatsappText: text });
  if (complaint.createdBy && String(complaint.createdBy) !== String(actor.id)) {
    await notifyUser({
      userId: complaint.createdBy, type: 'complaint.status_changed', title: `Complaint ${complaint.reference} · Resolved`,
      body: `${complaint.customerName || 'Customer'} — ${method}`, link: '/salesperson/complaints',
      meta: { reference: complaint.reference, recordId: complaint._id.toString(), status: 'resolved' },
    }).catch(() => {});
  }
  return (await Complaint.findById(complaint._id).populate('assignedTo', 'name').populate('createdBy', 'name')).toApiJson();
}

/** The installed vehicles a complaint can be about. A salesperson only sees their own customers' vehicles. */
async function complaintVehicles(customerId, actor) {
  const customer = await Customer.findById(customerId).select('owner');
  if (!customer) throw makeError(errorCodes.NOT_FOUND, 'No customer matches that id.', 404);
  if (actor.role === 'salesperson' && String(customer.owner ?? '') !== String(actor.id)) throw makeError(errorCodes.FORBIDDEN, 'That customer is not yours.', 403);
  const jobs = await Job.find({ customer: customer._id, requestType: 'new_installation', status: 'completed' }).sort({ createdAt: -1 });
  return jobs.map((job) => ({ id: job._id.toString(), registration: job.vehicle?.registration ?? '', label: job.vehicle?.label ?? '' }));
}

export { complaintVehicles, listComplaints, createComplaint, updateComplaint, resolveComplaintOnline };
