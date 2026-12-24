import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import Device from '../src/models/Device.js';
import Job from '../src/models/Job.js';
import Sim from '../src/models/Sim.js';
import { microphoneEligible } from '../src/utils/packageChecklist.js';
import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;
let svc;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics({ price: 5000 });
  svc = await import('../src/modules/operations/microphoneSim.service.js');
});
after(async () => { if (hasDb) await closeTestDb(); });

test('only Premium, or Standard with one-way communication, is eligible', () => {
  assert.equal(microphoneEligible('premium', ['voice_two_way']), true);
  assert.equal(microphoneEligible('premium', []), false);
  assert.equal(microphoneEligible('standard', ['one_way_voice']), true);
  assert.equal(microphoneEligible('standard', ['geofence']), false);
  assert.equal(microphoneEligible('basic', ['one_way_voice']), false);
  assert.equal(microphoneEligible('customize', []), false);
});

test('the number comes from the SIM on the vehicle device and cannot be typed in', { skip }, async () => {
  const job = await makeCompletedJob(ctx, { registration: 'MIC-001' });
  await Job.updateOne({ _id: job._id }, { $set: { packageKey: 'premium', packageChecklist: { confirmed: ['voice_two_way'] }, deviceImei: '861234567890123' } });

  await assert.rejects(svc.assignMicrophoneFromDevice(job._id, {}, ctx.actor), (e) => /not in the device list/.test(e.message));
  await Device.create({ imei: '861234567890123' });
  await assert.rejects(svc.assignMicrophoneFromDevice(job._id, {}, ctx.actor), (e) => /no SIM linked/.test(e.message));
  await Device.updateOne({ imei: '861234567890123' }, { $set: { simNumber: '03001234567' } });
  await Sim.create({ number: '03001234567', deviceImei: '861234567890123' });

  const out = await svc.assignMicrophoneFromDevice(job._id, { number: '9999' }, ctx.actor);
  assert.equal(out.number, '03001234567');
  const saved = await Job.findById(job._id);
  assert.equal(saved.microphone.number, '03001234567');
  assert.equal(saved.microphone.source, 'device_sim');
});

test('a Basic vehicle is refused, and sending needs a secondary phone when chosen', { skip }, async () => {
  const basic = await makeCompletedJob(ctx, { registration: 'MIC-002' });
  await Job.updateOne({ _id: basic._id }, { $set: { packageKey: 'basic', deviceImei: '861234567890124' } });
  await assert.rejects(svc.assignMicrophoneFromDevice(basic._id, {}, ctx.actor), (e) => /microphone ticked/.test(e.message));

  const job = await Job.findOne({ 'vehicle.registration': 'MIC-001' });
  await assert.rejects(svc.sendMicrophoneSim(job._id, 'secondary', ctx.actor), (e) => /secondary number/.test(e.message));
  const out = await svc.sendMicrophoneSim(job._id, 'primary', ctx.actor);
  assert.equal(out.results.length, 1);
  assert.match(svc.microphoneMessageText('MIC-001', '0300'), /MIC-001.*0300/);
});

test('the waiting list and the assigned list only follow the package ticks', { skip }, async () => {
  const review = await import('../src/modules/operations/review.service.js');
  const noTick = await makeCompletedJob(ctx, { registration: 'MIC-NOTICK' });
  await Job.updateOne({ _id: noTick._id }, { $set: { packageKey: 'premium', packageChecklist: { confirmed: [] }, 'microphone.required': true, 'microphone.number': '' } });
  const ticked = await makeCompletedJob(ctx, { registration: 'MIC-TICKED' });
  await Job.updateOne({ _id: ticked._id }, { $set: { packageKey: 'standard', packageChecklist: { confirmed: ['one_way_voice'] }, 'microphone.number': '' } });
  const waiting = (await review.microphoneTasks()).data.map((row) => row.vehicle.registration);
  assert.ok(waiting.includes('MIC-TICKED'));
  assert.ok(!waiting.includes('MIC-NOTICK'));
  const done = (await review.microphoneAssigned()).data.map((row) => row.registration);
  assert.ok(done.includes('MIC-001'));
});
