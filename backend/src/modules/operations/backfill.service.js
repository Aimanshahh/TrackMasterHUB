import Activity from '../../models/Activity.js';
import Customer from '../../models/Customer.js';
import Device from '../../models/Device.js';
import Job from '../../models/Job.js';
import Sim from '../../models/Sim.js';
import Technician from '../../models/Technician.js';
import TechnicianEarning from '../../models/TechnicianEarning.js';
import User from '../../models/User.js';
import { env } from '../../config/env.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { checklistFor, engineKillNeeded } from '../../utils/packageChecklist.js';
import { CHECKLIST_KEYS } from '../../utils/installation.js';
import { suggestCustomerLogin } from '../../utils/customerLogin.js';
import { PACKAGE_KEYS } from '../../models/Package.js';
import { notifyUser } from '../notifications/notifications.service.js';
import { getPackagePricing } from '../pricing/pricing.service.js';
import { createCustomer } from '../customers/customers.service.js';
import { createInvoice, issueInvoice, recordPayment } from '../billing/billing.service.js';
import { MICROPHONE_PACKAGES } from './review.service.js';

const nameOf = (actor) => String(actor?.name ?? actor?.email ?? '').trim();
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const round2 = (value) => Math.round(Number(value) * 100) / 100;
const bad = (message) => makeError(errorCodes.VALIDATION_ERROR, message);
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * An installation that was carried out in a hurry and never logged. The admin enters everything the normal route
 * would have collected (the sale, the technician's report, the approval and the invoice) and the Hub writes it as a
 * finished, approved installation dated the day the work was really done.
 */
export async function recordPastInstallation(input, actor) {
  const now = new Date();
  const who = nameOf(actor);

  /* ---- When it was done ---- */
  const doneAt = input?.installedOn ? new Date(input.installedOn) : null;
  if (!doneAt || Number.isNaN(doneAt.getTime())) throw bad('Enter the date the installation was done.');
  if (doneAt.getTime() > now.getTime() + 60 * 60 * 1000) throw bad('The installation date can not be in the future.');

  /* ---- Vehicle ---- */
  const vehicle = {
    label: clean(input?.vehicle?.label, 120),
    registration: clean(input?.vehicle?.registration, 60).toUpperCase(),
    station: clean(input?.vehicle?.station, 120),
    engineNo: clean(input?.vehicle?.engineNo, 60),
    chassisNo: clean(input?.vehicle?.chassisNo, 60),
    colour: clean(input?.vehicle?.colour, 40),
  };
  if (!vehicle.registration) throw bad('Enter the vehicle registration number.');
  if (!vehicle.label) throw bad('Enter the vehicle make and model.');
  if (!vehicle.station) throw bad('Choose the station the vehicle was installed at.');

  /* ---- What was fitted, and where ---- */
  const imei = clean(input?.device?.imei, 20);
  if (!/^\d{14,17}$/.test(imei)) throw bad('Enter a valid device IMEI (14 to 17 digits).');
  const simNumber = clean(input?.sim?.number, 40);
  if (!simNumber) throw bad('Enter the SIM number fitted with the device.');
  const placement = clean(input?.installation?.placement, 160);
  const address = clean(input?.installation?.address, 400);
  if (!placement) throw bad('Enter where the device is fitted in the vehicle.');
  if (!address) throw bad('Enter the installation address or location.');

  /* ---- Package and price ---- */
  const packageKey = input?.package?.key;
  if (!PACKAGE_KEYS.includes(packageKey)) throw bad('Choose the package the customer bought.');
  const quotedPrice = round2(input?.package?.price);
  if (!Number.isFinite(quotedPrice) || quotedPrice <= 0) throw bad('Enter the price the customer agreed to.');
  const features = Array.isArray(input?.package?.features) ? input.package.features.map(String).filter(Boolean).slice(0, 20) : [];
  if (packageKey === 'customize' && !features.length) throw bad('List the features the customer agreed to for the Customize package.');

  /* ---- Engine kill ---- */
  const killStatus = input?.engineKill?.status;
  if (!['implemented', 'not_implemented'].includes(killStatus)) throw bad('Record the engine kill status: implemented or not implemented.');
  const killReason = clean(input?.engineKill?.reason, 400);
  if (killStatus === 'not_implemented' && !killReason) throw bad('Say why engine kill was not implemented.');

  /* ---- People ---- */
  const technician = input?.technicianId ? await Technician.findById(input.technicianId) : null;
  if (!technician) throw bad('Choose the technician who did the installation.');

  let seller = null;
  if (input?.soldById) {
    seller = await User.findById(input.soldById).select('name email role active');
    if (!seller) throw bad('That salesperson does not exist.');
  }
  const soldBy = seller?._id ?? actor.id;

  const agentSource = input?.agent?.source === 'agent' ? 'agent' : 'direct';
  const agentName = clean(input?.agent?.name, 120);
  if (agentSource === 'agent' && !agentName) throw bad('Enter the agent name, or record this sale as direct.');
  const commission = Number(input?.agent?.commission ?? 0);
  if (!Number.isFinite(commission) || commission < 0) throw bad('Enter the agent commission as a number of 0 or more.');

  /* ---- The same vehicle recorded twice is almost always a slip ---- */
  const loose = [...vehicle.registration.replace(/[^A-Za-z0-9]/g, '')].map(escapeRegex).join('[^A-Za-z0-9]*');
  const clash = loose ? await Job.findOne({
    requestType: 'new_installation',
    status: { $ne: 'cancelled' },
    'deviceRemoval.removal': { $exists: false },
    'deviceRemoval.transferredTo': { $exists: false },
    'vehicle.registration': new RegExp(`^\\s*${loose}\\s*$`, 'i'),
  }).select('reference customerName status') : null;
  if (clash && !input?.confirmDuplicate) {
    throw makeError(errorCodes.CONFLICT, `${vehicle.registration} already has an installation (${clash.reference}${clash.customerName ? `, ${clash.customerName}` : ''}). Open that one, or confirm to record this as well.`, 409, { duplicate: true });
  }

  /* ---- Device and SIM must be free ---- */
  const device = await Device.findOne({ imei });
  if (device?.status === 'out_of_service') throw bad('That device is marked out of service.');
  if (device?.job) throw makeError(errorCodes.CONFLICT, 'That device is already on another job. Take it off there first.', 409);
  const sim = await Sim.findOne({ number: simNumber });
  if (sim?.status === 'out_of_service') throw bad('That SIM is marked out of service.');
  if (sim?.job) throw makeError(errorCodes.CONFLICT, 'That SIM is already on another job. Take it off there first.', 409);
  if (sim?.deviceImei && sim.deviceImei !== imei) throw makeError(errorCodes.CONFLICT, `That SIM is paired with device ${sim.deviceImei}.`, 409);

  /* ---- Customer: an existing one, or a new one created now ---- */
  let customer = null;
  if (input?.customerId) {
    customer = await Customer.findById(input.customerId);
    if (!customer) throw bad('That customer does not exist.');
  } else {
    const fresh = input?.newCustomer ?? {};
    if (!clean(fresh.name, 200) || !clean(fresh.phone, 60)) throw bad('Choose an existing customer, or enter the new customer\'s name and phone number.');
    const created = await createCustomer({ name: fresh.name, phone: fresh.phone, company: fresh.company, email: fresh.email, confirmDuplicate: input?.confirmDuplicateCustomer === true }, soldBy, { role: 'admin' });
    customer = await Customer.findById(created.id);
  }

  /* ---- Package rate snapshot ---- */
  /* An admin recording a past sale is not blocked by a missing rate; the price actually agreed is what counts. */
  const pricing = await getPackagePricing(packageKey).catch(() => ({ price: null, minPrice: null }));
  const checklist = Object.fromEntries(CHECKLIST_KEYS.map((key) => [key, true]));
  const needsKill = engineKillNeeded(packageKey, checklistFor(packageKey).map((item) => item.key));

  const note = clean(input?.note, 500);
  const stamp = doneAt.toISOString().slice(0, 10);
  const manual = { source: 'manual', verifiedAt: doneAt, verifiedByName: who, note: 'Recorded by the admin after the installation was done.' };

  const job = new Job({
    customer: customer._id,
    customerName: customer.name,
    phone: customer.phone ?? '',
    requestType: 'new_installation',
    vehicle,
    status: 'completed',
    priority: 'normal',
    technician: technician._id,
    deviceImei: imei,
    simNumber,
    network: clean(input?.sim?.network, 40),
    installationDate: doneAt,
    installationMonth: doneAt.getUTCMonth() + 1,
    recordYear: doneAt.getUTCFullYear(),
    completedAt: doneAt,
    packageKey,
    listPrice: pricing.price,
    minimumPrice: Number.isFinite(pricing.minPrice) ? pricing.minPrice : null,
    quotedPrice,
    packageFeatures: features,
    packageChecklist: { confirmed: checklistFor(packageKey).map((item) => item.key), confirmedAt: doneAt, confirmedByName: who },
    deviceOwnership: input?.package?.deviceOwnership === 'customer' ? 'customer' : 'company',
    approvalStatus: 'not_required',
    microphone: { required: MICROPHONE_PACKAGES.includes(packageKey) },
    agent: { source: agentSource, name: agentSource === 'agent' ? agentName : '', phone: clean(input?.agent?.phone, 40), commission: agentSource === 'agent' ? round2(commission) : 0, commissionRemarks: clean(input?.agent?.commissionRemarks, 500) },
    notes: note,
    createdBy: soldBy,
    installation: {
      deviceModel: clean(input?.device?.model, 120),
      placement,
      address,
      checklist,
      checklistUpdatedAt: doneAt,
      testResult: 'Recorded by the admin after the installation was done; tests were carried out on site.',
      engineKill: { status: killStatus, reason: killStatus === 'not_implemented' ? killReason : '', updatedAt: doneAt, updatedByName: who },
    },
    testing: {
      battery: { status: 'verified', connected: true, seenConnected: true, seenDisconnected: true, disconnectWorking: true, ...manual },
      ignition: { status: 'verified', ignitionOn: true, seenOn: true, seenOff: true, ...manual },
      location: { status: 'verified', physicalLocation: address, landmark: address, gpsReceived: true, ...manual },
      engineKillTest: needsKill ? { status: killStatus === 'implemented' ? 'verified' : 'not_supported', activated: killStatus === 'implemented' ? true : null, restored: killStatus === 'implemented' ? true : null, verifiedAt: doneAt, verifiedByName: who, note: killStatus === 'implemented' ? '' : killReason } : { status: 'not_requested' },
      submittedAt: doneAt,
      submittedByName: who,
      review: { status: 'approved', by: actor.id, byName: who, at: now, note: note || 'Recorded by the admin after the installation was done.' },
    },
    engineKillHistory: [{ from: 'not_set', to: killStatus, reason: killStatus === 'not_implemented' ? killReason : '', at: doneAt, by: actor.id, byName: who }],
    history: [{
      status: 'completed',
      note: `Recorded by ${who} on ${now.toISOString().slice(0, 10)}: the installation was done on ${stamp} and was not logged at the time${note ? ` — ${note}` : ''}.`,
      at: now,
      by: actor.id,
      byName: who,
    }],
  });
  await job.save();

  /* ---- Device and SIM are fitted on this vehicle ---- */
  const station = vehicle.station;
  if (device) {
    Object.assign(device, { status: 'installed', job: job._id, technician: technician._id, station, installedAt: doneAt });
    if (input?.device?.model && !device.model) device.model = clean(input.device.model, 120);
    device.usedOn = { vrn: '', portalSource: '', markedAt: undefined }; // the Hub now knows where it is
    if (!device.simNumber) device.simNumber = simNumber;
    await device.save();
  } else {
    await Device.create({ imei, model: clean(input?.device?.model, 120), station, status: 'installed', job: job._id, technician: technician._id, installedAt: doneAt, simNumber, createdBy: actor.id });
  }
  if (sim) {
    Object.assign(sim, { status: 'installed', job: job._id, technician: technician._id, station, installedAt: doneAt, deviceImei: imei });
    await sim.save();
  } else {
    await Sim.create({ number: simNumber, network: clean(input?.sim?.network, 40), station, status: 'installed', job: job._id, technician: technician._id, installedAt: doneAt, deviceImei: imei, createdBy: actor.id });
  }

  /* ---- Customer record: package, app login, follow-up done ---- */
  const customerUpdate = { packageKey, packagePrice: quotedPrice, packageFeatures: features, deviceOwnership: job.deviceOwnership, followUp: null };
  if (customer.hotLead?.active) Object.assign(customerUpdate, { 'hotLead.status': 'converted', 'hotLead.updatedAt': now });
  if (!customer.appLogin) {
    const login = suggestCustomerLogin(vehicle.registration);
    if (login) {
      customerUpdate.appLogin = login;
      if (!customer.appPassword && env.customerAppDefaultPassword) customerUpdate.appPassword = env.customerAppDefaultPassword;
    }
  }
  await Customer.updateOne({ _id: customer._id }, { $set: customerUpdate });

  /* ---- Technician earning, dated the day the work was done ---- */
  let earning = null;
  const rate = Number(technician.rates?.normal);
  if (input?.payTechnician !== false && Number.isFinite(rate) && rate > 0) {
    const extra = Number(technician.rates?.additional) || 0;
    earning = await TechnicianEarning.create({
      technician: technician._id,
      job: job._id,
      customerName: job.customerName ?? '',
      vehicleRegistration: vehicle.registration,
      type: 'normal',
      rate,
      additional: extra,
      amount: rate + extra,
      approvedBy: actor.id,
      approvedByName: who,
      earnedAt: doneAt,
    });
  }

  /* ---- Invoice, issued so payments can be recorded; optionally already paid ---- */
  let invoice = null;
  let paid = null;
  if (input?.invoice?.create !== false) {
    const draft = await createInvoice({ jobId: job._id, amount: quotedPrice, discount: input?.invoice?.discount, notes: `Recorded after the installation on ${stamp}.` }, actor);
    invoice = await issueInvoice(draft.id, actor);
    const amountPaid = Number(input?.invoice?.paidAmount);
    if (Number.isFinite(amountPaid) && amountPaid > 0) {
      paid = await recordPayment(draft.id, { amount: amountPaid, method: input?.invoice?.paymentMethod || 'cash', receivedAt: input?.invoice?.paidOn || doneAt }, actor);
    }
  }

  await Activity.create({
    actor: actor.id,
    type: 'job.status_changed',
    label: `Past installation recorded · ${vehicle.registration}`,
    description: `${who} recorded ${job.reference} for ${customer.name}: ${vehicle.registration}, device ${imei}, installed ${stamp} by ${technician.name}.`,
    recordId: customer._id,
  });

  /* Standard and Premium need a microphone number from Operations. */
  if (job.microphone.required) {
    const operations = await User.find({ role: 'operations', active: true }).select('_id');
    await Promise.all(operations.map((person) => notifyUser({
      userId: person._id,
      type: 'microphone.pending',
      title: `Microphone number needed · ${job.reference}`,
      body: `${customer.name} · ${packageKey} includes the microphone. Assign a number to this vehicle.`,
      link: '/operations/microphones',
      meta: { reference: job.reference, recordId: job._id.toString(), status: 'pending', station },
    })));
  }

  const saved = await Job.findById(job._id).populate('technician', 'name station');
  return { job: saved.toApiJson({ includeFinancials: true }), customerId: String(customer._id), earning: earning ? earning.toApiJson() : null, invoice, paid: Boolean(paid) };
}
