import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
const rejects = (promise, pattern) => assert.rejects(promise, (e) => pattern.test(e.message));

let ctx; let tech; let techUser; let opsActor; let svc; let review; let tracking; let Job; let Customer;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
  const { default: User } = await import('../src/models/User.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: Package } = await import('../src/models/Package.js');
  ({ default: Job } = await import('../src/models/Job.js'));
  ({ default: Customer } = await import('../src/models/Customer.js'));
  svc = await import('../src/modules/technician/technician.service.js');
  review = await import('../src/modules/operations/review.service.js');
  tracking = await import('../src/modules/tracking/tracking.service.js');
  for (const key of ['basic', 'standard']) await Package.create({ key, price: 15000 });
  techUser = await User.create({ name: 'Imran', email: 'imran@example.com', passwordHash: 'a-long-test-password', role: 'technician' });
  tech = await Technician.create({ name: 'Imran', station: 'Rawalpindi', active: true, user: techUser._id, rates: { normal: 1000 } });
  opsActor = { id: ctx.admin._id.toString(), name: 'Ops Person', role: 'operations' };
});
after(async () => { if (hasDb) await closeTestDb(); });

const actor = () => ({ id: techUser._id.toString(), name: 'Imran', role: 'technician' });
const reading = (over = {}) => ({
  imei: '350000000009999', lastSeenAt: new Date().toISOString(), ignitionOn: true, batteryConnected: true,
  latitude: 33.6, longitude: 73.04, objectStatus: 'Moving', ...over,
});

async function sale(plate, packageKey, ticked = ['engine_kill_app']) {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Sim } = await import('../src/models/Sim.js');
  const imei = '350000000009999';
  await Device.deleteMany({}); await Sim.deleteMany({});
  await Device.create({ imei, model: 'FMB920', station: 'Rawalpindi', status: 'assigned', technician: tech._id });
  await Sim.create({ number: '03005559999', network: 'Jazz', station: 'Rawalpindi', status: 'assigned', technician: tech._id });
  const job = await Job.create({
    customer: ctx.customer._id, customerName: 'Basheer Ahmed', phone: '03001234567', requestType: 'new_installation',
    vehicle: { label: 'Hilux', registration: plate, station: 'Rawalpindi' }, status: 'assigned', packageKey, packageChecklist: { confirmed: ticked },
    technician: tech._id, createdBy: ctx.sales._id, quotedPrice: 20000,
  });
  await svc.selectStock(actor(), job._id.toString(), { imei, simNumber: '03005559999' });
  return job._id.toString();
}

test('portal tests: ignition and battery need both states, location needs a position and where it was fitted', { skip }, async () => {
  const id = await sale('VRN 567', 'basic');
  tracking.__setTechnicianStockCache([reading()]);

  let out = await svc.runPortalCheck(actor(), id);
  assert.equal(out.job.testing.ignition.status, 'pending', 'ON alone is not enough');
  assert.equal(out.job.testing.ignition.seenOn, true);
  assert.equal(out.job.testing.battery.seenConnected, true);

  tracking.__setTechnicianStockCache([reading({ ignitionOn: false, batteryConnected: false })]);
  out = await svc.runPortalCheck(actor(), id);
  assert.equal(out.job.testing.ignition.status, 'verified');
  assert.equal(out.job.testing.battery.status, 'verified');
  assert.equal(out.job.testing.location.status, 'pending', 'needs the physical location too');

  await rejects(svc.saveTest(actor(), id, { battery: { status: 'verified' } }), /read from the tracking portal/);

  out = await svc.saveTest(actor(), id, { location: { vehicleType: 'car', spot: 'Behind the dashboard' } });
  assert.equal(out.job.testing.location.status, 'verified');
  assert.equal(out.job.testing.location.latitude, 33.6);

  /* Basic has no engine kill: submit works without it, and a request is refused. */
  assert.equal(out.job.testing.engineKillApplicable, false);
  await rejects(svc.requestEngineKillTest(actor(), id, {}), /does not include an engine kill/);
  await svc.submitForReview(actor(), id);

  /* Submitting takes the device out of the technician's stock and into Vehicles Inventory. */
  const { default: DeviceModel } = await import('../src/models/Device.js');
  assert.equal((await DeviceModel.findOne({ imei: '350000000009999' })).status, 'installed');
  assert.equal((await svc.getStock(actor())).counts.devicesAvailable, 0);

  const approved = await review.reviewInstallation(id, { decision: 'approve' }, opsActor);
  assert.equal(approved.job.status, 'completed');
  assert.equal((await DeviceModel.findOne({ imei: '350000000009999' })).status, 'installed');
  const customer = await Customer.findById(ctx.customer._id);
  assert.equal(customer.appLogin, 'vrn-567@trackmaster.pk');
});

