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
  const out = await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 25000, method: 'cash', confirmOverpay: true }, ctx.actor);
  assert.equal(out.invoice.amount, 20000); // billed at the agreed price
  assert.equal(out.invoice.paidAmount, 25000);
  assert.equal(out.invoice.paymentState, 'paid');
  assert.equal(out.invoice.refundable, 0);
  assert.equal(await Invoice.countDocuments({ job: job._id }), 1);

  // A second payment lands on the same invoice instead of making another.
  await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 500, confirmOverpay: true }, ctx.actor);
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
  /* the expiry date belongs to the portal; a payment never moves it */
  assert.equal(new Date((await Job.findById(job._id)).amcExpiryDate).getTime() < future.getTime(), true);
});

test('a payment above what is due is refused until it is confirmed, and nothing is saved meanwhile', { skip }, async () => {
  const { default: Invoice } = await import('../src/models/Invoice.js');
  const job = await makeCompletedJob(ctx, { price: 20000 });
  await assert.rejects(
    billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 25000 }, ctx.actor),
    (e) => e.code === 'OVERPAYMENT_CONFIRM' && e.status === 409 && e.details.extra === 5000,
  );
  assert.equal(await Invoice.countDocuments({ job: job._id }), 0); // no half-made invoice left behind
  const ok = await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 25000, confirmOverpay: true }, ctx.actor);
  assert.equal(ok.invoice.paidAmount, 25000);

  // Part and exact payments need no confirmation, and a second payment on a settled invoice does.
  const part = await makeCompletedJob(ctx, { price: 20000 });
  await billing.recordCustomerPayment(String(part.customer), { jobId: String(part._id), kind: 'installation', amount: 5000 }, ctx.actor);
  await billing.recordCustomerPayment(String(part.customer), { jobId: String(part._id), kind: 'installation', amount: 15000 }, ctx.actor);
  await assert.rejects(billing.recordCustomerPayment(String(part.customer), { jobId: String(part._id), kind: 'installation', amount: 1 }, ctx.actor), (e) => e.code === 'OVERPAYMENT_CONFIRM');
});

test('payment rows list each finished installation with billed, received and left', { skip }, async () => {
  const job = await makeCompletedJob(ctx, { price: 20000 });
  await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 12000 }, ctx.actor);
  const rows = await billing.customerPaymentRows(String(job.customer));
  const row = rows.find((item) => item.jobId === String(job._id));
  assert.equal(row.billed, 20000);
  assert.equal(row.paid, 12000);
  assert.equal(row.left, 8000);
  assert.equal(row.state, 'partial');
});

test('an AMC payment shows as AMC, not as an installation payment, in the payment rows', { skip }, async () => {
  const job = await makeCompletedJob(ctx, { price: 20000 });
  await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 20000 }, ctx.actor);
  await billing.recordAmcPayment(String(job.customer), { jobId: String(job._id), amount: 4000, amcExpiryDate: '2031-06-30' }, ctx.actor);
  const row = (await billing.customerPaymentRows(String(job.customer))).find((item) => item.jobId === String(job._id));
  assert.equal(row.billed, 20000);
  assert.equal(row.paid, 20000);
  assert.equal(row.state, 'paid');
  assert.equal(row.amcPaid, 4000);
});

test('payment rows list each payment with its kind, installation or AMC', { skip }, async () => {
  const job = await makeCompletedJob(ctx, { price: 20000 });
  await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 20000 }, ctx.actor);
  await billing.recordAmcPayment(String(job.customer), { jobId: String(job._id), amount: 3000, amcExpiryDate: '2031-06-30' }, ctx.actor);
  const row = (await billing.customerPaymentRows(String(job.customer))).find((item) => item.jobId === String(job._id));
  assert.deepEqual(row.history.map((item) => [item.kind, item.amount]).sort(), [['amc', 3000], ['installation', 20000]]);
});

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('a payment screenshot is stored and shown in the history', { skip }, async () => {
  const job = await makeCompletedJob(ctx, { price: 20000 });
  await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 5000, proof: { name: 'p.png', mimeType: 'image/png', dataUrl: PNG } }, ctx.actor);
  const row = (await billing.customerPaymentRows(String(job.customer))).find((item) => item.jobId === String(job._id));
  assert.equal(row.history[0].proof.dataUrl, PNG);
});

test('a bad screenshot is refused before anything is created', { skip }, async () => {
  const { default: Invoice } = await import('../src/models/Invoice.js');
  const job = await makeCompletedJob(ctx, { price: 20000 });
  await assert.rejects(billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 5000, proof: { name: 'x.pdf', mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,AAAA' } }, ctx.actor));
  assert.equal(await Invoice.countDocuments({ job: job._id }), 0);
});

test('recording and deleting an AMC payment leaves the portal AMC date alone', { skip }, async () => {
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Invoice } = await import('../src/models/Invoice.js');
  const job = await makeCompletedJob(ctx, { price: 20000 });
  const before = (await Job.findById(job._id)).amcExpiryDate ?? null;
  await billing.recordAmcPayment(String(job.customer), { jobId: String(job._id), amount: 3000 }, ctx.actor);
  assert.equal((await Job.findById(job._id)).amcExpiryDate?.getTime() ?? null, before ? new Date(before).getTime() : null);
  const inv = await Invoice.findOne({ job: job._id, kind: 'amc' });
  await billing.deleteInvoice(String(inv._id), {}, ctx.actor);
  assert.equal((await Job.findById(job._id)).amcExpiryDate?.getTime() ?? null, before ? new Date(before).getTime() : null);
});
