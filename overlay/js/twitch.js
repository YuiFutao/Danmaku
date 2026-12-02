/* Twitch connection: device-code login, token refresh/validation, Helix calls, EventSub WebSocket.
   Based on streamer-queue-by-futao/src/twitch.js. No secrets: public client (Client ID only).
   Dependencies are injected so tests can fake them. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.DanmakuTwitch = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Twitch app "Danmaku by futao" (public client, registered 2026-12-01 under devtooldev).
  const CLIENT_ID = 'f85o0189qmvgo3qavmmxuk411uscmh';
  const SCOPES = ['user:read:chat'];
  // OBS local files all share the origin http://absolute, so the key must differ from Streamer Queue's.
  const AUTH_KEY = 'danmaku.v1.twitch.auth';
  const CHAT_EVENTS = Object.freeze({
    message: 'channel.chat.message',
    deleted: 'channel.chat.message_delete',
    clearUser: 'channel.chat.clear_user_messages',
    clear: 'channel.chat.clear'
  });

  class TwitchError extends Error {
    constructor(message, status, code) { super(message); this.status = status; this.code = code; }
  }

  const form = values => Object.entries(values).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  /* deps: { fetch, storage, now(), sleep(ms), idBase, apiBase, clientId } */
  function createClient(deps) {
    const fetchFn = deps.fetch, storage = deps.storage, now = deps.now || (() => Date.now()), wait = deps.sleep || sleep;
    const idBase = deps.idBase || 'https://id.twitch.tv', apiBase = deps.apiBase || 'https://api.twitch.tv/helix';
    const clientId = deps.clientId || CLIENT_ID;

    const readAuth = () => { try { return JSON.parse(storage.getItem(AUTH_KEY) || 'null'); } catch { return null; } };
    const writeAuth = auth => { if (auth) storage.setItem(AUTH_KEY, JSON.stringify(auth)); else storage.removeItem(AUTH_KEY); };

    async function postForm(path, values) {
      const response = await fetchFn(idBase + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(values) });
      let data = null; try { data = await response.json(); } catch { data = null; }
      return { status: response.status, data };
    }

    /* Step 1: ask Twitch for a code the streamer types at verification_uri. */
    async function startLogin() {
      const { status, data } = await postForm('/oauth2/device', { client_id: clientId, scopes: SCOPES.join(' ') });
      if (status !== 200 || !data?.device_code) throw new TwitchError('Twitchのログインを開始できませんでした。', status);
      return codeFromDevice(data);
    }

    /* The /oauth2/device response -> the login object used by finishLogin. The OBS plugin also asks for
       a code (so it can open the browser with it) and hands the same response to the page. */
    function codeFromDevice(data) {
      if (!data?.device_code || !data?.user_code) return null;
      return { deviceCode: data.device_code, userCode: data.user_code, verificationUri: data.verification_uri,
        expiresAt: now() + (Number(data.expires_in) || 1800) * 1000, interval: Math.max(1, Number(data.interval) || 5) };
    }

    /* Step 2: poll until the streamer approves, then store tokens. Returns the stored auth. */
    async function finishLogin(login, { shouldStop = () => false } = {}) {
      let interval = login.interval;
      while (now() < login.expiresAt) {
        if (shouldStop()) throw new TwitchError('ログインを中止しました。');
        await wait(interval * 1000);
        const { status, data } = await postForm('/oauth2/token', { client_id: clientId, scopes: SCOPES.join(' '), device_code: login.deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
        if (status === 200 && data?.access_token) {
          const auth = { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: now() + data.expires_in * 1000 };
          const who = await validateToken(auth.accessToken);
          const stored = { ...auth, userId: who.user_id, login: who.login, scopes: who.scopes };
          writeAuth(stored); return stored;
        }
        const reason = data?.message || '';
        if (reason === 'authorization_pending') continue;
        if (reason === 'slow_down') { interval += 5; continue; }
        throw new TwitchError(reason === 'access_denied' ? 'Twitchでログインが拒否されました。' : 'Twitchのログインに失敗しました。（' + (reason || status) + '）', status);
      }
      throw new TwitchError('ログインの有効期限が切れました。', 0, 'expired');
    }

    async function validateToken(token) {
      const response = await fetchFn(idBase + '/oauth2/validate', { headers: { Authorization: 'OAuth ' + token } });
      if (response.status !== 200) throw new TwitchError('Twitchのログイン情報が無効です。', response.status);
      const data = await response.json();
      if (data.client_id !== clientId) throw new TwitchError('別のアプリのログイン情報です。', 403, 'client');
      const missing = SCOPES.filter(s => !(data.scopes || []).includes(s));
      if (missing.length) throw new TwitchError('Twitchの権限が足りません：' + missing.join(', '), 403, 'scope');
      return data;
    }

    let refreshing = null;
    async function refresh() {
      if (refreshing) return refreshing; // refresh tokens are single-use: never refresh twice in parallel
      refreshing = (async () => {
        const auth = readAuth();
        if (!auth?.refreshToken) throw new TwitchError('Twitchにログインしてください。', 401);
        const { status, data } = await postForm('/oauth2/token', { client_id: clientId, grant_type: 'refresh_token', refresh_token: auth.refreshToken });
        if (status === 400 || status === 401) { writeAuth(null); throw new TwitchError('Twitchのログインが切れました。もう一度ログインしてください。', 401); }
        if (status !== 200 || !data?.access_token) throw new TwitchError('Twitchのログイン情報を更新できませんでした（' + status + '）。', status, 'network');
        const next = { ...auth, accessToken: data.access_token, refreshToken: data.refresh_token || auth.refreshToken, expiresAt: now() + data.expires_in * 1000 };
        writeAuth(next); return next;
      })();
      try { return await refreshing; } finally { refreshing = null; }
    }

    async function token() {
      const auth = readAuth();
      if (!auth) throw new TwitchError('Twitchにログインしてください。', 401);
      if (auth.expiresAt - now() < 60000) return (await refresh()).accessToken;
      return auth.accessToken;
    }

    async function helix(method, path, { query = {}, body } = {}) {
      const qs = Object.entries(query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
      const url = apiBase + path + (qs ? '?' + qs : '');
      for (let attempt = 0; attempt < 2; attempt++) {
        const headers = { Authorization: 'Bearer ' + await token(), 'Client-Id': clientId };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const response = await fetchFn(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
        if (response.status === 401 && attempt === 0) { await refresh(); continue; }
        if (response.status === 204) return null;
        let data = null; try { data = await response.json(); } catch { data = null; }
        if (response.status >= 400) throw new TwitchError('Twitchの処理に失敗しました（' + response.status + '）。' + (data?.message ? '（' + data.message + '）' : ''), response.status);
        return data;
      }
    }

    const me = () => { const auth = readAuth(); if (!auth) throw new TwitchError('Twitchにログインしてください。', 401); return auth; };

    return {
      startLogin, codeFromDevice, finishLogin, refresh, helix,
      auth: readAuth,
      logout() { writeAuth(null); },
      /* Twitch requires validating at start-up and hourly. A 401 triggers one refresh. */
      async validate() {
        const auth = me();
        try { return await validateToken(auth.accessToken); }
        catch (e) { if (e.status === 401) { await refresh(); return validateToken(me().accessToken); } throw e; }
      },
      async cheermotes() { return (await helix('GET', '/bits/cheermotes', { query: { broadcaster_id: me().userId } })).data; },
      /* Read the streamer's own chat as the streamer. */
      async subscribe(sessionId, type) {
        const id = me().userId;
        return helix('POST', '/eventsub/subscriptions', { body: { type, version: '1',
          condition: { broadcaster_user_id: id, user_id: id }, transport: { method: 'websocket', session_id: sessionId } } });
      }
    };
  }

  /* EventSub WebSocket session. onWelcome(sessionId) runs for every new session (subscribe there);
     a server-requested reconnect keeps subscriptions and does not call it. onEvent(type, event) gets each
     notification once (deduplicated by message id). Unexpected drops reconnect with backoff. */
  function createEventSub({ WebSocket, url = 'wss://eventsub.wss.twitch.tv/ws', onWelcome, onEvent, onStatus = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let socket = null, stopped = true, keepalive = null, keepaliveSeconds = 10, retry = 0;
    const seen = new Set(), seenOrder = [];
    const remember = id => { if (seen.has(id)) return false; seen.add(id); seenOrder.push(id); if (seenOrder.length > 1000) seen.delete(seenOrder.shift()); return true; };
    const deliver = message => {
      if (!remember(message.metadata.message_id)) return;
      onEvent(message.metadata.subscription_type, message.payload.event);
    };
    const quietClose = ws => { if (!ws) return; ws.onclose = null; ws.onmessage = null; try { ws.close(); } catch {} };
    function arm() { clearTimer(keepalive); keepalive = setTimer(() => { onStatus('Twitchからの応答が途切れました。再接続します。', false); quietClose(socket); socket = null; schedule(); }, (keepaliveSeconds + 10) * 1000); }
    function schedule() { if (stopped) return; clearTimer(keepalive); const delay = Math.min(30000, 1000 * 2 ** retry++); setTimer(() => open(url), delay); }
    function open(target, previous = null) {
      if (stopped) return;
      const ws = new WebSocket(target);
      if (!previous) socket = ws;
      ws.onmessage = async event => {
        let message; try { message = JSON.parse(event.data); } catch { return; }
        const type = message.metadata?.message_type;
        if (type === 'session_welcome') {
          keepaliveSeconds = message.payload.session.keepalive_timeout_seconds || 10;
          if (previous) { quietClose(previous); previous = null; socket = ws; arm(); onStatus('', true); return; }
          if (ws !== socket) return;
          arm();
          try { await onWelcome(message.payload.session.id); retry = 0; onStatus('', true); }
          catch (err) { onStatus(err.message, false); quietClose(ws); if (socket === ws) socket = null; schedule(); }
        } else if (ws !== socket) {
          // Old socket during a reconnect may still deliver notifications; accept those, ignore the rest.
          if (type === 'notification') deliver(message);
        } else if (type === 'session_keepalive') arm();
        else if (type === 'notification') { arm(); deliver(message); } else if (type === 'session_reconnect') open(message.payload.session.reconnect_url, ws);
        else if (type === 'revocation') onStatus('Twitchの通知登録が取り消されました（' + (message.payload.subscription?.status || '不明') + '）。', false);
      };
      ws.onclose = () => { if (ws === socket) { socket = null; onStatus('Twitchとの接続が切れました。再接続します。', false); schedule(); } };
    }
    return {
      start() { if (!stopped) return; stopped = false; retry = 0; open(url); },
      stop() { stopped = true; clearTimer(keepalive); quietClose(socket); socket = null; },
      get running() { return !stopped; }
    };
  }

  return Object.freeze({ createClient, createEventSub, CLIENT_ID, SCOPES, AUTH_KEY, CHAT_EVENTS, TwitchError });
});
