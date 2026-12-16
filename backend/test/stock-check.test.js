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

test('an admin can undo a removal: device and SIM go back on the vehicle, pay and record are deleted', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: DeviceRemoval } = await import('../src/models/DeviceRemoval.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: TechnicianEarning } = await import('../src/models/TechnicianEarning.js');
  const { reverseRemovalJob } = await import('../src/modules/technician/removal.service.js');

  const tech = await Technician.create({ name: 'Remover', station: 'Lahore' });
  const customer = await Customer.create({ name: 'Manesh Kumar Test', phone: '0300-7771111', owner: ctx.admin._id });
  const install = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'AAA-592' }, deviceImei: '866666666666666', createdBy: ctx.admin._id, completedAt: new Date() });
  const removalJob = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'removal', removalFor: install._id, status: 'completed', vehicle: { registration: 'AAA-592' }, technician: tech._id, createdBy: ctx.admin._id });
  const removal = await DeviceRemoval.create({ job: install._id, removalJob: removalJob._id, registration: 'AAA-592', customer: customer._id, imei: '866666666666666', technician: tech._id, technicianName: tech.name, removedAt: new Date() });
  await Job.updateOne({ _id: install._id }, { $set: { 'deviceRemoval.removal': removal._id, 'deviceRemoval.imei': '866666666666666' } });
  await Device.create({ imei: '866666666666666', technician: tech._id, status: 'assigned' });
  await TechnicianEarning.create({ technician: tech._id, job: removalJob._id, type: 'removal', rate: 500, amount: 500, approvedBy: ctx.admin._id, approvedByName: 'Admin', earnedAt: new Date() });

  const out = await reverseRemovalJob(removalJob._id, { id: ctx.admin._id.toString(), name: 'Admin' });
  assert.equal(out.restored, true);
  const device = await Device.findOne({ imei: '866666666666666' });
  assert.equal(device.status, 'installed');
  assert.equal(String(device.job), String(install._id));
  assert.equal(await DeviceRemoval.countDocuments({ job: install._id }), 0);
  assert.equal(await TechnicianEarning.countDocuments({ job: removalJob._id }), 0);
  assert.equal(await Job.countDocuments({ _id: removalJob._id }), 0);
  assert.equal(await Customer.countDocuments({ _id: customer._id }), 1);
  assert.equal((await Job.findById(install._id)).deviceRemoval?.removal, undefined);
});

test('fetching from Shezz tags a device already on a vehicle with that VRN instead of adding it to stock', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { __setTrackingCache } = await import('../src/modules/tracking/tracking.service.js');
  const { applyHandovers } = await import('../src/modules/operations/shezz.service.js');

  await Technician.create({ name: 'Usman', station: 'Hyderabad' });
  const free = '867777777777777';
  const used = '868888888888888';
  __setTrackingCache([{ imei: used, name: 'HDB-77', plate: 'HDB77', portalSource: 'Main portal', lastSeenAt: new Date().toISOString() }]);
  const summary = await applyHandovers(
    [{ imei: free, recipient: { name: 'Usman' } }, { imei: used, recipient: { name: 'Usman' } }],
    {},
    { id: ctx.admin._id.toString() },
  );
  assert.equal(summary.created, 2);
  assert.equal(summary.usedOnVehicle, 1);
  assert.equal((await Device.findOne({ imei: free })).status, 'assigned');
  const tagged = await Device.findOne({ imei: used });
  assert.equal(tagged.status, 'installed');
  assert.equal(tagged.usedOn.vrn, 'HDB77');
});

test('a finished installation can be billed and paid in one step by the manager', { skip }, async () => {
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Invoice } = await import('../src/models/Invoice.js');
  const { listAwaitingPayment, receiveJobPayment } = await import('../src/modules/billing/billing.service.js');

  const customer = await Customer.create({ name: 'Pays Later', phone: '0300-5550123', owner: ctx.admin._id });
  const job = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'PAY-1' }, quotedPrice: 12000, packageKey: 'basic', completedAt: new Date(), createdBy: ctx.admin._id });
  const legacy = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'OLD-9' }, createdBy: ctx.admin._id, legacy: { imported: true } });

  let waiting = await listAwaitingPayment();
  assert.ok(waiting.some((row) => row.id === String(job._id) && row.quotedPrice === 12000));
  assert.ok(!waiting.some((row) => row.id === String(legacy._id)));

  const out = await receiveJobPayment(String(job._id), { amount: 5000, discount: 2000, method: 'cash' }, { id: ctx.admin._id.toString(), role: 'manager' });
  assert.equal(out.invoice.amount, 10000);
  assert.equal(out.invoice.discount, 2000);
  assert.equal(out.invoice.subtotal, 12000);
  assert.equal(out.invoice.balance, 5000);
  assert.equal(out.payment.amount, 5000);
  assert.equal(await Invoice.countDocuments({ job: job._id }), 1);

  waiting = await listAwaitingPayment();
  assert.ok(!waiting.some((row) => row.id === String(job._id)));

  const { deleteInvoice } = await import('../src/modules/billing/billing.service.js');
  const gone = await deleteInvoice(out.invoice.id, { reason: 'entered twice' }, { id: ctx.admin._id.toString(), role: 'manager' });
  assert.equal(gone.payments, 1);
  assert.equal(await Invoice.countDocuments({ job: job._id }), 0);
  assert.ok((await listAwaitingPayment()).some((row) => row.id === String(job._id)));
});

