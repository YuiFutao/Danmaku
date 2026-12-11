/* Read a channel's chat without logging in (anonymous Twitch IRC over WebSocket).
   Messages are converted to the same shape as EventSub channel.chat.message events
   (with message.fragments), so the rest of the overlay does not care which source is used. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DanmakuIrc = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const URL = 'wss://irc-ws.chat.twitch.tv:443';
  // Twitch-wide cheermotes have fixed image URLs, so they work without a login. Channel-specific
  // ones are only listed by the (login-only) Get Cheermotes API, so they stay text.
  // Checked on 2026-11-30: each prefix below served images at tiers 100 and 10000 (BibleThump,
  // EleGiggle and PogChamp did not, so they are left out).
  const GLOBAL_CHEERMOTES = ['cheer', 'doodlecheer', 'cheerwhal', 'corgo', 'scoops', 'uni', 'showlove', 'party',
    'seemsgood', 'pride', 'kappa', 'frankerz', 'heyguys', 'dansgame', 'trihard', 'kreygasm', '4head', 'swiftrage',
    'notlikethis', 'failfish', 'vohiyo', 'pjsalt', 'mrdestructoid', 'bday', 'ripcheer', 'shamrock', 'bitboss',
    'streamlabs', 'muxy', 'holidaycheer', 'goal', 'anon', 'charity'];
  const CHEER_TIERS = [1, 100, 1000, 5000, 10000];
  const cheerUrl = (prefix, min) => 'https://d3aqoihi2n8ty8.cloudfront.net/actions/' + prefix + '/dark/animated/' + min + '/3.gif';
  const cheermotes = () => new Map(GLOBAL_CHEERMOTES.map(p => [p, CHEER_TIERS.map(min => ({ min, url: cheerUrl(p, min) }))]));
  // "Kappa100" -> ['kappa', 100] when the word is a known prefix followed by digits only.
  const splitCheer = token => {
    const m = /^([a-z0-9]*?[a-z])(\d+)$/i.exec(token);
    if (!m) return null;
    const prefix = m[1].toLowerCase();
    return GLOBAL_CHEERMOTES.includes(prefix) ? [prefix, Number(m[2])] : null;
  };

  const unescapeTag = v => v.replace(/\\(.)/g, (_, c) => ({ s: ' ', ':': ';', '\\': '\\', r: '\r', n: '\n' }[c] ?? c));

  /* ":nick!user@host" etc. -> { tags, prefix, command, params[], trailing } */
  function parseLine(line) {
    let rest = line, tags = {};
    if (rest.startsWith('@')) {
      const sp = rest.indexOf(' ');
      for (const kv of rest.slice(1, sp).split(';')) {
        const eq = kv.indexOf('=');
        if (eq < 0) tags[kv] = ''; else tags[kv.slice(0, eq)] = unescapeTag(kv.slice(eq + 1));
      }
      rest = rest.slice(sp + 1);
    }
    let prefix = '';
    if (rest.startsWith(':')) { const sp = rest.indexOf(' '); prefix = rest.slice(1, sp); rest = rest.slice(sp + 1); }
    let trailing = null;
    const t = rest.indexOf(' :');
    if (t >= 0) { trailing = rest.slice(t + 2); rest = rest.slice(0, t); }
    const parts = rest.split(' ').filter(Boolean);
    return { tags, prefix, command: parts[0] || '', params: parts.slice(1), trailing };
  }

  /* Build EventSub-style fragments. Emote positions in the "emotes" tag count Unicode code points. */
  function fragments(text, emotesTag, bits) {
    const chars = Array.from(text);
    const ranges = [];
    for (const group of (emotesTag || '').split('/').filter(Boolean)) {
      const [id, spots] = group.split(':');
      for (const spot of (spots || '').split(',')) {
        const [a, b] = spot.split('-').map(Number);
        if (Number.isInteger(a) && Number.isInteger(b) && b >= a) ranges.push({ id, a, b });
      }
    }
    ranges.sort((x, y) => x.a - y.a);
    const out = [];
    const pushText = s => {
      if (!s) return;
      if (bits > 0) {
        // Split "Cheer100" / "Kappa100" words into cheermote fragments.
        for (const token of s.split(/(\s+)/)) {
          const m = splitCheer(token);
          if (m) out.push({ type: 'cheermote', text: token, cheermote: { prefix: m[0], bits: m[1] } });
          else if (token) out.push({ type: 'text', text: token });
        }
      } else out.push({ type: 'text', text: s });
    };
    let pos = 0;
    for (const r of ranges) {
      if (r.a < pos) continue;
      pushText(chars.slice(pos, r.a).join(''));
      out.push({ type: 'emote', text: chars.slice(r.a, r.b + 1).join(''), emote: { id: r.id, format: ['default'] } }); // IRC does not say whether it is animated; "default" serves either
      pos = r.b + 1;
    }
    pushText(chars.slice(pos).join(''));
    return out;
  }

  /* PRIVMSG -> EventSub-like channel.chat.message event */
  function toChatEvent(msg) {
    let text = msg.trailing || '';
    const action = /^\u0001ACTION (.*)\u0001$/.exec(text);
    if (action) text = action[1];
    const t = msg.tags;
    const login = (msg.prefix.split('!')[0] || '').toLowerCase();
    return {
      message_id: t.id || '',
      broadcaster_user_id: t['room-id'] || '',
      source_broadcaster_user_id: t['source-room-id'] || null,
      chatter_user_id: t['user-id'] || '',
      chatter_user_login: login,
      chatter_user_name: t['display-name'] || login,
      color: t.color || '',
      message: { text, fragments: fragments(text, t.emotes, Number(t.bits || 0)) }
    };
  }

  /* { WebSocket, channel, onEvent(type, event), onRoom(roomId), onStatus(text, ok), setTimer, clearTimer } */
  function createIrcChat({ WebSocket, channel, onEvent, onRoom = () => {}, onStatus = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let ws = null, stopped = true, retry = 0, watchdog = null, joined = false;
    function arm() { clearTimer(watchdog); watchdog = setTimer(() => { onStatus('Twitchのチャットからの応答が途切れました。再接続します。', false); reconnect(); }, 6 * 60 * 1000); }
    function reconnect() { if (ws) { ws.onclose = null; try { ws.close(); } catch {} ws = null; } schedule(); }
    function schedule() { if (stopped) return; clearTimer(watchdog); const delay = Math.min(30000, 1000 * 2 ** retry++); setTimer(open, delay); }
    function handle(line) {
      const msg = parseLine(line);
      switch (msg.command) {
        case 'PING': ws.send('PONG :' + (msg.trailing || 'tmi.twitch.tv')); break;
        case 'RECONNECT': reconnect(); break;
        case 'ROOMSTATE': if (msg.tags['room-id']) { if (!joined) { joined = true; retry = 0; onStatus('', true); } onRoom(msg.tags['room-id']); } break;
        case 'PRIVMSG': onEvent('channel.chat.message', toChatEvent(msg)); break;
        case 'CLEARMSG': onEvent('channel.chat.message_delete', { message_id: msg.tags['target-msg-id'] }); break;
        case 'CLEARCHAT':
          if (msg.tags['target-user-id']) onEvent('channel.chat.clear_user_messages', { target_user_id: msg.tags['target-user-id'] });
          else onEvent('channel.chat.clear', {});
          break;
        case 'NOTICE': if (/msg_channel_suspended|msg_banned|invalid/i.test(msg.tags['msg-id'] || '')) onStatus('チャンネル「' + channel + '」のチャットを読めません（' + (msg.trailing || '') + '）', false); break;
      }
    }
    function open() {
      if (stopped) return;
      joined = false;
      const socket = ws = new WebSocket(URL);
      socket.onopen = () => {
        socket.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
        socket.send('PASS SCHMOOPIIE');
        socket.send('NICK justinfan' + (10000 + Math.floor(Math.random() * 80000)));
        socket.send('JOIN #' + channel);
        arm();
      };
      socket.onmessage = e => { arm(); for (const line of String(e.data).split('\r\n')) if (line) handle(line); };
      socket.onclose = () => { if (socket === ws) { ws = null; onStatus('Twitchのチャットとの接続が切れました。再接続します。', false); schedule(); } };
    }
    return {
      start() { if (!stopped) return; stopped = false; retry = 0; open(); },
      stop() { stopped = true; clearTimer(watchdog); if (ws) { ws.onclose = null; try { ws.close(); } catch {} ws = null; } }
    };
  }

  return Object.freeze({ createIrcChat, parseLine, fragments, toChatEvent, cheermotes });
});
