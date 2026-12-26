import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import Complaint from '../src/models/Complaint.js';
import Device from '../src/models/Device.js';
import Job from '../src/models/Job.js';
import RedoPhoto from '../src/models/RedoPhoto.js';
import Sim from '../src/models/Sim.js';
import Technician from '../src/models/Technician.js';
import TimelineEvent from '../src/models/TimelineEvent.js';
import User from '../src/models/User.js';
import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx; let complaints; let redo; let technician; let techUser; let seq = 0;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics({ price: 5000 });
  complaints = await import('../src/modules/complaints/complaints.service.js');
  redo = await import('../src/modules/redo/redo.service.js');
  techUser = await User.create({ name: 'Tech One', email: 'tech1@qa.test', role: 'technician', passwordHash: 'x' });
  technician = await Technician.create({ name: 'Tech One', user: techUser._id, active: true, rates: { redo: 300 } });
});
after(async () => { if (hasDb) await closeTestDb(); });

const ops = () => ({ id: String(ctx.actor.id ?? ctx.actor._id), name: 'Ops Person', role: 'operations' });
const techActor = () => ({ id: String(techUser._id), name: 'Tech One', role: 'technician' });

async function vehicle() {
  seq += 1;
  const job = await makeCompletedJob(ctx, { registration: `RDO-${seq}` });
  await Job.updateOne({ _id: job._id }, { $set: { deviceImei: `86000000000${seq}00`, simNumber: `0300000${seq}00` } });
  await Device.create({ imei: `86000000000${seq}00`, status: 'installed', job: job._id, simNumber: `0300000${seq}00` });
  await Sim.create({ number: `0300000${seq}00`, status: 'installed', job: job._id, deviceImei: `86000000000${seq}00` });
  return Job.findById(job._id);
}
async function log(job) {
  return complaints.createComplaint({ customerId: String(ctx.customer._id), jobId: String(job._id), title: 'Location not updating', description: 'No signal for 2 days', category: 'Tracking' }, ctx.actor);
}
async function pushed(job) {
  const c = await log(job);
  const out = await redo.pushComplaintForRedo(c.id, { reason: 'Needs wiring check', fault: 'company' }, ops());
  return { c, out };
}
async function scheduled(job) {
  const { c, out } = await pushed(job);
  await redo.scheduleRedo(out.redo.id, { scheduledAt: new Date(Date.now() + 86400000).toISOString(), technicianId: String(technician._id), remarks: 'morning' }, ops());
  await redo.startRedo(techActor(), out.redo.id);
  return { c, id: out.redo.id };
}
const report = (extra = {}) => ({ outcome: 'completed', workCategories: ['Wiring repaired'], findings: 'Loose power wire', workPerformed: 'Re-crimped and secured power wire', finalResult: 'Tracking restored', deviceReplaced: false, simReplaced: false, ...extra });

test('scenario 1: online resolution needs a method and real remarks', { skip }, async () => {
  const job = await vehicle();
  const c = await log(job);
  assert.equal(c.vehicleRegistration, job.vehicle.registration);
  await assert.rejects(complaints.resolveComplaintOnline(c.id, { remarks: 'restarted it remotely' }, ops()));
  await assert.rejects(complaints.resolveComplaintOnline(c.id, { method: 'Device Restart', remarks: 'ok' }, ops()));
  await assert.rejects(complaints.resolveComplaintOnline(c.id, { method: 'Other', remarks: 'did something useful remotely' }, ops()));
  await assert.rejects(complaints.updateComplaint(c.id, { status: 'resolved' }, ops()));
  const done = await complaints.resolveComplaintOnline(c.id, { method: 'Device Restart', remarks: 'Restarted the device remotely; signal came back.' }, ops());
  assert.equal(done.status, 'resolved');
  assert.equal(done.resolutionMethod, 'Device Restart');
  assert.ok(done.resolvedAt && done.history.at(-1).note.includes('Device Restart'));
});

test('a complaint needs one of the customer vehicles', { skip }, async () => {
  await assert.rejects(complaints.createComplaint({ customerId: String(ctx.customer._id), title: 'No vehicle given' }, ctx.actor));
});

