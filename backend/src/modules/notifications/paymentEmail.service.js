import nodemailer from 'nodemailer';

import { env } from '../../config/env.js';
import Customer from '../../models/Customer.js';
import Invoice, { invoiceKindLabels } from '../../models/Invoice.js';
import Payment, { paymentMethodLabels } from '../../models/Payment.js';
import PaymentEmail from '../../models/PaymentEmail.js';
import User from '../../models/User.js';
import { invoiceFigures } from '../../utils/invoiceMath.js';

const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
const LEASE_MS = 10 * 60_000;

let transport = null;
let transportOverride = null;

/** Tests inject a fake transport; pass null to go back to SMTP. */
export function setAlertTransportForTests(fake) {
  transportOverride = fake;
}

export function alertsConfigured() {
  if (transportOverride) return true;
  return Boolean(env.alertSmtpHost && env.alertSmtpUser && env.alertSmtpPass && env.paymentAlertEmails.length);
}

export function getAlertTransport() {
  if (transportOverride) return transportOverride;
  transport ??= nodemailer.createTransport({
    host: env.alertSmtpHost,
    port: env.alertSmtpPort,
    secure: env.alertSmtpSecure,
    auth: { user: env.alertSmtpUser, pass: env.alertSmtpPass },
  });
  return transport;
}

const money = (value) => `PKR ${Number(value ?? 0).toLocaleString('en-US')}`;

async function compose(payment) {
  const [invoice, customer, user] = await Promise.all([
    Invoice.findById(payment.invoice),
    Customer.findById(payment.customer),
    payment.recordedBy ? User.findById(payment.recordedBy).select('name') : null,
  ]);
  const type = payment.type === 'amc' ? 'AMC' : (invoiceKindLabels[invoice?.kind ?? 'installation'] ?? 'Payment');
  const split = (payment.allocations ?? []).filter((row) => row.registration);
  const vehicle = split.length
    ? split.map((row) => row.registration).join(', ')
    : (invoice?.vehicle?.registration || 'Not linked');

  const lines = [
    'A payment has been recorded in TrackMaster Hub.',
    '',
    `Vehicle number: ${split.length ? split.map((row) => `${row.registration} (${money(row.amount)})`).join(', ') : vehicle}`,
    `Payment type: ${type}`,
    `Customer: ${customer?.name || payment.customerName || 'Not available'}`,
    customer?.phone ? `Phone: ${customer.phone}` : null,
    customer?.secondaryPhone ? `Second phone: ${customer.secondaryPhone}` : null,
    `Amount: ${money(payment.amount)}`,
    `Method: ${paymentMethodLabels[payment.method] ?? payment.method}`,
    payment.transactionRef ? `Reference: ${payment.transactionRef}` : null,
    `Date received: ${payment.receivedAt.toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi' })}`,
    invoice ? `Balance left: ${money(invoiceFigures(invoice).balance)}` : null,
    invoice ? `Invoice: ${invoice.reference}` : null,
    `Recorded by: ${user?.name || 'Not available'}`,
    `Screenshot: ${payment.proof?.dataUrl ? 'attached' : 'not uploaded'}`,
  ].filter((line) => line !== null);

  return { subject: `Payment received: ${vehicle} · ${type} · ${money(payment.amount)}`, body: lines.join('\n') };
}

function screenshot(payment) {
  const match = /^data:(image\/(jpeg|png|webp));base64,(.+)$/.exec(payment?.proof?.dataUrl ?? '');
  if (!match) return [];
  return [{ filename: `payment-proof.${match[2] === 'jpeg' ? 'jpg' : match[2]}`, content: match[3], encoding: 'base64', contentType: match[1] }];
}

/** One send attempt. The row is claimed first, so the retry sweep cannot send the same alert at the same time. */
export async function deliverPaymentEmail(id, now = new Date()) {
  const row = await PaymentEmail.findOneAndUpdate(
    { _id: id, status: { $in: ['pending', 'retrying'] }, nextAttemptAt: { $lte: now } },
    { $set: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) }, $inc: { attempts: 1 } },
    { new: true },
  );
  if (!row) return null;
  try {
    const payment = await Payment.findById(row.payment);
    await getAlertTransport().sendMail({
      from: env.alertMailFrom || env.alertSmtpUser,
      to: [...row.to],
      subject: row.subject,
      text: row.body,
      attachments: screenshot(payment),
    });
    Object.assign(row, { status: 'sent', sentAt: new Date(), lastError: '', nextAttemptAt: null });
  } catch (error) {
    row.lastError = String(error?.message ?? 'Send failed').slice(0, 300);
    const gaveUp = row.attempts >= MAX_ATTEMPTS;
    row.status = gaveUp ? 'failed' : 'retrying';
    row.nextAttemptAt = gaveUp ? null : new Date(Date.now() + BACKOFF_MS[row.attempts - 1]);
    console.error(`[trackmaster-hub-api] payment alert not sent (attempt ${row.attempts}):`, row.lastError);
  }
  await row.save();
  return row;
}

/** Log the alert and send it in the background. Never throws: mail must not block taking a payment. */
export async function queuePaymentEmail(paymentId) {
  try {
    const payment = await Payment.findById(paymentId);
    const ready = alertsConfigured();
    const row = await PaymentEmail.create({
      payment: payment._id,
      to: env.paymentAlertEmails,
      ...(await compose(payment)),
      status: ready ? 'pending' : 'not_configured',
      nextAttemptAt: ready ? new Date() : null,
    });
    if (ready) setImmediate(() => deliverPaymentEmail(row._id).catch(() => {}));
  } catch (error) {
    if (error?.code !== 11000) console.error('[trackmaster-hub-api] could not queue payment alert:', error.message);
  }
}

export async function sweepPaymentEmails(now = new Date()) {
  const due = await PaymentEmail.find({ status: { $in: ['pending', 'retrying'] }, nextAttemptAt: { $lte: now } }).select('_id').limit(25);
  for (const row of due) await deliverPaymentEmail(row._id, now);
  return due.length;
}

let timer = null;
export function startPaymentEmailSweep() {
  if (timer) return;
  timer = setInterval(() => sweepPaymentEmails().catch(() => {}), env.mailRetrySeconds * 1000);
  timer.unref?.();
}