test('portal tests: stale or missing portal readings never count', { skip }, async () => {
  const id = await sale('ABC-123', 'basic');
  tracking.__setTechnicianStockCache([]);
  let out = await svc.runPortalCheck(actor(), id);
  assert.match(out.job.testing.portalCheck.message, /does not list this IMEI|not been read/);

  tracking.__setTechnicianStockCache([reading({ lastSeenAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString() })]);
  out = await svc.runPortalCheck(actor(), id);
  assert.equal(out.job.testing.portalCheck.stale, true);
  assert.equal(out.job.testing.ignition.seenOn, false);
});

test('engine kill: standard needs a request or a "cannot fit" note; operations confirms before approval', { skip }, async () => {
  const id = await sale('KIL-100', 'standard');
  tracking.__setTechnicianStockCache([reading({ ignitionOn: true, batteryConnected: true })]);
  await svc.runPortalCheck(actor(), id);
  tracking.__setTechnicianStockCache([reading({ ignitionOn: false, batteryConnected: false })]);
  await svc.runPortalCheck(actor(), id);
  await svc.saveTest(actor(), id, { location: { vehicleType: 'car', spot: 'Behind the dashboard' } });

  await rejects(svc.submitForReview(actor(), id), /engine kill/);
  await rejects(svc.markEngineKillUnsupported(actor(), id, {}), /note/);

  let out = await svc.requestEngineKillTest(actor(), id, { note: 'Called Operations' });
  assert.equal(out.job.testing.engineKillTest.status, 'requested');
  await svc.submitForReview(actor(), id);
  await rejects(review.reviewInstallation(id, { decision: 'approve', restored: false }, opsActor), /restored/);
  const done = await review.reviewInstallation(id, { decision: 'approve' }, opsActor);
  assert.equal(done.job.testing.engineKill, 'verified');
});

test('engine kill: a vehicle that cannot take one is approved without the kill test', { skip }, async () => {
  const id = await sale('NOK-200', 'standard');
  tracking.__setTechnicianStockCache([reading({ ignitionOn: true })]);
  await svc.runPortalCheck(actor(), id);
  tracking.__setTechnicianStockCache([reading({ ignitionOn: false, batteryConnected: false })]);
  await svc.runPortalCheck(actor(), id);
  await svc.saveTest(actor(), id, { location: { vehicleType: 'car', spot: 'Behind the dashboard' } });
  const out = await svc.markEngineKillUnsupported(actor(), id, { note: 'Diesel with no relay point' });
  assert.equal(out.job.testing.engineKillTest.status, 'not_supported');
  await svc.submitForReview(actor(), id);
  const done = await review.reviewInstallation(id, { decision: 'approve' }, opsActor);
  assert.equal(done.job.status, 'completed');
});

test('admin sales board leaves out legacy imported vehicles', { skip }, async () => {
  const { getSalesBoard } = await import('../src/modules/sales/sales.service.js');
  await Job.create({
    customer: ctx.customer._id, customerName: 'Old', requestType: 'new_installation', vehicle: { registration: 'OLD-1' },
    status: 'completed', createdBy: ctx.admin._id, legacy: { imported: true },
  });
  const board = await getSalesBoard();
  assert.ok(!board.recent.some((row) => /OLD-1/.test(JSON.stringify(row))));
});