test('push for REDO keeps the complaint open, notifies once and blocks a second push', { skip }, async () => {
  const job = await vehicle();
  const { c, out } = await pushed(job);
  assert.equal(out.complaint.status, 'pending_redo');
  assert.equal(out.redo.stage, 'pending_scheduling');
  assert.equal(out.redo.registration, job.vehicle.registration);
  await assert.rejects(redo.pushComplaintForRedo(c.id, { reason: 'Again please', fault: 'company' }, ops()));
  assert.equal(await Job.countDocuments({ 'redo.complaint': c.id }), 1);
  await assert.rejects(complaints.resolveComplaintOnline(c.id, { method: 'Device Restart', remarks: 'Restarted remotely fine.' }, ops()));
});

test('scheduling keeps history; cancelling needs remarks and reopens the complaint', { skip }, async () => {
  const job = await vehicle();
  const { c, out } = await pushed(job);
  await redo.scheduleRedo(out.redo.id, { scheduledAt: new Date(Date.now() + 86400000).toISOString(), technicianId: String(technician._id) }, ops());
  await redo.scheduleRedo(out.redo.id, { scheduledAt: new Date(Date.now() + 2 * 86400000).toISOString(), technicianId: String(technician._id), remarks: 'customer asked' }, ops());
  const detail = await redo.redoRequestDetail(out.redo.id);
  assert.equal(detail.stage, 'scheduled');
  assert.ok(detail.scheduleHistory.filter((e) => e.kind === 'schedule').length >= 2);
  await assert.rejects(redo.cancelRedo(out.redo.id, { remarks: '' }, ops()));
  await redo.cancelRedo(out.redo.id, { remarks: 'Customer sold the vehicle' }, ops());
  assert.equal((await Complaint.findById(c.id)).status, 'open');
});

test('scenario 2: wiring repair, photos, report, review; hardware unchanged', { skip }, async () => {
  const job = await vehicle();
  const { c, id } = await scheduled(job);
  await assert.rejects(redo.submitRedoReport(techActor(), id, report({ deviceReplaced: undefined })));
  await redo.addRedoPhoto(techActor(), id, { label: 'Wiring', name: 'a.png', dataUrl: PNG });
  await redo.addRedoPhoto(techActor(), id, { label: 'After repair', name: 'b.png', dataUrl: PNG });
  await assert.rejects(redo.addRedoPhoto(techActor(), id, { dataUrl: 'data:text/html;base64,AAAA' }));
  const out = await redo.submitRedoReport(techActor(), id, report());
  assert.equal(out.stage, 'completed');
  await assert.rejects(redo.submitRedoReport(techActor(), id, report()));
  const after = await Job.findById(job._id);
  assert.equal(after.deviceImei, job.deviceImei);
  assert.equal(after.simNumber, job.simNumber);
  assert.equal((await Complaint.findById(c.id)).status, 'redo_review');
  assert.equal(await TimelineEvent.countDocuments({ job: job._id, kind: 'redo' }), 1);
  assert.equal(await RedoPhoto.countDocuments({ job: id, customer: ctx.customer._id }), 2);
  const reports = await redo.customerRedoReports(ctx.customer._id);
  assert.ok(reports.find((r) => r.id === id).photos.length === 2);
  await redo.reviewRedo(id, { decision: 'close', remarks: 'Verified tracking works' }, ops());
  const closed = await Complaint.findById(c.id);
  assert.equal(closed.status, 'resolved');
  assert.equal(closed.resolutionMethod, 'REDO / Physical Inspection');
});

