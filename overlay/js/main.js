'use strict';
/* OBS browser source: flows Twitch chat across the screen, with emotes shown as images. */
(() => {
  const settings = DanmakuSettings.parse(new URLSearchParams(location.search));
  const stage = document.getElementById('stage');
  const loginBox = document.getElementById('login');
  const statusBox = document.getElementById('status');
  const lanes = DanmakuLanes.createLanes();
  const live = new Map(); // message_id -> element
  let emotes = new Map(), cheermotes = new Map();

  /* ---------- appearance ---------- */
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--size', settings.size + 'px');
  rootStyle.setProperty('--emote', settings.size * settings.emote + 'px');
  rootStyle.setProperty('--color', settings.color);
  rootStyle.setProperty('--outline', settings.outline + 'px');
  rootStyle.setProperty('--font', settings.font);
  rootStyle.setProperty('--weight', String(settings.weight));
  rootStyle.setProperty('--opacity', String(settings.opacity));
  rootStyle.setProperty('--shadow', outlineShadow(settings.outline));
  function outlineShadow(width) {
    if (!width) return 'none';
    const steps = 16, out = [];
    for (let i = 0; i < steps; i++) {
      const a = (2 * Math.PI * i) / steps;
      out.push((Math.cos(a) * width).toFixed(2) + 'px ' + (Math.sin(a) * width).toFixed(2) + 'px 0 #000');
    }
    out.push('0 0 ' + width * 1.5 + 'px rgba(0,0,0,.6)');
    return out.join(', ');
  }
  const laneHeight = Math.ceil(Math.max(settings.size * 1.3, settings.size * settings.emote * 1.08));

  // OBS keeps the browser zoom per host, and all local files share the host http://absolute, so zooming
  // another local page (e.g. a dock) also zooms this source. OBS renders browser sources at device scale 1,
  // so devicePixelRatio is that zoom; cancel it with CSS zoom. Outside OBS, leave it alone.
  function cancelBrowserZoom() {
    const ratio = window.obsstudio ? window.devicePixelRatio : 1;
    const value = ratio > 0 && Math.abs(ratio - 1) > 0.001 ? String(1 / ratio) : '';
    if (document.documentElement.style.zoom !== value) document.documentElement.style.zoom = value;
  }
  window.addEventListener('resize', cancelBrowserZoom);
  setInterval(cancelBrowserZoom, 2000);
  cancelBrowserZoom();

  /* ---------- status ---------- */
  let statusTimer = null;
  function status(text, ok) {
    clearTimeout(statusTimer);
    if (!settings.status || ok || !text) { statusBox.hidden = true; return; }
    statusBox.textContent = text;
    statusBox.hidden = false;
  }
  function notice(text, ms = 8000) {
    if (!settings.status) return;
    clearTimeout(statusTimer);
    statusBox.textContent = text; statusBox.hidden = false;
    statusTimer = setTimeout(() => { statusBox.hidden = true; }, ms);
  }

  /* ---------- flowing comments ---------- */
  function buildComment(parts, event) {
    const el = document.createElement('div');
    el.className = 'comment';
    if (settings.name && event.chatter_user_name) {
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = event.chatter_user_name + ': ';
      if (settings.usercolor && event.color) name.style.color = event.color;
      el.appendChild(name);
    }
    const images = [];
    for (const p of parts) {
      if (p.type === 'text') { el.appendChild(document.createTextNode(p.text)); continue; }
      const img = document.createElement('img');
      img.className = 'emote';
      img.alt = p.alt || '';
      img.decoding = 'async';
      img.src = p.url;
      images.push(img);
      const prev = el.lastChild;
      if (p.zeroWidth && prev && prev.nodeType === 1 && (prev.classList.contains('emote') || prev.classList.contains('stack'))) {
        // Overlay emote: stack it on top of the previous emote instead of placing it after.
        let stack = prev;
        if (!prev.classList.contains('stack')) {
          stack = document.createElement('span');
          stack.className = 'stack';
          el.replaceChild(stack, prev);
          stack.appendChild(prev);
        }
        img.classList.add('zero-width');
        stack.appendChild(img);
      } else el.appendChild(img);
    }
    return { el, images };
  }

  // Wait until emote images have a size (so the width is right), but never longer than 1.5 s.
  function whenLoaded(images) {
    const each = images.map(img => new Promise(resolve => {
      if (img.complete && img.naturalWidth) return resolve();
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', () => { img.replaceWith(document.createTextNode(img.alt)); resolve(); }, { once: true });
    }));
    return Promise.race([Promise.all(each), new Promise(r => setTimeout(r, 1500))]);
  }

  async function flow(parts, event) {
    if (live.size >= settings.max) return;
    const { el, images } = buildComment(parts, event);
    const id = event.message_id || 'local-' + Math.random().toString(36).slice(2);
    el.dataset.user = event.chatter_user_id || '';
    el.style.visibility = 'hidden';
    el.style.transform = 'translateX(' + window.innerWidth + 'px)';
    stage.appendChild(el);
    live.set(id, el);
    await whenLoaded(images);
    if (!el.isConnected) { live.delete(id); return; } // deleted by a moderator while loading

    const screen = window.innerWidth;
    const width = el.offsetWidth;
    const usable = window.innerHeight - settings.top - settings.bottom;
    const count = Math.max(1, Math.floor(usable / laneHeight));
    const duration = DanmakuSettings.secondsFor(settings.speed) * 1000;
    const lane = lanes.place({ now: performance.now(), width, screen, duration, count });
    el.style.top = (settings.top + lane * laneHeight + (laneHeight - el.offsetHeight) / 2) + 'px';
    el.style.visibility = '';
    const animation = el.animate(
      [{ transform: 'translateX(' + screen + 'px)' }, { transform: 'translateX(' + (-width) + 'px)' }],
      { duration, easing: 'linear', fill: 'forwards' });
    animation.onfinish = () => { el.remove(); live.delete(id); };
  }

  function removeWhere(test) {
    for (const [id, el] of live) if (test(id, el)) { el.remove(); live.delete(id); }
  }

  function onChat(event) {
    if (!DanmakuMessage.shouldShow(event, settings)) return;
    const parts = DanmakuMessage.toParts(event, { emotes: settings.service === 'twitch' && settings.thirdparty ? emotes : new Map(), cheermotes, maxlen: settings.maxlen });
    if (parts.length) { welcomeBox.hidden = true; flow(parts, event); }
  }

  function onEvent(type, event) {
    const E = DanmakuTwitch.CHAT_EVENTS;
    if (type === E.message) onChat(event);
    else if (type === E.deleted) removeWhere(id => id === event.message_id);
    else if (type === E.clearUser) removeWhere((id, el) => el.dataset.user === event.target_user_id);
    else if (type === E.clear) removeWhere(() => true);
  }

  /* ---------- demo (no login) ---------- */
  function startDemo() {
    const t = text => ({ type: 'text', text });
    const e = (text, id, animated) => ({ type: 'emote', text, emote: { id, format: animated ? ['static', 'animated'] : ['static'] } });
    const samples = [
      [t('こんばんは！')],
      [t('草 '), e('LUL', '425618')],
      [e('Kappa', '25'), t(' '), e('Kappa', '25'), t(' '), e('Kappa', '25')],
      [t('wwwwwwwwwwwwwwwwwwww')],
      [t('スタンプがそのまま流れる '), e('Kappa', '25'), t(' すごい')],
      [t('BTTVのスタンプ SourPls と 7TVのスタンプ EZ')],
      [e('Kappa', '25'), t(' RainTime 重ねるスタンプ')],
      [t('長いコメントは速く流れます。ニコニコ動画のように、段を分けて重ならないようにしています。')],
      [t('!command は流れません')]
    ];
    let n = 0;
    const tick = () => {
      const fragments = samples[n++ % samples.length];
      onChat({ message_id: 'demo-' + n, chatter_user_id: 'demo', chatter_user_login: 'demo_user', chatter_user_name: 'デモ視聴者' + (n % 5),
        color: ['#ff7f50', '#1e90ff', '#9acd32', '#ff69b4', '#daa520'][n % 5],
        message: { text: fragments.map(f => f.text).join(''), fragments } });
      setTimeout(tick, 300 + Math.random() * 900);
    };
    if (settings.thirdparty) {
      DanmakuEmotes.load(fetchJson, null).then(r => { emotes = r.map; if (r.failed.length) notice('読み込めなかったスタンプ: ' + r.failed.join(', ')); });
    }
    tick();
  }

  /* ---------- Twitch ---------- */
  async function fetchJson(url) {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) { const err = new Error('HTTP ' + response.status); err.status = response.status; throw err; }
    return response.json();
  }

  const twitch = DanmakuTwitch.createClient({ fetch: (...args) => window.fetch(...args), storage: window.localStorage });
  let eventsub = null;

  async function refreshExtras() {
    const auth = twitch.auth();
    if (!auth) return;
    twitch.cheermotes().then(data => { cheermotes = DanmakuMessage.cheermoteMap(data); }).catch(() => {});
    if (settings.thirdparty) {
      try {
        const r = await DanmakuEmotes.load(fetchJson, auth.userId);
        emotes = r.map;
        if (r.failed.length) notice('読み込めなかったスタンプ: ' + r.failed.join(', '));
      } catch { /* keep the previous set */ }
    }
  }

  function connect() {
    loginBox.hidden = true;
    refreshExtras();
    startMaintenance();
    eventsub = DanmakuTwitch.createEventSub({
      WebSocket: window.WebSocket,
      onEvent,
      onStatus: status,
      async onWelcome(sessionId) {
        try {
          await twitch.subscribe(sessionId, DanmakuTwitch.CHAT_EVENTS.message);
        } catch (err) {
          if (err.status === 401 || !twitch.auth()) { eventsub.stop(); login(); }
          throw err;
        }
        // Moderation events only remove comments; the overlay still works if they fail.
        const E = DanmakuTwitch.CHAT_EVENTS;
        await Promise.allSettled([E.deleted, E.clearUser, E.clear].map(type => twitch.subscribe(sessionId, type)));
      }
    });
    eventsub.start();
  }

  let loginRun = 0;
  async function login(firstCode = null) {
    const run = ++loginRun;
    if (eventsub) { eventsub.stop(); eventsub = null; }
    while (run === loginRun) {
      let code = firstCode;
      firstCode = null;
      if (!code) try { code = await twitch.startLogin(); }
      catch (err) { showLogin(null, err.message + ' 30秒後にもう一度試します。'); await new Promise(r => setTimeout(r, 30000)); continue; }
      showLogin(code);
      try {
        const auth = await twitch.finishLogin(code, { shouldStop: () => run !== loginRun });
        if (run === loginRun) { connect(); welcome(auth.login); }
        return;
      } catch (err) {
        if (run !== loginRun) return; // a newer login (e.g. the plugin button pressed again) owns the screen now
        if (err.code === 'expired') continue; // show a fresh code
        showLogin(null, err.message + ' 10秒後にもう一度QRコードを表示します。');
        await new Promise(r => setTimeout(r, 10000));
      }
    }
  }

  // Twitch sends the phone to its settings page after approval; on Android the Twitch app may open it
  // and stay black. Say clearly that the login is done so the streamer is not left wondering.
  // Stays until the first comment flows, so the streamer can test with a comment of their own.
  const welcomeBox = document.getElementById('welcome');
  function welcome(login) {
    welcomeBox.querySelector('.login').textContent = login || '';
    welcomeBox.hidden = false;
  }

  // The login and success screens are laid out at 1920x1080; shrink or grow them to the source size.
  function fitPanels() {
    const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080) || 1;
    document.documentElement.style.setProperty('--panel-scale', String(scale));
  }
  fitPanels();
  window.addEventListener('resize', fitPanels);

  function showLogin(code, error) {
    welcomeBox.hidden = true;
    loginBox.hidden = false;
    loginBox.querySelector('.code').textContent = code ? code.userCode : '';
    if (code) loginBox.querySelector('.step-code').textContent = code.userCode; // the picture of step 1 shows the real code
    if (code) drawQr(loginBox.querySelector('.qr'), code.verificationUri || 'https://www.twitch.tv/activate');
    loginBox.querySelector('.hint').hidden = !code;
    loginBox.querySelector('.error').textContent = error || '';
  }

  /* ---------- YouTube: separate credentials and connection, same comment renderer ---------- */
  function startYouTube() {
    const config = globalThis.DanmakuYouTubeConfig || {};
    const client = DanmakuYouTube.createClient({ fetch: (...args) => window.fetch(...args), storage: window.localStorage, ...config });
    let chat = null, generation = 0, closing = false;
    // Preserve the Twitch instructions verbatim; YouTube uses its own instructions in the same panel.
    loginBox.classList.add('youtube');
    loginBox.querySelector('.title').textContent = 'YouTubeにログインしてください';
    loginBox.querySelector('.url').textContent = DanmakuYouTube.DEVICE_URL;
    loginBox.querySelector('.steps').hidden = true;
    const instructions = document.createElement('div');
    instructions.className = 'youtube-instructions';
    instructions.textContent = 'Googleの画面でコードを入力し、配信するチャンネルのアカウントを選んでください。DanmakuにYouTubeの読み取りを許可すると、認証が完了します。「テスト中」のため、登録済みのテストユーザーだけが利用でき、7日後に再ログインが必要です。';
    loginBox.querySelector('.hint').appendChild(instructions);
    welcomeBox.querySelector('.try').textContent = 'YouTubeの配信でコメントを投稿して、画面に流れるか試してみてください。';
    welcomeBox.querySelector('.who').textContent = 'YouTubeのチャットを流します。スマホの画面は閉じてかまいません。';
    function connectYouTube() {
      loginBox.hidden = true;
      chat?.stop();
      chat = DanmakuYouTube.createChat({ client, url: settings.youtubeurl, onEvent, onStatus: status,
        onAuthRequired() { client.logout(); loginYouTube(); } });
      chat.start();
    }
    async function loginYouTube() {
      const run = ++generation;
      chat?.stop(); chat = null;
      while (!closing && run === generation) {
        try {
          const code = await client.startLogin();
          if (closing || run !== generation) return;
          showLogin(code);
          await client.finishLogin(code, { shouldStop: () => closing || run !== generation });
          if (closing || run !== generation) return;
          connectYouTube(); welcomeBox.hidden = false; return;
        } catch (err) {
          if (closing || run !== generation) return;
          if (err.code === 'expired') continue;
          showLogin(null, err.message);
          if (err.code === 'config' || err.code === 'login') return;
          await new Promise(r => setTimeout(r, 30000));
        }
      }
    }
    if (settings.logout) {
      const key = 'danmaku.v1.youtube.logoutToken';
      if (localStorage.getItem(key) !== settings.logout) { localStorage.setItem(key, settings.logout); client.logout(); }
    }
    window.addEventListener('danmakuYouTubeLogin', () => { if (!client.auth()) loginYouTube(); });
    window.addEventListener('pagehide', () => { closing = true; generation++; chat?.stop(); }, { once: true });
    if (client.auth()) connectYouTube(); else loginYouTube();
  }

  // The verification URL already contains the code, so scanning it skips typing the code.
  function drawQr(canvas, text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount(), quiet = 4, cell = 8, size = (n + quiet * 2) * cell;
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
  }

  /* ---------- channel name given: read chat without logging in ---------- */
  function startChannel(channel) {
    cheermotes = DanmakuIrc.cheermotes();
    let room = null;
    const loadEmotes = async () => {
      if (!settings.thirdparty || !room) return;
      try {
        const r = await DanmakuEmotes.load(fetchJson, room);
        emotes = r.map;
        if (r.failed.length) notice('読み込めなかったスタンプ: ' + r.failed.join(', '));
      } catch { /* keep the previous set */ }
    };
    const chat = DanmakuIrc.createIrcChat({
      WebSocket: window.WebSocket, channel, onEvent, onStatus: status,
      onRoom(id) { if (id !== room) { room = id; loadEmotes(); } }
    });
    chat.start();
    setInterval(loadEmotes, 15 * 60 * 1000);
  }

  async function startTwitch() {
    if (!twitch.auth()) return login();
    try { await twitch.validate(); connect(); }
    catch (err) {
      if (!twitch.auth() || err.status === 401 || err.code === 'scope' || err.code === 'client') { twitch.logout(); return login(); }
      status('Twitchに接続できません（' + err.message + '）。30秒後にもう一度試します。', false);
      setTimeout(startTwitch, 30000);
    }
  }

  // Twitch requires hourly validation; also pick up emote changes now and then.
  let maintenance = false;
  function startMaintenance() {
    if (maintenance) return;
    maintenance = true;
    setInterval(() => {
      if (!twitch.auth() || !eventsub) return;
      twitch.validate().catch(err => { if (!twitch.auth() || err.status === 401) login(); });
    }, 60 * 60 * 1000);
    setInterval(refreshExtras, 15 * 60 * 1000);
  }

  /* ---------- start ---------- */
  // Tell the streamer about settings in the URL that could not be used, instead of ignoring them silently.
  if (settings.warnings.length) notice('URLの設定を確認してください：' + settings.warnings.join('／'), 20000);

  // logout=<token>: forget the login once per distinct token, so leaving it in the URL (or the plugin
  // re-sending the same URL) does not log out again on every reload.
  if (settings.logout && settings.service === 'twitch') {
    const key = 'danmaku.v1.logoutToken';
    if (localStorage.getItem(key) !== settings.logout) {
      localStorage.setItem(key, settings.logout);
      twitch.logout();
      notice('Twitchのログイン情報を消しました。', 8000);
    }
  }
  if (settings.demo) startDemo();
  else if (settings.service === 'youtube') startYouTube();
  else if (settings.channel) startChannel(settings.channel);
  else {
    // The OBS plugin's "open the login page" button gets a code from Twitch, opens the browser with it,
    // and sends the same code here (obs-browser's javascript_event), so the page waits for that code.
    window.addEventListener('danmakuLogin', e => {
      const code = twitch.codeFromDevice(e.detail);
      if (!code) return;
      if (!twitch.auth() || !eventsub) { login(code); return; }
      // Already logged in: keep the chat running and switch only if the new login is approved.
      twitch.finishLogin(code).then(auth => { if (eventsub) eventsub.stop(); eventsub = null; connect(); welcome(auth.login); }).catch(() => {});
    });
    startTwitch();
  }
})();
