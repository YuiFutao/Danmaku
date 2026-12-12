'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Y = require('../overlay/js/youtube.js');
const Settings = require('../overlay/js/settings.js');
const Message = require('../overlay/js/message.js');
const memory = () => { const m = new Map(); return { getItem: k => m.get(k), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const reply = (status, data) => ({ status, json: async () => data });
function setup(fetch, extra = {}) {
  const storage = memory();
  storage.setItem(Y.AUTH_KEY, JSON.stringify({ clientId: 'test-client', accessToken: 'access', refreshToken: 'refresh', expiresAt: 4000000 }));
  return { storage, client: Y.createClient({ fetch, storage, clientId: 'test-client', clientSecret: 'test-only-fixture', now: () => 1000, ...extra }) };
}
const item = (type, extra = {}) => ({ id: 'message-1', authorDetails: { displayName: '視聴者', channelId: 'UCexample' }, snippet: { type, ...extra } });
test('old URLs default to Twitch; service selection keeps saved Twitch settings', () => {
  const old = Settings.parse(new URLSearchParams('channel=example&speed=25&logout=123'));
  assert.equal(old.service, 'twitch'); assert.equal(old.channel, 'example'); assert.equal(old.speed, 25);
  const next = Settings.parse(new URLSearchParams('service=youtube&channel=example&youtubeurl=https%3A%2F%2Fyoutu.be%2Fabcdefghijk'));
  assert.equal(next.service, 'youtube'); assert.equal(next.channel, 'example'); assert.equal(next.warnings.length, 0);
});
test('YouTube ignore IDs preserve case; Twitch login filtering stays case insensitive', () => {
  const settings = Settings.parse(new URLSearchParams('service=youtube&ignore=UCExample'));
  const event = Y.messageEvent(item('textMessageEvent', { textMessageDetails: { messageText: 'hello' } }));
  event.chatter_user_login = 'UCExample'; assert.equal(Message.shouldShow(event, settings), false);
  event.chatter_user_login = 'UCexample'; assert.equal(Message.shouldShow(event, settings), true);
  const twitch = Settings.parse(new URLSearchParams('ignore=Example'));
  event.chatter_user_login = 'EXAMPLE'; assert.equal(Message.shouldShow(event, twitch), false);
});
test('YouTube URL parsing accepts watch/live/short links, rejects other hosts and malformed IDs', () => {
  for (const url of ['abcdefghijk', 'https://www.youtube.com/watch?v=abcdefghijk&t=2', 'https://youtube.com/live/abcdefghijk', 'https://youtu.be/abcdefghijk?si=test']) assert.equal(Y.videoId(url), 'abcdefghijk');
  for (const url of ['https://youtube.com.evil.test/watch?v=abcdefghijk', 'https://example.test/abcdefghijk', 'bad']) assert.equal(Y.videoId(url), undefined);
  assert.equal(Y.videoId(''), null);
});
test('paid messages use API currency text; membership uses the agreed wording and plain text', () => {
  assert.equal(Y.messageEvent(item('superChatEvent', { superChatDetails: { amountDisplayString: '￥1,000', userComment: '<b>応援</b>' } })).message.text, '￥1,000 <b>応援</b>');
  assert.equal(Y.messageEvent(item('superChatEvent', { superChatDetails: { amountDisplayString: '$2.00' } })).message.text, '$2.00');
  assert.equal(Y.messageEvent(item('newSponsorEvent')).message.text, '視聴者さんがメンバーになりました');
  assert.equal(Y.messageEvent(item('pollEvent')), null);
});
test('device login requests only readonly, slows polling and leaves Twitch credentials untouched', async () => {
  const calls = [], waits = [];
  let polls = 0;
  const { storage, client } = setup(async (url, opts) => {
    calls.push([url, new URLSearchParams(opts.body)]);
    if (url.endsWith('/device/code')) return reply(200, { device_code: 'device', user_code: 'ABCD-EFGH', interval: 5, expires_in: 1800 });
    polls++;
    return polls === 1 ? reply(400, { error: 'slow_down' }) : polls === 2 ? reply(400, { error: 'authorization_pending' }) : reply(200, { access_token: 'next', refresh_token: 'next-refresh', expires_in: 3600, scope: Y.SCOPE });
  }, { sleep: async ms => waits.push(ms) });
  storage.setItem('danmaku.v1.twitch.auth', 'keep');
  const code = await client.startLogin();
  assert.equal(code.verificationUri, 'https://www.google.com/device');
  await client.finishLogin(code);
  assert.equal(calls[0][1].get('scope'), Y.SCOPE);
  assert.equal(calls[1][1].get('client_secret'), 'test-only-fixture');
  assert.deepEqual(waits, [5000, 10000, 10000]);
  assert.equal(client.auth().accessToken, 'next');
  client.logout(); assert.equal(storage.getItem('danmaku.v1.twitch.auth'), 'keep');
});
test('cancellation during a poll never replaces saved login', async () => {
  let stop = false;
  const { client } = setup(async () => { stop = true; return reply(200, { access_token: 'unexpected', expires_in: 3600 }); }, { sleep: async () => {} });
  await assert.rejects(client.finishLogin({ interval: 5, expiresAt: 99999 }, { shouldStop: () => stop }), e => e.code === 'cancelled');
  assert.equal(client.auth().accessToken, 'access');
});
test('refresh coalesces, keeps login on network failure, expires only invalid grants', async () => {
  let count = 0, response = reply(503, {});
  const { client } = setup(async () => { count++; return response; });
  await assert.rejects(Promise.all([client.refresh(), client.refresh()]));
  assert.equal(count, 1); assert.ok(client.auth());
  response = reply(200, { access_token: 'renewed', expires_in: 3600 });
  await client.refresh(); assert.equal(client.auth().refreshToken, 'refresh');
  response = reply(400, { error: 'invalid_grant' });
  await assert.rejects(client.refresh(), e => e.status === 401); assert.equal(client.auth(), null);
});
test('unconfigured builds do not start Google login', async () => {
  const { client } = setup(() => { throw new Error('must not fetch'); }, { clientSecret: '' });
  await assert.rejects(client.startLogin(), e => e.code === 'config');
});
test('broadcast discovery uses one filter, no search API, and URL override uses videos', async () => {
  const urls = [];
  const { client } = setup(async (url, opts) => {
    urls.push(new URL(url)); assert.equal(opts.headers.Authorization, 'Bearer access');
    return reply(200, url.includes('/videos?') ? { items: [{ liveStreamingDetails: { activeLiveChatId: 'explicit' } }] } : { items: [{ snippet: { liveChatId: 'automatic' } }] });
  });
  assert.equal(await client.findChat(''), 'automatic');
  assert.equal(urls[0].searchParams.get('broadcastStatus'), 'active'); assert.equal(urls[0].searchParams.has('mine'), false);
  assert.equal(await client.findChat('https://youtu.be/abcdefghijk'), 'explicit');
  await assert.rejects(client.findChat('invalid'), e => e.code === 'url'); assert.equal(urls.length, 2);
});
test('several live broadcasts across pages require explicit URL instead of silently choosing one', async () => {
  let calls = 0;
  const { client } = setup(async () => reply(200, ++calls === 1 ? { nextPageToken: 'p2', items: [{ snippet: { liveChatId: 'one' } }] } : { items: [{ snippet: { liveChatId: 'two' } }] }));
  await assert.rejects(client.findChat(''), e => e.code === 'ambiguous'); assert.equal(calls, 2);
});
test('stream decodes UTF-8 byte boundaries, nested objects, escaped quotes and several response batches', async () => {
  const batches = [{ items: [item('textMessageEvent', { textMessageDetails: { messageText: '猫😀 { " \\ }' } })], nextPageToken: 'resume' }, { items: [] }];
  let request;
  const bytes = new TextEncoder().encode(JSON.stringify(batches));
  const { client } = setup(async (url, opts) => {
    request = [new URL(url), opts];
    return { status: 200, body: new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(Uint8Array.of(b)); c.close(); } }) };
  });
  const got = [];
  await client.stream('chat', 'previous', b => got.push(b));
  assert.deepEqual(got, batches);
  assert.equal(request[0].pathname, '/youtube/v3/liveChat/messages/stream');
  assert.equal(request[0].searchParams.get('pageToken'), 'previous');
  assert.equal(request[0].searchParams.has('access_token'), false);
  assert.equal(request[0].searchParams.get('hl'), 'ja');
});
test('partial JSON is rejected and quota failures have a stable stop reason', async () => {
  const d = Y.createDecoder(() => {}); d.push('[{"items":'); assert.throws(() => d.finish());
  const { client } = setup(async () => reply(403, { error: { errors: [{ reason: 'quotaExceeded' }] } }));
  await assert.rejects(client.findChat(''), e => e.code === 'quota');
});
const flush = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
test('chat resumes with latest token, deduplicates reconnects and cancels on stop', async () => {
  const events = [], scheduled = [], calls = [];
  let signal;
  const client = { findChat: async () => 'chat', async stream(id, token, onBatch, s) {
    signal = s; calls.push(token);
    onBatch({ nextPageToken: 'next', items: [item('textMessageEvent', { textMessageDetails: { messageText: 'hello' } })] });
  } };
  const chat = Y.createChat({ client, onEvent: (t, e) => events.push(e), setTimer: fn => { scheduled.push(fn); return 1; }, clearTimer() {} });
  chat.start(); await flush(); assert.equal(events.length, 1);
  scheduled.shift()(); await flush(); assert.equal(events.length, 1); assert.deepEqual(calls, ['', 'next']);
  chat.stop(); assert.equal(signal.aborted, true);
});
test('waiting for a broadcast retries slowly; quota exhaustion stops automatic reconnect', async () => {
  const delays = [];
  const chat = Y.createChat({ client: { findChat: async () => null }, onEvent() {}, setTimer: (fn, ms) => delays.push(ms), clearTimer() {} });
  chat.start(); await flush(); assert.deepEqual(delays, [60000]); chat.stop();
  const stopped = Y.createChat({ client: { findChat: async () => { throw new Y.YouTubeError('quota', 403, 'quota'); } }, onEvent() {}, setTimer: () => assert.fail('must not retry') });
  stopped.start(); await flush(); stopped.stop();
});
test('tombstones remove an already displayed message even when the ID is in the deduplication cache', async () => {
  const events = [];
  const client = { findChat: async () => 'chat', async stream(id, token, onBatch) {
    onBatch({ items: [item('textMessageEvent', { textMessageDetails: { messageText: 'hello' } })] });
    onBatch({ items: [item('tombstone')] });
  } };
  const chat = Y.createChat({ client, onEvent: (type, event) => events.push([type, event.message_id]), setTimer: () => 0, clearTimer() {} });
  chat.start(); await flush(); chat.stop();
  assert.deepEqual(events, [['channel.chat.message', 'message-1'], ['channel.chat.message_delete', 'message-1']]);
});
