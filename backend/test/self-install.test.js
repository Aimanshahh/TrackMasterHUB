import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx; let svc; let tech; let Job; let Customer; let Device; let user;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
  svc = await import('../src/modules/technician/selfInstall.service.js');
  ({ default: Job } = await import('../src/models/Job.js'));
  ({ default: Customer } = await import('../src/models/Customer.js'));
  ({ default: Device } = await import('../src/models/Device.js'));
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: Package } = await import('../src/models/Package.js');
  await Package.create({ key: 'basic', price: 15000 });
  user = { id: ctx.sales._id.toString(), name: 'Field Tech', email: 'tech@example.com', role: 'technician' };
  tech = await Technician.create({ name: 'Field Tech', station: 'Lahore', active: true, user: ctx.sales._id });
});
after(async () => { if (hasDb) await closeTestDb(); });

test('a technician creates a new customer and a job assigned to themselves at the package rate', { skip }, async () => {
  const out = await svc.createSelfInstallation(user, {
    newCustomer: { name: 'Walk In Customer', phone: '0300 9998887' },
    vehicleLabel: 'Corolla', vehicleRegistration: 'SELF-001', packageKey: 'basic',
  });
  const job = await Job.findById(out.jobId);
  assert.equal(String(job.technician), String(tech._id));
  assert.equal(job.status, 'assigned');
  assert.equal(job.selfInstalled, true);
  assert.equal(job.quotedPrice, 15000);
  assert.equal(job.approvalStatus, 'not_required');
  assert.equal(job.vehicle.station, 'Lahore');
  const customer = await Customer.findById(out.customerId);
  assert.equal(customer.name, 'Walk In Customer');
});

test('the same phone number is refused, an existing customer can be chosen, and options only list priced packages', { skip }, async () => {
  await assert.rejects(svc.createSelfInstallation(user, { newCustomer: { name: 'Dup', phone: '0300 9998887' }, vehicleLabel: 'X', vehicleRegistration: 'SELF-002', packageKey: 'basic' }), (e) => /already exists/.test(e.message));
  const found = await svc.searchCustomersForTechnician(user, 'Walk In');
  assert.equal(found.length, 1);
  const out = await svc.createSelfInstallation(user, { customerId: found[0].id, vehicleLabel: 'Civic', vehicleRegistration: 'SELF-003', packageKey: 'basic' });
  assert.ok(out.jobId);
  const options = await svc.selfInstallOptions(user);
  assert.deepEqual(options.packages.map((p) => p.key), ['basic']);
  await assert.rejects(svc.createSelfInstallation(user, { customerId: found[0].id, vehicleLabel: 'Y', vehicleRegistration: 'SELF-004', packageKey: 'premium' }), (e) => /rate/.test(e.message));
});

test('a vehicle that already has an installation is refused, existing vehicles are listed, and my submissions show status', { skip }, async () => {
  await assert.rejects(svc.createSelfInstallation(user, { newCustomer: { name: 'Other Person', phone: '0301 1112223' }, vehicleLabel: 'Corolla', vehicleRegistration: 'self 001', packageKey: 'basic' }), (e) => /already has an installation/.test(e.message));
  assert.equal(await Customer.countDocuments({ phone: '0301 1112223' }), 0);
  const cust = (await svc.searchCustomersForTechnician(user, 'Walk In'))[0];
  const vehicles = await svc.customerVehiclesForTechnician(user, cust.id);
  assert.ok(vehicles.find((v) => v.registration === 'SELF-001' && v.installed));
  const mine = await svc.mySelfInstallations(user);
  assert.ok(mine.length >= 2 && mine[0].status === 'assigned');
});

test('another login without a technician record cannot use it', { skip }, async () => {
  await assert.rejects(svc.createSelfInstallation({ id: ctx.admin._id.toString(), name: 'Nobody' }, {}), (e) => /technician/.test(e.message));
});