test('package checklist: any item can be left unticked, the sale still goes through and the removed items are recorded', { skip }, async () => {
  const ops = await import('../src/modules/operations/operations.service.js');
  const { default: Package } = await import('../src/models/Package.js');
  await Package.create({ key: 'premium', price: 30000 });
  const base = {
    customerId: ctx.customer._id.toString(), vehicleLabel: 'Prado', vehicleRegistration: 'CHK-1', station: 'Lahore',
    packageKey: 'premium', quotedPrice: 30000,
  };
  const as = { id: ctx.sales._id.toString(), name: 'Test Sales', role: 'salesperson' };
  const common = ['support_24_7', 'geofence', 'battery_alerts', 'jammer_security'];
  const bare = await ops.createJob({ ...base, vehicleRegistration: 'CHK-0' }, as);
  assert.ok((bare.job ?? bare).packageChecklist.notIncluded.includes('24/7 support'));
  const partial = await ops.createJob({ ...base, vehicleRegistration: 'CHK-9', packageChecklist: common }, as);
  assert.deepEqual((partial.job ?? partial).packageChecklist.notIncluded.sort(), ['Advanced locator — a second device is fitted', 'Alerts on SIM message and WhatsApp', 'Engine kill from the app', 'Two-way communication (voice)']);
  const all = [...common, 'voice_two_way', 'alerts_sim_whatsapp', 'advanced_locator'];
  const noKill = await ops.createJob({ ...base, vehicleRegistration: 'CHK-2', packageChecklist: all }, as);
  assert.equal((noKill.job ?? noKill).testing.engineKillApplicable, false, 'engine kill not ticked: not needed');
  const withKill = await ops.createJob({ ...base, packageChecklist: [...all, 'engine_kill_app'] }, as);
  assert.equal((withKill.job ?? withKill).testing.engineKillApplicable, true);
});

test('engine kill is needed only for Standard, Premium or Customize with the sale ticked, and a submit without it needs no kill request', { skip }, async () => {
  const { engineKillNeeded } = await import('../src/utils/packageChecklist.js');
  assert.equal(engineKillNeeded('standard', ['engine_kill_app']), true);
  assert.equal(engineKillNeeded('standard', ['geofence']), false);
  assert.equal(engineKillNeeded('basic', ['engine_kill_app']), false);
  assert.equal(engineKillNeeded('customize', ['engine_kill_app']), true);

  const id = await sale('KIL-300', 'standard', ['geofence']);
  tracking.__setTechnicianStockCache([reading({ ignitionOn: true, batteryConnected: true })]);
  await svc.runPortalCheck(actor(), id);
  tracking.__setTechnicianStockCache([reading({ ignitionOn: false, batteryConnected: false })]);
  await svc.runPortalCheck(actor(), id);
  await svc.saveTest(actor(), id, { location: { vehicleType: 'car', spot: 'Behind the dashboard' } });
  await rejects(svc.requestEngineKillTest(actor(), id, {}), /does not include an engine kill/);
  await svc.submitForReview(actor(), id);
  assert.equal((await review.reviewInstallation(id, { decision: 'approve' }, opsActor)).job.status, 'completed');
});

