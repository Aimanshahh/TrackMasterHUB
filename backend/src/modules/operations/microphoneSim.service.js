import Customer from '../../models/Customer.js';
import DirectMessage from '../../models/DirectMessage.js';
import Device from '../../models/Device.js';
import Job from '../../models/Job.js';
import Sim from '../../models/Sim.js';
import TimelineEvent from '../../models/TimelineEvent.js';
import { env } from '../../config/env.js';
import { errorCodes } from '../../config/errorCodes.js';
import { makeError } from '../../middleware/errors.js';
import { microphoneEligible } from '../../utils/packageChecklist.js';
import { postToWhatsAppGateway } from '../../utils/whatsappGateway.js';

const nameOf = (actor) => String(actor?.name ?? actor?.email ?? '').trim();

/**
 * The SIM number for a vehicle's microphone comes only from the SIM bound to its GPS device:
 * vehicle -> device (IMEI) -> SIM -> number. Nobody types it in. Throws a plain message when a link is missing.
 */
export async function simForJob(job) {
  const imei = String(job.deviceImei ?? '').trim();
  if (!imei) throw makeError(errorCodes.VALIDATION_ERROR, 'This vehicle has no GPS device recorded yet, so there is no SIM to use. Record the device first.');
  const device = await Device.findOne({ imei });
  if (!device) throw makeError(errorCodes.VALIDATION_ERROR, `Device ${imei} is not in the device list, so its SIM cannot be found.`);
  const fromDevice = String(device.simNumber ?? '').trim();
  const sim = fromDevice ? await Sim.findOne({ number: fromDevice }) : await Sim.findOne({ deviceImei: imei });
  const number = String(sim?.number ?? fromDevice).trim();
  if (!number) throw makeError(errorCodes.VALIDATION_ERROR, `Device ${imei} has no SIM linked to it. Link the SIM to the device first.`);
  return { imei, number };
}

export const microphoneMessageText = (registration, simNumber) =>
  `Dear Customer, the SIM number assigned to your vehicle ${registration} for microphone communication is ${simNumber}. Thank you, TrackMaster.`;

/** Which numbers a message goes to, from the customer's primary and secondary phone. */
function contactsFor(customer, choice) {
  const primary = String(customer.phone ?? '').trim();
  const secondary = String(customer.briefing?.secondaryPhone || customer.secondaryPhone || '').trim();
  const wants = choice === 'both' ? ['primary', 'secondary'] : [choice === 'secondary' ? 'secondary' : 'primary'];
  const list = [];
  for (const kind of wants) {
    const number = kind === 'primary' ? primary : secondary;
    if (!number) throw makeError(errorCodes.VALIDATION_ERROR, kind === 'primary' ? 'This customer has no primary phone number.' : 'This customer has no secondary number. It comes from the security briefing, so add it there first.');
    list.push({ kind, number });
  }
  return list;
}

/** Sends the SIM number to the chosen contact(s) and keeps a log row for each (DirectMessage) so a failed one shows and can be sent again. */
export async function sendMicrophoneSim(jobId, choice, actor) {
  const job = await Job.findById(jobId);
  if (!job) throw makeError(errorCodes.NOT_FOUND, 'No installation matches that id.');
  if (!job.microphone?.number) throw makeError(errorCodes.VALIDATION_ERROR, 'This vehicle has no microphone SIM number yet.');
  const customer = await Customer.findById(job.customer);
  if (!customer) throw makeError(errorCodes.NOT_FOUND, 'The customer for this vehicle was not found.');

  const targets = contactsFor(customer, choice);
  const text = microphoneMessageText(job.vehicle?.registration || job.reference, job.microphone.number);
  const configured = Boolean(env.whatsappGatewayUrl);
  const results = [];

  for (const target of targets) {
    const record = await DirectMessage.create({
      customer: customer._id,
      to: target.number,
      body: text,
      createdBy: actor.id,
      status: configured ? 'pending' : 'not_configured',
      lastError: configured ? '' : 'WhatsApp gateway is not configured on the server.',
    });
    if (configured) {
      const sent = await postToWhatsAppGateway(target.number, customer.name, text);
      record.status = sent.ok ? 'sent' : 'failed';
      record.lastError = sent.error;
      record.sentAt = sent.ok ? new Date() : null;
      await record.save();
    }
    results.push({ contact: target.kind, to: target.number, status: record.status, error: record.lastError });
  }

  const delivered = results.filter((row) => row.status === 'sent');
  if (delivered.length) {
    job.microphone.sentAt = new Date();
    job.microphone.sentTo = delivered.map((row) => `${row.contact}: ${row.to}`).join(', ');
    job.history.push({ status: job.status, note: `Microphone SIM number sent on WhatsApp to ${job.microphone.sentTo}.`, at: new Date(), by: actor.id, byName: nameOf(actor) });
    await job.save();
    await TimelineEvent.create({ customer: customer._id, kind: 'whatsapp', action: 'Microphone SIM number', detail: job.vehicle?.registration ?? '', actorName: nameOf(actor) }).catch(() => null);
  }
  return { sent: delivered.length === results.length, results };
}

/**
 * Sets the vehicle's microphone number from its device SIM (never typed in), then optionally sends it.
 * Older numbers from the inventory stay on record; replacing one needs `replace: true`.
 */
export async function assignMicrophoneFromDevice(jobId, input, actor) {
  const job = await Job.findById(jobId);
  if (!job) throw makeError(errorCodes.NOT_FOUND, 'No installation matches that id.');
  if (!microphoneEligible(job.packageKey, job.packageChecklist?.confirmed)) {
    throw makeError(errorCodes.VALIDATION_ERROR, 'Only vehicles whose package has the microphone ticked (one-way communication on Standard, two-way voice on Premium) get a microphone number.');
  }
  const { imei, number } = await simForJob(job);

  if (job.microphone?.number && job.microphone.number !== number && input?.replace !== true) {
    throw makeError(errorCodes.CONFLICT, `This vehicle already has microphone number ${job.microphone.number}. Confirm to replace it with the device SIM ${number}.`, 409);
  }

  if (job.microphone?.number !== number) {
    const now = new Date();
    job.microphone.required = true;
    job.microphone.number = number;
    job.microphone.source = 'device_sim';
    job.microphone.deviceImei = imei;
    job.microphone.assignedAt = now;
    job.microphone.assignedBy = actor.id;
    job.microphone.assignedByName = nameOf(actor);
    job.history.push({ status: job.status, note: `Microphone SIM number ${number} taken from device ${imei}.`, at: now, by: actor.id, byName: nameOf(actor) });
    await job.save();
  }

  const send = input?.contact ? await sendMicrophoneSim(job._id, input.contact, actor) : null;
  return { number, deviceImei: imei, send, job: (await Job.findById(job._id)).toApiJson?.() ?? null };
}