test('a removal transfer moves the device to the new vehicle in one job and can be called off', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { createTransferJob, cancelTransferJob, listTransferJobs } = await import('../src/modules/technician/transfer.service.js');
  const { searchInstalledVehicles } = await import('../src/modules/technician/removal.service.js');
  const { listAwaitingPayment } = await import('../src/modules/billing/billing.service.js');

  const tech = await Technician.create({ name: 'Mover', station: 'Karachi' });
  const customer = await Customer.create({ name: 'Transfer Customer', phone: '0300-1239876', owner: ctx.admin._id });
  const from = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'OLD-111', label: 'Old truck' }, deviceImei: '867000000000456', simNumber: '03001112222', createdBy: ctx.admin._id, completedAt: new Date() });
  await Device.create({ imei: '867000000000456', technician: tech._id, status: 'installed', job: from._id });
  const actor = { id: ctx.admin._id.toString(), name: 'Ops' };

  const out = await createTransferJob({ jobId: String(from._id), technicianId: String(tech._id), registration: 'new-222', label: 'New truck', fee: 1500 }, actor);
  assert.equal(out.to.registration, 'NEW-222');
  assert.equal(out.from.registration, 'OLD-111');
  assert.equal((await Device.findOne({ imei: '867000000000456' })).job.toString(), out.id);
  assert.equal((await Job.findById(from._id)).deviceRemoval.transferredTo.toString(), out.id);
  assert.equal((await searchInstalledVehicles('OLD-111')).length, 0);
  await assert.rejects(createTransferJob({ jobId: String(from._id), technicianId: String(tech._id), registration: 'ZZZ-1' }, actor), (e) => e.status === 409);
  assert.equal((await listTransferJobs()).length >= 1, true);

  await cancelTransferJob(out.id, actor);
  assert.equal((await Device.findOne({ imei: '867000000000456' })).job.toString(), String(from._id));
  assert.equal((await Job.findById(from._id)).deviceRemoval?.transferredTo, undefined);
  assert.equal((await searchInstalledVehicles('OLD-111')).length, 1);

  const free = await createTransferJob({ jobId: String(from._id), technicianId: String(tech._id), registration: 'FREE-333' }, actor);
  await Job.updateOne({ _id: free.id }, { $set: { status: 'completed', completedAt: new Date() } });
  assert.ok(!(await listAwaitingPayment()).some((row) => row.id === free.id));
});

test('a transfer job pays the technician the normal installation rate, and the two vehicle pages link to each other', { skip }, async () => {
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: TechnicianEarning } = await import('../src/models/TechnicianEarning.js');
  const { createTransferJob } = await import('../src/modules/technician/transfer.service.js');
  const { reviewInstallation } = await import('../src/modules/operations/review.service.js');
  const { getVehicleProfile } = await import('../src/modules/vehicles/vehicles.service.js');

  const tech = await Technician.create({ name: 'Paid Mover', station: 'Karachi', rates: { normal: 2500 } });
  const customer = await Customer.create({ name: 'Link Customer', phone: '0300-5550101', owner: ctx.admin._id });
  const from = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'LNK-111', label: 'Old' }, deviceImei: '867000000000999', simNumber: '03005550101', createdBy: ctx.admin._id, completedAt: new Date() });
  const actor = { id: ctx.admin._id.toString(), name: 'Ops', role: 'operations' };
  const out = await createTransferJob({ jobId: String(from._id), technicianId: String(tech._id), registration: 'LNK-222', label: 'New' }, actor);

  const oldPage = await getVehicleProfile(String(from._id));
  assert.equal(oldPage.data.movedTo?.id, out.id);
  const newPage = await getVehicleProfile(out.id);
  assert.equal(newPage.data.movedFrom?.id, String(from._id));

  await Job.updateOne({ _id: out.id }, { $set: { status: 'in_progress', 'testing.submittedAt': new Date(), 'testing.review.status': 'pending', 'testing.battery.status': 'verified', 'testing.ignition.status': 'verified', 'testing.location.status': 'verified', 'testing.engineKill.status': 'verified' } });
  try { await reviewInstallation(out.id, { decision: 'approve' }, actor); } catch { /* the approval rules are covered elsewhere; here only the earning matters */ }
  const earning = await TechnicianEarning.findOne({ job: out.id });
  assert.ok(earning, 'the transfer job created an earning');
  assert.equal(earning.amount, 2500);
});