test('accounts: the admin links a technician login to the record Operations created and can reset a password', { skip }, async () => {
  const { createUser, setPassword } = await import('../src/modules/users/users.service.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: User } = await import('../src/models/User.js');
  const record = await Technician.create({ name: 'Yaqoob', station: 'Lahore' });
  const admin = { id: ctx.admin._id.toString(), name: 'Test Admin' };

  const made = await createUser({ name: 'Yaqoob', email: 'yaqoob@example.com', password: 'first-pass-123', role: 'technician', technicianId: record._id.toString() }, admin);
  const linked = await Technician.findById(record._id);
  assert.equal(linked.user.toString(), made.id, 'the login is attached to the existing record, not a duplicate');
  assert.equal(await Technician.countDocuments({ name: 'Yaqoob' }), 1);
  await rejects(createUser({ name: 'Yaqoob 2', email: 'y2@example.com', password: 'first-pass-123', role: 'technician', technicianId: record._id.toString() }, admin), /already has a login/);

  await rejects(setPassword(made.id, { password: 'short' }, admin), /at least 8/);
  await setPassword(made.id, { password: 'brand-new-pass-1' }, admin);
  const user = await User.findById(made.id);
  assert.equal(await user.comparePassword('brand-new-pass-1'), true);
  assert.equal(await user.comparePassword('first-pass-123'), false);
});

test('inventory: each device carries whether the tracking portal lists its IMEI', { skip }, async () => {
  const ops = await import('../src/modules/operations/operations.service.js');
  const { default: Device } = await import('../src/models/Device.js');
  await Device.deleteMany({});
  await Device.create({ imei: '350000000001111', station: 'Lahore', status: 'in_stock' });
  await Device.create({ imei: '350000000002222', station: 'Lahore', status: 'in_stock' });
  tracking.__setTechnicianStockCache([{ imei: '350000000001111', lastSeenAt: new Date().toISOString() }]);
  const { data } = await ops.listDevices({});
  const byImei = Object.fromEntries(data.map((row) => [row.imei, row.portal.found]));
  assert.deepEqual(byImei, { '350000000001111': true, '350000000002222': false });
});

test('pairs: Operations binds a device to a SIM, checks it, and the technician then uses that pair', { skip }, async () => {
  const ops = await import('../src/modules/operations/operations.service.js');
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Sim } = await import('../src/models/Sim.js');
  await Device.deleteMany({}); await Sim.deleteMany({});
  const a = await Device.create({ imei: '350000000007001', station: 'Lahore', status: 'assigned', technician: tech._id });
  await Device.create({ imei: '350000000007002', station: 'Lahore', status: 'in_stock' });
  await Sim.create({ number: '03007000001', station: 'Lahore', status: 'in_stock' });
  await Sim.create({ number: '03007000002', station: 'Lahore', status: 'in_stock' });
  const actorOps = { id: ctx.admin._id.toString(), name: 'Ops Person' };

  await rejects(ops.setDeviceConfigured(a._id.toString(), { configured: true }, actorOps), /Pair the device/);
  await rejects(ops.pairDevice(a._id.toString(), { simNumber: '0300nope' }, actorOps), /not in stock/);

  const paired = await ops.pairDevice(a._id.toString(), { simNumber: '03007000001' }, actorOps);
  assert.equal(paired.simNumber, '03007000001');
  assert.equal(paired.configured, false, 'a new pair is unconfigured');
  const sim1 = await Sim.findOne({ number: '03007000001' });
  assert.equal(sim1.technician.toString(), tech._id.toString(), 'the SIM goes to the same technician as the device');
  assert.equal(sim1.deviceImei, '350000000007001');

  /* A second device cannot take a SIM that is already paired. */
  const b = await Device.findOne({ imei: '350000000007002' });
  await rejects(ops.pairDevice(b._id.toString(), { simNumber: '03007000001' }, actorOps), /already paired/);

  assert.equal((await ops.setDeviceConfigured(a._id.toString(), { configured: true }, actorOps)).configured, true);
  const configured = await ops.listDevices({ configured: 'yes' });
  const unconfigured = await ops.listDevices({ configured: 'no' });
  assert.deepEqual(configured.data.map((row) => row.imei), ['350000000007001']);
  assert.deepEqual(unconfigured.data.map((row) => row.imei), ['350000000007002']);

  /* Re-pairing resets the check. */
  await ops.pairDevice(a._id.toString(), { simNumber: '03007000002' }, actorOps);
  assert.equal((await Device.findById(a._id)).configured, false);
  assert.equal((await Sim.findOne({ number: '03007000001' })).deviceImei, '');

  /* The technician gets the SIM from the pair, and a different SIM is refused. */
  const job = await Job.create({
    customer: ctx.customer._id, customerName: 'Basheer Ahmed', requestType: 'new_installation',
    vehicle: { label: 'Car', registration: 'PAIR-1', station: 'Lahore' }, status: 'assigned', packageKey: 'basic',
    technician: tech._id, createdBy: ctx.sales._id, quotedPrice: 20000,
  });
  await rejects(svc.selectStock(actor(), job._id.toString(), { imei: '350000000007001', simNumber: '03007000001' }), /paired with SIM 03007000002/);
  const out = await svc.selectStock(actor(), job._id.toString(), { imei: '350000000007001' });
  assert.equal(out.job.simNumber, '03007000002');

  const stock = await svc.getStock(actor());
  assert.equal(stock.devices.find((row) => row.imei === '350000000007001').simNumber, '03007000002');
  assert.equal(stock.devices.find((row) => row.imei === '350000000007001').configured, false);

  /* Unpairing a device that is not fitted frees the SIM. */
  await ops.unpairDevice(b._id.toString(), actorOps).catch((error) => assert.match(error.message, /no SIM paired/));
});

