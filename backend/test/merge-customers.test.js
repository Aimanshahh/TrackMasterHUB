import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import Customer from '../src/models/Customer.js';
import Invoice from '../src/models/Invoice.js';
import Job from '../src/models/Job.js';
import { mergeCustomers } from '../src/modules/customers/merge.service.js';
import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;
before(async () => { if (!skip) { await connectTestDb(); ctx = await seedBasics({ price: 20000 }); } });
after(async () => { if (!skip) await closeTestDb(); });

test('merging moves vehicles and money to the kept customer and removes the duplicate', { skip }, async () => {
  const a = await makeCompletedJob(ctx, { price: 15000 });
  const keep = await Customer.findById(a.customer);
  const dup = await Customer.create({ name: 'Same Person', phone: '0300-1112233', owner: ctx.sales._id });
  const { reference, _id, ...rest } = a.toObject();
  const b = await Job.create({ ...rest, customer: dup._id, customerName: dup.name, vehicle: { ...rest.vehicle, registration: 'DUP-001' } });
  await Invoice.create({ customer: dup._id, customerName: dup.name, kind: 'amc', amount: 5000, reference: `INV-T-${Date.now()}`, status: 'issued', job: b._id });

  const before = await Job.countDocuments({ customer: keep._id });
  const result = await mergeCustomers(dup._id, keep._id, ctx.actor);
  assert.equal(result.merged, true);
  assert.equal(await Customer.countDocuments({ _id: dup._id }), 0);
  assert.equal(await Job.countDocuments({ customer: keep._id }), before + 1);
  assert.match((await Customer.findById(keep._id)).phone, /0300-1112233/);
  const moved = await Job.findById(b._id);
  assert.equal(String(moved.customer), String(keep._id));
  assert.equal(moved.customerName, keep.name);
  assert.equal(await Invoice.countDocuments({ customer: keep._id }) >= 1, true);
});

test('a customer cannot be merged into itself', { skip }, async () => {
  const a = await makeCompletedJob(ctx, { price: 1000 });
  await assert.rejects(mergeCustomers(a.customer, a.customer, ctx.actor));
});

test('merge preview counts what each customer has', { skip }, async () => {
  const { mergePreview } = await import('../src/modules/customers/merge.service.js');
  const job = await makeCompletedJob(ctx, { price: 1000 });
  const keep = await Customer.create({ name: 'Preview Keep', phone: '0300-5550199', owner: ctx.sales._id });
  const out = await mergePreview(job.customer, keep._id);
  assert.ok(out.from.vehicles >= 1);
  assert.equal(out.into.id, String(keep._id));
  assert.equal(out.into.vehicles, 0);
});
