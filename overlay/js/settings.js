/* Settings come from the URL query of the OBS browser source, e.g. index.html?speed=8&name=1.
   Unknown or invalid values fall back to the defaults so a typo never breaks the overlay. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DanmakuSettings = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_IGNORE = ['nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'wizebot', 'sery_bot'];

  const DEFAULTS = Object.freeze({
    service: 'twitch',
    youtubeurl: '',
    channel: null,     // Twitch channel to read without logging in (name or URL); empty = log in instead
    speed: 10,         // 1-100, larger is faster; 10 crosses the screen in BASE_SECONDS
    size: 48,          // font size in px
    emote: 1.3,        // emote height relative to the font size
    name: false,       // show "name: " before the message
    usercolor: false,  // colour the name with the chatter's Twitch colour
    color: '#ffffff',  // text colour
    outline: 3,        // outline width in px (0 = none)
    font: '"Yu Gothic UI", "Meiryo", "Noto Sans JP", sans-serif',
    weight: 700,
    opacity: 1,
    top: 0,            // margin from the top in px
    bottom: 0,         // margin from the bottom in px
    max: 80,           // max comments on screen at once; extra ones are dropped
    maxlen: 120,       // longer messages are cut off
    commands: false,   // show messages starting with "!"
    ignore: DEFAULT_IGNORE,
    thirdparty: false, // BTTV / FFZ / 7TV emotes (off by default: their terms restrict commercial use, 2026-12-02)
    status: true,      // show connection problems in the corner
    demo: false,       // flow sample messages without logging in
    logout: null       // forget the saved Twitch login once per distinct value
  });

  const KNOWN = new Set([...Object.keys(DEFAULTS), 'ignoreadd']);
  const BASE_SECONDS = 7; // speed 10 -> 7 s to cross the screen; speed 20 -> 3.5 s; speed 5 -> 14 s

  /* "your_channel", "@your_channel", "https://www.twitch.tv/your_channel", "twitch.tv/popout/your_channel/chat" -> "your_channel" */
  function parseChannel(raw) {
    let v = String(raw || '').trim();
    if (!v) return null;
    const m = /(?:^|\/\/|\.)twitch\.tv\/(?:popout\/|embed\/)?@?([A-Za-z0-9_]+)/i.exec(v);
    if (m) v = m[1]; else if (/twitch\.tv/i.test(v)) return undefined;
    v = v.replace(/^@/, '').replace(/\/.*$/, '').toLowerCase();
    return /^[a-z0-9_]{1,25}$/.test(v) ? v : undefined;
  }
  const secondsFor = speed => (BASE_SECONDS * 10) / speed;

  /* Read the query into a Map. Settings joined with "," instead of "&" (e.g. name=1,emote=2) are split too,
     but only where the part after the comma is "<known name>=", so lists such as ignore=a,b stay intact. */
  function entries(query) {
    const map = new Map();
    for (const [rawKey, rawValue] of query.entries()) {
      let key = rawKey.trim().toLowerCase();
      let value = [];
      for (const [i, segment] of rawValue.split(',').entries()) {
        const m = i > 0 && /^\s*([A-Za-z]+)=(.*)$/.exec(segment);
        if (m && KNOWN.has(m[1].toLowerCase())) {
          map.set(key, value.join(','));
          key = m[1].toLowerCase(); value = [m[2]];
        } else value.push(segment);
      }
      map.set(key, value.join(','));
    }
    return map;
  }

  /* query: a URLSearchParams-like object with entries(). Returns the settings and, in `warnings`,
     a Japanese message for every setting that could not be used as written. */
  function parse(query) {
    const map = entries(query);
    const warnings = [];
    for (const key of map.keys()) if (!KNOWN.has(key)) warnings.push('「' + key + '」という設定はありません');
    const get = k => (map.has(k) ? map.get(k) : null);
    const bad = (k, v, why) => warnings.push(k + '=' + v + ' は' + why);

    const num = (k, min, max) => {
      const v = get(k), fallback = DEFAULTS[k];
      if (v === null) return fallback;
      const n = Number(v);
      if (v.trim() === '' || !Number.isFinite(n)) { bad(k, v, '数字ではないため、初期値 ' + fallback + ' を使います'); return fallback; }
      if (n < min || n > max) { const c = Math.min(max, Math.max(min, n)); bad(k, v, '範囲（' + min + '〜' + max + '）の外なので、' + c + ' にしました'); return c; }
      return n;
    };
    const bool = k => {
      const v = get(k), fallback = DEFAULTS[k];
      if (v === null) return fallback;
      const t = v.trim().toLowerCase();
      if (['1', 'true', 'yes', 'on', ''].includes(t)) return true;
      if (['0', 'false', 'no', 'off'].includes(t)) return false;
      bad(k, v, '読めないため（1 か 0 を書きます）、初期値を使います'); return fallback;
    };
    const colour = k => {
      const v = get(k), fallback = DEFAULTS[k];
      if (v === null) return fallback;
      if (/^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v.trim())) return '#' + v.trim().replace(/^#/, '');
      bad(k, v, '色として読めないため（例: ffffff）、初期値を使います'); return fallback;
    };
    const list = v => String(v).split(',').map(x => {
      const value = x.trim().replace(/^@/, '');
      return get('service') === 'youtube' ? value : value.toLowerCase();
    }).filter(Boolean);

    const ignoreRaw = get('ignore');
    const addRaw = get('ignoreadd');
    let ignore = ignoreRaw === null ? DEFAULTS.ignore.slice() : list(ignoreRaw);
    if (addRaw) ignore = ignore.concat(list(addRaw));
    const font = get('font');
    return Object.freeze({
      service: (() => { const v = get('service'); if (v === null || v === 'twitch') return 'twitch'; if (v === 'youtube') return v; bad('service', v, '未対応のため、Twitchを使います'); return 'twitch'; })(),
      youtubeurl: (get('youtubeurl') || '').trim(),
      channel: (() => {
        const raw = get('channel');
        if (raw === null) return null;
        const c = parseChannel(raw);
        if (c === undefined) { bad('channel', raw, 'チャンネル名として読めないため、使いません（例: your_channel または https://www.twitch.tv/your_channel）'); return null; }
        return c;
      })(),
      speed: num('speed', 1, 100),
      size: num('size', 12, 200),
      emote: num('emote', 0.5, 4),
      name: bool('name'),
      usercolor: bool('usercolor'),
      color: colour('color'),
      outline: num('outline', 0, 20),
      font: font && font.trim() ? font.trim() : DEFAULTS.font,
      weight: num('weight', 100, 900),
      opacity: num('opacity', 0, 1),
      top: num('top', 0, 4000),
      bottom: num('bottom', 0, 4000),
      max: Math.round(num('max', 1, 500)),
      maxlen: Math.round(num('maxlen', 1, 500)),
      commands: bool('commands'),
      ignore: Object.freeze([...new Set(ignore)]),
      thirdparty: bool('thirdparty'),
      status: bool('status'),
      demo: bool('demo'),
      logout: (() => { const v = get('logout'); return v === null || ['', '0', 'false', 'no', 'off'].includes(v.trim().toLowerCase()) ? null : v.trim(); })(),
      warnings: Object.freeze(warnings)
    });
  }

  return Object.freeze({ parse, parseChannel, secondsFor, DEFAULTS, DEFAULT_IGNORE });
});
