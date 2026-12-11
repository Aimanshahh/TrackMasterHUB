import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
});
after(async () => { if (hasDb) await closeTestDb(); });

test('a salesperson gets one follow-up reminder a day, from 9:00, covering today and overdue', { skip }, async () => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Notification } = await import('../src/models/Notification.js');
  const { sendFollowUpReminders, shopClock } = await import('../src/modules/notifications/followUpReminders.service.js');

  const now = new Date('2026-12-10T05:00:00Z'); // 10:00 in Pakistan
  const { startOfToday } = shopClock(now);
  await Customer.create({ name: 'Due Today', phone: '03111111111', owner: ctx.sales._id, followUp: new Date(startOfToday.getTime() + 3 * 3600 * 1000) });
  await Customer.create({ name: 'Overdue One', phone: '03222222222', owner: ctx.sales._id, followUp: new Date(startOfToday.getTime() - 2 * 86400000) });
  await Customer.create({ name: 'Next Week', phone: '03333333333', owner: ctx.sales._id, followUp: new Date(startOfToday.getTime() + 7 * 86400000) });

  const early = await sendFollowUpReminders(new Date('2026-12-10T03:00:00Z')); // 08:00 in Pakistan
  assert.equal(early.sent, 0);

  const first = await sendFollowUpReminders(now);
  assert.equal(first.sent, 1);
  const note = await Notification.findOne({ user: ctx.sales._id, type: 'followup.reminder' });
  assert.match(note.title, /1 due today, 1 overdue/);
  assert.ok(!/Next Week/.test(note.body));

  assert.equal((await sendFollowUpReminders(new Date('2026-12-10T08:00:00Z'))).sent, 0); // same day: once only
  assert.equal((await sendFollowUpReminders(new Date('2026-12-11T05:00:00Z'))).sent, 1); // next morning: again
});

test('the phone-alert status says what is missing, and a test alert reports why nothing was sent', { skip }, async () => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  const push = await import('../src/modules/notifications/push.service.js');
  const status = await push.getPushStatus(ctx.sales._id);
  assert.equal(status.serverReady, false);
  assert.match(status.problem, /FIREBASE_SERVICE_ACCOUNT/);
  const result = await push.sendPush(ctx.sales._id, { title: 't', body: 'b' });
  assert.equal(result.sent, 0);
  assert.ok(result.errors.length > 0);
});

test('a salesperson can correct a customer name or phone: requests follow, a clashing number needs confirming', { skip }, async () => {
  const { updateCustomer } = await import('../src/modules/customers/customers.service.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Job } = await import('../src/models/Job.js');
  const viewer = { id: ctx.sales._id.toString(), role: 'salesperson' };
  const mine = await Customer.create({ name: 'Wrong Name', phone: '03455550001', owner: ctx.sales._id });
  const job = await Job.create({ customer: mine._id, customerName: mine.name, phone: mine.phone, requestType: 'new_installation', vehicle: { registration: 'EDT-1' }, createdBy: ctx.sales._id });
  await Customer.create({ name: 'Someone Else', phone: '03455550002', owner: ctx.sales._id });

  const saved = await updateCustomer(String(mine._id), { name: 'Right Name', phone: '0345-5550003' }, viewer);
  assert.equal(saved.name, 'Right Name');
  const moved = await Job.findById(job._id);
  assert.equal(moved.customerName, 'Right Name');
  assert.equal(moved.phone, '0345-5550003');

  await assert.rejects(updateCustomer(String(mine._id), { phone: '0345 5550002' }, viewer), (error) => /already has this phone number/.test(error.message) && error.status === 409);
  const forced = await updateCustomer(String(mine._id), { phone: '0345 5550002', confirmDuplicate: true }, viewer);
  assert.equal(forced.phone, '0345 5550002');
});

test('a salesperson can delete their own mistaken customer, but not one whose work has started or that is not theirs', { skip }, async () => {
  const { deleteCustomer } = await import('../src/modules/customers/customers.service.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: User } = await import('../src/models/User.js');
  const viewer = { id: ctx.sales._id.toString(), role: 'salesperson' };
  const other = await User.findOne({ _id: { $ne: ctx.sales._id } });

  const dup = await Customer.create({ name: 'Typo Duplicate', phone: '03988880001', owner: ctx.sales._id });
  await Job.create({ customer: dup._id, customerName: dup.name, phone: dup.phone, requestType: 'new_installation', vehicle: { registration: 'DUP-1' }, createdBy: ctx.sales._id });
  assert.equal((await deleteCustomer(String(dup._id), viewer)).deleted, true);
  assert.equal(await Job.countDocuments({ customer: dup._id }), 0);

  const busy = await Customer.create({ name: 'Busy One', phone: '03988880002', owner: ctx.sales._id });
  await Job.create({ customer: busy._id, customerName: busy.name, phone: busy.phone, requestType: 'new_installation', status: 'assigned', vehicle: { registration: 'BSY-1' }, createdBy: ctx.sales._id });
  await assert.rejects(deleteCustomer(String(busy._id), viewer), (error) => error.status === 409);

  const theirs = await Customer.create({ name: 'Not Mine', phone: '03988880003', owner: other?._id ?? ctx.sales._id });
  if (other) await assert.rejects(deleteCustomer(String(theirs._id), viewer), (error) => error.status === 403);
});