test('technician stock counts only the units still in hand, not fitted, faulty or returned ones', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { getStockByTechnician } = await import('../src/modules/operations/operations.service.js');
  const tech = await Technician.create({ name: 'Count Tech', station: 'Karachi' });
  const jobId = (await Job.create({ customer: ctx.customer._id, customerName: 'X', phone: '0300', requestType: 'new_installation', vehicle: { registration: 'CNT-1' }, createdBy: ctx.admin._id }))._id;
  await Device.create({ imei: '867100000000001', technician: tech._id, status: 'assigned' });
  await Device.create({ imei: '867100000000002', technician: tech._id, status: 'assigned', job: jobId });
  await Device.create({ imei: '867100000000003', technician: tech._id, status: 'installed' });
  await Device.create({ imei: '867100000000004', technician: tech._id, status: 'faulty' });
  const row = (await getStockByTechnician()).data.find((r) => r.technicianId === String(tech._id));
  assert.equal(row.devices.held, 1);
  assert.equal(row.devices.fitted, 2);
  assert.equal(row.devices.total, 4);
});

test('a technician test object on the portal is not a customer vehicle, and earlier wrong tags are released', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { __setTrackingCache, __setTechnicianStockCache } = await import('../src/modules/tracking/tracking.service.js');
  const { isTechnicianTestName } = await import('../src/utils/technicianMatch.js');
  const svc = await import('../src/modules/operations/stockCheck.service.js');

  const people = [{ name: 'Shoaib Technician' }, { name: 'Yaqoob Technician' }];
  for (const name of ['SHOAIB1', 'SHOAIB 2', 'Yaqoob3', 'shoaib technician']) assert.equal(isTechnicianTestName(name, people), true, name);
  for (const name of ['AABC592LOC', 'BCG-536', 'ALI1', 'SHOAIBKHAN', '']) assert.equal(isTechnicianTestName(name, people), false, name);

  const shoaib = await Technician.create({ name: 'Shoaib Technician', station: 'Karachi' });
  const test = '871111111111111';
  const real = '872222222222222';
  await Device.create({ imei: test, technician: shoaib._id, status: 'installed', usedOn: { vrn: 'SHOAIB1', portalSource: 'Portal 1', markedAt: new Date() } }); // tagged wrongly earlier
  await Device.create({ imei: real, technician: shoaib._id, status: 'assigned' });
  __setTrackingCache([
    { imei: test, name: 'SHOAIB1', plate: 'SHOAIB1', portalSource: 'Portal 1', lastSeenAt: new Date().toISOString() },
    { imei: real, name: 'AABC-592', plate: 'AABC592', portalSource: 'Portal 1', lastSeenAt: new Date().toISOString() },
  ]);
  __setTechnicianStockCache([], []);

  const preview = await svc.previewStockCheck({ refresh: false });
  const wrong = await Device.findOne({ imei: test });
  assert.equal(wrong.status, 'assigned');
  assert.equal(wrong.usedOn?.vrn ?? '', '');
  assert.deepEqual(preview.used.map((row) => [row.imei, row.vrn]), [[real, 'AABC592']]);
});

