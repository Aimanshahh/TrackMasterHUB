import Customer, { phoneKeysOf } from '../../models/Customer.js';
import { PACKAGE_KEYS } from '../../models/Package.js';
import Invoice from '../../models/Invoice.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';

/** The year a customer counts under: first installation date for imported customers, otherwise when they were added. */
async function customerYears(owner) {
  const rows = await Customer.find(owner ? { owner } : {}).select('registeredAt createdAt').lean();
  const counts = new Map();
  for (const row of rows) {
    const date = row.registeredAt ?? row.createdAt;
    if (!date) continue;
    const year = new Date(date).getUTCFullYear();
    counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  return [...counts.entries()].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year);
}

/**
 * Imported customers made before the year filter existed have no first-installation date stored.
 * Fill it in from their vehicles' installation dates. Safe to run any number of times.
 */
async function backfillRegisteredAt() {
  const { default: Job } = await import('../../models/Job.js');
  const missing = await Customer.find({ 'legacy.imported': true, registeredAt: null }).select('_id').lean();
  if (!missing.length) return 0;
  const ids = missing.map((c) => c._id);
  const jobs = await Job.find({ customer: { $in: ids }, completedAt: { $ne: null } }).select('customer completedAt').lean();
  const first = new Map();
  for (const job of jobs) {
    const key = String(job.customer);
    if (!first.has(key) || job.completedAt < first.get(key)) first.set(key, job.completedAt);
  }
  let filled = 0;
  for (const [id, date] of first) {
    await Customer.updateOne({ _id: id }, { $set: { registeredAt: date } });
    filled += 1;
  }
  return filled;
}

async function buildFilter({ q, category, priority, followUp, owner, year, month }) {
  const filter = {};

  if (q) {
    const escaped = q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$or = [
      { name: regex },
      { email: regex },
      { phone: regex },
      { company: regex },
    ];
  }

  if (category) {
    filter.category = category;
  }

  if (priority) {
    filter.priority = priority;
  }

  if (followUp === 'overdue') {
    filter.followUp = { $lt: new Date(), $ne: null };
  } else if (followUp === 'upcoming') {
    filter.followUp = { $gte: new Date() };
  } else if (followUp) {
    filter.followUp = followUp;
  }

  if (owner) {
    filter.owner = owner;
  }

  const y = Number.parseInt(year, 10);
  if (Number.isInteger(y) && y > 1990 && y < 2200) {
    const m = Number.parseInt(month, 10);
    const range = Number.isInteger(m) && m >= 1 && m <= 12
      ? { $gte: new Date(Date.UTC(y, m - 1, 1)), $lt: new Date(Date.UTC(y, m, 1)) }
      : { $gte: new Date(Date.UTC(y, 0, 1)), $lt: new Date(Date.UTC(y + 1, 0, 1)) };
    const inYear = { $or: [{ registeredAt: range }, { registeredAt: null, createdAt: range }] };
    return { $and: [filter, inYear] };
  }

  return filter;
}

async function listCustomers({ filter, sort, direction, page, limit, includeFinancials = true }) {
  const skip = (page - 1) * limit;

  const sortObj = {};
  if (sort === 'createdAt') {
    // Put records with the most complete contact profiles first; date breaks ties.
    Object.assign(sortObj, { phone: -1, email: -1, company: -1, category: -1, createdAt: direction === 'desc' ? -1 : 1 });
  } else {
    sortObj[sort] = direction === 'desc' ? -1 : 1;
  }

  const [customers, total] = await Promise.all([
    Customer.find(filter).sort(sortObj).skip(skip).limit(limit).populate('owner', 'id name email role'),
    Customer.countDocuments(filter),
  ]);

  return {
    data: customers.map((c) => c.toApiJson({ includeFinancials })),
    meta: {
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
    },
  };
}

async function getCustomerById(id, { includeFinancials = true } = {}) {
  const customer = await Customer.findById(id).populate('owner', 'id name email role');

  if (!customer) {
    throw makeError(errorCodes.NOT_FOUND, 'No customer matches that id.');
  }

  return customer.toApiJson({ includeFinancials });
}

/**
 * Existing customers that share a phone number with the one being typed.
 * Older records and bulk imports have no phone keys yet, so they are filled in
 * here the first time they are needed.
 */
async function findDuplicateCustomers(phone, { excludeId } = {}) {
  const keys = phoneKeysOf(phone);
  if (keys.length === 0) return [];

  const missing = await Customer.find({ phoneKeys: { $exists: false }, phone: { $nin: [null, ''] } }).select('phone').limit(5000);
  for (const row of missing) {
    await Customer.updateOne({ _id: row._id }, { $set: { phoneKeys: phoneKeysOf(row.phone) } });
  }

  const filter = { phoneKeys: { $in: keys } };
  if (excludeId) filter._id = { $ne: excludeId };
  return Customer.find(filter).sort({ createdAt: 1 }).limit(5).populate('owner', 'name');
}

