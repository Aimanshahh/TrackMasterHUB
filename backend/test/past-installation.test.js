import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
});
after(async () => { if (hasDb) await closeTestDb(); });

const base = (technicianId, extra = {}) => ({
  installedOn: new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10),
  newCustomer: { name: 'Hurry Customer', phone: '0321-7770001' },
  soldById: undefined,
  vehicle: { label: 'Suzuki Cultus', registration: 'hry-101', station: 'Karachi' },
  package: { key: 'basic', price: 12000 },
  technicianId,
  device: { imei: '861111111111111', model: 'AOT20' },
  sim: { number: '03001110001', network: 'Jazz' },
  installation: { placement: 'Under the dashboard', address: 'Gulshan, Karachi' },
  engineKill: { status: 'not_implemented', reason: 'Customer did not want it' },
  invoice: { create: true },
  ...extra,
});

test('an installation done in a hurry is recorded as finished, with device, pay and invoice', { skip }, async () => {
  const { recordPastInstallation } = await import('../src/modules/operations/backfill.service.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Sim } = await import('../src/models/Sim.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Invoice } = await import('../src/models/Invoice.js');
  const { default: TechnicianEarning } = await import('../src/models/TechnicianEarning.js');
  const { default: Customer } = await import('../src/models/Customer.js');

  const tech = await Technician.create({ name: 'Hurry Tech', station: 'Karachi', rates: { normal: 1500 } });
  const actor = { id: ctx.admin._id.toString(), name: 'Test Admin', role: 'admin' };

  // Missing pieces are refused with a plain message, and nothing is created.
  await assert.rejects(recordPastInstallation(base(String(tech._id), { device: { imei: '123' } }), actor), (e) => /IMEI/.test(e.message));
  await assert.rejects(recordPastInstallation(base(String(tech._id), { engineKill: { status: 'not_implemented' } }), actor), (e) => /why engine kill/.test(e.message));
  await assert.rejects(recordPastInstallation(base(String(tech._id), { installedOn: '2999-01-01' }), actor), (e) => /future/.test(e.message));
  assert.equal(await Customer.countDocuments({ name: 'Hurry Customer' }), 0);

  const out = await recordPastInstallation(base(String(tech._id), { soldById: String(ctx.sales._id), invoice: { create: true, paidAmount: 5000, paymentMethod: 'cash' } }), actor);
  assert.equal(out.job.status, 'completed');
  assert.equal(out.job.vehicle.registration, 'HRY-101');

  const job = await Job.findById(out.job.id);
  assert.equal(job.testing.review.status, 'approved');
  assert.equal(job.createdBy.toString(), String(ctx.sales._id)); // the sale counts for the salesperson
  assert.equal(job.completedAt.toISOString().slice(0, 10), base('x').installedOn);
  assert.equal(job.installation.engineKill.status, 'not_implemented');

  const device = await Device.findOne({ imei: '861111111111111' }); // was not in stock: created
  assert.equal(device.status, 'installed');
  assert.equal(device.job.toString(), out.job.id);
  const sim = await Sim.findOne({ number: '03001110001' });
  assert.equal(sim.status, 'installed');

  assert.equal((await TechnicianEarning.findOne({ job: job._id })).amount, 1500);
  const invoice = await Invoice.findOne({ job: job._id });
  assert.equal(invoice.status, 'issued');
  assert.equal(invoice.amount, 12000);
  assert.equal(out.paid, true);
  assert.equal((await Customer.findById(out.customerId)).appLogin?.length > 0, true);

  // The same vehicle again is a duplicate unless confirmed; the same device is refused outright.
  await assert.rejects(recordPastInstallation(base(String(tech._id), { device: { imei: '862222222222222' }, sim: { number: '03001110002' } }), actor), (e) => e.status === 409 && /already has an installation/.test(e.message));
  await assert.rejects(recordPastInstallation(base(String(tech._id), { vehicle: { label: 'Other', registration: 'HRY-202', station: 'Karachi' }, newCustomer: { name: 'Other', phone: '0321-7770002' } }), actor), (e) => e.status === 409 && /already on another job/.test(e.message));
});

