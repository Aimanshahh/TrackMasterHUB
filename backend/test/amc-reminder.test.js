import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
});
after(async () => { if (hasDb) await closeTestDb(); });

test('the AMC reminder picks its wording from the expiry date and only uses saved numbers', { skip }, async () => {
  const { previewMessage, sendTemplateMessage } = await import('../src/modules/operations/whatsapp.service.js');
  const { default: Job } = await import('../src/models/Job.js');
  const job = await makeCompletedJob(ctx);
  const input = { customerId: String(job.customer), jobId: String(job._id), amcReminder: true };

  await Job.updateOne({ _id: job._id }, { $set: { amcExpiryDate: new Date(Date.now() - 5 * 86400000) } });
  const expired = await previewMessage(input);
  assert.equal(expired.template.name, 'AMC Expired');
  assert.equal(expired.canSend, true);
  assert.ok(expired.text.includes(job.vehicle.registration));
  assert.ok(expired.phones.length >= 1);

  await Job.updateOne({ _id: job._id }, { $set: { amcExpiryDate: new Date(Date.now() + 10 * 86400000) } });
  assert.equal((await previewMessage(input)).template.name, 'AMC Expiring Soon');

  await assert.rejects(sendTemplateMessage({ ...input, phone: '03119999999' }, ctx.actor), { message: /numbers saved/ });
});
