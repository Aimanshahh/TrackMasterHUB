import Complaint from '../../models/Complaint.js';
import Customer from '../../models/Customer.js';
import Job from '../../models/Job.js';
import Notification from '../../models/Notification.js';
import User from '../../models/User.js';
import mongoose from 'mongoose';
import { getMonthlyProgress } from '../sales/sales.service.js';
import { getPackagePricing } from '../pricing/pricing.service.js';
import { checklistFor } from '../../utils/packageChecklist.js';
import { createApprovalForJob } from '../approvals/approvals.service.js';

const OPEN_JOB_STATUSES = ['unassigned', 'assigned', 'scheduled', 'in_progress'];
const OPEN_COMPLAINT_STATUSES = ['open', 'assigned', 'in_progress', 'waiting_customer'];

const startOfToday = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};

/** One slow or failing count must not blank the whole desk: it is logged and shown as zero. */
const safe = (label, promise, fallback) => promise.catch((error) => {
  console.error(`[trackmaster-hub-api] salesperson summary: ${label} failed:`, error.message);
  return fallback;
});

async function getSummary(userId) {
  const today = startOfToday();
  const weekAhead = new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [totalCustomers, followUpsDue, followUpsWeek, openRequests, completedRequests, totalRequests, openComplaints, totalComplaints, unreadNotifications, recentJobs, recentComplaints, dueCustomers] = await Promise.all([
    safe('customers', Customer.countDocuments({ owner: userId }), 0),
    safe('followUpsDue', Customer.countDocuments({ owner: userId, followUp: { $lt: today } }), 0),
    safe('followUpsWeek', Customer.countDocuments({ owner: userId, followUp: { $gte: today, $lt: weekAhead } }), 0),
    safe('openRequests', Job.countDocuments({ createdBy: userId, status: { $in: OPEN_JOB_STATUSES } }), 0),
    safe('completedRequests', Job.countDocuments({ createdBy: userId, status: 'completed' }), 0),
    safe('totalRequests', Job.countDocuments({ createdBy: userId }), 0),
    safe('openComplaints', Complaint.countDocuments({ createdBy: userId, status: { $in: OPEN_COMPLAINT_STATUSES } }), 0),
    safe('totalComplaints', Complaint.countDocuments({ createdBy: userId }), 0),
    safe('unreadNotifications', Notification.countDocuments({ user: userId, readAt: null }), 0),
    safe('recentJobs', Job.find({ createdBy: userId }).sort({ createdAt: -1 }).limit(5).populate('technician', 'name station'), []),
    safe('recentComplaints', Complaint.find({ createdBy: userId }).sort({ createdAt: -1 }).limit(5), []),
    safe('dueCustomers', Customer.find({ owner: userId, followUp: { $ne: null, $lt: weekAhead } }).sort({ followUp: 1 }).limit(5), []),
  ]);

  return {
    customers: { total: totalCustomers, followUpsDue, followUpsWeek },
    requests: { open: openRequests, completed: completedRequests, total: totalRequests },
    complaints: { open: openComplaints, total: totalComplaints },
    notifications: { unread: unreadNotifications },
    recentJobs: recentJobs.map((job) => job.toApiJson()),
    recentComplaints: recentComplaints.map((complaint) => complaint.toApiJson()),
    followUps: dueCustomers.map((customer) => customer.toApiJson()),
    target: await safe('target', getMonthlyProgress(userId), null),
  };
}

async function listMyJobs(userId, { status, page = 1, limit = 20 } = {}) {
  const filter = { createdBy: userId };
  if (status) filter.status = status;

  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));

  const [rows, total] = await Promise.all([
    Job.find(filter).sort({ createdAt: -1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).populate('technician', 'name station'),
    Job.countDocuments(filter),
  ]);

  return {
    data: rows.map((job) => job.toApiJson()),
    meta: { total, page: safePage, limit: safeLimit, pages: Math.ceil(total / safeLimit) },
  };
}