test('names marked as test objects are ignored, and devices can be sent back to stock', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { __setTrackingCache, __setTechnicianStockCache } = await import('../src/modules/tracking/tracking.service.js');
  const svc = await import('../src/modules/operations/stockCheck.service.js');
  const pv = await import('../src/modules/operations/portalVehicle.js');

  const tech = await Technician.create({ name: 'Mahad Tester', station: 'Karachi' });
  const wrong = '874444444444444';
  const real = '875555555555555';
  const asked = '876666666666666';
  await Device.create({ imei: wrong, technician: tech._id, status: 'installed', usedOn: { vrn: 'SKORANGI MIC2', markedAt: new Date() } });
  await Device.create({ imei: asked, technician: tech._id, status: 'installed', usedOn: { vrn: 'AFRSAZ', markedAt: new Date() } });
  await Device.create({ imei: real, technician: tech._id, status: 'assigned' });

  // The review lists every device tagged as used outside the Hub.
  const mine = (rows) => rows.filter((row) => [wrong, asked].includes(row.imei));
  const listed = mine(await pv.listFittedOutside());
  assert.deepEqual(listed.map((row) => row.vrn).sort(), ['AFRSAZ', 'SKORANGI MIC2']);

  // Sending one back remembers its name, so the same name is released and ignored from now on.
  const back = await pv.sendBackToStock({ deviceIds: [listed.find((row) => row.vrn === 'AFRSAZ').id] }, { id: ctx.admin._id.toString() });
  assert.equal(back.moved, 1);
  assert.equal(back.rememberedNames, 1);
  assert.equal((await Device.findOne({ imei: asked })).status, 'assigned');
  assert.equal(mine(await pv.listFittedOutside()).length, 1);

  __setTrackingCache([
    { imei: real, name: 'AFRSAZ', plate: 'AFRSAZ', portalSource: 'Portal 1', lastSeenAt: new Date().toISOString() },
  ]);
  __setTechnicianStockCache([], []);
  const preview = await svc.previewStockCheck({ refresh: false });
  assert.deepEqual(preview.used, []); // AFRSAZ is a remembered test name now

  // Unticking a name on the portal check remembers it too.
  __setTrackingCache([{ imei: real, name: 'MAHAD2X', plate: 'MAHAD2X', portalSource: 'Portal 1', lastSeenAt: new Date().toISOString() }]);
  const second = await svc.previewStockCheck({ refresh: false });
  assert.equal(second.used.length, 1);
  const done = await svc.applyStockCheck({ markUsed: [], notFitted: [second.used[0].deviceId] }, { id: ctx.admin._id.toString() });
  assert.equal(done.markedUsed, 0);
  assert.equal(done.testNamesRemembered, 1);
  assert.deepEqual((await svc.previewStockCheck({ refresh: false })).used, []);
  assert.equal((await Device.findOne({ imei: real })).status, 'assigned');
});

test('unticking a device on the Shezz review keeps it in stock and remembers the portal name', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { __setTrackingCache } = await import('../src/modules/tracking/tracking.service.js');
  const { applyHandovers, previewHandovers } = await import('../src/modules/operations/shezz.service.js');

  await Technician.create({ name: 'Rehan', station: 'Karachi' });
  const test = '877777777777771';
  const real = '877777777777772';
  __setTrackingCache([
    { imei: test, name: 'REHANMIC2', plate: 'REHANMIC2', portalSource: 'Main portal', lastSeenAt: new Date().toISOString() },
    { imei: real, name: 'KHI-123', plate: 'KHI123', portalSource: 'Main portal', lastSeenAt: new Date().toISOString() },
  ]);
  const rows = [{ imei: test, recipient: { name: 'Rehan' } }, { imei: real, recipient: { name: 'Rehan' } }];

  const preview = await previewHandovers(rows);
  const group = preview.groups.find((g) => g.shezzName === 'Rehan');
  assert.deepEqual(group.onVehicleDevices.map((d) => [d.imei, d.vrn]).sort(), [[test, 'REHANMIC2'], [real, 'KHI123']]);

  const summary = await applyHandovers(rows, { notFitted: [test] }, { id: ctx.admin._id.toString() });
  assert.equal(summary.usedOnVehicle, 1);
  assert.equal(summary.testNamesRemembered, 1);
  assert.equal((await Device.findOne({ imei: test })).status, 'assigned');
  assert.equal((await Device.findOne({ imei: real })).usedOn.vrn, 'KHI123');

  // Next time the remembered name is not offered at all.
  const again = await previewHandovers(rows);
  assert.deepEqual(again.groups.find((g) => g.shezzName === 'Rehan').onVehicleDevices.map((d) => d.imei), [real]);
});

test('a device already "With technician" that still carries a Used-on mark can be sent back to stock', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const pv = await import('../src/modules/operations/portalVehicle.js');
  const tech = await Technician.create({ name: 'Imran Stuck', station: 'Karachi' });
  const imei = '878888888888881';
  await Device.create({ imei, technician: tech._id, status: 'assigned', usedOn: { vrn: 'SKORANGI4', markedAt: new Date() } });
  const listed = (await pv.listFittedOutside()).find((row) => row.imei === imei);
  assert.ok(listed);
  const out = await pv.sendBackToStock({ deviceIds: [listed.id] }, { id: ctx.admin._id.toString() });
  assert.equal(out.moved, 1);
  const after = await Device.findOne({ imei });
  assert.equal(after.status, 'assigned');
  assert.equal(after.usedOn?.vrn ?? '', '');
});

