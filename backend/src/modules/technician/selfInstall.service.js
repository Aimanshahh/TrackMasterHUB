import Customer from '../../models/Customer.js';
import Job from '../../models/Job.js';
import Technician from '../../models/Technician.js';
import User from '../../models/User.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { checklistFor } from '../../utils/packageChecklist.js';
import { createJob } from '../operations/operations.service.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { listPackages } from '../pricing/pricing.service.js';

const nameOf = (user) => String(user?.name ?? user?.email ?? '').trim();

async function ownTechnician(user) {
  const technician = await Technician.findOne({ user: user.id });
  if (!technician || !technician.active) throw makeError(errorCodes.FORBIDDEN, 'This login is not linked to an active technician record.', 403);
  return technician;
}

/** Packages the technician may sell on site, with the rate the admin set. */
export async function selfInstallOptions(user) {
  const technician = await ownTechnician(user);
  const { data } = await listPackages();
  return {
    station: technician.station ?? '',
    packages: data.filter((p) => Number.isFinite(p.price)).map((p) => ({ key: p.key, name: p.name, price: p.price, checklist: checklistFor(p.key).map((item) => ({ key: item.key, label: item.label, unchecked: Boolean(item.unchecked) })) })),
  };
}

/** Finds an existing customer by name or phone so the same person is not entered twice. */
export async function searchCustomersForTechnician(user, q) {
  await ownTechnician(user);
  const term = String(q ?? '').trim();
  if (term.length < 2) return [];
  const regex = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const rows = await Customer.find({ $or: [{ name: regex }, { phone: regex }, { company: regex }] }).sort({ name: 1 }).limit(10).select('name phone company');
  return rows.map((c) => ({ id: c._id.toString(), name: c.name, phone: c.phone ?? '', company: c.company ?? '' }));
}

/**
 * The technician sells and installs on the spot. A customer (new or existing) and an installation job are created, the job is
 * assigned to this technician, and from then on it follows the normal path: own stock, tests, submit, review, approval, earning.
 */
export async function createSelfInstallation(user, input) {
  const technician = await ownTechnician(user);

  let customer = null;
  if (input?.customerId) {
    customer = await Customer.findById(input.customerId).catch(() => null);
    if (!customer) throw makeError(errorCodes.VALIDATION_ERROR, 'That customer does not exist.');
  } else {
    const name = String(input?.newCustomer?.name ?? '').trim();
    const phone = String(input?.newCustomer?.phone ?? '').trim();
    if (name.length < 2) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the customer’s name.');
    if (phone.replace(/\D/g, '').length < 7) throw makeError(errorCodes.VALIDATION_ERROR, 'Enter the customer’s phone number.');
    const same = await Customer.findOne({ phone }).select('name');
    if (same) throw makeError(errorCodes.CONFLICT, `A customer with this phone number already exists: ${same.name}. Search for them and choose that record instead.`, 409);
    customer = await Customer.create({
      name, phone,
      company: String(input.newCustomer.company ?? '').trim(),
      email: String(input.newCustomer.email ?? '').trim(),
      source: 'Technician',
      owner: user.id,
    });
  }

  const station = String(input?.station ?? technician.station ?? '').trim();
  const pricing = (await selfInstallOptions(user)).packages.find((p) => p.key === input?.packageKey);
  if (!pricing) throw makeError(errorCodes.VALIDATION_ERROR, 'Choose a package that has a rate.');

  const actor = { id: user.id, name: nameOf(user), email: user.email, role: 'technician' };
  const created = await createJob({
    customerId: customer._id.toString(),
    requestType: 'new_installation',
    vehicleLabel: input?.vehicleLabel,
    vehicleRegistration: input?.vehicleRegistration,
    station,
    packageKey: pricing.key,
    quotedPrice: pricing.price,
    packageChecklist: Array.isArray(input?.packageChecklist) ? input.packageChecklist : [],
    packageFeatures: input?.packageFeatures,
    deviceOwnership: input?.deviceOwnership,
    confirmDuplicate: input?.confirmDuplicate === true,
    notes: String(input?.notes ?? '').trim(),
  }, actor);

  const jobId = created?.id ?? created?._id?.toString();
  const now = new Date();
  await Job.updateOne({ _id: jobId }, {
    $set: { technician: technician._id, status: 'assigned', selfInstalled: true },
    $push: { history: { status: 'assigned', note: `Self-installation: ${technician.name} sold and took this job on site.`, at: now, by: user.id, byName: technician.name } },
  });

  const ops = await User.find({ role: { $in: ['operations', 'admin'] }, active: { $ne: false } }).select('_id').limit(50);
  await Promise.all(ops.map((u) => notifyUser({ userId: u._id, type: 'job', title: 'Technician self-installation', body: `${technician.name} started an installation for ${customer.name} (${input?.vehicleRegistration}).`, link: '/operations' }).catch(() => null)));

  return { jobId: String(jobId), customerId: customer._id.toString() };
}
