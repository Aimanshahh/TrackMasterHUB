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

test('a salesperson can save and remove a profile picture, and bad input is refused', { skip }, async () => {
  const { putProfilePhoto } = await import('../src/modules/salesperson/salesperson.controller.js');
  const { default: User } = await import('../src/models/User.js');
  const send = async (photo) => {
    let status = 200;
    const res = { status(code) { status = code; return this; }, json() { return this; } };
    await putProfilePhoto({ user: ctx.sales, body: { photo } }, res, (error) => { throw error; });
    return status;
  };
  const stored = async () => (await User.findById(ctx.sales._id).select('+photo')).toApiJson().photo;

  const picture = 'data:image/jpeg;base64,/9j/4AAQ';
  assert.equal(await send(picture), 200);
  assert.equal(await stored(), picture);
  assert.equal(await send('data:image/svg+xml;base64,PHN2Zz4='), 400);
  assert.equal(await send(`data:image/png;base64,${'A'.repeat(200000)}`), 400);
  assert.equal(await stored(), picture);
  assert.equal(await send(null), 200);
  assert.equal(await stored(), null);
});
