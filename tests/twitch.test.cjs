'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Twitch = require('../overlay/js/twitch.js');

function memoryStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m };
}
const reply = (status, data) => ({ status, json: async () => data });

test('login stores tokens under the Danmaku key with only user:read:chat', async () => {
  const storage = memoryStorage(); const calls = [];
  let polls = 0;
  const fetch = async (url, opts = {}) => {
    calls.push([url, opts.body]);
    if (url.endsWith('/oauth2/device')) return reply(200, { device_code: 'd', user_code: 'ABCD', verification_uri: 'v', expires_in: 1800, interval: 5 });
    if (url.endsWith('/oauth2/token')) return ++polls === 1 ? reply(400, { message: 'authorization_pending' }) : reply(200, { access_token: 'a', refresh_token: 'r', expires_in: 14400 });
    if (url.endsWith('/oauth2/validate')) return reply(200, { client_id: Twitch.CLIENT_ID, login: 'me', user_id: '42', scopes: ['user:read:chat'] });
    throw new Error(url);
  };
  const c = Twitch.createClient({ fetch, storage, sleep: async () => {} });
  const code = await c.startLogin();
  assert.equal(code.userCode, 'ABCD');
  assert.match(calls[0][1], /scopes=user%3Aread%3Achat$/);
  const auth = await c.finishLogin(code);
  assert.equal(auth.userId, '42');
  assert.ok(storage.m.has('danmaku.v1.twitch.auth'));
  assert.ok(!storage.m.has('streamer-queue.v1.twitch.auth'));
});

test('refresh: invalid refresh token logs out, network trouble keeps login', async () => {
  const storage = memoryStorage();
  storage.setItem(Twitch.AUTH_KEY, JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: 0, userId: '42' }));
  let status = 503;
  const c = Twitch.createClient({ fetch: async () => reply(status, { message: 'x' }), storage });
  await assert.rejects(c.refresh(), e => e.code === 'network');
  assert.ok(c.auth());
  status = 400;
  await assert.rejects(c.refresh(), e => e.status === 401);
  assert.equal(c.auth(), null);
});

test('refresh is single-flight and rotates the refresh token', async () => {
  const storage = memoryStorage();
  storage.setItem(Twitch.AUTH_KEY, JSON.stringify({ accessToken: 'a', refreshToken: 'r1', expiresAt: 0, userId: '42' }));
  let n = 0;
  const c = Twitch.createClient({ fetch: async () => { n++; return reply(200, { access_token: 'a2', refresh_token: 'r2', expires_in: 14400 }); }, storage });
  await Promise.all([c.refresh(), c.refresh()]);
  assert.equal(n, 1); assert.equal(c.auth().refreshToken, 'r2');
});

test('subscribe uses the streamer as both broadcaster and reader', async () => {
  const storage = memoryStorage();
  storage.setItem(Twitch.AUTH_KEY, JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600e3, userId: '42' }));
  let body;
  const c = Twitch.createClient({ fetch: async (url, opts) => { body = JSON.parse(opts.body); return reply(202, { data: [{}] }); }, storage });
  await c.subscribe('sess', Twitch.CHAT_EVENTS.message);
  assert.deepEqual(body.condition, { broadcaster_user_id: '42', user_id: '42' });
  assert.equal(body.transport.session_id, 'sess');
});

test('eventsub: welcome subscribes, notifications are deduplicated', async () => {
  const sockets = [];
  class FakeWS { constructor(url) { this.url = url; sockets.push(this); } close() {} }
  const got = []; let welcomed = null;
  const es = Twitch.createEventSub({ WebSocket: FakeWS, onWelcome: async id => { welcomed = id; }, onEvent: (type, e) => got.push([type, e.x]),
    setTimer: () => 0, clearTimer: () => {} });
  es.start();
  const send = (ws, m) => ws.onmessage({ data: JSON.stringify(m) });
  await send(sockets[0], { metadata: { message_type: 'session_welcome' }, payload: { session: { id: 's1', keepalive_timeout_seconds: 10 } } });
  assert.equal(welcomed, 's1');
  const note = { metadata: { message_type: 'notification', message_id: 'm1', subscription_type: 'channel.chat.message' }, payload: { event: { x: 1 } } };
  await send(sockets[0], note); await send(sockets[0], note);
  assert.deepEqual(got, [['channel.chat.message', 1]]);
  es.stop();
});

test('a device code from the OBS plugin becomes a login object', () => {
  const c = Twitch.createClient({ fetch: async () => reply(500, {}), storage: memoryStorage(), now: () => 1000 });
  const code = c.codeFromDevice({ device_code: 'd', user_code: 'ABCDEFGH', verification_uri: 'https://www.twitch.tv/activate?device-code=ABCDEFGH', expires_in: 1800, interval: 5 });
  assert.deepEqual(code, { deviceCode: 'd', userCode: 'ABCDEFGH', verificationUri: 'https://www.twitch.tv/activate?device-code=ABCDEFGH', expiresAt: 1000 + 1800000, interval: 5 });
  assert.equal(c.codeFromDevice(null), null);
  assert.equal(c.codeFromDevice({ message: 'error' }), null);
});

test('a login saved by another Twitch app is rejected without refreshing', async () => {
  const storage = memoryStorage(); const urls = [];
  storage.setItem(Twitch.AUTH_KEY, JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600000, userId: '42' }));
  const c = Twitch.createClient({ fetch: async url => { urls.push(url); return reply(200, { client_id: 'some-other-app', login: 'me', user_id: '42', scopes: ['user:read:chat'] }); }, storage });
  await assert.rejects(c.validate(), e => e.code === 'client');
  assert.ok(urls.every(u => u.endsWith('/oauth2/validate')));
});