/** What a user may see of a matching record: salespeople only get a link to their own. */
function duplicateSummary(customer, viewer) {
  const mine = customer.owner?._id?.toString() === viewer?.id;
  const canOpen = viewer?.role !== 'salesperson' || mine;
  return {
    id: canOpen ? customer._id.toString() : null,
    name: customer.name,
    phone: customer.phone ?? '',
    owner: customer.owner?.name ?? '',
    mine,
  };
}

async function checkDuplicateCustomers(phone, viewer, options) {
  const rows = await findDuplicateCustomers(phone, options);
  return rows.map((row) => duplicateSummary(row, viewer));
}

async function createCustomer(input, ownerId, viewer) {
  if (!input.confirmDuplicate) {
    const duplicates = await checkDuplicateCustomers(input.phone, viewer);
    if (duplicates.length > 0) {
      throw makeError(
        errorCodes.CONFLICT,
        `A customer with this phone number already exists: ${duplicates[0].name}. Open the existing record instead of adding a second one.`,
        409,
        { duplicates },
      );
    }
  }

  const packagePrice = input.packagePrice === '' || input.packagePrice === undefined || input.packagePrice === null
    ? null
    : Number(input.packagePrice);
  if (packagePrice !== null && (!Number.isFinite(packagePrice) || packagePrice < 0)) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid package price.');
  }
  if (input.packageKey && !PACKAGE_KEYS.includes(input.packageKey)) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Choose a valid customer package.');
  }
  const customer = new Customer({
    name: input.name.trim(),
    email: input.email?.trim() ?? '',
    phone: input.phone?.trim(),
    secondaryPhone: String(input.secondaryPhone ?? '').trim().slice(0, 60),
    company: input.company?.trim(),
    category: input.category,
    priority: input.priority,
    source: input.source,
    followUp: input.followUp || undefined,
    notes: input.notes?.trim(),
    owner: ownerId,
    packageKey: input.packageKey || null,
    packagePrice,
    packageFeatures: Array.isArray(input.packageFeatures) ? input.packageFeatures.map(String).filter(Boolean).slice(0, 20) : [],
    deviceOwnership: input.deviceOwnership === 'customer' ? 'customer' : 'company',
  });

  await customer.save();

  return customer.toApiJson();
}

/**
 * Update the fields a salesperson or admin is allowed to maintain. Ownership is
 * checked by the controller before this runs; `owner` itself is never writable
 * from the browser here.
 */
async function updateCustomer(id, input, viewer) {
  const customer = await Customer.findById(id);
  if (!customer) throw makeError(errorCodes.NOT_FOUND, 'No customer matches that id.');

  if (input.name !== undefined) {
    const name = String(input.name).trim();
    if (!name) throw makeError(errorCodes.VALIDATION_ERROR, 'Customer name cannot be empty.');
    customer.name = name;
  }
  if (input.phone !== undefined) {
    const phone = String(input.phone).trim();
    if (phone && phone !== (customer.phone ?? '') && !input.confirmDuplicate) {
      const duplicates = await checkDuplicateCustomers(phone, viewer, { excludeId: customer._id });
      if (duplicates.length > 0) {
        throw makeError(errorCodes.CONFLICT, `Another customer already has this phone number: ${duplicates[0].name}. Tick the box to confirm it is a different customer.`, 409, { duplicates });
      }
    }
    customer.phone = phone;
  }
  if (input.secondaryPhone !== undefined) customer.secondaryPhone = String(input.secondaryPhone).trim().slice(0, 60);
  if (input.email !== undefined) customer.email = String(input.email).trim();
  if (input.company !== undefined) customer.company = String(input.company).trim();
  if (input.address !== undefined) customer.address = String(input.address).trim();
  if (input.category !== undefined) customer.category = String(input.category).trim();
  if (input.appLogin !== undefined) customer.appLogin = String(input.appLogin).trim().slice(0, 160);
  if (input.appPassword !== undefined) customer.appPassword = String(input.appPassword).trim().slice(0, 160);
  if (input.priority !== undefined) customer.priority = input.priority;
  if (input.notes !== undefined) customer.notes = String(input.notes).trim();
  if (input.followUp !== undefined) {
    customer.followUp = input.followUp ? new Date(input.followUp) : null;
    if (customer.followUp && Number.isNaN(customer.followUp.getTime())) {
      throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid follow-up date.');
    }
  }
  if (input.packageKey !== undefined) {
    if (input.packageKey !== null && !PACKAGE_KEYS.includes(input.packageKey)) {
      throw makeError(errorCodes.VALIDATION_ERROR, 'Choose a valid customer package.');
    }
    customer.packageKey = input.packageKey || null;
  }
  if (input.packagePrice !== undefined) {
    const price = input.packagePrice === null || input.packagePrice === '' ? null : Number(input.packagePrice);
    if (price !== null && (!Number.isFinite(price) || price < 0)) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter a valid package price.');
    customer.packagePrice = price;
  }
  if (input.packageFeatures !== undefined) {
    customer.packageFeatures = Array.isArray(input.packageFeatures)
      ? input.packageFeatures.map(String).filter(Boolean).slice(0, 20)
      : [];
  }
  if (input.deviceOwnership !== undefined) {
    if (!['company', 'customer'].includes(input.deviceOwnership)) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose valid device ownership.');
    customer.deviceOwnership = input.deviceOwnership;
  }

  const renamed = customer.isModified('name');
  const rephoned = customer.isModified('phone');
  await customer.save();

  /* Requests and invoices keep a copy of the name and number for the queue; keep them in step. */
  if (renamed || rephoned) {
    const { default: Job } = await import('../../models/Job.js');
    await Job.updateMany({ customer: customer._id }, { $set: { customerName: customer.name, phone: customer.phone ?? '' } });
    if (renamed) await Invoice.updateMany({ customer: customer._id }, { $set: { customerName: customer.name } });
  }
  const populated = await Customer.findById(customer._id).populate('owner', 'id name email role');
  return populated.toApiJson();
}

