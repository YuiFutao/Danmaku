'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Settings = require('../overlay/js/settings.js');
const Message = require('../overlay/js/message.js');
const Emotes = require('../overlay/js/emotes.js');
const Lanes = require('../overlay/js/lanes.js');

const q = s => new URLSearchParams(s);

test('settings: defaults and invalid values fall back', () => {
  const s = Settings.parse(q(''));
  assert.equal(s.speed, 10); assert.equal(s.name, false); assert.ok(s.ignore.includes('nightbot'));
  const t = Settings.parse(q('speed=abc&size=9999&name=1&color=ff0000&ignore=Foo,@Bar&ignoreadd=baz&opacity=-1'));
  assert.equal(t.speed, 10); assert.equal(t.size, 200); assert.equal(t.name, true); assert.equal(t.color, '#ff0000');
  assert.deepEqual([...t.ignore], ['foo', 'bar', 'baz']); assert.equal(t.opacity, 0);
  assert.equal(Settings.parse(q('color=red')).color, '#ffffff');
  // The plugin always sends ignore=; an empty list hides nobody.
  assert.deepEqual([...Settings.parse(q('ignore=')).ignore], []);
  assert.deepEqual([...Settings.parse(q('ignore=nightbot,%20foo')).ignore], ['nightbot', 'foo']);
  assert.equal(Settings.parse(q('demo')).demo, true);
  assert.equal(Settings.parse(q('')).logout, null);
  assert.equal(Settings.parse(q('logout=0')).logout, null);
  assert.equal(Settings.parse(q('logout=1')).logout, '1');
  assert.equal(Settings.parse(q('logout=12345')).logout, '12345');
});

test('settings: comma-joined settings are split, lists stay intact, problems are reported', () => {
  const s = Settings.parse(q('name=1,emote=2'));
  assert.equal(s.name, true); assert.equal(s.emote, 2); assert.deepEqual([...s.warnings], []);
  const t = Settings.parse(q('ignoreadd=foo,bar,speed=9&font=A, B'));
  assert.deepEqual(t.ignore.slice(-2), ['foo', 'bar']); assert.equal(t.speed, 9); assert.equal(t.font, 'A, B');
  const u = Settings.parse(q('nmae=1&speed=fast&size=999&name=maybe'));
  assert.equal(u.warnings.length, 4);
  assert.match(u.warnings.join(), /nmae/); assert.match(u.warnings.join(), /speed=fast/); assert.match(u.warnings.join(), /200/);
  assert.deepEqual([...Settings.parse(q('')).warnings], []);
});

const settings = Settings.parse(q(''));
const ev = (fragments, extra = {}) => ({ chatter_user_login: 'viewer', broadcaster_user_id: '1', message: { text: fragments.map(f => f.text).join(''), fragments }, ...extra });
const T = text => ({ type: 'text', text });

test('shouldShow: bots, commands, shared chat', () => {
  assert.equal(Message.shouldShow(ev([T('hi')]), settings), true);
  assert.equal(Message.shouldShow(ev([T('hi')], { chatter_user_login: 'Nightbot' }), settings), false);
  assert.equal(Message.shouldShow(ev([T('!so x')]), settings), false);
  assert.equal(Message.shouldShow(ev([T('!so x')]), Settings.parse(q('commands=1'))), true);
  assert.equal(Message.shouldShow(ev([T('hi')], { source_broadcaster_user_id: '2' }), settings), false);
  assert.equal(Message.shouldShow(ev([T('hi')], { source_broadcaster_user_id: '1' }), settings), true);
  assert.equal(Message.shouldShow(ev([T('   ')]), settings), false);
});

test('toParts: Twitch emotes become images (animated when available)', () => {
  const parts = Message.toParts(ev([T('a '), { type: 'emote', text: 'Kappa', emote: { id: '25', format: ['static'] } }, T(' '),
    { type: 'emote', text: 'Anim', emote: { id: 'emotesv2_x', format: ['static', 'animated'] } }]));
  assert.deepEqual(parts.map(p => p.type), ['text', 'image', 'text', 'image']);
  assert.equal(parts[1].url, 'https://static-cdn.jtvnw.net/emoticons/v2/25/static/dark/3.0');
  assert.equal(parts[3].url, 'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_x/animated/dark/3.0');
  assert.equal(parts[1].alt, 'Kappa');
});

test('toParts: third-party emotes match whole words only and keep spacing', () => {
  const emotes = new Map([['EZ', { url: 'u-ez', zeroWidth: false }], ['RainTime', { url: 'u-rain', zeroWidth: true }]]);
  const parts = Message.toParts(ev([T('EZ  EZclap RainTime')]), { emotes });
  assert.deepEqual(parts, [
    { type: 'image', url: 'u-ez', alt: 'EZ', zeroWidth: false },
    { type: 'text', text: '  EZclap ' },
    { type: 'image', url: 'u-rain', alt: 'RainTime', zeroWidth: true }]);
});

test('toParts: overlay emote right after an emote drops the space between them', () => {
  const emotes = new Map([['RainTime', { url: 'u-rain', zeroWidth: true }]]);
  const parts = Message.toParts(ev([{ type: 'emote', text: 'Kappa', emote: { id: '25' } }, T(' RainTime')]), { emotes });
  assert.deepEqual(parts.map(p => p.type), ['image', 'image']);
  assert.equal(parts[1].zeroWidth, true);
});

