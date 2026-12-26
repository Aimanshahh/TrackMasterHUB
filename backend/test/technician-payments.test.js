import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';
import { calcInstallation, cleanSlabs } from '../src/modules/technicianPay/technicianPay.service.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx; let svc; let tech; let Earning; let Payment; let actor;
const has = (re) => (e) => re.test(e.message);
const JPG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64')}`;
const GIF = `data:image/gif;base64,${Buffer.from('GIF89a').toString('base64')}`;

async function earnings(n, amount = 1000) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const job = await makeCompletedJob(ctx, { registration: `PAY-${Math.random().toString(36).slice(2, 7).toUpperCase()}` });
    out.push(await Earning.create({ technician: tech._id, job: job._id, vehicleRegistration: job.vehicle.registration, type: 'normal', rate: amount, amount, earnedAt: new Date() }));
  }
  return out;
}

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
  svc = await import('../src/modules/technicianPay/technicianPay.service.js');
  ({ default: Earning } = await import('../src/models/TechnicianEarning.js'));
  ({ default: Payment } = await import('../src/models/TechnicianPayment.js'));
  const { default: Technician } = await import('../src/models/Technician.js');
  tech = await Technician.create({ name: 'Pay Tech', station: 'Lahore', active: true });
  actor = { id: ctx.actor?.id ?? ctx.sales._id.toString(), name: 'Admin' };
});
after(async () => { if (hasDb) await closeTestDb(); });

test('slabs: first 5 at 700 and the remaining 16 at 600 make Rs 13,100', () => {
  const rows = Array.from({ length: 21 }, (_, i) => ({ _id: `e${i}`, job: `j${i}`, amount: 1000 }));
  const out = calcInstallation(rows, cleanSlabs([{ from: 1, to: 5, rate: 700 }, { from: 6, to: null, rate: 600 }]));
  assert.equal(out.installationTotal, 13100);
  assert.deepEqual(out.summary.map((s) => [s.quantity, s.subtotal]), [[5, 3500], [16, 9600]]);
  assert.equal(out.settles, 21000);
});

test('slab rules: overlap, gaps and per-vehicle overrides', () => {
  assert.throws(() => cleanSlabs([{ from: 1, to: 5, rate: 1 }, { from: 5, to: 9, rate: 1 }]), has(/overlap/));
  const rows = [1, 2, 3].map((i) => ({ _id: `e${i}`, job: `j${i}`, amount: 1000 }));
  assert.throws(() => calcInstallation(rows, cleanSlabs([{ from: 1, to: 2, rate: 700 }])), has(/not covered/));
  const out = calcInstallation(rows, cleanSlabs([{ from: 1, to: null, rate: 700 }]), new Map([['e2', 900]]));
  assert.equal(out.installationTotal, 700 + 900 + 700);
  assert.equal(out.overrides.quantity, 1);
  assert.equal(calcInstallation(rows, []).installationTotal, 3000);
});

test('a bulk payment with slabs, extra charges and a deduction records the right net and settles the ledger', { skip }, async () => {
  const list = await earnings(7, 1000);
  const input = {
    jobs: list.map((e, i) => ({ earningId: e._id.toString(), rate: i === 6 ? 500 : undefined })),
    slabs: [{ from: 1, to: 2, rate: 700 }, { from: 3, to: null, rate: 600 }],
    additions: [{ category: 'Fuel Expenses', amount: 1500, reason: 'Out of city trip' }],
    deductions: [{ category: 'Advance Recovery', amount: 400, reason: 'Advance taken last week', remarks: 'agreed' }],
    method: 'bank_transfer', requestId: 'bulk-1',
  };
  const preview = await svc.previewPayment(tech._id.toString(), input, actor);
  assert.equal(preview.installationTotal, 2 * 700 + 4 * 600 + 500);
  assert.equal(preview.net, preview.installationTotal + 1500 - 400);
  await assert.rejects(svc.createInstallationPayment(tech._id.toString(), input, actor), (e) => /screenshot/.test(e.message));
  const proof = await svc.uploadProof(tech._id.toString(), { dataUrl: JPG, name: 'slip.jpg' }, actor);
  const out = await svc.createInstallationPayment(tech._id.toString(), { ...input, proofIds: [proof.id] }, actor);
  assert.equal(out.payment.kind, 'bulk');
  assert.equal(out.payment.amount, preview.net);
  const detail = out.account.payments.find((p) => p.id === out.payment.id);
  assert.equal(detail.proofs.length, 1);
  assert.equal(detail.lines.length, 7);
  assert.equal(out.account.totals.paid, 7000);
  const again = await svc.createInstallationPayment(tech._id.toString(), { ...input, proofIds: [] }, actor);
  assert.equal(again.repeated, true);
  assert.equal(await Payment.countDocuments({ requestId: 'bulk-1' }), 1);
  await assert.rejects(svc.createInstallationPayment(tech._id.toString(), { jobs: [list[0]._id.toString()], method: 'cash' }, actor), (e) => /not eligible/.test(e.message));
});

test('individual cash payment needs no screenshot; pending reserves, then cancels or is marked paid with proof', { skip }, async () => {
  const [a] = await earnings(1, 2000);
  const cash = await svc.createInstallationPayment(tech._id.toString(), { jobs: [a._id.toString()], method: 'cash' }, actor);
  assert.equal(cash.payment.kind, 'individual');
  assert.equal(cash.payment.amount, 2000);

  const [b] = await earnings(1, 1500);
  const pending = await svc.createInstallationPayment(tech._id.toString(), { jobs: [b._id.toString()], method: 'easypaisa', status: 'pending' }, actor);
  assert.equal(pending.payment.status, 'pending');
  assert.equal((await svc.eligibleInstallations(tech._id)).find((x) => x.earningId === b._id.toString()), undefined);
  await assert.rejects(svc.markPaymentPaid(pending.payment.id, {}, actor), (e) => /screenshot/.test(e.message));
  await svc.cancelPendingPayment(pending.payment.id, actor);
  assert.ok((await svc.eligibleInstallations(tech._id)).find((x) => x.earningId === b._id.toString()));
  const p2 = await svc.createInstallationPayment(tech._id.toString(), { jobs: [b._id.toString()], method: 'jazzcash', status: 'pending' }, actor);
  const proof = await svc.uploadProof(tech._id.toString(), { dataUrl: JPG }, actor);
  const paid = await svc.markPaymentPaid(p2.payment.id, { proofIds: [proof.id] }, actor);
  assert.equal(paid.payment.status, 'paid');
});

test('only real JPG or PNG screenshots are accepted, a deduction cannot exceed the pay, and reasons are mandatory', { skip }, async () => {
  await assert.rejects(svc.uploadProof(tech._id.toString(), { dataUrl: GIF }, actor), has(/JPG/));
  await assert.rejects(svc.uploadProof(tech._id.toString(), { dataUrl: 'data:image/png;base64,AAAA' }, actor), has(/real/));
  const [c] = await earnings(1, 1000);
  const id = c._id.toString();
  await assert.rejects(svc.createInstallationPayment(tech._id.toString(), { jobs: [id], deductions: [{ category: 'Penalty', amount: 5000, reason: 'Too big' }] }, actor), has(/larger than/));
  await assert.rejects(svc.createInstallationPayment(tech._id.toString(), { jobs: [id], additions: [{ category: 'Fuel Expenses', amount: 10, reason: '' }] }, actor), has(/reason/));
});