async function deleteCustomer(id, viewer) {
  const customer = await Customer.findById(id).select('_id name owner legacy');
  if (!customer) throw makeError(errorCodes.NOT_FOUND, 'No customer matches this record.');

  /* A salesperson may remove their own mistaken or duplicate entries, but never a customer whose work has started. */
  if (viewer?.role === 'salesperson') {
    if (customer.owner?.toString() !== viewer.id) throw makeError(errorCodes.FORBIDDEN, 'You can only delete your own customers.', 403);
    if (customer.legacy?.imported) throw makeError(errorCodes.FORBIDDEN, 'Imported customers can only be removed by a manager or admin.', 403);
    const { default: JobModel } = await import('../../models/Job.js');
    const started = await JobModel.countDocuments({ customer: id, status: { $ne: 'unassigned' } });
    if (started) throw makeError(errorCodes.CONFLICT, 'Work has already started for this customer, so only a manager or admin can delete it.', 409);
  }

  const invoices = await Invoice.countDocuments({ customer: id });
  if (invoices) {
    throw makeError(errorCodes.CONFLICT, `This customer cannot be deleted because it has ${invoices} invoice${invoices === 1 ? '' : 's'}. Preserve the history or remove linked records first.`, 409);
  }

  /* A deleted customer must not leave their jobs, history or removal records behind (for example after a test
     sale or removal). Devices and SIMs that were fitted for those jobs go back to the technician's stock. */
  const [{ default: Job }, { default: Device }, { default: Sim }, { default: TimelineEvent }, { default: DeviceRemoval }, { default: Certificate }, { default: Complaint }, { default: CallLog }] = await Promise.all([
    import('../../models/Job.js'), import('../../models/Device.js'), import('../../models/Sim.js'), import('../../models/TimelineEvent.js'),
    import('../../models/DeviceRemoval.js'), import('../../models/Certificate.js'), import('../../models/Complaint.js'), import('../../models/CallLog.js'),
  ]);
  const jobIds = (await Job.find({ customer: id }).select('_id').lean()).map((job) => job._id);
  const freed = { devices: 0, sims: 0 };
  if (jobIds.length) {
    for (const [Model, key] of [[Device, 'devices'], [Sim, 'sims']]) {
      const held = await Model.find({ job: { $in: jobIds } }).select('_id technician').lean();
      for (const item of held) {
        await Model.updateOne({ _id: item._id }, { $set: { status: item.technician ? 'assigned' : 'in_stock' }, $unset: { job: 1, installedAt: 1 } });
        freed[key] += 1;
      }
    }
    await DeviceRemoval.deleteMany({ $or: [{ job: { $in: jobIds } }, { customer: id }] });
    await Job.deleteMany({ _id: { $in: jobIds } });
  }
  await TimelineEvent.deleteMany({ customer: id });
  await Certificate.deleteMany({ customer: id });
  await Complaint.deleteMany({ customer: id });
  await CallLog.updateMany({ customer: id }, { $set: { customer: null } });
  await Customer.deleteOne({ _id: id });
  return { deleted: true, id: String(id), jobsRemoved: jobIds.length, ...freed };
}

export { backfillRegisteredAt, customerYears, checkDuplicateCustomers, listCustomers, getCustomerById, createCustomer, updateCustomer, deleteCustomer, buildFilter };
