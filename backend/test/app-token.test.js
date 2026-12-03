import assert from 'node:assert/strict';
import test from 'node:test';

// The Android apps send the session as a Bearer token; browsers keep using the cookie.
test('the session token is read from a Bearer header when there is no cookie', async () => {
  const { parseCookies } = await import('../src/middleware/cookie.js');
  const read = (headers) => { const req = { headers }; parseCookies(req, {}, () => {}); return req.sessionToken; };
  assert.equal(read({ authorization: 'Bearer abc123' }), 'abc123');
  assert.equal(read({ cookie: 'session=fromcookie' }), 'fromcookie');
  assert.equal(read({ cookie: 'session=fromcookie', authorization: 'Bearer other' }), 'fromcookie');
  assert.equal(read({}), null);
});