test('a transfer logged after the work was done can be closed as done on the real date', { skip }, async () => {
  const { default: Device } = await import('../src/models/Device.js');
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { default: TechnicianEarning } = await import('../src/models/TechnicianEarning.js');
  const { createTransferJob, markTransferDone } = await import('../src/modules/technician/transfer.service.js');
  const { getVehicleProfile } = await import('../src/modules/vehicles/vehicles.service.js');

  const tech = await Technician.create({ name: 'Late Mover', station: 'Karachi', rates: { normal: 2000 } });
  const customer = await Customer.create({ name: 'Late Customer', phone: '0300-5550303', owner: ctx.admin._id });
  const from = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'LTE-111' }, deviceImei: '867000000000777', simNumber: '03005550303', createdBy: ctx.admin._id, completedAt: new Date() });
  await Device.create({ imei: '867000000000777', technician: tech._id, status: 'installed', job: from._id });
  const actor = { id: ctx.admin._id.toString(), name: 'Ops', role: 'operations' };
  const when = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);

  const out = await createTransferJob({ jobId: String(from._id), technicianId: String(tech._id), registration: 'LTE-222', alreadyDone: true, doneOn: when }, actor);
  assert.equal(out.status, 'completed');
  assert.equal(out.completedAt.slice(0, 10), when);
  const device = await Device.findOne({ imei: '867000000000777' });
  assert.equal(device.status, 'installed');
  assert.equal(device.job.toString(), out.id);
  assert.equal((await TechnicianEarning.findOne({ job: out.id })).amount, 2000);
  assert.equal((await getVehicleProfile(String(from._id))).data.movedTo?.id, out.id);

  await assert.rejects(markTransferDone(out.id, {}, actor), (error) => error.status === 409); // can not be closed twice
  const open = await createTransferJob({ jobId: String(from._id), technicianId: String(tech._id), registration: 'LTE-333' }, actor).catch((error) => error);
  assert.equal(open.status, 409); // the old vehicle's device already moved
  await assert.rejects(createTransferJob({ jobId: String(from._id), technicianId: String(tech._id), registration: 'LTE-444', alreadyDone: true, doneOn: '2999-01-01' }, actor));
  assert.equal((await Job.find({ 'transfer.from': from._id, 'vehicle.registration': 'LTE-444' })).length, 0); // nothing half-created
});

test('a vehicle whose device moved to another vehicle is not counted as a tracked vehicle, and says where it went', { skip }, async () => {
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { default: Technician } = await import('../src/models/Technician.js');
  const { createTransferJob } = await import('../src/modules/technician/transfer.service.js');
  const { searchCustomers, getCustomerProfile } = await import('../src/modules/operations/customers.service.js');

  const tech = await Technician.create({ name: 'Count Mover', station: 'Karachi' });
  const customer = await Customer.create({ name: 'Mazhar Count', phone: '0300-5550404', owner: ctx.admin._id });
  const keep = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'CNT-111' }, deviceImei: '867000000000881', createdBy: ctx.admin._id, completedAt: new Date() });
  const from = await Job.create({ customer: customer._id, customerName: customer.name, phone: customer.phone, requestType: 'new_installation', status: 'completed', vehicle: { registration: 'CNT-222' }, deviceImei: '867000000000882', createdBy: ctx.admin._id, completedAt: new Date() });
  const actor = { id: ctx.admin._id.toString(), name: 'Ops', role: 'operations' };
  const before = (await searchCustomers({ search: 'Mazhar Count' })).data[0].vehicleCount;
  assert.equal(before, 2);

  const out = await createTransferJob({ jobId: String(from._id), technicianId: String(tech._id), registration: 'CNT-333', alreadyDone: true }, actor);
  const profile = await getCustomerProfile(String(customer._id));
  const old = profile.jobs.find((job) => job.id === String(from._id));
  assert.equal(old.deviceRemoval.kind, 'transferred');
  assert.equal(old.deviceRemoval.transferredTo, out.id);
  assert.equal(profile.jobs.find((job) => job.id === String(keep._id)).deviceRemoval, null);
  // CNT-111 and the new CNT-333 carry a device; CNT-222 does not any more.
  assert.equal((await searchCustomers({ search: 'Mazhar Count' })).data[0].vehicleCount, 2);
});
