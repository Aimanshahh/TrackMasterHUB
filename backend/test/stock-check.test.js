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

test('portal check marks devices already on a vehicle and offers extra portal devices', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { __setTrackingCache, __setTechnicianStockCache } = await import('../src/modules/tracking/tracking.service.js');
  const svc = await import('../src/modules/operations/stockCheck.service.js');

  const ali = await Technician.create({ name: 'Ali', station: 'Lahore' });
  const a = '861111111111111'; // fetched from Shezz, still sitting in stock
  const b = '862222222222222'; // fetched from Shezz, but already working on a vehicle
  const c = '863333333333333'; // only on the portal, free
  const d = '864444444444444'; // only on the portal, already on a vehicle
  for (const imei of [a, b]) await Device.create({ imei, technician: ali._id, status: 'assigned' });

  __setTrackingCache([
    { imei: b, name: 'LEB-1234', plate: 'LEB1234', portalSource: 'Main portal', lastSeenAt: new Date().toISOString() },
    { imei: d, name: 'ABC-555', plate: 'ABC555', portalSource: 'Main portal', lastSeenAt: new Date().toISOString() },
  ]);
  __setTechnicianStockCache(
    [{ imei: a }, { imei: b }, { imei: c }, { imei: d }],
    [{ id: 'ali', title: 'Technician Ali', login: '', devices: [{ imei: a }, { imei: b }, { imei: c, name: 'GT06' }, { imei: d }] }],
  );

  const preview = await svc.previewStockCheck({ refresh: false });
  assert.deepEqual(preview.used.map((row) => [row.imei, row.vrn]), [[b, 'LEB1234']]);
  assert.deepEqual(preview.extras.map((row) => [row.imei, row.usedVrn]).sort(), [[c, ''], [d, 'ABC555']]);
  assert.equal(preview.technicians[0].portal, 4);
  assert.equal(preview.technicians[0].extra, 2);

  const done = await svc.applyStockCheck({ markUsed: [preview.used[0].deviceId], addExtras: [c, d] }, { id: ctx.admin._id.toString() });
  assert.equal(done.markedUsed, 1);
  assert.equal(done.added, 1);
  assert.equal(done.addedAsUsed, 1);

  const used = await Device.findOne({ imei: b });
  assert.equal(used.status, 'installed');
  assert.equal(used.usedOn.vrn, 'LEB1234');
  assert.equal((await Device.findOne({ imei: c })).status, 'assigned');
  assert.equal((await Device.findOne({ imei: d })).status, 'installed');

  // Nothing is left to flag, and a later Shezz-style sync does not pull a used device back into stock.
  const again = await svc.previewStockCheck({ refresh: false });
  assert.equal(again.used.length, 0);
  assert.equal(again.extras.length, 0);
});

test('deleting a customer also removes their jobs and frees the device for the technician', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { deleteCustomer } = await import('../src/modules/customers/customers.service.js');

  const tech = await Technician.create({ name: 'Bilal', station: 'Karachi' });
  const customer = await Customer.create({ name: 'Dummy Test', phone: '0300-1112221', owner: ctx.admin._id });
  const job = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'TST-1' }, createdBy: ctx.admin._id });
  const device = await Device.create({ imei: '865555555555555', technician: tech._id, status: 'installed', job: job._id });

  const out = await deleteCustomer(customer._id);
  assert.equal(out.jobsRemoved, 1);
  assert.equal(await Job.countDocuments({ customer: customer._id }), 0);
  assert.equal(await Customer.countDocuments({ _id: customer._id }), 0);
  const back = await Device.findById(device._id);
  assert.equal(back.status, 'assigned');
  assert.equal(back.job, undefined);
});
