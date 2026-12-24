import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
const sent = [];
let fail = false;
let ctx; let billing; let alerts; let PaymentEmail;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics({ price: 20000 });
  billing = await import('../src/modules/billing/billing.service.js');
  alerts = await import('../src/modules/notifications/paymentEmail.service.js');
  ({ default: PaymentEmail } = await import('../src/models/PaymentEmail.js'));
  await PaymentEmail.init();
  alerts.setAlertTransportForTests({ sendMail: async (mail) => { if (fail) throw new Error('server down'); sent.push(mail); } });
});
after(async () => { if (hasDb) await closeTestDb(); });

const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
const proof = { name: 'p.png', dataUrl: 'data:image/png;base64,aGVsbG8=' };

test('installation and AMC payments each send one alert, with the screenshot when there is one', { skip }, async () => {
  const job = await makeCompletedJob(ctx, { price: 20000 });
  const input = { jobId: String(job._id), kind: 'installation', amount: 8000, proof, requestId: 'abc' };
  await billing.recordCustomerPayment(String(job.customer), input, ctx.actor);
  await settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0].subject, /[A-Z]+-\d+ · Installation · PKR 8,000/);
  assert.match(sent[0].text, /Phone: 03001234567/);
  assert.equal(sent[0].attachments.length, 1);

  await billing.recordAmcPayment(String(job.customer), { jobId: String(job._id), amount: 4000 }, ctx.actor);
  await settle();
  assert.equal(sent.length, 2);
  assert.match(sent[1].subject, /AMC/);
  assert.equal(sent[1].attachments.length, 0);
});

test('a mail failure does not stop the payment, and the retry sends it once', { skip }, async () => {
  fail = true;
  const job = await makeCompletedJob(ctx, { price: 20000 });
  const out = await billing.recordCustomerPayment(String(job.customer), { jobId: String(job._id), kind: 'installation', amount: 100 }, ctx.actor);
  assert.ok(out.payment.id);
  await settle();
  assert.equal((await PaymentEmail.findOne({ payment: out.payment.id })).status, 'retrying');
  fail = false;
  const before_ = sent.length;
  await alerts.sweepPaymentEmails(new Date(Date.now() + 3600_000));
  assert.equal(sent.length, before_ + 1);
});

test('notify: false (past installations) sends nothing', { skip }, async () => {
  const job = await makeCompletedJob(ctx, { price: 20000 });
  const draft = await billing.createInvoice({ jobId: job._id, amount: 20000 }, ctx.actor);
  await billing.issueInvoice(draft.id, ctx.actor);
  const before_ = await PaymentEmail.countDocuments();
  await billing.recordPayment(draft.id, { amount: 100 }, ctx.actor, { notify: false });
  assert.equal(await PaymentEmail.countDocuments(), before_);
});