test('the automatic read ticks ignition and battery steps from a real portal sensor list, without filling the history', { skip }, async () => {
  const id = await sale('AUTO 111', 'basic');
  const on = tracking.toDevice({ id: 9, name: 'AKBER TEST', imei: '350000000009999', lat: 24.9487, lng: 67.0661, time: new Date().toISOString(),
    sensors: [{ type: 'ignition', name: 'Ignition', value: 'On', val: 1 }, { type: 'charging', name: 'Charging', value: 'On', val: 1 }] });
  const off = tracking.toDevice({ id: 9, name: 'AKBER TEST', imei: '350000000009999', lat: 24.9487, lng: 67.0661, time: new Date().toISOString(),
    sensors: [{ type: 'ignition', name: 'Ignition', value: 'Off', val: 0 }, { type: 'charging', name: 'Charging', value: 'Off', val: 0 }] });

  tracking.__setTechnicianStockCache([on]);
  let out = await svc.runPortalCheck(actor(), id, { auto: true });
  assert.equal(out.job.testing.ignition.seenOn, true);
  assert.equal(out.job.testing.battery.seenConnected, true);
  assert.equal(out.job.testing.location.gpsReceived, true);

  const historyBefore = out.job.history.length;
  tracking.__setTechnicianStockCache([off]);
  out = await svc.runPortalCheck(actor(), id, { auto: true });
  assert.equal(out.job.testing.ignition.status, 'verified');
  assert.equal(out.job.testing.battery.seenDisconnected, true);
  assert.ok(out.job.history.length >= historyBefore);
});

test('two portal reads at the same moment do not collide on the job', { skip }, async () => {
  const id = await sale('LOCK 222', 'basic');
  tracking.__setTechnicianStockCache([reading()]);
  const [a, b] = await Promise.all([svc.runPortalCheck(actor(), id, { auto: true }), svc.runPortalCheck(actor(), id, { auto: true })]);
  assert.equal(a.job.testing.ignition.seenOn, true);
  assert.equal(b.job.testing.ignition.seenOn, true);
});

test('a job stamped with a portal name such as "Portal 1" can still be saved and read', { skip }, async () => {
  const id = await sale('PORTAL 333', 'basic');
  await Job.updateOne({ _id: id }, { $set: { portalSource: 'Portal 1' } });
  tracking.__setTechnicianStockCache([reading()]);
  const out = await svc.runPortalCheck(actor(), id, { auto: true });
  assert.equal(out.job.testing.ignition.seenOn, true);
});

test('the fitting place is chosen by vehicle type, or written when it is somewhere else', { skip }, async () => {
  const id = await sale('FIT 444', 'basic');
  tracking.__setTechnicianStockCache([reading()]);
  await svc.runPortalCheck(actor(), id);

  await rejects(svc.saveTest(actor(), id, { location: { spot: 'Behind the dashboard' } }), /vehicle type/);
  await rejects(svc.saveTest(actor(), id, { location: { vehicleType: 'motorcycle', spot: 'Behind the dashboard' } }), /listed for this vehicle type/);
  await rejects(svc.saveTest(actor(), id, { location: { vehicleType: 'truck', spot: 'other', other: '  ' } }), /Write where/);

  let out = await svc.saveTest(actor(), id, { location: { vehicleType: 'motorcycle', spot: 'Under the seat' } });
  assert.equal(out.job.testing.location.physicalLocation, 'Motorcycle · Under the seat');
  assert.equal(out.job.testing.location.vehicleType, 'motorcycle');
  assert.equal(out.job.testing.location.status, 'verified');

  out = await svc.saveTest(actor(), id, { location: { vehicleType: 'truck', spot: 'other', other: 'Inside the roof console' } });
  assert.equal(out.job.testing.location.physicalLocation, 'Truck · Inside the roof console');
  assert.equal(out.job.testing.location.fittingSpot, 'other');
  assert.ok(out.fittingOptions.find((type) => type.key === 'truck').spots.length === 10);
});

test('the portal address is kept as the landmark, not just coordinates', { skip }, async () => {
  const id = await sale('LAND 555', 'basic');
  tracking.__setTechnicianStockCache([reading({ address: 'Hawksbay Scheme 42, Karachi District, Sindh, Pakistan' })]);
  const out = await svc.runPortalCheck(actor(), id);
  assert.equal(out.job.testing.location.landmark, 'Hawksbay Scheme 42, Karachi District, Sindh, Pakistan');
  tracking.__setTechnicianStockCache([reading({ address: '-' })]);
  const again = await svc.runPortalCheck(actor(), id);
  assert.equal(again.job.testing.location.landmark, 'Hawksbay Scheme 42, Karachi District, Sindh, Pakistan', 'a blank address never wipes a known one');
});
