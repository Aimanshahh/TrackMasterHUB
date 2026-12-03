import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { closeTestDb, connectTestDb, hasDb, seedBasics } from './helpers.js';

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
let ctx; let push; let DeviceToken; let notifications;

before(async () => {
  if (!hasDb) return;
  await connectTestDb();
  ctx = await seedBasics();
  push = await import('../src/modules/notifications/push.service.js');
  notifications = await import('../src/modules/notifications/notifications.service.js');
  ({ default: DeviceToken } = await import('../src/models/DeviceToken.js'));
});
after(async () => { if (hasDb) await closeTestDb(); });

test('a phone token is saved once and moves to whoever signed in last', { skip }, async () => {
  await push.saveDeviceToken(ctx.sales._id, 'tok-1');
  await push.saveDeviceToken(ctx.sales._id, 'tok-1');
  assert.equal(await DeviceToken.countDocuments({ token: 'tok-1' }), 1);
  await push.saveDeviceToken(ctx.admin._id, 'tok-1');
  assert.equal((await DeviceToken.findOne({ token: 'tok-1' })).user.toString(), ctx.admin._id.toString());
  await push.removeDeviceToken('tok-1');
  assert.equal(await DeviceToken.countDocuments({ token: 'tok-1' }), 0);
});

test('creating a notification works even when push is not configured', { skip }, async () => {
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
  const created = await notifications.notifyUser({ userId: ctx.sales._id, type: 'installation.assigned', title: 'Job assigned', body: 'x', link: '/technician' });
  assert.ok(created);
});
