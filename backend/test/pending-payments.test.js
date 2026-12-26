import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';

import { getAmcPaymentView } from '../../frontend/src/utils/amcStatus.js';
import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;
let billing;
let manager;
let reminders;
let Job;
let Customer;
let Invoice;
let Notification;

before(async () => {
  if (!hasDb) return;
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  await connectTestDb();
  ctx = await seedBasics({ price: 20000 });
  billing = await import('../src/modules/billing/billing.service.js');
  manager = await import('../src/modules/manager/manager.service.js');
  reminders = await import('../src/modules/notifications/paymentReminders.service.js');
  ({ default: Job } = await import('../src/models/Job.js'));
  ({ default: Customer } = await import('../src/models/Customer.js'));
  ({ default: Invoice } = await import('../src/models/Invoice.js'));
  ({ default: Notification } = await import('../src/models/Notification.js'));
});
after(async () => { if (hasDb) await closeTestDb(); });
beforeEach(async () => {
  if (!hasDb) return;
  await Promise.all([Job.deleteMany({}), Invoice.deleteMany({}), Notification.deleteMany({})]);
  await (await import('../src/models/Payment.js')).default.deleteMany({});
});

const rows = async () => (await manager.listPendingPayments()).data;
const pay = (job, amount, extra = {}) => billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount, ...extra }, ctx.actor);

test('a shortfall of Rs 5 shows as part paid, and the row goes when it is paid', { skip }, async () => {
  const job = await makeCompletedJob(ctx);
  await pay(job, 19995);
  const [row] = await rows();
  assert.equal(row.left, 5);
  assert.equal(row.state, 'partial');
  await pay(job, 5);
  assert.equal((await rows()).length, 0);
});

test('no price and no invoice is "untracked"; a free transfer is not listed', { skip }, async () => {
  const job = await makeCompletedJob(ctx);
  await Job.updateOne({ _id: job._id }, { $set: { quotedPrice: null } });
  assert.equal((await rows())[0].state, 'untracked');
  await Job.updateOne({ _id: job._id }, { $set: { 'transfer.from': job._id } });
  assert.equal((await rows()).length, 0);
});

test('AMC invoices and AMC payments are left out', { skip }, async () => {
  const job = await makeCompletedJob(ctx);
  await pay(job, 20000);
  await billing.recordAmcPayment(String(job.customer), { jobId: String(job._id), amount: 3000 }, ctx.actor);
  await Invoice.create({ customer: job.customer, job: job._id, kind: 'amc', amount: 4000, status: 'issued' });
  assert.equal((await rows()).length, 0);
});

test('imported customers and imported vehicles are left out', { skip }, async () => {
  const job = await makeCompletedJob(ctx);
  await Job.updateOne({ _id: job._id }, { $set: { 'legacy.imported': true } });
  assert.equal((await rows()).length, 0);
  await Job.updateOne({ _id: job._id }, { $set: { 'legacy.imported': false } });
  await Customer.updateOne({ _id: job.customer }, { $set: { 'legacy.imported': true } });
  assert.equal((await rows()).length, 0);
  await Customer.updateOne({ _id: job.customer }, { $set: { 'legacy.imported': false } });
  assert.equal((await rows()).length, 1);
});

test('a multi-vehicle invoice is shared, AMC lines are ignored, and paying one vehicle settles only that one', { skip }, async () => {
  const a = await makeCompletedJob(ctx, { registration: 'CON-1' });
  const b = await makeCompletedJob(ctx, { registration: 'CON-2' });
  await Invoice.create({
    customer: a.customer, kind: 'consolidated', consolidated: true, amount: 35000, status: 'issued',
    lines: [
      { job: a._id, type: 'installation', amount: 20000 },
      { job: a._id, type: 'amc', amount: 5000 },
      { job: b._id, type: 'installation', amount: 10000 },
    ],
  });
  let byReg = Object.fromEntries((await rows()).map((row) => [row.registration, row.left]));
  assert.deepEqual(byReg, { 'CON-1': 20000, 'CON-2': 10000 });

  await pay(a, 20000);
  byReg = Object.fromEntries((await rows()).map((row) => [row.registration, row.left]));
  assert.deepEqual(byReg, { 'CON-2': 10000 });
  assert.equal(await Invoice.countDocuments({}), 1); // no second bill
});

test('redo and no-vehicle charges count, once, and paying them clears them', { skip }, async () => {
  const older = await makeCompletedJob(ctx);
  await Job.updateOne({ _id: older._id }, { $set: { completedAt: new Date('2026-11-01') } });
  const newer = await makeCompletedJob(ctx);
  await pay(older, 20000);
  await pay(newer, 20000);
  await Invoice.create({ customer: older.customer, job: newer._id, kind: 'redo', amount: 700, status: 'issued' });
  await Invoice.create({ customer: older.customer, kind: 'other', amount: 300, status: 'issued' });

  const list = await rows();
  assert.deepEqual(list.map((row) => [row.jobId, row.extraLeft]), [[String(older._id), 300], [String(newer._id), 700]]);
  await billing.recordCustomerPayment(String(older.customer), { kind: 'other', amount: 300 }, ctx.actor);
  await billing.recordCustomerPayment(String(newer.customer), { jobId: String(newer._id), kind: 'redo', amount: 700 }, ctx.actor);
  assert.equal((await rows()).length, 0);
  assert.equal(await Invoice.countDocuments({}), 4);
});