async function updateJobPackage(userId, jobId, newPackageKey, newQuotedPrice, options = {}) {
  const job = await Job.findOne({ _id: jobId, createdBy: userId });

  if (!job) throw new Error('Job not found or you do not have permission to edit it.');
  if (['completed', 'cancelled'].includes(job.status)) {
    throw new Error('Cannot change package after the job is completed or cancelled.');
  }
  if (job.requestType && job.requestType !== 'new_installation') {
    throw new Error('Only new installation requests have a package.');
  }

  // The package must be one of the real packages with an admin-set rate.
  const pricing = await getPackagePricing(newPackageKey);
  const quote = Number(newQuotedPrice);
  if (!Number.isFinite(quote) || quote <= 0) {
    throw new Error('Enter the price you quoted the customer.');
  }
  const quotedPrice = Math.round(quote * 100) / 100;
  const listPrice = pricing.price;
  const minimumPrice = Number.isFinite(pricing.minPrice) ? pricing.minPrice : null;
  const needsApproval = minimumPrice !== null ? quotedPrice < minimumPrice : quotedPrice < listPrice;

  // What the salesperson confirmed with the customer for THIS package.
  const confirmedInput = Array.isArray(options.packageChecklist) ? options.packageChecklist.map(String) : [];
  const features = Array.isArray(options.packageFeatures)
    ? options.packageFeatures.map((f) => String(f).trim()).filter(Boolean).slice(0, 20)
    : [];
  if (pricing.key === 'customize' && !features.length) {
    throw new Error('List the features the customer agreed to for the Customize package.');
  }

  const actor = await User.findById(userId);
  const oldPackage = job.packageKey;
  const oldPrice = job.quotedPrice;
  const changed = oldPackage !== pricing.key || oldPrice !== quotedPrice;

  job.packageKey = pricing.key;
  job.listPrice = listPrice;
  job.minimumPrice = minimumPrice;
  job.quotedPrice = quotedPrice;
  job.packageFeatures = features;
  job.packageChecklist = {
    confirmed: checklistFor(pricing.key).map((item) => item.key).filter((key) => confirmedInput.includes(key)),
    confirmedAt: new Date(),
    confirmedByName: String(actor?.name ?? actor?.email ?? '').trim(),
  };
  const micItem = { standard: 'one_way_voice', premium: 'voice_two_way' }[pricing.key];
  job.set('microphone.required', Boolean(micItem) && confirmedInput.includes(micItem));
  if (changed) job.approvalStatus = needsApproval ? 'pending' : 'not_required';

  job.history.push({
    kind: 'package_update',
    status: job.status,
    note: `Package changed from ${oldPackage} (PKR ${oldPrice}) to ${pricing.key} (PKR ${quotedPrice}) by salesperson.`,
    at: new Date(),
    by: userId,
  });

  await job.save();

  await Customer.updateOne({ _id: job.customer }, {
    $set: { packageKey: pricing.key, packagePrice: quotedPrice, packageFeatures: features },
  });

  if (changed && needsApproval) {
    const approval = await createApprovalForJob(
      {
        job,
        customerName: job.customerName,
        packageKey: pricing.key,
        listPrice,
        minimumPrice,
        quotedPrice,
        reason: options.approvalReason,
      },
      actor,
    );
    job.approval = approval._id;
    job.history.push({
      status: job.status,
      note: `Quoted below the ${pricing.key} package rate; sent to the admin for price approval.`,
      at: new Date(),
      by: userId,
    });
    await job.save();
  }

  if (job.technician) {
    await Notification.create({
      user: job.technician,
      type: 'installation.package_updated',
      title: 'Package Updated',
      body: `The package for Job #${job.reference} (${job.customerName}) was changed to ${pricing.key}. Check the new requirements before you continue.`,
      link: `/technician/jobs/${job._id}`,
    });
  }

  const opsUsers = await User.find({ role: 'operations' }).select('_id');
  if (opsUsers.length > 0) {
    await Notification.insertMany(opsUsers.map((op) => ({
      user: op._id,
      type: 'installation.package_updated',
      title: 'Salesperson Updated Package',
      body: `Salesperson changed the package for Job #${job.reference} (${job.customerName}) to ${pricing.key}.`,
      link: `/operations/jobs/${job._id}`,
    })));
  }

  return job;
}

export { getSummary, listMyJobs, updateJobPackage, OPEN_JOB_STATUSES, OPEN_COMPLAINT_STATUSES };
