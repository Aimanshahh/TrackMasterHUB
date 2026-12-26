import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';
import { scrubForTechnician, technicianPrivacy } from '../src/utils/technicianPrivacy.js';
import { denyRoles } from '../src/middleware/auth.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx; let svc; let tech; let user; let Job; let done; let open;

const flatten = (value) => JSON.stringify(value);

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
  svc = await import('../src/modules/technician/technician.service.js');
  ({ default: Job } = await import('../src/models/Job.js'));
  const { default: Technician } = await import('../src/models/Technician.js');
  user = { id: ctx.sales._id.toString(), name: 'Field Tech', role: 'technician' };
  tech = await Technician.create({ name: 'Field Tech', station: 'Lahore', active: true, user: ctx.sales._id });
  done = await makeCompletedJob(ctx, { registration: 'PRV-001' });
  await Job.updateOne({ _id: done._id }, { technician: tech._id, notes: 'Customer asked to call on 0300', agent: { source: 'agent', name: 'Agent Ali', phone: '0311111' }, history: [{ status: 'completed', note: 'Done for the customer', at: new Date() }] });
  open = await makeCompletedJob(ctx, { registration: 'PRV-002' });
  await Job.updateOne({ _id: open._id }, { technician: tech._id, status: 'assigned', completedAt: null });
});
after(async () => { if (hasDb) await closeTestDb(); });

test('a completed job loses the customer name, phones and notes but keeps the vehicle, place and status', { skip }, async () => {
  const body = scrubForTechnician({ data: await svc.getJob(user, done._id.toString()) });
  const text = flatten(body);
  assert.ok(!text.includes(ctx.customer.name));
  assert.ok(!text.includes(ctx.customer.phone));
  assert.ok(!text.includes('Agent Ali'));
  assert.ok(!text.includes('Customer asked'));
  assert.ok(!text.includes('Done for the customer'));
  assert.equal(body.data.job.vehicle.registration, 'PRV-001');
  assert.equal(body.data.job.vehicle.station, 'Rawalpindi');
  assert.equal(body.data.job.status, 'completed');
  assert.equal(body.data.job.privacyRestricted, true);
});

test('an open job keeps the customer details the technician needs', { skip }, async () => {
  const body = scrubForTechnician({ data: await svc.getJob(user, open._id.toString()) });
  assert.equal(body.data.job.customerName, ctx.customer.name);
  assert.equal(body.data.job.phone, ctx.customer.phone);
});

test('lists, the home summary and earnings never leak a finished job’s customer', { skip }, async () => {
  const list = scrubForTechnician(await svc.listJobs(user, {}));
  const finished = list.data.find((row) => row.status === 'completed');
  assert.equal(finished.customerName, '');
  assert.equal(finished.phone, '');
  assert.equal(finished.vehicle.registration, 'PRV-001');
  const live = list.data.find((row) => row.status === 'assigned');
  assert.equal(live.customerName, ctx.customer.name);

  const { default: TechnicianEarning } = await import('../src/models/TechnicianEarning.js');
  await TechnicianEarning.create({ reference: 'TE-PRV-1', technician: tech._id, job: done._id, customerName: ctx.customer.name, vehicleRegistration: 'PRV-001', type: 'normal', rate: 700, amount: 700, earnedAt: new Date() });
  const earnings = flatten(scrubForTechnician({ data: await svc.getEarnings(user) }));
  assert.ok(!earnings.includes(ctx.customer.name));
  assert.ok(earnings.includes('PRV-001'));
});

test('the middleware filters what leaves the portal, and technicians are kept out of the customer register', { skip: false }, async () => {
  let sent;
  const res = { json: (body) => { sent = body; } };
  technicianPrivacy({}, res, () => {});
  res.json({ data: { status: 'completed', customerName: 'Secret Name', phone: '0300', vehicle: { registration: 'X-1' } } });
  assert.equal(sent.data.customerName, '');
  assert.equal(sent.data.vehicle.registration, 'X-1');

  let blocked;
  denyRoles('technician')({ user: { role: 'technician' } }, {}, (err) => { blocked = err; });
  assert.equal(blocked.status ?? blocked.statusCode, 403);
  let passed = 'no';
  denyRoles('technician')({ user: { role: 'admin' } }, {}, (err) => { passed = err; });
  assert.equal(passed, undefined);
});