test('toParts: /me, cheermotes, gif, truncation', () => {
  assert.deepEqual(Message.toParts(ev([T('\u0001ACTION waves\u0001')])), [{ type: 'text', text: 'waves' }]);
  const cheer = Message.cheermoteMap([{ prefix: 'Cheer', tiers: [
    { min_bits: 1, images: { dark: { animated: { 3: 'c1' } } } }, { min_bits: 100, images: { dark: { animated: { 3: 'c100' } } } }] }]);
  const parts = Message.toParts(ev([{ type: 'cheermote', text: 'Cheer150', cheermote: { prefix: 'cheer', bits: 150, tier: 100 } }]), { cheermotes: cheer });
  assert.equal(parts[0].url, 'c100'); assert.equal(parts[1].text, '150');
  assert.equal(Message.toParts(ev([{ type: 'cheermote', text: 'Unknown5', cheermote: { prefix: 'unknown', bits: 5 } }]))[0].text, 'Unknown5');
  assert.equal(Message.toParts(ev([{ type: 'gif', text: '', gif: { id: 'g', url: 'https://g' } }]))[0].url, 'https://g');
  assert.deepEqual(Message.toParts(ev([T('あいうえおかきくけこ')]), { maxlen: 5 }), [{ type: 'text', text: 'あいうえお…' }]);
});

test('emotes: parsers for BTTV, FFZ, 7TV', () => {
  const b = Emotes.fromBttv([{ id: 'x', code: 'SourPls' }, { id: 'm', code: 'w!', modifier: true }, { id: 'h', code: 'TopHat' }]);
  assert.deepEqual(b.map(([n]) => n), ['SourPls', 'TopHat']);
  assert.equal(b[0][1].url, 'https://cdn.betterttv.net/emote/x/3x'); assert.equal(b[1][1].zeroWidth, true);
  const f = Emotes.fromFfzSets({ 3: { emoticons: [{ name: 'LilZ', urls: { 1: '//cdn/1', 4: '//cdn/4' } }, { name: 'ffzW', modifier: true, urls: { 1: 'x' } }] } });
  assert.deepEqual(f, [['LilZ', { url: 'https://cdn/4', zeroWidth: false, source: 'ffz' }]]);
  const s = Emotes.from7tv([{ name: 'EZ', flags: 0, data: { host: { url: '//cdn.7tv.app/emote/1', files: [{ name: '1x.webp' }, { name: '4x.webp' }] } } },
    { name: 'RainTime', flags: 1, data: { host: { url: '//cdn.7tv.app/emote/2', files: [{ name: '2x.webp' }] } } }]);
  assert.equal(s[0][1].url, 'https://cdn.7tv.app/emote/1/4x.webp'); assert.equal(s[1][1].zeroWidth, true);
});

test('emotes: channel overrides global; channel 404 is not a failure', async () => {
  const data = {
    'https://api.betterttv.net/3/cached/emotes/global': [{ id: 'g', code: 'Same' }],
    'https://api.frankerfacez.com/v1/set/global': { default_sets: [3], sets: { 3: { emoticons: [] } } },
    'https://7tv.io/v3/emote-sets/global': { emotes: [] },
    'https://api.betterttv.net/3/cached/users/twitch/42': { channelEmotes: [{ id: 'c', code: 'Same' }], sharedEmotes: [] }
  };
  const fetchJson = async url => { if (url in data) return data[url]; const e = new Error('404'); e.status = 404; throw e; };
  const r = await Emotes.load(fetchJson, '42');
  assert.equal(r.map.get('Same').url, 'https://cdn.betterttv.net/emote/c/3x');
  assert.deepEqual(r.failed, []);
  const down = await Emotes.load(async () => { throw new Error('offline'); }, '42');
  assert.deepEqual(down.failed, ['BTTV', 'FFZ', '7TV']);
});

test('lanes: free lane first, then next lane, no catch-up', () => {
  const base = { screen: 1000, duration: 5000, count: 3, gap: 0 };
  const lanes = Lanes.createLanes();
  assert.equal(lanes.place({ ...base, now: 0, width: 200 }), 0);
  assert.equal(lanes.place({ ...base, now: 10, width: 200 }), 1); // lane 0's comment has not fully entered yet
  // Speed is 1200 px / 5000 ms, so 200 px fully enters after ~834 ms; a same-length comment then fits.
  assert.equal(lanes.place({ ...base, now: 900, width: 200 }), 0);
  // A much longer (faster) comment must not catch up with a short one.
  const l2 = Lanes.createLanes();
  l2.place({ ...base, now: 0, width: 100 });
  assert.equal(l2.place({ ...base, now: 1000, width: 3000 }), 1);
  // All lanes busy: the lane that frees soonest is used.
  const l3 = Lanes.createLanes();
  for (let i = 0; i < 3; i++) l3.place({ ...base, now: i, width: 500 });
  assert.equal(l3.place({ ...base, now: 3, width: 500 }), 0);
});

test('settings: speed 1-100 where larger is faster; channel from a name or a URL', () => {
  assert.equal(Settings.secondsFor(10), 7); assert.equal(Settings.secondsFor(20), 3.5); assert.equal(Settings.secondsFor(5), 14);
  assert.ok(Settings.secondsFor(100) < Settings.secondsFor(1));
  assert.equal(Settings.parse(q('speed=150')).speed, 100);
  for (const [input, want] of [['your_channel', 'your_channel'], ['@Your_Channel', 'your_channel'], ['https://www.twitch.tv/your_channel', 'your_channel'],
    ['twitch.tv/your_channel/videos', 'your_channel'], ['https://m.twitch.tv/your_channel', 'your_channel'], ['https://www.twitch.tv/popout/your_channel/chat?popout=', 'your_channel']])
    assert.equal(Settings.parse(q('channel=' + encodeURIComponent(input))).channel, want, input);
  const bad = Settings.parse(q('channel=' + encodeURIComponent('しちょうしゃ')));
  assert.equal(bad.channel, null); assert.match(bad.warnings.join(), /channel/);
  assert.equal(Settings.parse(q('')).channel, null);
});
