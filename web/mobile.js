// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
(() => {
  'use strict';

  const DEFAULT_RELAY = 'https://remoteit-732466503105.us-east1.run.app';
  const RING_CIRC = 2 * Math.PI * 86;

  const APPS = [
    { id: 'google', name: 'Google', category: 'Web', abbr: 'G', tint: '#4285F4' },
    { id: 'youtube', name: 'YouTube', category: 'Media', abbr: '▶', tint: '#FF4E45' },
    { id: 'chrome', name: 'Chrome', category: 'Web', abbr: 'C', tint: '#FBBC05' },
    { id: 'vscode', name: 'VS Code', category: 'Dev', abbr: '<>', tint: '#38BDF8' },
    { id: 'terminal', name: 'Terminal', category: 'Dev', abbr: '>_', tint: '#76DCB4' },
    { id: 'spotify', name: 'Spotify', category: 'Media', abbr: '♪', tint: '#1DB954' },
    { id: 'discord', name: 'Discord', category: 'Social', abbr: 'D', tint: '#5865F2' },
    { id: 'calculator', name: 'Calculator', category: 'Tools', abbr: '±', tint: '#F59E0B' },
    { id: 'notes', name: 'Notes', category: 'Tools', abbr: 'N', tint: '#E2E8F0' },
    { id: 'files', name: 'Files', category: 'Tools', abbr: 'F', tint: '#60A5FA' },
  ];

  const isLan =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);

  const st = {
    mode: isLan ? 'lan' : 'wan',
    paired: false,
    demoCode: '482910',
    relayUrl: location.hostname.endsWith('.run.app') ? location.origin : DEFAULT_RELAY,
    lanUrl: isLan ? location.origin : 'http://192.168.1.10:8765',
    pin: '',
    hostname: 'DEMO-PC',
    volume: 60,
    muted: false,
    cpu: 22,
    ram: 48,
    battery: null,
    brightness: 70,
    cpuAlert: false,
    cpuLowStreak: 0,
    lastScreenUrl: null,
    nowPlaying: { playing: false, source: null, title: '', artist: '' },
    blackout: false,
    padMode: 'mouse',
    laserColor: '#FF3B5C',
    presSec: 0,
    presRunning: false,
    timerAction: 'shutdown',
    timer: { active: false, action: null, total: 0, remaining: 0 },
    autoScreen: false,
    activeTab: 'remote',
    e2ee: false,
    mixerOpen: false,
    drawColor: '#76DCB4',
    monitorIndex: 1,
    monitorCount: 1,
    sharedFile: null,
    lastSharedId: null,
    shakeEnabled: localStorage.getItem('remoteit_shake') === '1',
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const vibe = (ms = 10) => { if (navigator.vibrate) try { navigator.vibrate(ms); } catch {} };
  const fmt = (sec) => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${p(h)}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
  };

  // Build 16 equalizer bars
  const eqBars = [];
  const eqHost = $('mEqBars');
  for (let i = 0; i < 16; i++) {
    const b = document.createElement('span');
    b.className = 'eq-bar';
    const pct = 38 + Math.round(((i + 1) / 16) * 62);
    b.style.height = `${pct}%`;
    eqHost.appendChild(b);
    eqBars.push(b);
  }

  let toastT = null;
  function toast(msg) {
    const el = $('mToast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { el.hidden = true; }, 1800);
  }

  function setErr(msg) { $('mPairErr').textContent = msg || ''; }

  // Mount CodeSlots
  const codeSlots = window.mountCodeSlots($('mCodeSlotsMount'), {
    length: 6,
    slotSize: 44,
    gap: 6,
    radius: 13,
    accentColor: '#76dcb4',
    inkColor: '#f5f5f5',
    slotColor: '#141720',
    digitColor: '#fafafa',
    dangerColor: '#ff8585',
    onChange: () => setErr(''),
    onComplete: (code) => pair(code),
  });

  // WAN WebSocket
  let ws = null;
  const pending = new Map();
  let pairWaiter = null;

  function toWs(url) {
    let u = url.replace(/\/+$/, '');
    if (u.startsWith('https://')) u = 'wss://' + u.slice(8);
    else if (u.startsWith('http://')) u = 'ws://' + u.slice(7);
    return u.endsWith('/ws/client') ? u : u + '/ws/client';
  }

  // E2EE (ephemeral ECDH P-256 + AES-256-GCM via WebCrypto on HTTPS)
  let e2eeKey = null;
  let e2eeSid = '';
  const encUtf8 = new TextEncoder();
  const decUtf8 = new TextDecoder();

  function b64FromBytes(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  function bytesFromB64(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function e2eeReset() { e2eeKey = null; e2eeSid = ''; st.e2ee = false; }

  function rawSendWan(method, path, body) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Not connected'));
    const reqId = String(Date.now() + Math.random());
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(reqId); reject(new Error('PC timed out')); }, 15000);
      pending.set(reqId, { resolve: (m) => { clearTimeout(t); resolve(m); }, reject: (e) => { clearTimeout(t); reject(e); } });
      ws.send(JSON.stringify({ type: 'cmd', reqId, method, path, body }));
    });
  }

  async function e2eeHandshake() {
    e2eeReset();
    if (!window.crypto?.subtle) return false;
    const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const sid = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const res = await rawSendWan('POST', '/api/e2ee/hello', { sid, public_key: b64FromBytes(pubRaw) });
    if (res.status >= 400 || !res.data?.ok || !res.data?.public_key) return false;
    const peerRaw = bytesFromB64(res.data.public_key);
    const peerKey = await crypto.subtle.importKey('raw', peerRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerKey }, kp.privateKey, 256);
    const aesRaw = await crypto.subtle.digest('SHA-256', shared);
    e2eeKey = await crypto.subtle.importKey('raw', aesRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    e2eeSid = sid;
    st.e2ee = true;
    return true;
  }

  function closeWs() {
    e2eeReset();
    if (ws) { try { ws.close(); } catch {} ws = null; }
    pending.forEach((p) => p.reject(new Error('Disconnected')));
    pending.clear();
    if (pairWaiter) { pairWaiter.reject(new Error('Disconnected')); pairWaiter = null; }
  }

  function openWs() {
    if (ws && ws.readyState === WebSocket.OPEN) return Promise.resolve(ws);
    closeWs();
    return new Promise((resolve, reject) => {
      const sock = new WebSocket(toWs(st.relayUrl));
      ws = sock;
      const t = setTimeout(() => { sock.close(); reject(new Error('Relay connection timed out')); }, 10000);
      sock.onopen = () => { clearTimeout(t); resolve(sock); };
      sock.onerror = () => { clearTimeout(t); reject(new Error('Cannot reach WAN relay')); };
      sock.onclose = () => {
        if (ws === sock) { ws = null; e2eeReset(); }
        if (st.mode === 'wan' && st.paired) { st.paired = false; codeSlots.clear(); toast('PC disconnected'); render(); }
      };
      sock.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'paired' && pairWaiter) { const w = pairWaiter; pairWaiter = null; w.resolve(m); }
        else if (m.type === 'pair_error' && pairWaiter) { const w = pairWaiter; pairWaiter = null; w.reject(new Error(m.detail || 'Pairing failed')); }
        else if (m.type === 'res' && m.reqId && pending.has(m.reqId)) {
          const p = pending.get(m.reqId); pending.delete(m.reqId); p.resolve(m);
        } else if (m.type === 'agent_offline') {
          e2eeReset();
          st.paired = false; codeSlots.clear(); toast('PC went offline'); render();
        }
      };
    });
  }

  async function sendCmd(method, path, body) {
    if (st.mode === 'wan') {
      if (e2eeKey && e2eeSid) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const pt = encUtf8.encode(JSON.stringify({ method, path, body }));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, e2eeKey, pt));
        const res = await rawSendWan('POST', '/api/e2ee/rpc', { sid: e2eeSid, iv: b64FromBytes(iv), ct: b64FromBytes(ct) });
        if (res.status >= 400) {
          if (res.status === 401) e2eeReset();
          throw new Error(res.data?.detail || `HTTP ${res.status}`);
        }
        if (res.data?.e2ee && res.data.iv && res.data.ct) {
          const plainBuf = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: bytesFromB64(res.data.iv) },
            e2eeKey,
            bytesFromB64(res.data.ct)
          );
          const inner = JSON.parse(decUtf8.decode(plainBuf));
          if (inner.status >= 400) throw new Error(inner.data?.detail || `HTTP ${inner.status}`);
          return inner.data;
        }
        return res.data;
      }
      const res = await rawSendWan(method, path, body);
      if (res.status >= 400) throw new Error(res.data?.detail || `HTTP ${res.status}`);
      return res.data;
    }
    const r = await fetch(`${st.lanUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-RemoteIt-Pin': st.pin },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.detail || `HTTP ${r.status}`);
    return d;
  }

  function applyStatus(s) {
    st.volume = s.volume ?? st.volume;
    st.muted = Boolean(s.muted);
    st.cpu = Math.round(s.cpu_percent ?? st.cpu);
    st.ram = Math.round(s.memory_percent ?? st.ram);
    st.battery = s.battery_percent ?? null;
    if (s.now_playing) st.nowPlaying = s.now_playing;
    st.blackout = Boolean(s.blackout);
    if (s.monitor_index) st.monitorIndex = Number(s.monitor_index);
    if (s.monitor_count) st.monitorCount = Number(s.monitor_count);
    if (s.shared_file) {
      st.sharedFile = s.shared_file;
      if (s.shared_file.available && s.shared_file.id && s.shared_file.id !== st.lastSharedId) {
        st.lastSharedId = s.shared_file.id;
        toast(`PC shared: ${s.shared_file.filename}`);
      } else if (!s.shared_file.available) {
        st.lastSharedId = null;
      }
    }
  }

  async function pair(raw) {
    const code = String(raw || '').replace(/\D/g, '');
    if (code.length !== 6) return;
    setErr('');

    if (st.mode === 'simulated') {
      if (code !== st.demoCode) {
        codeSlots.setStatus('error');
        setErr('Incorrect code · Try 482 910');
        return;
      }
      st.pin = code; st.hostname = 'DEMO-PC'; st.monitorCount = 2; st.monitorIndex = 1;
      codeSlots.setStatus('success');
      vibe([12, 40, 12]);
      setTimeout(() => { st.paired = true; toast('Paired (Demo)'); render(); }, 650);
      return;
    }

    st.pin = code;
    if (st.mode === 'lan' && $('mLanUrlInput')) {
      st.lanUrl = $('mLanUrlInput').value.trim().replace(/\/+$/, '') || st.lanUrl;
    }
    try {
      if (st.mode === 'wan') {
        const sock = await openWs();
        const info = await new Promise((resolve, reject) => {
          pairWaiter = { resolve, reject };
          sock.send(JSON.stringify({ type: 'pair', code }));
        });
        st.hostname = info.hostname || 'PC';
        await e2eeHandshake().catch(() => {});
      } else {
        const info = await sendCmd('POST', '/api/pair', { code });
        st.hostname = info.hostname || 'PC';
      }
      codeSlots.setStatus('success');
      vibe([12, 40, 12]);
      sendCmd('GET', '/api/status').then((s) => { applyStatus(s); render(); }).catch(() => {});
      setTimeout(() => { st.paired = true; toast(`Paired with ${st.hostname}`); render(); }, 650);
    } catch (err) {
      e2eeReset();
      st.paired = false;
      codeSlots.setStatus('error');
      setErr(err.message || 'No online PC found with that code');
    }
  }

  function unpair() {
    vibe(12);
    if (st.mode === 'wan' && ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'unpair' })); } catch {}
    }
    e2eeReset();
    st.paired = false;
    st.autoScreen = false;
    codeSlots.clear();
    $('mScreenBox').textContent = 'Tap Refresh to capture your PC screen.';
    toast('Unpaired');
    render();
  }

  async function vol(action, value) {
    vibe(8);
    if (action === 'up') { st.volume = Math.min(100, st.volume + 10); st.muted = false; }
    else if (action === 'down') st.volume = Math.max(0, st.volume - 10);
    else if (action === 'mute') st.muted = !st.muted;
    else { st.volume = Math.max(0, Math.min(100, Number(value))); if (st.volume > 0) st.muted = false; }
    toast(st.muted ? 'Muted' : `Volume ${st.volume}%`);
    render();
    if (st.mode === 'simulated') return;
    try {
      const d = await sendCmd('POST', '/api/volume', action === 'set' ? { action, value } : { action });
      st.volume = d.volume; st.muted = d.muted;
      render();
    } catch (e) { toast(e.message); }
  }

  async function run(label, method, path, body) {
    vibe(10);
    toast(label);
    if (st.mode === 'simulated') return;
    try { await sendCmd(method, path, body); } catch (e) { toast(e.message); }
  }

  async function startTimer(sec) {
    vibe(12);
    st.timer = { active: true, action: st.timerAction, total: sec, remaining: sec };
    toast(`${st.timerAction} in ${fmt(sec)}`);
    render();
    if (st.mode === 'simulated') return;
    try {
      const d = await sendCmd('POST', '/api/power/timer', { action: st.timerAction, seconds: sec });
      st.timer = { active: d.active, action: d.action, total: d.total_seconds, remaining: d.remaining_seconds };
      render();
    } catch (e) { toast(e.message); }
  }

  async function cancelTimer() {
    vibe(10);
    st.timer = { active: false, action: null, total: 0, remaining: 0 };
    toast('Timer cancelled');
    render();
    if (st.mode === 'simulated') return;
    try { await sendCmd('DELETE', '/api/power/timer'); } catch (e) { toast(e.message); }
  }

  let screenBusy = false;
  async function captureScreen(silent = false) {
    if (screenBusy) return;
    if (st.mode === 'simulated') {
      $('mScreenBox').innerHTML = `<div><strong style="color:var(--ink)">${esc(st.hostname)}</strong><div style="margin-top:4px">Simulated demo · Vol ${st.muted ? 'Muted' : st.volume + '%'}</div></div>`;
      return;
    }
    screenBusy = true;
    try {
      if (!silent) toast('Capturing…');
      let src = null;
      if (st.mode === 'lan') {
        const r = await fetch(`${st.lanUrl}/api/screen?t=${Date.now()}`, { headers: { 'X-RemoteIt-Pin': st.pin } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if (st.lastScreenUrl && st.lastScreenUrl.startsWith('blob:')) URL.revokeObjectURL(st.lastScreenUrl);
        src = URL.createObjectURL(await r.blob());
      } else {
        const d = await sendCmd('GET', '/api/screen');
        if (d.image_base64) src = `data:image/jpeg;base64,${d.image_base64}`;
      }
      if (src) {
        st.lastScreenUrl = src;
        $('mScreenBox').innerHTML = `<img id="mScreenImg" src="${src}" alt="Live PC screen" draggable="false" />`;
        $('mSaveScreenBtn').hidden = false;
      }
      if (!silent) toast('Screen updated');
    } catch (e) { if (!silent) toast(e.message); }
    finally { screenBusy = false; }
  }

  function renderApps() {
    const q = ($('mAppFilter').value || '').trim().toLowerCase();
    $('mAppGrid').innerHTML = APPS.filter((a) => a.name.toLowerCase().includes(q)).map((a) =>
      `<button type="button" class="app-tile" data-app="${esc(a.id)}">
        <span class="app-ico" style="color:${a.tint};border-color:${a.tint}33;background:${a.tint}14">${esc(a.abbr)}</span>
        <span><strong>${esc(a.name)}</strong><span>${esc(a.category)}</span></span>
      </button>`
    ).join('');
  }

  function render() {
    const tag = st.mode === 'wan' ? 'WAN' : st.mode === 'lan' ? 'LAN' : 'Demo';
    $('mGate').hidden = st.paired;
    $('mMain').hidden = !st.paired;
    $('mTabs').hidden = !st.paired;
    $('mUnpairTop').hidden = !st.paired;
    $('mDot').classList.toggle('is-on', st.paired);
    $('mSub').textContent = st.paired ? `${st.hostname} · ${tag}` : `${tag} · Not paired`;

    const vEl = $('mVolVal');
    vEl.textContent = st.muted ? 'MUTED' : `${st.volume}%`;
    vEl.classList.toggle('is-muted', st.muted);
    $('mVolSlider').value = String(st.muted ? 0 : st.volume);
    $('mMuteBtn').classList.toggle('is-danger', st.muted);
    $('mMuteText').textContent = st.muted ? 'Unmute' : 'Mute';

    const lit = Math.round(((st.muted ? 0 : st.volume) / 100) * 16);
    eqBars.forEach((b, i) => {
      b.classList.toggle('on', st.muted ? i < Math.round((st.volume / 100) * 16) : i < lit);
      b.classList.toggle('muted', st.muted);
    });

    const a = st.timer.active;
    $('mCancelTimerBtn').hidden = !a;
    $('mTimerSetup').style.display = a ? 'none' : 'flex';
    const arc = $('mRingArc');
    const lbl = $('mTimerLabel');
    arc.classList.toggle('is-active', a);
    lbl.classList.toggle('is-active', a);
    if (a) {
      lbl.textContent = st.timer.action;
      $('mTimerClock').textContent = fmt(st.timer.remaining);
      const ratio = st.timer.total > 0 ? st.timer.remaining / st.timer.total : 0;
      arc.setAttribute('stroke-dashoffset', String(RING_CIRC * (1 - ratio)));
    } else {
      lbl.textContent = 'Ready';
      $('mTimerClock').textContent = '00:00';
      arc.setAttribute('stroke-dashoffset', '0');
    }

    $('mAutoScreenBtn').textContent = st.autoScreen ? 'Auto: On' : 'Auto: Off';
    $('mDevHost').textContent = st.hostname;
    $('mDevMode').textContent = tag;
    $('mCpuTxt').textContent = `${st.cpu}%`;
    $('mRamTxt').textContent = `${st.ram}%`;
    $('mCpuBar').style.width = `${Math.min(100, st.cpu)}%`;
    $('mRamBar').style.width = `${Math.min(100, st.ram)}%`;
    if (st.battery !== null && st.battery !== undefined) {
      $('mBattRow').hidden = false;
      $('mBattTxt').textContent = `${st.battery}%`;
    } else {
      $('mBattRow').hidden = true;
    }

    const np = st.mode === 'simulated'
      ? { playing: true, source: 'Spotify', title: 'Blinding Lights', artist: 'The Weeknd' }
      : st.nowPlaying;
    const npEl = $('mNowPlaying');
    if (np && np.playing && np.title) {
      const colors = { Spotify: '#1DB954', YouTube: '#FF4E45', 'YouTube Music': '#FF4E45', SoundCloud: '#FF8800', VLC: '#F97316' };
      npEl.style.setProperty('--np-color', colors[np.source] || '#76dcb4');
      $('mNpTitle').textContent = np.title;
      $('mNpArtist').textContent = np.artist || np.source || '';
      $('mNpSource').textContent = np.source || 'Media';
      npEl.hidden = false;
    } else {
      npEl.hidden = true;
    }

    const boBtn = $('mBlackoutBtn');
    boBtn.textContent = st.blackout ? 'Curtain: ON — Wake Screen' : 'Curtain: Off — Black Out Screen';
    boBtn.classList.toggle('is-warn', st.blackout);

    $('mPresClock').textContent = fmt(st.presSec);
    $('mPresToggle').textContent = st.presRunning ? 'Pause' : 'Start';

    $('mE2eeBadge').hidden = !(st.paired && st.mode === 'wan' && st.e2ee);
    const monBtn = $('mMonBtn');
    monBtn.hidden = st.monitorCount <= 1;
    monBtn.textContent = `Mon ${st.monitorIndex}`;

    const rdCard = $('mRevDropCard');
    if (st.sharedFile && st.sharedFile.available && st.sharedFile.filename) {
      $('mRevDropName').textContent = st.sharedFile.filename;
      $('mRevDropSize').textContent = `${Math.max(1, Math.round((st.sharedFile.size || 0) / 1024))} KB`;
      rdCard.hidden = false;
    } else {
      rdCard.hidden = true;
    }
    $('mShakeChk').checked = st.shakeEnabled;

    $('mLanUrlWrap').hidden = st.mode !== 'lan';
    document.querySelectorAll('[data-mmode]').forEach((b) => b.classList.toggle('active', b.dataset.mmode === st.mode));
  }

  function fireMouse(payload) {
    if (st.mode === 'simulated') return;
    sendCmd('POST', '/api/mouse', payload).catch(() => {});
  }

  async function runScene(name) {
    vibe([10, 30, 10]);
    const labels = { cinema: 'Cinema mode', sleep: 'Sleep mode (30m)', panic: 'Boss key: muted & hidden' };
    toast(labels[name] || name);
    if (name === 'cinema') { st.volume = 75; st.muted = false; }
    else if (name === 'sleep') { st.volume = 20; st.muted = false; st.timer = { active: true, action: 'shutdown', total: 1800, remaining: 1800 }; }
    else if (name === 'panic') { st.muted = true; }
    render();
    if (st.mode === 'simulated') return;
    try { await sendCmd('POST', '/api/scene', { scene: name }); } catch (e) { toast(e.message); }
  }

  async function loadWindows() {
    const list = $('mWinList');
    if (st.mode === 'simulated') {
      renderWindows([{ hwnd: 1, title: 'Google Chrome' }, { hwnd: 2, title: 'VS Code' }, { hwnd: 3, title: 'Spotify' }]);
      return;
    }
    list.innerHTML = '<span class="muted" style="font-size:12.5px">Loading…</span>';
    try {
      const d = await sendCmd('GET', '/api/windows');
      renderWindows(d.windows || []);
    } catch (e) {
      list.innerHTML = `<span class="muted" style="font-size:12.5px">${esc(e.message)}</span>`;
    }
  }

  function renderWindows(wins) {
    const list = $('mWinList');
    if (!wins.length) {
      list.innerHTML = '<span class="muted" style="font-size:12.5px">No open windows found.</span>';
      return;
    }
    list.innerHTML = wins.map((w) =>
      `<div class="win-row">
        <span class="win-title">${esc(w.title)}</span>
        <button type="button" class="win-btn" data-wact="focus" data-hwnd="${w.hwnd}">Focus</button>
        <button type="button" class="win-btn is-close" data-wact="close" data-hwnd="${w.hwnd}">✕</button>
      </div>`
    ).join('');
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.vol) vol(t.dataset.vol);
    else if (t.dataset.media) run(`Media: ${t.dataset.media.replace('_', ' ')}`, 'POST', '/api/media', { action: t.dataset.media });
    else if (t.dataset.power) run(`Sent ${t.dataset.power}`, 'POST', '/api/power', { action: t.dataset.power });
    else if (t.dataset.scene) runScene(t.dataset.scene);
    else if (t.dataset.pres) {
      vibe(12);
      run(`Slide: ${t.dataset.pres}`, 'POST', '/api/present', { action: t.dataset.pres });
    } else if (t.dataset.beam) {
      run(`Beamed "${t.dataset.beam}"`, 'POST', '/api/toast', { message: t.dataset.beam, duration: 5 });
    } else if (t.dataset.lcol) {
      st.laserColor = t.dataset.lcol;
      document.querySelectorAll('[data-lcol]').forEach((b) => b.classList.toggle('active', b === t));
      const dot = $('mLaserDot');
      dot.style.background = st.laserColor;
      dot.style.boxShadow = `0 0 18px ${st.laserColor}, 0 0 4px #fff inset`;
    } else if (t.dataset.dcol) {
      st.drawColor = t.dataset.dcol;
      document.querySelectorAll('[data-dcol]').forEach((b) => b.classList.toggle('active', b === t));
    } else if (t.dataset.pmode) {
      vibe(6);
      st.padMode = t.dataset.pmode;
      document.querySelectorAll('[data-pmode]').forEach((b) => b.classList.toggle('active', b === t));
      ['mouse', 'laser', 'draw', 'present'].forEach((m) => { $(`pm-${m}`).style.display = m === st.padMode ? 'flex' : 'none'; });
      if (st.padMode === 'draw') resizeDrawCanvas();
      if (st.padMode !== 'laser' && st.mode !== 'simulated') sendCmd('POST', '/api/laser', { active: false }).catch(() => {});
    } else if (t.dataset.pomo) {
      if (t.dataset.pomo === 'stop') {
        run('Focus timer stopped', 'POST', '/api/pomodoro', { action: 'stop' });
      } else {
        const [mins, label] = t.dataset.pomo.split(':');
        run(`${mins}m ${label}`, 'POST', '/api/pomodoro', { action: 'start', minutes: Number(mins), label });
      }
    } else if (t.dataset.macroDel !== undefined) {
      e.stopPropagation();
      const idx = Number(t.dataset.macroDel);
      macros.splice(idx, 1);
      saveMacros();
      renderMacros();
    } else if (t.dataset.mmute) {
      const pid = Number(t.dataset.mmute);
      const next = t.dataset.muted !== '1';
      vibe(6);
      t.dataset.muted = next ? '1' : '0';
      t.textContent = next ? 'Unmute' : 'Mute';
      t.classList.toggle('is-close', next);
      if (st.mode !== 'simulated') sendCmd('POST', '/api/mixer', { pid, muted: next }).catch((err) => toast(err.message));
    } else if (t.dataset.adev) {
      const id = t.dataset.adev;
      const name = t.dataset.aname || 'Audio output';
      vibe(8);
      if (st.mode === 'simulated') {
        document.querySelectorAll('[data-adev]').forEach((b) => b.classList.toggle('active', b === t));
        toast(`Switched to ${name}`);
      } else {
        sendCmd('POST', '/api/audio-devices', { id }).then((r) => {
          if (r && r.ok === false) toast(r.detail || 'Switch unsupported');
          else { toast(`Output: ${name}`); loadAudioDevices(); }
        }).catch((err) => toast(err.message));
      }
    }
    else if (t.dataset.mclick) { vibe(8); fireMouse({ action: 'click', button: t.dataset.mclick }); }
    else if (t.dataset.mdbl) { vibe([8, 25, 8]); fireMouse({ action: 'double_click', button: 'left' }); }
    else if (t.dataset.key) { vibe(6); run(`Key: ${t.dataset.key}`, 'POST', '/api/keyboard', { key: t.dataset.key }); }
    else if (t.dataset.wact) {
      const hwnd = Number(t.dataset.hwnd);
      run(t.dataset.wact === 'close' ? 'Closed window' : 'Focused window', 'POST', '/api/windows/action', { hwnd, action: t.dataset.wact });
      if (t.dataset.wact === 'close') setTimeout(loadWindows, 450);
    } else if (t.dataset.timer) startTimer(Number(t.dataset.timer));
    else if (t.dataset.url) run(`Opened ${t.textContent.trim()}`, 'POST', '/api/open-url', { url: t.dataset.url });
    else if (t.dataset.app) {
      const a = APPS.find((x) => x.id === t.dataset.app);
      run(`Opened ${a ? a.name : t.dataset.app}`, 'POST', '/api/open-app', { app_id: t.dataset.app });
    } else if (t.dataset.tact) {
      st.timerAction = t.dataset.tact;
      document.querySelectorAll('[data-tact]').forEach((b) => b.classList.toggle('active', b === t));
    } else if (t.dataset.mtab) {
      vibe(6);
      st.activeTab = t.dataset.mtab;
      document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== `mp-${t.dataset.mtab}`; });
      document.querySelectorAll('.dock-btn').forEach((b) => b.classList.toggle('active', b === t));
      if (st.activeTab === 'screen' && st.paired) loadMonitors();
      if (st.activeTab === 'pad' && st.padMode === 'draw') resizeDrawCanvas();
    } else if (t.dataset.mmode) {
      closeWs();
      st.mode = t.dataset.mmode;
      setErr('');
      codeSlots.clear();
      if (st.mode === 'simulated') codeSlots.setValue(st.demoCode, false);
      render();
    }
  });

  // Touchpad gestures (1-finger drag/tap, 2-finger scroll/right-click)
  (() => {
    const pad = $('mTouchpad');
    if (!pad) return;
    let lastX = 0, lastY = 0, startTime = 0, moved = 0, maxFingers = 0;
    let accX = 0, accY = 0, accScroll = 0, flushT = 0;
    const SENS = 2.1;

    function flush() {
      flushT = 0;
      const dx = Math.round(accX), dy = Math.round(accY);
      accX -= dx; accY -= dy;
      if (dx || dy) fireMouse({ action: 'move', dx, dy });
      if (Math.abs(accScroll) >= 18) {
        const delta = accScroll > 0 ? -1 : 1;
        accScroll = 0;
        fireMouse({ action: 'scroll', delta });
      }
    }
    function schedule() { if (!flushT) flushT = setTimeout(flush, 32); }

    pad.addEventListener('touchstart', (e) => {
      e.preventDefault();
      maxFingers = Math.max(maxFingers, e.touches.length);
      if (e.touches.length === 1) {
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
        startTime = Date.now();
        moved = 0;
      } else if (e.touches.length === 2) {
        lastY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      }
    }, { passive: false });

    pad.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (e.touches.length === 1) {
        const dx = e.touches[0].clientX - lastX;
        const dy = e.touches[0].clientY - lastY;
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
        moved += Math.hypot(dx, dy);
        accX += dx * SENS;
        accY += dy * SENS;
        schedule();
      } else if (e.touches.length >= 2) {
        const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        const dy = cy - lastY;
        lastY = cy;
        moved += Math.abs(dy);
        accScroll += dy;
        schedule();
      }
    }, { passive: false });

    pad.addEventListener('touchend', (e) => {
      if (e.touches.length === 0) {
        if (flushT) { clearTimeout(flushT); flush(); }
        if (moved < 10 && Date.now() - startTime < 280) {
          vibe(8);
          fireMouse({ action: 'click', button: maxFingers >= 2 ? 'right' : 'left' });
        }
        maxFingers = 0;
      }
    });
  })();

  // Keyboard text form
  $('mTypeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const txt = $('mTypeInput').value;
    if (!txt) return;
    run('Typed text on PC', 'POST', '/api/keyboard', { text: txt, press_enter: false });
    $('mTypeInput').value = '';
  });

  // Tap-to-click on live PC screenshot
  $('mScreenBox').addEventListener('click', (e) => {
    const img = $('mScreenImg');
    if (!img || e.target !== img) return;
    const rect = img.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const boxRect = $('mScreenBox').getBoundingClientRect();
    const dot = document.createElement('span');
    dot.className = 'tap-ripple';
    dot.style.left = `${e.clientX - boxRect.left}px`;
    dot.style.top = `${e.clientY - boxRect.top}px`;
    $('mScreenBox').appendChild(dot);
    setTimeout(() => dot.remove(), 480);
    vibe(8);
    fireMouse({ action: 'click_abs', x, y });
    if (st.mode !== 'simulated') setTimeout(() => captureScreen(true), 360);
  });

  // Save screenshot snapshot
  $('mSaveScreenBtn').addEventListener('click', () => {
    if (!st.lastScreenUrl) return;
    const a = document.createElement('a');
    a.href = st.lastScreenUrl;
    a.download = `remoteit-${Date.now()}.jpg`;
    a.click();
    toast('Snapshot saved');
  });

  // Voice Control (Web Speech API — EN / AZ / TR)
  (() => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const btn = $('mVoiceBtn');
    if (!SR) { btn.style.display = 'none'; return; }
    let rec = null, listening = false;
    function handleVoice(raw) {
      const s = raw.toLowerCase().trim();
      if (!s) return;
      const num = s.match(/\d+/);
      if (/(mute|səssiz|sessiz|susdur)/.test(s)) return vol('mute');
      if (/(volume up|səsi artır|sesi artir|ses artir)/.test(s)) return vol('up');
      if (/(volume down|səsi azalt|sesi azalt|ses azalt)/.test(s)) return vol('down');
      if (/(volume|səs|ses)/.test(s) && num) return vol('set', Number(num[0]));
      if (/(pause|play|dayandır|dayandir|davam)/.test(s)) return run('Play / Pause', 'POST', '/api/media', { action: 'play_pause' });
      if (/(next|növbəti|novbeti|sonrakı)/.test(s)) return run('Next track', 'POST', '/api/media', { action: 'next' });
      if (/(shutdown|söndür|sondur|kapat)/.test(s) && num) return startTimer(Number(num[0]) * 60);
      if (/(lock|kilidlə|kilidle)/.test(s)) return run('Locked PC', 'POST', '/api/power', { action: 'lock' });
      if (/(youtube)/.test(s)) {
        const q = s.replace(/youtube(-da|da)?/g, '').replace(/(aç|ac|open|play)/g, '').trim();
        return run('Opened YouTube', 'POST', '/api/open-url', { url: q ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}` : 'https://www.youtube.com' });
      }
      run(`Search: "${raw}"`, 'POST', '/api/open-url', { url: raw });
    }
    btn.addEventListener('click', () => {
      if (listening && rec) { rec.stop(); return; }
      rec = new SR();
      rec.lang = navigator.language || 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      listening = true;
      btn.classList.add('is-listening');
      toast('Listening…');
      rec.onresult = (ev) => {
        const text = ev.results?.[0]?.[0]?.transcript || '';
        $('mSearchInput').value = text;
        handleVoice(text);
      };
      rec.onerror = () => toast('Voice failed');
      rec.onend = () => { listening = false; btn.classList.remove('is-listening'); };
      rec.start();
    });
  })();

  // Clipboard Sync
  $('mClipPushBtn').addEventListener('click', async () => {
    let txt = $('mClipInput').value;
    if (!txt && navigator.clipboard?.readText) {
      try { txt = await navigator.clipboard.readText(); $('mClipInput').value = txt; } catch {}
    }
    if (!txt) return toast('Nothing to send');
    run('Sent to PC clipboard', 'POST', '/api/clipboard', { text: txt });
  });
  $('mClipPullBtn').addEventListener('click', async () => {
    if (st.mode === 'simulated') { $('mClipInput').value = 'https://remoteit.app'; return toast('Copied from PC (Demo)'); }
    try {
      const d = await sendCmd('GET', '/api/clipboard');
      $('mClipInput').value = d.text || '';
      if (d.text && navigator.clipboard?.writeText) try { await navigator.clipboard.writeText(d.text); } catch {}
      toast(d.text ? 'Copied from PC' : 'PC clipboard is empty');
    } catch (e) { toast(e.message); }
  });

  // Quick Drop File Upload
  $('mFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) return toast('Max file size is 5 MB');
    $('mDropLabel').textContent = `Sending ${file.name}…`;
    if (st.mode === 'simulated') {
      setTimeout(() => { $('mDropLabel').textContent = 'Choose Photo or File'; toast(`Sent ${file.name} (Demo)`); }, 500);
      return;
    }
    try {
      const b64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      const res = await sendCmd('POST', '/api/upload', {
        filename: file.name,
        data_base64: b64,
        open_after: $('mDropOpenChk').checked,
      });
      vibe([10, 30, 10]);
      toast(`Saved ${res.filename} to Downloads`);
    } catch (err) { toast(err.message); }
    finally { $('mDropLabel').textContent = 'Choose Photo or File'; }
  });

  // Brightness
  $('mBrightSlider').addEventListener('input', (e) => {
    st.brightness = Number(e.target.value);
    $('mBrightVal').textContent = `${st.brightness}%`;
  });
  $('mBrightSlider').addEventListener('change', (e) => {
    run(`Brightness ${e.target.value}%`, 'POST', '/api/brightness', { level: Number(e.target.value) });
  });

  // Open Windows refresh
  $('mRefreshWinBtn').addEventListener('click', loadWindows);

  // CPU idle alert toggle
  $('mCpuAlertChk').addEventListener('change', (e) => {
    st.cpuAlert = e.target.checked;
    st.cpuLowStreak = 0;
    if (st.cpuAlert && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    toast(st.cpuAlert ? 'Will notify when CPU < 10%' : 'CPU alert off');
  });

  // Air Laser Pointer (hold & drag)
  (() => {
    const pad = $('mLaserPad');
    const dot = $('mLaserDot');
    if (!pad || !dot) return;
    let pendingPt = null, flushT = 0;
    function sendLaser() {
      flushT = 0;
      if (!pendingPt) return;
      const pt = pendingPt; pendingPt = null;
      if (st.mode !== 'simulated') sendCmd('POST', '/api/laser', { active: true, x: pt.x, y: pt.y, color: st.laserColor }).catch(() => {});
    }
    function point(ev) {
      const t = ev.touches ? ev.touches[0] : ev;
      if (!t) return;
      const r = pad.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (t.clientX - r.left) / r.width));
      const y = Math.max(0, Math.min(1, (t.clientY - r.top) / r.height));
      dot.style.left = `${x * 100}%`;
      dot.style.top = `${y * 100}%`;
      dot.hidden = false;
      pendingPt = { x, y };
      if (!flushT) flushT = setTimeout(sendLaser, 30);
    }
    function stopLaser() {
      dot.hidden = true;
      pendingPt = null;
      if (flushT) { clearTimeout(flushT); flushT = 0; }
      if (st.mode !== 'simulated') sendCmd('POST', '/api/laser', { active: false }).catch(() => {});
    }
    pad.addEventListener('touchstart', (e) => { e.preventDefault(); vibe(6); point(e); }, { passive: false });
    pad.addEventListener('touchmove', (e) => { e.preventDefault(); point(e); }, { passive: false });
    pad.addEventListener('touchend', stopLaser);
    pad.addEventListener('touchcancel', stopLaser);
  })();

  // Presenter stopwatch
  $('mPresToggle').addEventListener('click', () => { st.presRunning = !st.presRunning; vibe(8); render(); });
  $('mPresReset').addEventListener('click', () => { st.presRunning = false; st.presSec = 0; vibe(6); render(); });

  // Beam message form
  $('mBeamForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const msg = $('mBeamInput').value.trim();
    if (!msg) return;
    run(`Beamed "${msg}"`, 'POST', '/api/toast', { message: msg, duration: 5 });
    $('mBeamInput').value = '';
  });

  // Screen Curtain (Blackout)
  $('mBlackoutBtn').addEventListener('click', async () => {
    st.blackout = !st.blackout;
    vibe(12);
    toast(st.blackout ? 'Screen curtain ON' : 'Screen awake');
    render();
    if (st.mode === 'simulated') return;
    try { await sendCmd('POST', '/api/blackout', { active: st.blackout }); } catch (e) { toast(e.message); }
  });

  $('mTryDemoBtn').addEventListener('click', () => {
    closeWs();
    st.mode = 'simulated';
    setErr('');
    render();
    codeSlots.setValue(st.demoCode, true);
  });
  $('mVolSlider').addEventListener('change', (e) => vol('set', Number(e.target.value)));
  $('mVolSlider').addEventListener('input', (e) => {
    st.volume = Number(e.target.value);
    if (st.volume > 0) st.muted = false;
    render();
  });
  $('mSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('mSearchInput').value.trim();
    if (!q) return;
    run(`Opened "${q}"`, 'POST', '/api/open-url', { url: q });
    $('mSearchInput').value = '';
  });
  $('mAppFilter').addEventListener('input', renderApps);
  $('mCustomTimerForm').addEventListener('submit', (e) => {
    e.preventDefault();
    startTimer(Math.max(1, parseInt($('mCustomMins').value || '1', 10)) * 60);
  });
  $('mCancelTimerBtn').addEventListener('click', cancelTimer);
  $('mUnpairBtn').addEventListener('click', unpair);
  $('mUnpairTop').addEventListener('click', unpair);
  $('mRefreshScreenBtn').addEventListener('click', () => captureScreen(false));
  $('mAutoScreenBtn').addEventListener('click', () => {
    st.autoScreen = !st.autoScreen;
    render();
    if (st.autoScreen) captureScreen(true);
  });

  // Fast auto-screen loop (~850ms with in-flight guard)
  setInterval(() => {
    if (st.paired && st.mode !== 'simulated' && st.autoScreen && st.activeTab === 'screen') {
      captureScreen(true);
    }
  }, 850);

  let tick = 0;
  setInterval(() => {
    tick += 1;
    if (st.presRunning) {
      st.presSec += 1;
      $('mPresClock').textContent = fmt(st.presSec);
    }
    if (st.timer.active) {
      st.timer.remaining -= 1;
      if (st.timer.remaining <= 0) {
        const act = st.timer.action;
        st.timer = { active: false, action: null, total: 0, remaining: 0 };
        if (st.mode === 'simulated') toast(`Simulated ${act}`);
      }
      render();
    }
    if (st.mode === 'wan' && ws && ws.readyState === WebSocket.OPEN && tick % 20 === 0) {
      try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
    }
    if (st.paired && st.mode !== 'simulated' && tick % 5 === 0) {
      sendCmd('GET', '/api/status').then((s) => {
        applyStatus(s);
        if (st.cpuAlert) {
          if (st.cpu < 10) {
            st.cpuLowStreak += 1;
            if (st.cpuLowStreak >= 2) {
              st.cpuAlert = false;
              $('mCpuAlertChk').checked = false;
              vibe([140, 80, 140]);
              toast(`${st.hostname} is idle (CPU ${st.cpu}%)`);
              if ('Notification' in window && Notification.permission === 'granted') {
                new Notification('RemoteIt', { body: `${st.hostname} CPU dropped to ${st.cpu}%` });
              }
            }
          } else {
            st.cpuLowStreak = 0;
          }
        }
        render();
      }).catch(() => {});
    }
  }, 1000);

  // --- Per-App Volume Mixer ---
  async function loadMixer() {
    const list = $('mMixerList');
    if (st.mode === 'simulated') {
      renderMixer([
        { pid: 101, name: 'Spotify', volume: 80, muted: false },
        { pid: 102, name: 'Chrome', volume: 65, muted: false },
        { pid: 103, name: 'Discord', volume: 100, muted: true },
      ]);
      return;
    }
    list.innerHTML = '<span class="muted" style="font-size:12.5px">Loading…</span>';
    try {
      const d = await sendCmd('GET', '/api/mixer');
      renderMixer(d.apps || []);
    } catch (e) {
      list.innerHTML = `<span class="muted" style="font-size:12.5px">${esc(e.message)}</span>`;
    }
  }
  function renderMixer(apps) {
    const list = $('mMixerList');
    if (!apps.length) {
      list.innerHTML = '<span class="muted" style="font-size:12.5px">No active audio apps found.</span>';
      return;
    }
    list.innerHTML = apps.map((a) =>
      `<div class="mixer-row">
        <div class="mixer-head">
          <span class="truncate">${esc(a.name)}</span>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
            <span class="mono tabular muted" data-mval="${a.pid}">${a.volume}%</span>
            <button type="button" class="win-btn${a.muted ? ' is-close' : ''}" data-mmute="${a.pid}" data-muted="${a.muted ? '1' : '0'}">${a.muted ? 'Unmute' : 'Mute'}</button>
          </div>
        </div>
        <input type="range" class="mixer-slider" min="0" max="100" value="${a.volume}" data-mpid="${a.pid}" aria-label="${esc(a.name)} volume" />
      </div>`
    ).join('');
  }
  $('mMixerToggle').addEventListener('click', () => {
    st.mixerOpen = !st.mixerOpen;
    $('mMixerList').hidden = !st.mixerOpen;
    $('mMixerRefresh').hidden = !st.mixerOpen;
    $('mMixerToggle').textContent = st.mixerOpen ? 'Hide' : 'Open';
    if (st.mixerOpen) loadMixer();
  });
  $('mMixerRefresh').addEventListener('click', loadMixer);
  $('mMixerList').addEventListener('input', (e) => {
    const el = e.target;
    if (!el.dataset?.mpid) return;
    const lbl = document.querySelector(`[data-mval="${el.dataset.mpid}"]`);
    if (lbl) lbl.textContent = `${el.value}%`;
  });
  $('mMixerList').addEventListener('change', (e) => {
    const el = e.target;
    if (!el.dataset?.mpid || st.mode === 'simulated') return;
    sendCmd('POST', '/api/mixer', { pid: Number(el.dataset.mpid), volume: Number(el.value) }).catch((err) => toast(err.message));
  });

  // --- Air Draw (Live On-Screen Annotation) ---
  const drawCanvas = $('mDrawCanvas');
  const drawCtx = drawCanvas.getContext('2d');
  function resizeDrawCanvas() {
    const r = drawCanvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(r.width * dpr);
    const h = Math.round(r.height * dpr);
    if (drawCanvas.width !== w || drawCanvas.height !== h) {
      drawCanvas.width = w;
      drawCanvas.height = h;
      drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }
  (() => {
    let drawing = false, prev = null, lastSent = null, lastSendAt = 0;
    function getPt(ev) {
      const t = ev.touches ? ev.touches[0] : ev;
      const r = drawCanvas.getBoundingClientRect();
      return {
        nx: Math.max(0, Math.min(1, (t.clientX - r.left) / r.width)),
        ny: Math.max(0, Math.min(1, (t.clientY - r.top) / r.height)),
        px: t.clientX - r.left,
        py: t.clientY - r.top,
      };
    }
    function start(ev) {
      ev.preventDefault();
      resizeDrawCanvas();
      drawing = true;
      prev = getPt(ev);
      lastSent = prev;
    }
    function move(ev) {
      if (!drawing) return;
      ev.preventDefault();
      const pt = getPt(ev);
      drawCtx.strokeStyle = st.drawColor;
      drawCtx.lineWidth = 3.5;
      drawCtx.lineCap = 'round';
      drawCtx.lineJoin = 'round';
      drawCtx.beginPath();
      drawCtx.moveTo(prev.px, prev.py);
      drawCtx.lineTo(pt.px, pt.py);
      drawCtx.stroke();
      prev = pt;
      const now = performance.now();
      if (now - lastSendAt >= 28 && lastSent) {
        lastSendAt = now;
        if (st.mode !== 'simulated') {
          sendCmd('POST', '/api/draw', {
            action: 'stroke', x0: lastSent.nx, y0: lastSent.ny, x1: pt.nx, y1: pt.ny, color: st.drawColor, width: 4,
          }).catch(() => {});
        }
        lastSent = pt;
      }
    }
    function end() {
      if (!drawing) return;
      if (lastSent && prev && (lastSent.nx !== prev.nx || lastSent.ny !== prev.ny) && st.mode !== 'simulated') {
        sendCmd('POST', '/api/draw', {
          action: 'stroke', x0: lastSent.nx, y0: lastSent.ny, x1: prev.nx, y1: prev.ny, color: st.drawColor, width: 4,
        }).catch(() => {});
      }
      drawing = false; prev = null; lastSent = null;
    }
    drawCanvas.addEventListener('touchstart', start, { passive: false });
    drawCanvas.addEventListener('touchmove', move, { passive: false });
    drawCanvas.addEventListener('touchend', end);
    drawCanvas.addEventListener('touchcancel', end);
    drawCanvas.addEventListener('mousedown', start);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
  })();
  $('mDrawClearBtn').addEventListener('click', () => {
    vibe(8);
    drawCtx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);
    run('Cleared screen drawing', 'POST', '/api/draw', { action: 'clear' });
  });

  // --- Mini Stream Deck (Custom Macros) ---
  const DEFAULT_MACROS = [
    { label: 'Task Manager', value: 'ctrl+shift+esc' },
    { label: 'Screenshot', value: 'win+shift+s' },
    { label: 'Discord Mute', value: 'ctrl+shift+m' },
    { label: 'Reload', value: 'f5' },
  ];
  let macros = [];
  try {
    const raw = localStorage.getItem('remoteit_macros');
    macros = raw ? JSON.parse(raw) : DEFAULT_MACROS.slice();
    if (!Array.isArray(macros)) macros = DEFAULT_MACROS.slice();
  } catch { macros = DEFAULT_MACROS.slice(); }
  function saveMacros() { try { localStorage.setItem('remoteit_macros', JSON.stringify(macros)); } catch {} }
  function renderMacros() {
    $('mMacroGrid').innerHTML = macros.map((m, i) =>
      `<div class="macro-tile" role="button" tabindex="0" data-macro="${i}">
        <strong>${esc(m.label)}</strong>
        <small>${esc(m.value)}</small>
        <button type="button" class="macro-del" data-macro-del="${i}" aria-label="Remove macro">×</button>
      </div>`
    ).join('') || '<span class="muted" style="font-size:12.5px;grid-column:1/-1">No macros yet. Tap + Add.</span>';
  }
  $('mMacroGrid').addEventListener('click', (e) => {
    if (e.target.closest('[data-macro-del]')) return;
    const tile = e.target.closest('[data-macro]');
    if (!tile) return;
    const m = macros[Number(tile.dataset.macro)];
    if (!m) return;
    if (/^https?:\/\//i.test(m.value)) run(`Opened ${m.label}`, 'POST', '/api/open-url', { url: m.value });
    else run(`Macro: ${m.label}`, 'POST', '/api/keyboard', { key: m.value });
  });
  $('mMacroGrid').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const tile = e.target.closest('[data-macro]');
    if (!tile) return;
    e.preventDefault();
    tile.click();
  });
  $('mMacroAddToggle').addEventListener('click', () => {
    const f = $('mMacroForm');
    f.hidden = !f.hidden;
    $('mMacroAddToggle').textContent = f.hidden ? '+ Add' : 'Close';
  });
  $('mMacroForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const label = $('mMacroLabel').value.trim();
    const value = $('mMacroValue').value.trim();
    if (!label || !value) return;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) && !/^https?:\/\//i.test(value)) {
      return toast('Only http:// or https:// URLs are allowed');
    }
    macros.push({ label, value });
    saveMacros();
    renderMacros();
    $('mMacroLabel').value = '';
    $('mMacroValue').value = '';
    $('mMacroForm').hidden = true;
    $('mMacroAddToggle').textContent = '+ Add';
    toast(`Saved macro "${label}"`);
  });

  // --- Multi-Monitor Selection ---
  async function loadMonitors() {
    if (st.mode === 'simulated') { st.monitorCount = 2; render(); return; }
    try {
      const d = await sendCmd('GET', '/api/monitors');
      st.monitorCount = (d.monitors || []).length || 1;
      st.monitorIndex = d.active || 1;
      render();
    } catch {}
  }
  $('mMonBtn').addEventListener('click', async () => {
    vibe(8);
    const next = (st.monitorIndex % Math.max(1, st.monitorCount)) + 1;
    st.monitorIndex = next;
    render();
    if (st.mode === 'simulated') return toast(`Monitor ${next} (Demo)`);
    try {
      await sendCmd('POST', '/api/monitors', { index: next });
      toast(`Switched to Monitor ${next}`);
      captureScreen(true);
    } catch (e) { toast(e.message); }
  });

  // --- Reverse Drop (PC -> Phone Download) ---
  $('mRevDropBtn').addEventListener('click', async () => {
    vibe(10);
    toast('Downloading…');
    try {
      const d = await sendCmd('GET', '/api/shared-file/download');
      const bytes = bytesFromB64(d.data_base64);
      const blob = new Blob([bytes], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = d.filename || 'remoteit_file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast(`Saved ${d.filename}`);
    } catch (e) { toast(e.message); }
  });
  $('mRevDropClear').addEventListener('click', async () => {
    st.sharedFile = null;
    st.lastSharedId = null;
    render();
    if (st.mode !== 'simulated') sendCmd('DELETE', '/api/shared-file').catch(() => {});
  });

  // --- Audio Output Switcher ---
  async function loadAudioDevices() {
    const list = $('mAudioList');
    if (st.mode === 'simulated') {
      renderAudioDevices([
        { id: 'dev-1', name: 'Speakers (Realtek)', default: true },
        { id: 'dev-2', name: 'Headphones (USB)', default: false },
      ]);
      return;
    }
    list.innerHTML = '<span class="muted" style="font-size:12.5px">Loading…</span>';
    try {
      const d = await sendCmd('GET', '/api/audio-devices');
      renderAudioDevices(d.devices || []);
    } catch (e) {
      list.innerHTML = `<span class="muted" style="font-size:12.5px">${esc(e.message)}</span>`;
    }
  }
  function renderAudioDevices(devs) {
    const list = $('mAudioList');
    if (!devs.length) {
      list.innerHTML = '<span class="muted" style="font-size:12.5px">No audio outputs found.</span>';
      return;
    }
    list.innerHTML = devs.map((d) =>
      `<button type="button" class="dev-btn${d.default ? ' active' : ''}" data-adev="${esc(d.id)}" data-aname="${esc(d.name)}">
        <span class="truncate">${esc(d.name)}</span>
        <span style="font-size:11px;flex-shrink:0">${d.default ? 'Active' : ''}</span>
      </button>`
    ).join('');
  }
  $('mAudioRefresh').addEventListener('click', loadAudioDevices);

  // --- Shake to Boss Key ---
  (() => {
    let lastX = null, lastY = null, lastZ = null, lastShake = 0;
    window.addEventListener('devicemotion', (e) => {
      if (!st.paired || !st.shakeEnabled) return;
      const a = e.accelerationIncludingGravity || e.acceleration;
      if (!a || a.x == null) return;
      if (lastX !== null) {
        const delta = Math.abs(a.x - lastX) + Math.abs(a.y - lastY) + Math.abs(a.z - lastZ);
        const now = Date.now();
        if (delta > 22 && now - lastShake > 2500) {
          lastShake = now;
          runScene('panic');
        }
      }
      lastX = a.x; lastY = a.y; lastZ = a.z;
    });
    $('mShakeChk').addEventListener('change', async (e) => {
      const want = e.target.checked;
      if (want && typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
        try {
          const perm = await DeviceMotionEvent.requestPermission();
          if (perm !== 'granted') {
            e.target.checked = false;
            return toast('Motion permission denied');
          }
        } catch {
          e.target.checked = false;
          return toast('Motion sensor unavailable');
        }
      }
      st.shakeEnabled = want;
      try { localStorage.setItem('remoteit_shake', want ? '1' : '0'); } catch {}
      toast(want ? 'Shake to Boss Key enabled' : 'Shake to Boss Key off');
    });
  })();

  // --- Wake-on-LAN ---
  try {
    const savedMac = localStorage.getItem('remoteit_wol_mac');
    if (savedMac) $('mWolInput').value = savedMac;
  } catch {}
  $('mWolForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const mac = $('mWolInput').value.trim();
    if (!mac) return;
    try { localStorage.setItem('remoteit_wol_mac', mac); } catch {}
    run(`Sent magic packet to ${mac}`, 'POST', '/api/wol', { mac });
  });

  renderApps();
  renderMacros();
  render();
  if (st.mode === 'wan') openWs().catch(() => {});

  const code = new URLSearchParams(location.search).get('code');
  if (code) codeSlots.setValue(code, true);
})();
