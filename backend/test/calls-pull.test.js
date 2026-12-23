process.env.ROBOCALL_FEED_URL = 'http://l8.test/robocall/feed';
process.env.ROBOCALL_FEED_TOKEN = 'feed-token';

import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { alertTypeOf, parseCallPayload } from '../src/modules/calls/payload.js';
import CallLog from '../src/models/CallLog.js';
import { closeTestDb, connectTestDb, hasDb } from './helpers.js';

const { pullCalls } = await import('../src/modules/calls/calls.pull.js');

test('the call type comes from the alert name, the voice id or the city, and is left empty otherwise', () => {
  assert.equal(alertTypeOf({ alert_name: 'BATTERY DISCONNECT', order_id: '35' }), 'Battery disconnect');
  assert.equal(alertTypeOf({ order_id: '35', order_number: null }), 'Feedback call');
  assert.equal(alertTypeOf({ order_id: '33' }), 'Battery disconnect');
  assert.equal(alertTypeOf({ order_id: '984', order_number: 'ISLAMABAD' }), 'Geofence · Islamabad');
  assert.equal(alertTypeOf({ order_id: '921', order_number: 'NAWABSHAH EXIT' }), 'Geofence · Nawabshah Exit');
  assert.equal(alertTypeOf({ order_id: '77' }), '');
});

test('a feed item maps to a call with its time, status and type', () => {
  const mapped = parseCallPayload({ received_at_iso: '2026-12-23T11:28:55+05:00', call_id: '6992850', to: '923115904681', event: 'no_answer', duration: '0', order_id: '984', order_number: 'ISLAMABAD', amount: '1000' });
  assert.equal(mapped.status, 'no_answer');
  assert.equal(mapped.calledAt.toISOString(), '2026-12-23T06:28:55.000Z');
  assert.equal(mapped.alertType, 'Geofence · Islamabad');
});

const skip = hasDb ? false : 'set TEST_MONGO_URI to run database tests';
before(async () => { if (!skip) await connectTestDb(); });
after(async () => { if (!skip) await closeTestDb(); });

test('fetching stores new calls once and skips repeats', { skip }, async () => {
  await CallLog.deleteMany({});
  const items = [
    { received_at_iso: '2026-12-23T11:28:55+05:00', call_id: 'a1', to: '923115904681', event: 'answered', duration: '5', order_id: '35' },
    { received_at_iso: '2026-12-23T11:30:54+05:00', call_id: 'a2', to: '923403693587', event: 'busy', duration: '0', order_id: '984', order_number: 'ISLAMABAD' },
  ];
  const seen = [];
  const realFetch = global.fetch;
  global.fetch = async (url, options) => { seen.push({ url: String(url), token: options.headers['X-Feed-Token'] }); return { ok: true, json: async () => ({ items }) }; };
  try {
    assert.equal((await pullCalls()).stored, 2);
    assert.equal((await pullCalls()).stored, 0);
  } finally { global.fetch = realFetch; }
  assert.equal(seen[0].token, 'feed-token');
  assert.ok(!seen[0].url.includes('after='));
  assert.ok(seen[1].url.includes('after='));
  const types = (await CallLog.find({}).sort({ callId: 1 })).map((c) => c.alertType);
  assert.deepEqual(types, ['Feedback call', 'Geofence · Islamabad']);
});
