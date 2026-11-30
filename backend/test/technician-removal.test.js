import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const rejects = (promise, pattern) => assert.rejects(promise, (e) => pattern.test(e.message));
const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';

let ops; let ctx; let imran; let imranUser; let sara; let saraUser; let svc; let removal; let Job; let Device; let Sim; let DeviceRemoval; let vehicles;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
  const { default: User } = await import('../src/models/User.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  ({ default: Job } = await import('../src/models/Job.js'));
  ({ default: Device } = await import('../src/models/Device.js'));
  ({ default: Sim } = await import('../src/models/Sim.js'));
  ({ default: DeviceRemoval } = await import('../src/models/DeviceRemoval.js'));
  removal = await import('../src/modules/technician/removal.service.js');
  svc = await import('../src/modules/technician/technician.service.js');
  vehicles = await import('../src/modules/vehicles/vehicles.service.js');
  imranUser = await User.create({ name: 'Imran', email: 'imran@example.com', passwordHash: 'a-long-test-password', role: 'technician' });
  imran = await Technician.create({ name: 'Imran', station: 'Rawalpindi', active: true, user: imranUser._id });
  ops = { id: ctx.admin._id.toString(), name: 'Ops Person', role: 'operations' };
  saraUser = await User.create({ name: 'Sara', email: 'sara@example.com', passwordHash: 'a-long-test-password', role: 'technician' });
  sara = await Technician.create({ name: 'Sara', station: 'Rawalpindi', active: true, user: saraUser._id, rates: { removal: 500 } });
});
after(async () => { if (hasDb) await closeTestDb(); });

const as = (user, name) => ({ id: user._id.toString(), name, role: 'technician' });

async function installed(imei, sim, plate) {
  await Device.create({ imei, technician: imran._id, status: 'installed', simNumber: sim, configured: true });
  await Sim.create({ number: sim, technician: imran._id, status: 'installed', deviceImei: imei });
  return Job.create({
    customer: ctx.customer._id, customerName: 'Basheer Ahmed', phone: '03001234567', requestType: 'new_installation',
    vehicle: { label: 'Hilux', registration: plate, station: 'Rawalpindi' }, status: 'completed', completedAt: new Date(),
    technician: imran._id, createdBy: ctx.sales._id, deviceImei: imei, simNumber: sim, packageKey: 'basic',
  });
}


const logRemoval = async (installJob, technician = sara) => removal.createRemovalJob({ jobId: installJob._id.toString(), technicianId: technician._id.toString() }, ops);

test('Operations logs a removal for a technician; nothing moves until the technician confirms', { skip }, async () => {
  const job = await installed('350000000001111', '03001110001', 'RM-100');
  const found = await removal.searchInstalledVehicles('rm 100');
  assert.equal(found.length, 1);
  assert.equal(found[0].removalLogged, false);

  const logged = await logRemoval(job);
  assert.equal(logged.status, 'assigned');
  assert.equal(logged.technician.name, 'Sara');
  assert.equal((await removal.searchInstalledVehicles('RM-100'))[0].removalLogged, true);
  await rejects(logRemoval(job, imran), /already logged/);
  assert.equal((await Device.findOne({ imei: '350000000001111' })).status, 'installed', 'still on the vehicle');
  assert.equal((await svc.getStock(as(saraUser, 'Sara'))).counts.devicesAvailable, 0);
  const mine = await svc.listJobs(as(saraUser, 'Sara'), { status: 'open' });
  assert.equal(mine.data[0].requestType, 'removal');
});

test('confirming returns device and SIM to the remover, keeps pair and configured flag, and pays the removal rate', { skip }, async () => {
  const job = await Job.findOne({ 'vehicle.registration': 'RM-100', requestType: 'new_installation' });
  const removalJob = await Job.findOne({ requestType: 'removal', removalFor: job._id });
  await rejects(removal.confirmRemoval(as(imranUser, 'Imran'), removalJob._id.toString(), {}), /not assigned to you/);

  const out = await removal.confirmRemoval(as(saraUser, 'Sara'), removalJob._id.toString(), {});
  assert.equal(out.technicianName, 'Sara');
  assert.equal(out.imei, '350000000001111');
  assert.equal(out.earned, true);
  const device = await Device.findOne({ imei: '350000000001111' });
  assert.equal(device.technician.toString(), sara._id.toString());
  assert.equal(device.status, 'assigned');
  assert.equal(device.job, undefined);
  assert.equal(device.simNumber, '03001110001');
  assert.equal(device.configured, true);
  const sim = await Sim.findOne({ number: '03001110001' });
  assert.equal(sim.technician.toString(), sara._id.toString());
  assert.equal((await svc.getStock(as(saraUser, 'Sara'))).counts.devicesAvailable, 1);
  assert.equal((await Job.findById(removalJob._id)).status, 'completed');

  const { default: Earning } = await import('../src/models/TechnicianEarning.js');
  const pay = await Earning.findOne({ job: removalJob._id });
  assert.equal(pay.type, 'removal');
  assert.equal(pay.amount, 500);
  assert.deepEqual(await removal.searchInstalledVehicles('RM-100'), [], 'no longer listed as installed');
});