test('a removed vehicle stays only while money is owed', { skip }, async () => {
  const job = await makeCompletedJob(ctx);
  await Job.updateOne({ _id: job._id }, { $set: { 'deviceRemoval.removal': job._id } });
  assert.equal((await rows())[0].removal, 'removed');
  assert.equal((await billing.customerPaymentRows(String(job.customer))).length, 1);
  await pay(job, 20000);
  assert.equal((await billing.customerPaymentRows(String(job.customer))).length, 0);
});

test('reminder: not at 47 hours, sent at 49, once a day, and stops after payment', { skip }, async () => {
  const done = new Date('2026-12-08T06:00:00Z'); // 11:00 in Pakistan
  const job = await makeCompletedJob(ctx);
  await Job.updateOne({ _id: job._id }, { $set: { completedAt: done } });
  const at = (hours) => new Date(done.getTime() + hours * 3600 * 1000);

  assert.equal((await reminders.sendPaymentReminders(at(47))).sent, 0);
  assert.equal((await reminders.sendPaymentReminders(at(49))).sent, 1);
  assert.equal((await reminders.sendPaymentReminders(at(50))).sent, 0);
  const note = await Notification.findOne({ type: 'payment.pending' });
  assert.equal(note.title, '1 customer still owes Rs 20,000');
  assert.match(note.body, /Basheer Ahmed: Rs 20,000, 2 days/);
  assert.equal(note.link, '/salesperson/sales');

  assert.equal((await reminders.sendPaymentReminders(at(70))).sent, 0); // next day, 09:00: too early
  assert.equal((await reminders.sendPaymentReminders(at(72))).sent, 1);
  await pay(job, 20000);
  assert.equal((await reminders.sendPaymentReminders(at(96))).sent, 0);
});

test('reminder falls back to the customer owner, and skips inactive people', { skip }, async () => {
  const { default: User } = await import('../src/models/User.js');
  const job = await makeCompletedJob(ctx);
  await Job.updateOne({ _id: job._id }, { $set: { createdBy: ctx.admin._id, completedAt: new Date('2026-12-01') } });
  const now = new Date('2026-12-10T06:00:00Z');
  assert.equal((await reminders.sendPaymentReminders(now)).sent, 1);
  await Notification.deleteMany({});
  await User.updateOne({ _id: ctx.sales._id }, { $set: { active: false } });
  assert.equal((await reminders.sendPaymentReminders(now)).sent, 0);
  await User.updateOne({ _id: ctx.sales._id }, { $set: { active: true } });
});

test('AMC wording for paid, expired, unexpired and no expiry', () => {
  const now = new Date('2026-12-26T06:00:00Z');
  assert.equal(getAmcPaymentView(3000, null, now).text, 'AMC paid');
  assert.deepEqual(getAmcPaymentView(3000, '2026-01-15', now), { text: 'AMC paid', tone: 'green', detail: 'Expired 15/01/2026' });
  assert.equal(getAmcPaymentView(0, null, now).text, 'AMC expiry not set');
  assert.deepEqual(getAmcPaymentView(0, '2026-01-15', now), { text: 'AMC unpaid', tone: 'red', detail: 'Expired 15/01/2026' });
  assert.deepEqual(getAmcPaymentView(0, '2027-06-30', now), { text: 'Active', tone: 'green', detail: 'Valid until 30/06/2027' });
  assert.equal(getAmcPaymentView(0, '2027-01-05', now).text, 'Expiring Soon');
});

test('the invoice lists drop vehicles already billed on a shared or vehicle-number invoice', { skip }, async () => {
  const a = await makeCompletedJob(ctx, { registration: 'INV-1' });
  const b = await makeCompletedJob(ctx, { registration: 'INV-2' });
  await makeCompletedJob(ctx, { registration: 'INV-3' });
  await Invoice.create({ customer: a.customer, kind: 'consolidated', consolidated: true, amount: 20000, status: 'issued', lines: [{ job: a._id, type: 'installation', amount: 20000 }] });
  await Invoice.create({ customer: b.customer, amount: 20000, status: 'issued', vehicle: { registration: 'inv 2' } });

  assert.deepEqual((await billing.listAwaitingPayment()).map((row) => row.registration), ['INV-3']);
  assert.equal((await manager.listBillingQueue()).meta.total, 1);
  await assert.rejects(billing.receiveJobPayment(String(a._id), { amount: 100 }, ctx.actor), (error) => /already billed/.test(error.message));
});
