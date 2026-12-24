import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;
let billing;
let jobs;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics({ price: 20000 });
  billing = await import('../src/modules/billing/billing.service.js');
  jobs = [await makeCompletedJob(ctx, { registration: 'CON-001' }), await makeCompletedJob(ctx, { registration: 'CON-002' }), await makeCompletedJob(ctx, { registration: 'CON-003' })];
});
after(async () => { if (hasDb) await closeTestDb(); });

const vehicles = () => [
  { jobId: String(jobs[0]._id), lines: [{ type: 'installation', amount: 10000 }, { type: 'microphone', amount: 2000 }] },
  { jobId: String(jobs[1]._id), lines: [{ type: 'installation', amount: 6000 }] },
  { jobId: String(jobs[2]._id), lines: [{ type: 'amc', amount: 2000 }] },
];

test('one invoice number covers several vehicles and the total comes from the lines', { skip }, async () => {
  const out = await billing.createConsolidatedInvoice({ customerId: String(ctx.customer._id), vehicles: vehicles() }, ctx.actor);
  assert.equal(out.invoice.amount, 20000);
  assert.equal(out.invoice.status, 'issued');
  assert.equal(out.invoice.consolidated, true);
  assert.equal(out.invoice.lines.length, 4);
});

test('needs two vehicles, own vehicles only and positive amounts', { skip }, async () => {
  const id = String(ctx.customer._id);
  await assert.rejects(billing.createConsolidatedInvoice({ customerId: id, vehicles: vehicles().slice(0, 1) }, ctx.actor));
  await assert.rejects(billing.createConsolidatedInvoice({ customerId: id, vehicles: [vehicles()[0], { jobId: String(ctx.job._id), lines: [{ type: 'installation', amount: 0 }] }] }, ctx.actor));
  await assert.rejects(billing.createConsolidatedInvoice({ customerId: id, vehicles: [vehicles()[0], vehicles()[0]] }, ctx.actor));
});

test('one payment is split by each vehicle share and the parts add up', { skip }, async () => {
  const { default: Payment } = await import('../src/models/Payment.js');
  const made = await billing.createConsolidatedInvoice({ customerId: String(ctx.customer._id), vehicles: vehicles() }, ctx.actor);
  const out = await billing.recordPayment(made.invoice.id, { amount: 10001, method: 'cash', requestId: 'req-1' }, ctx.actor);
  assert.equal(await Payment.countDocuments({ invoice: made.invoice.id }), 1);
  const parts = out.payment.allocations.map((row) => row.amount);
  assert.equal(Math.round(parts.reduce((a, b) => a + b, 0) * 100) / 100, 10001);
  assert.equal(parts[0], 6000.6);
  assert.equal(out.invoice.paymentState, 'partial');
  assert.equal(out.invoice.balance, 9999);

  const again = await billing.recordPayment(made.invoice.id, { amount: 10001, method: 'cash', requestId: 'req-1' }, ctx.actor);
  assert.equal(again.duplicate, true);
  assert.equal(await Payment.countDocuments({ invoice: made.invoice.id }), 1);
});

test('a quick repeat without a request id is refused, and overpaying needs confirmation', { skip }, async () => {
  const made = await billing.createConsolidatedInvoice({ customerId: String(ctx.customer._id), vehicles: vehicles() }, ctx.actor);
  await billing.recordPayment(made.invoice.id, { amount: 5000, method: 'bank_transfer', transactionRef: 'X1' }, ctx.actor);
  await assert.rejects(billing.recordPayment(made.invoice.id, { amount: 5000, method: 'bank_transfer', transactionRef: 'X1' }, ctx.actor), (e) => e.code === "CONFLICT");
  await assert.rejects(billing.recordPayment(made.invoice.id, { amount: 99999, method: 'cash' }, ctx.actor), (e) => e.code === 'OVERPAYMENT_CONFIRM' || /more than/.test(e.message));
});

test('vehicle rows show each vehicle share billed and paid', { skip }, async () => {
  const made = await billing.createConsolidatedInvoice({ customerId: String(ctx.customer._id), vehicles: vehicles(), payment: { amount: 20000, method: 'cash' } }, ctx.actor);
  assert.equal(made.invoice.paymentState, 'paid');
  const rows = await billing.customerPaymentRows(ctx.customer._id);
  const row = rows.find((item) => item.registration === 'CON-002');
  assert.ok(row.billed >= 6000);
  assert.ok(row.history.some((h) => h.shared && h.amount === 6000));
});

test('a discount lowers the total and is shared by each vehicle part', { skip }, async () => {
  const made = await billing.createConsolidatedInvoice({ customerId: String(ctx.customer._id), vehicles: vehicles(), discount: 2000, discountReason: 'Agent commission' }, ctx.actor);
  assert.equal(made.invoice.amount, 18000);
  assert.equal(made.invoice.discount, 2000);
  assert.equal(made.invoice.subtotal, 20000);
  const out = await billing.recordPayment(made.invoice.id, { amount: 18000, method: 'cash' }, ctx.actor);
  assert.equal(out.invoice.paymentState, 'paid');
  assert.equal(out.payment.allocations.reduce((a, r) => a + r.amount, 0), 18000);
  await assert.rejects(billing.createConsolidatedInvoice({ customerId: String(ctx.customer._id), vehicles: vehicles(), discount: 20000 }, ctx.actor));
});
