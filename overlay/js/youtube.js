(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DanmakuYouTube = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
  const AUTH_KEY = 'danmaku.v1.youtube.auth';
  const DEVICE_URL = 'https://www.google.com/device';
  class YouTubeError extends Error {
    constructor(message, status = 0, code = '') { super(message); this.status = status; this.code = code; }
  }
  function videoId(raw) {
    const text = String(raw || '').trim();
    if (!text) return null;
    if (/^[\w-]{11}$/.test(text)) return text;
    try {
      const u = new URL(text);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
      let id;
      if (u.hostname === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
      else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(u.hostname)) {
        id = u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(?:live|embed)\/([\w-]+)/.exec(u.pathname)?.[1];
      }
      return /^[\w-]{11}$/.test(id || '') ? id : undefined;
    } catch { return undefined; }
  }
  function messageEvent(item) {
    const s = item.snippet || {}, a = item.authorDetails || {};
    const name = a.displayName || '';
    let text;
    if (s.type === 'textMessageEvent') text = s.textMessageDetails?.messageText || s.displayMessage;
    else if (s.type === 'superChatEvent') text = [s.superChatDetails?.amountDisplayString, s.superChatDetails?.userComment].filter(Boolean).join(' ');
    else if (s.type === 'superStickerEvent') text = [s.superStickerDetails?.amountDisplayString, s.superStickerDetails?.superStickerMetadata?.altText].filter(Boolean).join(' ');
    else if (s.type === 'newSponsorEvent') text = name + 'さんがメンバーになりました';
    else if (s.type === 'memberMilestoneChatEvent') text = s.memberMilestoneChatDetails?.userComment || s.displayMessage;
    if (!text) return null;
    return { message_id: item.id, chatter_user_id: a.channelId || s.authorChannelId || '',
      chatter_user_login: a.channelId || s.authorChannelId || '', chatter_user_name: name,
      message: { text, fragments: [{ type: 'text', text }] } };
  }

  /* Decode complete objects as they arrive, including Google's streamed JSON array.
     Strings and nested arrays/objects may cross any UTF-8 network chunk boundary. */
  function createDecoder(onValue) {
    let pending = '', depth = 0, quoted = false, escape = false;
    return {
      push(text) {
        for (const ch of text) {
          if (!depth) {
            if (/[\s,\[\]]/.test(ch)) continue;
            if (ch !== '{') throw new YouTubeError('YouTubeの受信形式を読み取れません。', 0, 'format');
            depth = 1; pending = ch; continue;
          }
          pending += ch;
          if (pending.length > 8 * 1024 * 1024) throw new YouTubeError('YouTubeの応答が大きすぎます。', 0, 'format');
          if (quoted) {
            if (escape) escape = false;
            else if (ch === '\\') escape = true;
            else if (ch === '"') quoted = false;
          } else if (ch === '"') quoted = true;
          else if (ch === '{' || ch === '[') depth++;
          else if (ch === '}' || ch === ']') {
            if (--depth === 0) { const value = JSON.parse(pending); pending = ''; onValue(value); }
          }
        }
      },
      finish() { if (depth) throw new YouTubeError('YouTubeからの受信が途中で切れました。', 0, 'network'); }
    };
  }
  function createClient({ fetch: fetchFn, storage, clientId, clientSecret, now = Date.now,
    sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
    function auth() { try { const a = JSON.parse(storage.getItem(AUTH_KEY)); return a?.clientId === clientId && a.accessToken ? a : null; } catch { return null; } }
    function save(a) { if (a) storage.setItem(AUTH_KEY, JSON.stringify(a)); else storage.removeItem(AUTH_KEY); }
    function configured() { if (!clientId || !clientSecret) throw new YouTubeError('このビルドにはYouTubeの認証設定がありません。YouTube対応の配布版を使ってください。', 0, 'config'); }
    async function post(path, values) {
      configured();
      const r = await fetchFn('https://oauth2.googleapis.com/' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(values).toString()
      });
      return { status: r.status, data: await r.json() };
    }
    function tokens(d, old = {}) {
      if (d.scope && !d.scope.split(' ').includes(SCOPE)) throw new YouTubeError('YouTubeの読み取り権限がありません。', 401, 'scope');
      return { ...old, clientId, accessToken: d.access_token, refreshToken: d.refresh_token || old.refreshToken, expiresAt: now() + Number(d.expires_in) * 1000 };
    }
    async function startLogin() {
      const { status, data: d } = await post('device/code', { client_id: clientId, scope: SCOPE });
      if (status !== 200 || !d.device_code || !d.user_code) throw new YouTubeError('Googleのログインコードを取得できません。', status);
      return { deviceCode: d.device_code, userCode: d.user_code, verificationUri: DEVICE_URL,
        expiresAt: now() + Number(d.expires_in) * 1000, interval: Math.max(5, Number(d.interval) || 5) };
    }
    async function finishLogin(code, { shouldStop = () => false } = {}) {
      let interval = code.interval;
      while (now() < code.expiresAt) {
        await sleep(interval * 1000);
        if (shouldStop()) throw new YouTubeError('ログインを中止しました。', 0, 'cancelled');
        if (now() >= code.expiresAt) break;
        const { status, data: d } = await post('token', { client_id: clientId, client_secret: clientSecret,
          device_code: code.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
        if (shouldStop()) throw new YouTubeError('ログインを中止しました。', 0, 'cancelled');
        if (status === 200 && d.access_token) { const a = tokens(d); save(a); return a; }
        if (d.error === 'authorization_pending') continue;
        if (d.error === 'slow_down') { interval += 5; continue; }
        throw new YouTubeError(d.error === 'access_denied' ? 'Googleでログインが拒否されました。' : 'Googleのログインを完了できません。', status, d.error === 'expired_token' ? 'expired' : 'login');
      }
      throw new YouTubeError('ログインコードの期限が切れました。', 0, 'expired');
    }
    let refreshing = null;
    async function refresh() {
      if (refreshing) return refreshing;
      refreshing = (async () => {
        const a = auth();
        if (!a?.refreshToken) throw new YouTubeError('YouTubeにログインしてください。', 401);
        const { status, data: d } = await post('token', { client_id: clientId, client_secret: clientSecret,
          refresh_token: a.refreshToken, grant_type: 'refresh_token' });
        if (d.error === 'invalid_grant') { save(null); throw new YouTubeError('YouTubeのログインが切れました。もう一度ログインしてください。', 401); }
        if (status !== 200 || !d.access_token) throw new YouTubeError('Googleのログイン情報を更新できません。', status, 'network');
        const next = tokens(d, a); save(next); return next;
      })();
      try { return await refreshing; } finally { refreshing = null; }
    }
    async function token() {
      const a = auth();
      if (!a) throw new YouTubeError('YouTubeにログインしてください。', 401);
      return a.expiresAt - now() < 60000 ? (await refresh()).accessToken : a.accessToken;
    }
    function apiError(status, data) {
      const reason = data?.error?.errors?.[0]?.reason || data?.error?.status || '';
      if (['quotaExceeded', 'dailyLimitExceeded', 'RESOURCE_EXHAUSTED'].includes(reason)) return new YouTubeError('YouTubeの共有利用量の上限に達しました。時間をおいて再読み込みしてください。', status, 'quota');
      if (['liveChatEnded', 'liveChatDisabled', 'liveChatNotFound'].includes(reason)) return new YouTubeError('この配信のチャットは終了、無効、または見つかりません。', status, 'ended');
      return new YouTubeError('YouTubeに接続できません（' + status + '）。', status, reason);
    }
    async function request(path, query, signal) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await fetchFn('https://youtube.googleapis.com/youtube/v3/' + path + '?' + new URLSearchParams(query), {
          headers: { Authorization: 'Bearer ' + await token() }, signal, cache: 'no-store'
        });
        if (r.status === 401 && attempt === 0) { await refresh(); continue; }
        if (r.status >= 400) { let data; try { data = await r.json(); } catch {} throw apiError(r.status, data); }
        return r;
      }
    }
    async function findChat(url, signal) {
      const id = videoId(url);
      if (id === undefined) throw new YouTubeError('YouTubeの配信URLを確認してください。', 0, 'url');
      if (id) {
        const data = await (await request('videos', { part: 'liveStreamingDetails', id }, signal)).json();
        return data.items?.[0]?.liveStreamingDetails?.activeLiveChatId || null;
      }
      let pageToken = '', found = null;
      do {
        // broadcastStatus and mine are mutually exclusive. active is scoped to the authenticated channel.
        const q = { part: 'snippet,status', broadcastStatus: 'active', maxResults: '50', broadcastType: 'all' };
        if (pageToken) q.pageToken = pageToken;
        const data = await (await request('liveBroadcasts', q, signal)).json();
        const chats = (data.items || []).filter(b => b.snippet?.liveChatId);
        if (chats.length > 1 || (found && chats.length)) throw new YouTubeError('配信中の枠が複数あります。プロパティに配信URLを入れてください。', 0, 'ambiguous');
        if (chats.length) found = chats[0].snippet.liveChatId;
        pageToken = data.nextPageToken || '';
      } while (pageToken);
      return found;
    }
    async function stream(chatId, pageToken, onBatch, signal) {
      const q = { liveChatId: chatId, part: 'id,snippet,authorDetails', hl: 'ja', maxResults: '200' };
      if (pageToken) q.pageToken = pageToken;
      const connection = new AbortController();
      const cancel = () => connection.abort();
      if (signal?.aborted) cancel();
      signal?.addEventListener('abort', cancel, { once: true });
      let idle, reader;
      const arm = () => { clearTimeout(idle); idle = setTimeout(cancel, 45000); };
      try {
        arm();
        const r = await request('liveChat/messages/stream', q, connection.signal);
        if (!r.body?.getReader) throw new YouTubeError('このOBSではYouTubeの接続方式を利用できません。', 0, 'format');
        reader = r.body.getReader();
        const decoder = new TextDecoder();
        const parser = createDecoder(batch => { if (batch.error) throw apiError(batch.error.code || 500, batch); onBatch(batch); });
        while (true) { const { done, value } = await reader.read(); if (done) break; arm(); parser.push(decoder.decode(value, { stream: true })); }
        parser.push(decoder.decode()); parser.finish();
      } finally {
        clearTimeout(idle); signal?.removeEventListener('abort', cancel);
        connection.abort();
        if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      }
    }
    return { auth, startLogin, finishLogin, refresh, findChat, stream, logout: () => save(null) };
  }
  function createChat({ client, url = '', onEvent, onStatus = () => {}, onAuthRequired = () => {},
    setTimer = setTimeout, clearTimer = clearTimeout }) {
    let stopped = true, controller, timer, chatId = null, pageToken = '', failures = 0;
    const seen = new Set();
    const schedule = ms => { if (!stopped) timer = setTimer(run, ms); };
    async function run() {
      if (stopped) return;
      controller = new AbortController();
      let received = false, ended = false;
      try {
        if (!chatId) chatId = await client.findChat(url, controller.signal);
        if (stopped) return;
        if (!chatId) { onStatus('YouTubeの配信開始を待っています。', false); schedule(60000); return; }
        await client.stream(chatId, pageToken, batch => {
          if (stopped) return;
          received = true; failures = 0;
          if (batch.nextPageToken) pageToken = batch.nextPageToken;
          onStatus('', true);
          for (const item of batch.items || []) {
            if (item.id && item.snippet?.type === 'tombstone') { onEvent('channel.chat.message_delete', { message_id: item.id }); continue; }
            if (!item.id || seen.has(item.id)) continue;
            seen.add(item.id); if (seen.size > 2000) seen.delete(seen.values().next().value);
            const s = item.snippet || {};
            if (s.type === 'messageDeletedEvent') onEvent('channel.chat.message_delete', { message_id: s.messageDeletedDetails?.deletedMessageId });
            else if (s.type === 'userBannedEvent') onEvent('channel.chat.clear_user_messages', { target_user_id: s.userBannedDetails?.bannedUserDetails?.channelId });
            else { const e = messageEvent(item); if (e) onEvent('channel.chat.message', e); }
          }
          if (batch.offlineAt) { ended = true; controller.abort(); }
        }, controller.signal);
        if (ended) { chatId = null; pageToken = ''; onStatus('YouTubeの配信が終了しました。次の配信を待っています。', false); schedule(60000); }
        else schedule(received ? 1000 : Math.min(60000, 2000 * 2 ** Math.min(failures++, 5)));
      } catch (err) {
        if (stopped) return;
        if (ended || err.code === 'ended') { chatId = null; pageToken = ''; schedule(60000); return; }
        onStatus(err.message || 'YouTubeとの接続が切れました。再接続します。', false);
        if (err.status === 401 || err.code === 'scope') { stopped = true; onAuthRequired(); return; }
        if (['quota', 'config', 'url', 'ambiguous', 'format'].includes(err.code) || (err.status === 403 && !['rateLimitExceeded', 'userRateLimitExceeded'].includes(err.code))) { stopped = true; return; }
        schedule(Math.min(60000, 2000 * 2 ** Math.min(failures++, 5)));
      }
    }
    return { start() { if (!stopped) return; stopped = false; run(); }, stop() { stopped = true; clearTimer(timer); controller?.abort(); } };
  }
  return Object.freeze({ SCOPE, AUTH_KEY, DEVICE_URL, YouTubeError, videoId, messageEvent, createDecoder, createClient, createChat });
});
