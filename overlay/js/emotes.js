/* Third-party emotes (BTTV, FFZ, 7TV) via their public, no-login APIs.
   Returns Map name -> { url, zeroWidth, source }. Channel emotes override global ones.
   Each service is loaded independently: one being down never blocks the others. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DanmakuEmotes = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // BTTV marks these as overlay ("zero-width") emotes by convention; the API has no flag for it.
  const BTTV_ZERO_WIDTH = new Set(['SoSnowy', 'IceCold', 'SantaHat', 'TopHat', 'ReinDeer', 'CandyCane', 'cvMask', 'cvHazmat']);
  const SEVENTV_ZERO_WIDTH = 1; // active emote flag bit

  const https = u => (u && u.startsWith('//') ? 'https:' + u : u);

  function fromBttv(list) {
    return (list || []).filter(e => e && e.id && e.code && !e.modifier)
      .map(e => [e.code, { url: 'https://cdn.betterttv.net/emote/' + e.id + '/3x', zeroWidth: BTTV_ZERO_WIDTH.has(e.code), source: 'bttv' }]);
  }

  function fromFfzSets(sets) {
    const out = [];
    for (const set of Object.values(sets || {})) {
      for (const e of set?.emoticons || []) {
        if (!e || !e.name || e.modifier) continue;
        const pick = u => u && (u['4'] || u['2'] || u['1']);
        const url = https(pick(e.animated) || pick(e.urls));
        if (url) out.push([e.name, { url, zeroWidth: false, source: 'ffz' }]);
      }
    }
    return out;
  }

  function from7tv(emotes) {
    const out = [];
    for (const e of emotes || []) {
      const host = e?.data?.host;
      if (!e?.name || !host?.url) continue;
      const files = (host.files || []).map(f => f.name);
      const file = ['4x.webp', '3x.webp', '2x.webp', '1x.webp'].find(n => files.includes(n)) || files[files.length - 1];
      if (!file) continue;
      out.push([e.name, { url: https(host.url) + '/' + file, zeroWidth: ((e.flags || 0) & SEVENTV_ZERO_WIDTH) !== 0, source: '7tv' }]);
    }
    return out;
  }

  /* fetchJson(url) -> parsed JSON, throws on HTTP error. userId: Twitch broadcaster id (omit for global emotes only). */
  async function load(fetchJson, userId) {
    const jobs = [
      ['BTTV', () => fetchJson('https://api.betterttv.net/3/cached/emotes/global').then(fromBttv)],
      ['FFZ', () => fetchJson('https://api.frankerfacez.com/v1/set/global').then(d => fromFfzSets(Object.fromEntries((d.default_sets || []).map(id => [id, d.sets?.[id]]))))],
      ['7TV', () => fetchJson('https://7tv.io/v3/emote-sets/global').then(d => from7tv(d.emotes))]
    ];
    if (userId) jobs.push(
      ['BTTV', () => fetchJson('https://api.betterttv.net/3/cached/users/twitch/' + userId).then(d => fromBttv([...(d.channelEmotes || []), ...(d.sharedEmotes || [])]))],
      ['FFZ', () => fetchJson('https://api.frankerfacez.com/v1/room/id/' + userId).then(d => fromFfzSets(d.sets))],
      ['7TV', () => fetchJson('https://7tv.io/v3/users/twitch/' + userId).then(d => from7tv(d.emote_set?.emotes))]
    );
    const results = await Promise.allSettled(jobs.map(([, job]) => job()));
    const map = new Map();
    const failed = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') for (const [name, emote] of r.value) map.set(name, emote);
      // A channel without an account on that service answers 404; that is not a failure.
      else if (!(i >= 3 && r.reason && r.reason.status === 404)) failed.push(jobs[i][0]);
    });
    return { map, failed: [...new Set(failed)] };
  }

  return Object.freeze({ load, fromBttv, fromFfzSets, from7tv });
});
