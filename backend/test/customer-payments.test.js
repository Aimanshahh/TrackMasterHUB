import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;
let billing;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics({ price: 20000 });
  billing = await import('../src/modules/billing/billing.service.js');
});
after(async () => { if (hasDb) await closeTestDb(); });

test('a payment can be recorded for a vehicle with no invoice, and can be more than the bill', { skip }, async () => {
  const { default: Invoice } = await import('../src/models/Invoice.js');
  const job = await makeCompletedJob(ctx, { price: 20000 });
  const out = await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 25000, method: 'cash' }, ctx.actor);
  assert.equal(out.invoice.amount, 20000); // billed at the agreed price
  assert.equal(out.invoice.paidAmount, 25000);
  assert.equal(out.invoice.paymentState, 'paid');
  assert.equal(out.invoice.refundable, 0);
  assert.equal(await Invoice.countDocuments({ job: job._id }), 1);

  // A second payment lands on the same invoice instead of making another.
  await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 500 }, ctx.actor);
  assert.equal(await Invoice.countDocuments({ job: job._id }), 1);
});

test('a part payment leaves the balance, and a redo or removal charge gets its own invoice for the same vehicle', { skip }, async () => {
  const { default: Invoice } = await import('../src/models/Invoice.js');
  const job = await makeCompletedJob(ctx, { price: 20000 });
  const part = await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 8000 }, ctx.actor);
  assert.equal(part.invoice.paymentState, 'partial');
  assert.equal(part.invoice.balance, 12000);

  const removal = await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'removal', billAmount: 3000, amount: 3000 }, ctx.actor);
  assert.equal(removal.invoice.kind, 'removal');
  assert.equal(removal.invoice.vehicle.registration, job.vehicle.registration);
  assert.equal(removal.invoice.paymentState, 'paid');
  assert.equal(await Invoice.countDocuments({ job: job._id, status: { $ne: 'cancelled' } }), 2);
});

test('an AMC payment can be recorded for a vehicle whose AMC has not expired', { skip }, async () => {
  const { default: Job } = await import('../src/models/Job.js');
  const job = await makeCompletedJob(ctx, { price: 20000 });
  const future = new Date(Date.now() + 400 * 86400000);
  await Job.updateOne({ _id: job._id }, { $set: { amcExpiryDate: new Date(Date.now() + 100 * 86400000) } });
  const out = await billing.recordAmcPayment(String(job.customer), { jobId: String(job._id), amount: 4000, amcExpiryDate: future.toISOString().slice(0, 10) }, ctx.actor);
  assert.equal(out.invoice.kind === 'amc' || out.payment.type === 'amc', true);
  assert.equal(new Date((await Job.findById(job._id)).amcExpiryDate).toISOString().slice(0, 10), future.toISOString().slice(0, 10));
});
