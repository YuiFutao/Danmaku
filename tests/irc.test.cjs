'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Irc = require('../overlay/js/irc.js');
const Message = require('../overlay/js/message.js');

const line = '@badge-info=;color=#FF7F50;display-name=しちょうしゃ;emotes=25:0-4,14-18/1902:6-10;id=abc-123;room-id=42;user-id=7 ' +
  ':viewer1!viewer1@viewer1.tmi.twitch.tv PRIVMSG #your_channel :Kappa Keepo 草 Kappa';

test('parseLine reads tags (with escapes), prefix, command and text', () => {
  const m = Irc.parseLine(String.raw`@a=x\sy\:z;b= :nick!u@h PRIVMSG #c :hello world`);
  assert.deepEqual(m.tags, { a: 'x y;z', b: '' });
  assert.equal(m.command, 'PRIVMSG'); assert.deepEqual(m.params, ['#c']); assert.equal(m.trailing, 'hello world');
});

test('PRIVMSG becomes an EventSub-like event; emote positions count code points (Japanese safe)', () => {
  const e = Irc.toChatEvent(Irc.parseLine(line));
  assert.equal(e.message_id, 'abc-123'); assert.equal(e.chatter_user_name, 'しちょうしゃ'); assert.equal(e.chatter_user_login, 'viewer1');
  assert.equal(e.broadcaster_user_id, '42'); assert.equal(e.color, '#FF7F50');
  assert.deepEqual(e.message.fragments.map(f => [f.type, f.text]), [
    ['emote', 'Kappa'], ['text', ' '], ['emote', 'Keepo'], ['text', ' 草 '], ['emote', 'Kappa']]);
  const parts = Message.toParts(e);
  assert.equal(parts[0].url, 'https://static-cdn.jtvnw.net/emoticons/v2/25/default/dark/3.0');
});

test('emoji before an emote does not shift positions', () => {
  const f = Irc.fragments('😀 Kappa', '25:2-6', 0);
  assert.deepEqual(f.map(x => [x.type, x.text]), [['text', '😀 '], ['emote', 'Kappa']]);
});

test('/me and standard cheers', () => {
  const e = Irc.toChatEvent(Irc.parseLine('@bits=100;id=1 :a!a@a PRIVMSG #c :\u0001ACTION Cheer100 nice\u0001'));
  assert.equal(e.message.text, 'Cheer100 nice');
  const parts = Message.toParts(e, { cheermotes: Irc.cheermotes() });
  assert.match(parts[0].url, /cheer\/dark\/animated\/100\/3\.gif$/); assert.equal(parts[1].text, '100 nice');
});

test('Twitch-wide cheermotes become images; unknown prefixes stay text', () => {
  const e = Irc.toChatEvent(Irc.parseLine('@bits=1300;id=2 :a!a@a PRIVMSG #c :Kappa100 4Head1000 someone100 Corgo99 hello'));
  const parts = Message.toParts(e, { cheermotes: Irc.cheermotes() });
  const urls = parts.filter(p => p.type === 'image').map(p => p.url);
  assert.equal(urls.length, 3);
  assert.match(urls[0], /\/kappa\/dark\/animated\/100\/3\.gif$/);
  assert.match(urls[1], /\/4head\/dark\/animated\/1000\/3\.gif$/);
  assert.match(urls[2], /\/corgo\/dark\/animated\/1\/3\.gif$/);
  assert.ok(parts.some(p => p.type === 'text' && p.text.includes('someone100')));
  // Without bits, the same words are plain text.
  const plain = Irc.fragments('Kappa100', '', 0);
  assert.deepEqual(plain.map(x => x.type), ['text']);
});

test('client: anonymous login, join, room id, moderation events, PING', () => {
  const sockets = [];
  class FakeWS { constructor(url) { this.url = url; this.sent = []; sockets.push(this); } send(x) { this.sent.push(x); } close() {} }
  const events = []; let room = null;
  const chat = Irc.createIrcChat({ WebSocket: FakeWS, channel: 'your_channel', onEvent: (t, e) => events.push([t, e]), onRoom: id => { room = id; },
    setTimer: () => 0, clearTimer: () => {} });
  chat.start();
  const ws = sockets[0];
  ws.onopen();
  assert.ok(ws.sent.includes('JOIN #your_channel')); assert.ok(ws.sent.some(x => /^NICK justinfan\d+$/.test(x)));
  const recv = s => ws.onmessage({ data: s });
  recv('@room-id=42 :tmi.twitch.tv ROOMSTATE #your_channel\r\nPING :tmi.twitch.tv\r\n');
  assert.equal(room, '42'); assert.ok(ws.sent.includes('PONG :tmi.twitch.tv'));
  recv(line + '\r\n@target-msg-id=abc-123 :tmi.twitch.tv CLEARMSG #your_channel :x\r\n@target-user-id=7 :tmi.twitch.tv CLEARCHAT #your_channel :viewer1\r\n:tmi.twitch.tv CLEARCHAT #your_channel\r\n');
  assert.deepEqual(events.map(([t]) => t), ['channel.chat.message', 'channel.chat.message_delete', 'channel.chat.clear_user_messages', 'channel.chat.clear']);
  assert.equal(events[1][1].message_id, 'abc-123'); assert.equal(events[2][1].target_user_id, '7');
  chat.stop();
});
