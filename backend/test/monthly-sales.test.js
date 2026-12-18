import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;
before(async () => { if (!hasDb) return; await connectTestDb(); ctx = await seedBasics({ price: 10000 }); });
after(async () => { if (hasDb) await closeTestDb(); });

test('monthly sales are split by month and salesperson, with totals, and leave out cancelled sales', { skip }, async () => {
  const { default: Job } = await import('../src/models/Job.js');
  const { getMonthlySales } = await import('../src/modules/sales/sales.service.js');
  const make = async (price, at, status = 'completed') => {
    const job = await makeCompletedJob(ctx, { price });
    await Job.collection.updateOne({ _id: job._id }, { $set: { createdAt: at, status } });
  };
  await make(20000, new Date(2031, 0, 10));
  await make(30000, new Date(2031, 0, 20));
  await make(15000, new Date(2031, 2, 5));
  await make(99999, new Date(2031, 2, 6), 'cancelled');
  await Job.collection.updateOne({ _id: ctx.job._id }, { $set: { createdAt: new Date(2032, 5, 1) } }); // another year

  const report = await getMonthlySales({ year: 2031 });
  assert.equal(report.year, 2031);
  assert.equal(report.totals.sales, 3);
  assert.equal(report.totals.value, 65000);
  assert.equal(report.months[0].sales, 2);
  assert.equal(report.months[0].value, 50000);
  assert.equal(report.months[2].sales, 1);
  const person = report.people.find((row) => row.id === String(ctx.sales._id));
  assert.equal(person.name, 'Test Sales');
  assert.equal(person.sales, 3);
  assert.equal(person.months[0].value, 50000);
});
