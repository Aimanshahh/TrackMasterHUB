import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, makeCompletedJob, seedBasics } from './helpers.js';
import { customerLoginsOf } from '../src/modules/operations/portalLogins.service.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
const shared = [{ id: '4', email: 'abc@gmail.com' }, { id: '244', email: 'NR@TRACKMASTER.PK' }, { id: '247', email: 'OnlyAlerts@TRACKMASTER.PK' }];

test('only the customer\'s own login is picked: not the owner, not the shared accounts', () => {
  const device = { ownerId: '4', logins: [...shared, { id: '1390', email: 'E-BIKE@TRACKMASTER.PK' }] };
  assert.deepEqual(customerLoginsOf(device), ['E-BIKE@TRACKMASTER.PK']);
  // An account that sees a great many vehicles is shared too, even if it is not on the list.
  const crowded = new Map([['boss@x.pk', 400]]);
  assert.deepEqual(customerLoginsOf({ ownerId: '4', logins: [{ id: '9', email: 'boss@x.pk' }, { id: '10', email: 'A@x.pk' }] }, crowded), ['A@x.pk']);
  assert.deepEqual(customerLoginsOf(null), []);
});

let ctx;
before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
});
after(async () => { if (hasDb) await closeTestDb(); });

test('one login on all of a customer\'s vehicles is previewed once, applied only when ticked, and never invents one', { skip }, async () => {
  const { default: Job } = await import('../src/models/Job.js');
  const { default: Customer } = await import('../src/models/Customer.js');
  const { __setTrackingCache } = await import('../src/modules/tracking/tracking.service.js');
  const { previewPortalLogins, applyPortalLogins } = await import('../src/modules/operations/portalLogins.service.js');

  const second = await makeCompletedJob(ctx, { registration: 'PLX-002' });
  await Job.updateOne({ _id: ctx.job._id }, { $set: { deviceImei: '860000000000011' } });
  await Job.updateOne({ _id: second._id }, { $set: { deviceImei: '860000000000012' } });
  await Customer.updateOne({ _id: ctx.customer._id }, { $set: { appLogin: 'plx-001@trackmaster.pk' } });

  const device = (imei) => ({ imei, name: 'X', plate: 'X', logins: [...shared, { id: '777', email: 'FLEET@TRACKMASTER.PK' }], ownerId: '4', portalSource: 'Portal 1' });
  __setTrackingCache([device('860000000000011'), device('860000000000012')]);

  const preview = await previewPortalLogins({ refresh: false });
  const row = preview.rows.find((entry) => entry.customerId === String(ctx.customer._id));
  assert.equal(row.proposed, 'FLEET@TRACKMASTER.PK');
  assert.equal(row.current, 'plx-001@trackmaster.pk');
  assert.equal(row.vehicles.length, 2);
  assert.equal((await Customer.findById(ctx.customer._id)).appLogin, 'plx-001@trackmaster.pk'); // preview changed nothing

  // A login the portal does not show for this customer cannot be applied.
  const bad = await applyPortalLogins({ changes: [{ customerId: String(ctx.customer._id), login: 'someone@else.pk' }] }, ctx.actor);
  assert.equal(bad.updated, 0);

  const ok = await applyPortalLogins({ changes: [{ customerId: String(ctx.customer._id), login: row.proposed }] }, ctx.actor);
  assert.equal(ok.updated, 1);
  assert.equal((await Customer.findById(ctx.customer._id)).appLogin, 'FLEET@TRACKMASTER.PK');
  const again = await previewPortalLogins({ refresh: false });
  assert.equal(again.rows.some((entry) => entry.customerId === String(ctx.customer._id)), false);
});