test('a removal cannot be confirmed twice, even at the same moment, and pays once', { skip }, async () => {
  const job = await installed('350000000002222', '03001110002', 'RM-200');
  const removalJob = await logRemoval(job);
  const results = await Promise.allSettled([
    removal.confirmRemoval(as(saraUser, 'Sara'), removalJob.id, {}),
    removal.confirmRemoval(as(saraUser, 'Sara'), removalJob.id, {}),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await DeviceRemoval.countDocuments({ job: job._id }), 1);
  const { default: Earning } = await import('../src/models/TechnicianEarning.js');
  assert.equal(await Earning.countDocuments({ job: removalJob.id }), 1);
  assert.equal((await svc.getStock(as(saraUser, 'Sara'))).devices.filter((d) => d.imei === '350000000002222').length, 1);
});

test('a cancelled removal changes nothing and cannot be confirmed; a vehicle already cleared cannot be logged again', { skip }, async () => {
  const job = await installed('350000000003333', '03001110003', 'RM-300');
  const removalJob = await logRemoval(job);
  await removal.cancelRemovalJob(removalJob.id, ops);
  await rejects(removal.confirmRemoval(as(saraUser, 'Sara'), removalJob.id, {}), /cancelled/);
  assert.equal((await Device.findOne({ imei: '350000000003333' })).status, 'installed');
  await logRemoval(job, imran);
  const done = await Job.findOne({ 'vehicle.registration': 'RM-100', requestType: 'new_installation' });
  await rejects(logRemoval(done), /already removed/);
});

test('no removal rate means no earning, and a wrong IMEI is refused', { skip }, async () => {
  const job = await installed('350000000004444', '03001110004', 'RM-400');
  const removalJob = await logRemoval(job, imran);
  await rejects(removal.confirmRemoval(as(imranUser, 'Imran'), removalJob.id, { imei: '350000000009998' }), /carries 350000000004444/);
  const out = await removal.confirmRemoval(as(imranUser, 'Imran'), removalJob.id, {});
  assert.equal(out.earned, false);
  assert.equal((await Device.findOne({ imei: '350000000004444' })).technician.toString(), imran._id.toString());
});

test('histories stay separate and the vehicle shows removed, not installed', { skip }, async () => {
  assert.equal((await removal.listInstallations(as(imranUser, 'Imran'))).length, 0, 'installations only list jobs the technician submitted');
  assert.ok((await removal.listRemovals(as(saraUser, 'Sara'))).length >= 2);
  const list = await vehicles.listVehicles({ q: 'RM-100', limit: 10 });
  const row = list.data.find((v) => v.vehicle.registration === 'RM-100');
  assert.equal(row?.installState, 'removed');
  assert.equal(row?.removal?.byName, 'Sara');
});

test('giving an unassigned installation to a technician makes it Assigned, so it shows in their open list', { skip }, async () => {
  const ops2 = await import('../src/modules/operations/operations.service.js');
  const job = await Job.create({
    customer: ctx.customer._id, customerName: 'Basheer Ahmed', requestType: 'new_installation', vehicle: { registration: 'AS-1' },
    status: 'unassigned', createdBy: ctx.sales._id, packageKey: 'basic',
  });
  await ops2.updateJob(job._id.toString(), { technicianId: imran._id.toString() }, ops);
  assert.equal((await Job.findById(job._id)).status, 'assigned');
  const open = await svc.listJobs(as(imranUser, 'Imran'), { status: 'open' });
  assert.ok(open.data.some((row) => row.id === job._id.toString()));
  await ops2.updateJob(job._id.toString(), { technicianId: '' }, ops);
  assert.equal((await Job.findById(job._id)).status, 'unassigned');
});
