/* Turns a Twitch EventSub channel.chat.message event into display parts:
   { type: 'text', text } | { type: 'image', url, alt, zeroWidth }.
   Twitch's own emotes, cheermotes and GIFs come from the event fragments (exact positions from Twitch);
   BTTV / FFZ / 7TV emotes are matched word by word inside the plain-text fragments. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DanmakuMessage = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const twitchEmoteUrl = (id, formats) =>
    'https://static-cdn.jtvnw.net/emoticons/v2/' + encodeURIComponent(id) + '/' +
    ((formats || []).includes('animated') ? 'animated' : (formats || []).includes('default') ? 'default' : 'static') + '/dark/3.0';

  /* Should this chat event be shown at all? */
  function shouldShow(event, settings) {
    const rawLogin = String(event.chatter_user_login || '');
    const login = settings.service === 'youtube' ? rawLogin : rawLogin.toLowerCase();
    if (settings.ignore.includes(login)) return false;
    const text = String(event.message?.text || '').replace(/^\u0001ACTION /, '').trim();
    if (!settings.commands && text.startsWith('!')) return false;
    // In shared chat, show only messages from this channel's own chat.
    if (event.source_broadcaster_user_id && event.source_broadcaster_user_id !== event.broadcaster_user_id) return false;
    return text.length > 0 || (event.message?.fragments || []).some(f => f.type !== 'text');
  }

  /* emotes: Map name -> { url, zeroWidth } (third-party); cheermotes: Map prefix -> tiers [{ min, url }] sorted by min ascending */
  function toParts(event, { emotes = new Map(), cheermotes = new Map(), maxlen = Infinity } = {}) {
    const fragments = (event.message?.fragments || []).map(f => ({ ...f }));
    if (!fragments.length && event.message?.text) fragments.push({ type: 'text', text: event.message.text });
    // "/me" messages are wrapped in \u0001ACTION ... \u0001
    if (fragments.length) {
      const first = fragments[0], last = fragments[fragments.length - 1];
      if (first.type === 'text') first.text = first.text.replace(/^\u0001ACTION /, '');
      if (last.type === 'text') last.text = last.text.replace(/\u0001$/, '');
    }
    const parts = [];
    const pushText = text => {
      if (!text) return;
      const prev = parts[parts.length - 1];
      if (prev && prev.type === 'text') prev.text += text; else parts.push({ type: 'text', text });
    };
    const pushImage = (url, alt, zeroWidth = false) => {
      // An overlay emote stacks on the emote before it; the space typed between them is dropped.
      const last = parts[parts.length - 1];
      if (zeroWidth && last && last.type === 'text' && /^\s+$/.test(last.text) && parts[parts.length - 2]?.type === 'image') parts.pop();
      parts.push({ type: 'image', url, alt, zeroWidth: !!zeroWidth });
    };

    for (const f of fragments) {
      if (f.type === 'emote' && f.emote?.id) pushImage(twitchEmoteUrl(f.emote.id, f.emote.format), f.text);
      else if (f.type === 'cheermote' && f.cheermote) {
        const tiers = cheermotes.get(String(f.cheermote.prefix || '').toLowerCase());
        const tier = tiers && [...tiers].reverse().find(t => f.cheermote.bits >= t.min);
        if (tier) { pushImage(tier.url, f.text); pushText(String(f.cheermote.bits)); } else pushText(f.text);
      } else if (f.type === 'gif' && f.gif?.url) pushImage(f.gif.url, f.text || 'GIF');
      else if (f.type === 'text' && emotes.size) {
        // Split on whitespace but keep it, so spacing is preserved exactly.
        for (const token of f.text.split(/(\s+)/)) {
          const hit = token && emotes.get(token);
          if (hit) pushImage(hit.url, token, hit.zeroWidth); else pushText(token);
        }
      } else pushText(f.text || '');
    }
    return truncate(parts, maxlen);
  }

  /* Cut to roughly maxlen characters (an image counts as one). */
  function truncate(parts, maxlen) {
    let used = 0;
    const out = [];
    for (const p of parts) {
      if (used >= maxlen) { out.push({ type: 'text', text: '…' }); break; }
      if (p.type === 'text') {
        const chars = [...p.text];
        if (used + chars.length > maxlen) { out.push({ type: 'text', text: chars.slice(0, maxlen - used).join('') + '…' }); used = maxlen; break; }
        used += chars.length; out.push(p);
      } else { used += 1; out.push(p); }
    }
    return out;
  }

  /* Helix GET /bits/cheermotes data -> Map prefix -> tiers */
  function cheermoteMap(data) {
    const map = new Map();
    for (const c of data || []) {
      const tiers = (c.tiers || []).map(t => ({ min: t.min_bits, url: t.images?.dark?.animated?.['3'] || t.images?.dark?.static?.['3'] }))
        .filter(t => t.url).sort((a, b) => a.min - b.min);
      if (tiers.length) map.set(String(c.prefix).toLowerCase(), tiers);
    }
    return map;
  }

  return Object.freeze({ shouldShow, toParts, cheermoteMap, twitchEmoteUrl });
});