test('an existing stock device marked as used elsewhere is cleared, and no invoice or pay can be skipped by choice', { skip }, async () => {
  const { recordPastInstallation } = await import('../src/modules/operations/backfill.service.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Invoice } = await import('../src/models/Invoice.js');
  const { default: TechnicianEarning } = await import('../src/models/TechnicianEarning.js');

  const tech = await Technician.create({ name: 'Stock Tech', station: 'Karachi', rates: { normal: 1500 } });
  await Device.create({ imei: '863333333333333', technician: tech._id, status: 'installed', usedOn: { vrn: 'HRY-303', markedAt: new Date() } });
  const actor = { id: ctx.admin._id.toString(), name: 'Test Admin', role: 'admin' };
  const out = await recordPastInstallation(base(String(tech._id), {
    newCustomer: { name: 'Third Customer', phone: '0321-7770003' },
    vehicle: { label: 'Honda City', registration: 'HRY-303', station: 'Karachi' },
    device: { imei: '863333333333333' }, sim: { number: '03001110003' },
    engineKill: { status: 'implemented' }, payTechnician: false, invoice: { create: false },
  }), actor);
  const device = await Device.findOne({ imei: '863333333333333' });
  assert.equal(device.status, 'installed');
  assert.equal(device.usedOn?.vrn ?? '', '');
  assert.equal(device.job.toString(), out.job.id);
  assert.equal(await TechnicianEarning.countDocuments({ job: out.job.id }), 0);
  assert.equal(await Invoice.countDocuments({ job: out.job.id }), 0);
});

test('several vehicles for one customer are recorded together, and a mistake on any one records none', { skip }, async () => {
  const { recordPastInstallations } = await import('../src/modules/operations/backfill.service.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Invoice } = await import('../src/models/Invoice.js');

  const tech = await Technician.create({ name: 'Fleet Tech', station: 'Karachi', rates: { normal: 1500 } });
  const actor = { id: ctx.admin._id.toString(), name: 'Test Admin', role: 'admin' };
  const one = (n, extra = {}) => {
    const { newCustomer, soldById, ...rest } = base(String(tech._id), {
      vehicle: { label: 'Toyota Hilux', registration: `FLT-${n}`, station: 'Karachi' },
      device: { imei: `87000000000000${n}`, model: 'AOT20' },
      sim: { number: `0300555000${n}`, network: 'Jazz' },
      ...extra,
    });
    return rest;
  };
  const shared = { newCustomer: { name: 'Fleet Customer', phone: '0321-7770099' }, soldById: String(ctx.sales._id), invoice: { create: true } };

  // The second vehicle repeats the first one's device: nothing at all is saved.
  await assert.rejects(recordPastInstallations({ ...shared, vehicles: [one(1), one(2, { device: { imei: '870000000000001' } })] }, actor), (e) => /two vehicles/.test(e.message));
  assert.equal(await Customer.countDocuments({ name: 'Fleet Customer' }), 0);
  assert.equal(await Job.countDocuments({ 'vehicle.registration': /^FLT-/ }), 0);

  const out = await recordPastInstallations({ ...shared, vehicles: [one(1), one(2), one(3, { invoice: { create: true, paidAmount: 12000 } })] }, actor);
  assert.equal(out.vehicles.length, 3);
  assert.equal(await Customer.countDocuments({ name: 'Fleet Customer' }), 1); // one customer, three vehicles
  const jobs = await Job.find({ customer: out.customerId });
  assert.equal(jobs.length, 3);
  assert.equal(await Invoice.countDocuments({ customer: out.customerId }), 3);
  assert.equal(out.vehicles.filter((v) => v.paid).length, 1);
});
