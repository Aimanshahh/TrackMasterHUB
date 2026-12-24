import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';

let ctx; let review; let whatsapp; let Job; let MicrophoneNumber; let Customer;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
  const { env } = await import('../src/config/env.js');
  env.helplineNumber = '021-111-222-333';
  review = await import('../src/modules/operations/review.service.js');
  whatsapp = await import('../src/modules/operations/whatsapp.service.js');
  ({ default: Job } = await import('../src/models/Job.js'));
  ({ default: MicrophoneNumber } = await import('../src/models/MicrophoneNumber.js'));
  ({ default: Customer } = await import('../src/models/Customer.js'));
});
after(async () => { if (hasDb) await closeTestDb(); });

const ops = () => ({ id: ctx.admin._id.toString(), name: 'Ops Person', role: 'operations' });

test('assigning a microphone number hands back the welcome message, filled in with the number', { skip }, async () => {
  await Customer.updateOne({ _id: ctx.customer._id }, { $set: { phone: '03001234567', name: 'Basheer Ahmed' } });
  const job = await Job.create({
    customer: ctx.customer._id, customerName: 'Basheer Ahmed', phone: '03001234567', requestType: 'new_installation',
    vehicle: { label: 'Hilux', registration: 'MIC 100', station: 'Rawalpindi' }, status: 'completed', packageKey: 'standard', packageChecklist: { confirmed: ['one_way_voice'] },
    createdBy: ctx.sales._id, quotedPrice: 20000,
  });
  const number = await MicrophoneNumber.create({ number: '03451110000' });

  /* Before a number is assigned the message says what is missing. */
  await whatsapp.listTemplates();
  const { default: MessageTemplate } = await import('../src/models/MessageTemplate.js');
  const template = await MessageTemplate.findOne({ key: 'welcome-microphone' });
  assert.ok(template, 'the welcome template ships with the system');
  let preview = await whatsapp.previewMessage({ templateId: template._id.toString(), customerId: ctx.customer._id.toString() });
  assert.deepEqual(preview.missing.map((entry) => entry.name), ['Microphone Number']);

  const out = await review.assignMicrophone(number._id.toString(), { jobId: job._id.toString() }, ops());
  assert.equal(out.welcome.templateId, template._id.toString());
  assert.equal(out.welcome.customerId, ctx.customer._id.toString());

  preview = await whatsapp.previewMessage(out.welcome);
  assert.equal(preview.missing.length, 0);
  assert.match(preview.text, /Welcome to Track Master, Basheer Ahmed!/);
  assert.match(preview.text, /microphone number is 03451110000/);
});

test('a customer with two vehicles gets the number of the vehicle in question', { skip }, async () => {
  const second = await Job.create({
    customer: ctx.customer._id, customerName: 'Basheer Ahmed', phone: '03001234567', requestType: 'new_installation',
    vehicle: { label: 'Corolla', registration: 'MIC 200', station: 'Rawalpindi' }, status: 'completed', packageKey: 'premium', packageChecklist: { confirmed: ['voice_two_way'] },
    createdBy: ctx.sales._id, quotedPrice: 30000,
  });
  const number = await MicrophoneNumber.create({ number: '03452220000' });
  const out = await review.assignMicrophone(number._id.toString(), { jobId: second._id.toString() }, ops());

  assert.match((await whatsapp.previewMessage(out.welcome)).text, /microphone number is 03452220000\./);
  const all = await whatsapp.previewMessage({ templateId: out.welcome.templateId, customerId: out.welcome.customerId });
  assert.match(all.text, /03451110000, 03452220000/);
});