test('scenario 3 and 4: device only, then SIM only', { skip }, async () => {
  const job = await vehicle();
  const oldImei = job.deviceImei; const oldSim = job.simNumber;
  const { id } = await scheduled(job);
  await Device.create({ imei: '867000000000001', status: 'in_stock', technician: technician._id });
  await Device.create({ imei: '867000000000002', status: 'installed', technician: technician._id, job: job._id });
  await assert.rejects(redo.submitRedoReport(techActor(), id, report({ deviceReplaced: true, newImei: '867000000000002', deviceReason: 'Dead unit' })));
  await redo.submitRedoReport(techActor(), id, report({ deviceReplaced: true, newImei: '867000000000001', deviceReason: 'Device was dead', deviceRemarks: 'fitted new' }));
  const j = await Job.findById(job._id);
  assert.equal(j.deviceImei, '867000000000001');
  assert.equal(j.simNumber, oldSim);
  const oldDevice = await Device.findOne({ imei: oldImei });
  assert.ok(oldDevice, 'old device is kept');
  assert.equal(oldDevice.status, 'returned');
  assert.ok(oldDevice.history.some((h) => h.action === 'replaced_out' && h.other === '867000000000001'));
  const newDevice = await Device.findOne({ imei: '867000000000001' });
  assert.equal(newDevice.status, 'installed');
  assert.equal(newDevice.simNumber, oldSim);
  assert.equal((await Sim.findOne({ number: oldSim })).deviceImei, '867000000000001');

  /* SIM only, on a second vehicle */
  const second = await vehicle();
  const { id: id2 } = await scheduled(second);
  await Sim.create({ number: '03009990001', status: 'in_stock', technician: technician._id });
  await redo.submitRedoReport(techActor(), id2, report({ simReplaced: true, newSim: '03009990001', simReason: 'SIM damaged' }));
  const k = await Job.findById(second._id);
  assert.equal(k.deviceImei, second.deviceImei);
  assert.equal(k.simNumber, '03009990001');
  assert.equal((await Device.findOne({ imei: second.deviceImei })).simNumber, '03009990001');
  const oldSimRow = await Sim.findOne({ number: second.simNumber });
  assert.equal(oldSimRow.status, 'returned');
  assert.ok(oldSimRow.history.length >= 1);
});

test('scenario 5: both replaced, and a mismatched pair is refused', { skip }, async () => {
  const job = await vehicle();
  const { id } = await scheduled(job);
  await Device.create({ imei: '868000000000001', status: 'in_stock', technician: technician._id, simNumber: '03008880009' });
  await Sim.create({ number: '03008880001', status: 'in_stock', technician: technician._id });
  await Sim.create({ number: '03008880009', status: 'in_stock', technician: technician._id });
  await assert.rejects(redo.submitRedoReport(techActor(), id, report({ deviceReplaced: true, newImei: '868000000000001', deviceReason: 'Device was dead', simReplaced: true, newSim: '03008880001', simReason: 'Needs a new SIM' })));
  assert.equal((await Job.findById(job._id)).deviceImei, job.deviceImei);
  assert.equal((await redo.redoRequestDetail(id)).stage, 'in_progress');
  await redo.submitRedoReport(techActor(), id, report({ deviceReplaced: true, newImei: '868000000000001', deviceReason: 'Device was dead', simReplaced: true, newSim: '03008880009', simReason: 'Using the paired SIM' }));
  const j = await Job.findById(job._id);
  assert.equal(j.deviceImei, '868000000000001');
  assert.equal(j.simNumber, '03008880009');
});

test('scenario 6: unresolved needs remarks, further visit keeps the first report', { skip }, async () => {
  const job = await vehicle();
  const { c, id } = await scheduled(job);
  await assert.rejects(redo.submitRedoReport(techActor(), id, report({ outcome: 'requires_further_visit' })));
  await redo.submitRedoReport(techActor(), id, report({ outcome: 'requires_further_visit', remarks: 'Needs a new harness that we did not have.' }));
  assert.equal((await Complaint.findById(c.id)).status, 'redo_review');
  await redo.reviewRedo(id, { decision: 'schedule_again', remarks: 'Return with the harness' }, ops());
  const next = await Job.findOne({ 'redo.previousRedo': id });
  assert.equal(next.redo.stage, 'pending_scheduling');
  assert.equal((await Complaint.findById(c.id)).status, 'pending_redo');
  const old = await redo.redoRequestDetail(id);
  assert.equal(old.report.outcome, 'requires_further_visit');
  await assert.rejects(redo.reviewRedo(id, { decision: 'close', remarks: 'close it now' }, ops()));
});
