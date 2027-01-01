// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
(() => {
  'use strict';

  const DEFAULT_RELAY = 'https://remoteit-relay.cloud.run';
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
    location.hostname.endsWith('.local') ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(location.hostname);

  const st = {
    mode: isLan ? 'lan' : 'wan',
    paired: false,
    demoCode: '482910',
    relayUrl: (location.hostname.endsWith('.run.app') || location.hostname.endsWith('.cloud.run')) ? location.origin : DEFAULT_RELAY,
    lanUrl: isLan ? location.origin : 'http://192.168.1.10:8765',
    pin: '',
    hostname: 'DEMO-PC',
    volume: 60,
    muted: false,
    cpu: 22,
    cpuTemp: null,
    gpuName: null,
    gpu: null,
    gpuTemp: null,
    ram: 48,
    battery: null,
    brightness: 70,
    cpuAlert: false,
    cpuLowStreak: 0,
    lastScreenUrl: null,
    camIndex: 0,
    autoCam: false,
    lastCamUrl: null,
    lockMedia: false,
    nowPlaying: { playing: false, source: null, title: '', artist: '' },
    blackout: false,
    padMode: 'mouse',
    laserColor: '#FF3B5C',
    presSec: 0,
    presRunning: false,
    timerAction: 'shutdown',
    timer: { active: false, action: null, total: 0, remaining: 0 },
    pomodoro: { active: false, label: '', remaining: 0 },
    autoScreen: false,
    screenQuality: localStorage.getItem('remoteit_screen_qual') || 'balanced',
    activeTab: 'remote',
    e2ee: false,
    mixerOpen: false,
    drawColor: '#76DCB4',
    monitorIndex: 1,
    monitorCount: 1,
    sharedFile: null,
    lastSharedId: null,
    shakeEnabled: localStorage.getItem('remoteit_shake') === '1',
    deckOpen: false,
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
    const el = st.deckOpen && $('mDeckToast') ? $('mDeckToast') : $('mToast');
    const other = el.id === 'mDeckToast' ? $('mToast') : $('mDeckToast');
    if (other) other.hidden = true;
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

  function rawSendWan(method, path, body, timeoutMs = 15000) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Not connected'));
    const reqId = String(Date.now() + Math.random());
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(reqId); reject(new Error('PC timed out')); }, timeoutMs);
      pending.set(reqId, { resolve: (m) => { clearTimeout(t); resolve(m); }, reject: (e) => { clearTimeout(t); reject(e); } });
      ws.send(JSON.stringify({ type: 'cmd', reqId, method, path, body, timeoutMs }));
    });
  }

  async function e2eeHandshake() {
    e2eeReset();
    if (!window.crypto?.subtle) return false;
    const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const sid = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const cleanPin = String(st.pin || '').replace(/\D/g, '').slice(0, 6);
    const reqV = cleanPin.length === 6 ? 2 : 1;
    const res = await rawSendWan('POST', '/api/e2ee/hello', { sid, public_key: b64FromBytes(pubRaw), v: reqV }, 4000);
    if (res.status >= 400 || !res.data?.ok || !res.data?.public_key) return false;
    const peerRaw = bytesFromB64(res.data.public_key);
    const peerKey = await crypto.subtle.importKey('raw', peerRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peerKey }, kp.privateKey, 256));
    let keyMaterial = shared;
    if (res.data.v === 2 && cleanPin.length === 6) {
      const suffix = new TextEncoder().encode(`|remoteit|${cleanPin}`);
      keyMaterial = new Uint8Array(shared.length + suffix.length);
      keyMaterial.set(shared, 0);
      keyMaterial.set(suffix, shared.length);
    }
    const aesRaw = await crypto.subtle.digest('SHA-256', keyMaterial);
    e2eeKey = await crypto.subtle.importKey('raw', aesRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    e2eeSid = sid;
    st.e2ee = true;
    return true;
  }

  let reconnectTimer = null;
  let reconnectStart = 0;
  let reconnectAttempts = 0;
  let reconnectInFlight = false;
  let wsPingTimer = null;

  function stopReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    reconnectStart = 0;
    reconnectAttempts = 0;
    reconnectInFlight = false;
    st.reconnecting = false;
  }

  function detectDeviceName() {
    const ua = navigator.userAgent || '';
    let dev = 'Phone';
    if (/iPhone/i.test(ua)) dev = 'iPhone';
    else if (/iPad/i.test(ua)) dev = 'iPad';
    else if (/SM-[A-Z0-9]+|Samsung/i.test(ua)) dev = 'Samsung Galaxy';
    else if (/Pixel/i.test(ua)) dev = 'Google Pixel';
    else if (/Redmi|Xiaomi|POCO|Mi \d/i.test(ua)) dev = 'Xiaomi';
    else if (/OnePlus/i.test(ua)) dev = 'OnePlus';
    else if (/Huawei|HONOR/i.test(ua)) dev = 'Huawei';
    else if (/Android/i.test(ua)) dev = 'Android';
    else if (/Macintosh/i.test(ua)) dev = 'Mac';
    else if (/Windows/i.test(ua)) dev = 'Windows';
    let browser = '';
    if (/CriOS|Chrome/i.test(ua) && !/Edg|OPR/i.test(ua)) browser = 'Chrome';
    else if (/Safari/i.test(ua) && !/Chrome|CriOS/i.test(ua)) browser = 'Safari';
    else if (/Firefox|FxiOS/i.test(ua)) browser = 'Firefox';
    else if (/Edg/i.test(ua)) browser = 'Edge';
    return browser ? `${dev} · ${browser}` : dev;
  }

  // Purge any legacy trusted-device token from localStorage
  try { localStorage.removeItem('remoteit_trusted_device'); } catch {}

  function scheduleReconnect(reason) {
    if (st.mode !== 'wan' || !st.paired || !st.pin) return;
    if (document.hidden) {
      // Phone screen is locked; don't expire the session while sleeping
      st.reconnecting = true;
      return;
    }
    if (!reconnectStart) reconnectStart = Date.now();
    if (Date.now() - reconnectStart > 90000) {
      stopReconnect();
      st.paired = false;
      codeSlots.clear();
      toast(reason || 'PC went offline');
      render();
      return;
    }
    st.reconnecting = true;
    render();
    if (reconnectTimer || reconnectInFlight) return;
    const delay = reconnectAttempts === 0 ? 250 : Math.min(3000, 600 + reconnectAttempts * 600);
    reconnectTimer = setTimeout(async () => {
      reconnectTimer = null;
      if (st.mode !== 'wan' || !st.paired || !st.pin) return;
      reconnectInFlight = true;
      reconnectAttempts += 1;
      try {
        if (reconnectAttempts >= 2) closeWs();
        const sock = (ws && ws.readyState === WebSocket.OPEN) ? ws : await openWs();
        const info = await new Promise((resolve, reject) => {
          const waiter = {
            resolve: (v) => { clearTimeout(pt); resolve(v); },
            reject: (e) => { clearTimeout(pt); reject(e); },
          };
          const pt = setTimeout(() => {
            if (pairWaiter === waiter) pairWaiter = null;
            reject(new Error('Re-pair timed out'));
          }, 5000);
          pairWaiter = waiter;
          try {
            sock.send(JSON.stringify({ type: 'pair', code: st.pin, device: detectDeviceName() }));
          } catch (err) {
            clearTimeout(pt);
            if (pairWaiter === waiter) pairWaiter = null;
            reject(err);
          }
        });
        st.hostname = info.hostname || st.hostname;
        await e2eeHandshake().catch(() => {});
        stopReconnect();
        render();
        sendCmd('GET', '/api/status').then((s) => { applyStatus(s); render(); }).catch(() => {});
      } catch {
        reconnectInFlight = false;
        scheduleReconnect(reason);
      } finally {
        reconnectInFlight = false;
      }
    }, delay);
  }

  function closeWs() {
    clearInterval(wsPingTimer);
    wsPingTimer = null;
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
      sock.onopen = () => {
        clearTimeout(t);
        clearInterval(wsPingTimer);
        wsPingTimer = setInterval(() => {
          if (ws === sock && sock.readyState === WebSocket.OPEN && !document.hidden) {
            try { sock.send(JSON.stringify({ type: 'ping' })); } catch {}
          }
        }, 15000);
        resolve(sock);
      };
      sock.onerror = () => { clearTimeout(t); reject(new Error('Cannot reach WAN relay')); };
      sock.onclose = () => {
        if (ws !== sock) return;
        clearInterval(wsPingTimer);
        wsPingTimer = null;
        ws = null;
        e2eeReset();
        if (st.mode === 'wan' && st.paired && st.pin) {
          scheduleReconnect('PC disconnected');
        }
      };
      sock.onmessage = (ev) => {
        if (ws !== sock) return;
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'paired' && pairWaiter) { const w = pairWaiter; pairWaiter = null; w.resolve(m); }
        else if (m.type === 'pair_error' && pairWaiter) { const w = pairWaiter; pairWaiter = null; w.reject(new Error(m.detail || 'Pairing failed')); }
        else if (m.type === 'res' && m.reqId && pending.has(m.reqId)) {
          const p = pending.get(m.reqId); pending.delete(m.reqId); p.resolve(m);
        } else if (m.type === 'agent_offline') {
          e2eeReset();
          if (/rotated/i.test(String(m.detail || ''))) {
            stopReconnect();
            st.paired = false; codeSlots.clear(); toast('PC rotated pairing code'); render();
          } else {
            scheduleReconnect('PC went offline');
          }
        }
      };
    });
  }

  async function sendCmdOnce(method, path, body, timeoutMs = 15000) {
    if (st.mode === 'wan') {
      const key = e2eeKey;
      const sid = e2eeSid;
      if (key && sid) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const pt = encUtf8.encode(JSON.stringify({ method, path, body }));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt));
        const res = await rawSendWan('POST', '/api/e2ee/rpc', { sid, iv: b64FromBytes(iv), ct: b64FromBytes(ct) }, timeoutMs);
        if (res.status >= 400) {
          if (res.status === 401) e2eeReset();
          throw new Error(res.data?.detail || `HTTP ${res.status}`);
        }
        if (res.data?.e2ee && res.data.iv && res.data.ct) {
          const plainBuf = await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: bytesFromB64(res.data.iv) },
            key,
            bytesFromB64(res.data.ct)
          );
          const inner = JSON.parse(decUtf8.decode(plainBuf));
          if (inner.status >= 400) throw new Error(inner.data?.detail || `HTTP ${inner.status}`);
          return inner.data;
        }
        return res.data;
      }
      const res = await rawSendWan(method, path, body, timeoutMs);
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

  async function sendCmd(method, path, body, opts = {}) {
    const timeoutMs = opts.timeoutMs || 15000;
    try {
      return await sendCmdOnce(method, path, body, timeoutMs);
    } catch (err) {
      const msg = String(err?.message || '');
      const wsClosed = !ws || ws.readyState !== WebSocket.OPEN;
      const isConnLoss = wsClosed || /Not connected|Disconnected|Not paired|PC is offline|E2EE session expired/i.test(msg);
      if (st.mode === 'wan' && st.paired && st.pin && isConnLoss && !opts.noReconnect) {
        scheduleReconnect('Reconnecting');
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline && (!ws || ws.readyState !== WebSocket.OPEN || st.reconnecting)) {
          await new Promise((r) => setTimeout(r, 150));
        }
        if (ws && ws.readyState === WebSocket.OPEN && !st.reconnecting) {
          return await sendCmdOnce(method, path, body, timeoutMs);
        }
      }
      throw err;
    }
  }

  let volDragging = false;
  let lastVolEditAt = 0;
  let brightDragging = false;
  let lastBrightEditAt = 0;

  function applyStatus(s) {
    if (!volDragging && Date.now() - lastVolEditAt > 1800) {
      if (s.volume !== undefined && s.volume !== null) st.volume = Number(s.volume);
      st.muted = Boolean(s.muted);
    }
    if (!brightDragging && Date.now() - lastBrightEditAt > 3500) {
      if (s.brightness !== undefined && s.brightness !== null) st.brightness = Number(s.brightness);
    }
    st.cpu = Math.round(s.cpu_percent ?? st.cpu);
    st.cpuTemp = s.cpu_temp !== undefined && s.cpu_temp !== null ? Math.round(Number(s.cpu_temp)) : null;
    st.gpuName = s.gpu_name || null;
    st.gpu = s.gpu_percent !== undefined && s.gpu_percent !== null ? Math.round(Number(s.gpu_percent)) : null;
    st.gpuTemp = s.gpu_temp !== undefined && s.gpu_temp !== null ? Math.round(Number(s.gpu_temp)) : null;
    st.ram = Math.round(s.memory_percent ?? st.ram);
    st.battery = s.battery_percent ?? null;
    if (s.now_playing) st.nowPlaying = s.now_playing;
    st.blackout = Boolean(s.blackout);
    if (s.monitor_index) st.monitorIndex = Number(s.monitor_index);
    if (s.monitor_count) st.monitorCount = Number(s.monitor_count);
    if (s.power_timer) {
      st.timer = {
        active: Boolean(s.power_timer.active),
        action: s.power_timer.action || null,
        total: Number(s.power_timer.total_seconds || 0),
        remaining: Number(s.power_timer.remaining_seconds || 0),
      };
    }
    if (s.pomodoro) {
      st.pomodoro = {
        active: Boolean(s.pomodoro.active),
        label: s.pomodoro.label || 'FOCUS',
        remaining: Number(s.pomodoro.remaining_seconds || 0),
      };
    }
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
    async function wanPairOnce(fresh) {
      if (fresh) closeWs();
      const sock = await openWs();
      return await new Promise((resolve, reject) => {
        const waiter = {
          resolve: (v) => { clearTimeout(timer); resolve(v); },
          reject: (e) => { clearTimeout(timer); reject(e); },
        };
        const timer = setTimeout(() => {
          if (pairWaiter === waiter) pairWaiter = null;
          reject(new Error('Pairing timed out'));
        }, 5500);
        pairWaiter = waiter;
        try {
          sock.send(JSON.stringify({ type: 'pair', code, device: detectDeviceName() }));
        } catch (err) {
          clearTimeout(timer);
          if (pairWaiter === waiter) pairWaiter = null;
          reject(err);
        }
      });
    }

    try {
      if (st.mode === 'wan') {
        let info;
        try {
          info = await wanPairOnce(false);
        } catch (firstErr) {
          const msg = String(firstErr?.message || '');
          // Transient race: stale mobile socket or PC mid-250ms reconnect -> retry once cleanly
          if (/timed out|Disconnected|Cannot reach|No online PC/i.test(msg)) {
            await new Promise((r) => setTimeout(r, 650));
            info = await wanPairOnce(true);
          } else {
            throw firstErr;
          }
        }
        st.hostname = info.hostname || 'PC';
        await e2eeHandshake().catch(() => {});
      } else {
        const info = await sendCmd('POST', '/api/pair', { code, device: detectDeviceName() });
        st.hostname = info.hostname || 'PC';
      }
      codeSlots.setStatus('success');
      vibe([12, 40, 12]);
      sendCmd('GET', '/api/status').then((s) => { applyStatus(s); render(); }).catch(() => {});
      setTimeout(() => { st.paired = true; toast(`Paired with ${st.hostname}`); render(); loadInstalledApps(false).catch(() => {}); }, 650);
    } catch (err) {
      e2eeReset();
      st.paired = false;
      codeSlots.setStatus('error');
      setErr(err.message || 'No online PC found with that code');
    }
  }

  function unpair() {
    vibe(12);
    stopReconnect();
    if (st.mode === 'wan' && ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'unpair' })); } catch {}
    }
    e2eeReset();
    st.paired = false;
    st.pin = '';
    st.autoScreen = false;
    st.presRunning = false;
    st.pomodoro = { active: false, label: '', remaining: 0 };
    if (st.lastScreenUrl && st.lastScreenUrl.startsWith('blob:')) URL.revokeObjectURL(st.lastScreenUrl);
    if (st.lastCamUrl && st.lastCamUrl.startsWith('blob:')) URL.revokeObjectURL(st.lastCamUrl);
    st.lastScreenUrl = null;
    st.lastCamUrl = null;
    if (st.autoCam && typeof stopAutoCam === 'function') stopAutoCam();
    if (st.lockMedia) {
      st.lockMedia = false;
      const aud = $('mSilentAudio');
      if (aud) aud.pause();
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'none'; } catch {}
      }
    }
    if (st.deckOpen && typeof closeDeck === 'function') closeDeck(true);
    if (voiceAssistant && voiceAssistant.isOpen()) voiceAssistant.close();
    if (typeof resetDeckApps === 'function') resetDeckApps();
    codeSlots.clear();
    $('mScreenBox').textContent = 'Tap Refresh to capture your PC screen.';
    if ($('mSaveScreenBtn')) $('mSaveScreenBtn').hidden = true;
    if ($('mCamBox')) $('mCamBox').textContent = 'Tap Snap to capture from your PC webcam.';
    if ($('mSaveCamBtn')) $('mSaveCamBtn').hidden = true;
    toast('Unpaired');
    render();
  }

  async function vol(action, value) {
    vibe(8);
    lastVolEditAt = Date.now();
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

  async function startTimer(sec, actionOverride) {
    vibe(12);
    const act = actionOverride || st.timerAction;
    st.timerAction = act;
    st.timer = { active: true, action: act, total: sec, remaining: sec };
    toast(`${act} in ${fmt(sec)}`);
    render();
    if (st.mode === 'simulated') return;
    try {
      const d = await sendCmd('POST', '/api/power/timer', { action: act, seconds: sec });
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
    if (screenBusy || st.reconnecting) return;
    if (st.mode === 'simulated') {
      $('mScreenBox').innerHTML = `<div><strong style="color:var(--ink)">${esc(st.hostname)}</strong><div style="margin-top:4px">Simulated demo · Vol ${st.muted ? 'Muted' : st.volume + '%'}</div></div>`;
      return;
    }
    screenBusy = true;
    try {
      if (!silent) toast('Capturing…');
      let src = null;
      const q = encodeURIComponent(st.screenQuality || 'balanced');
      if (st.mode === 'lan') {
        const r = await fetch(`${st.lanUrl}/api/screen?q=${q}&t=${Date.now()}`, { headers: { 'X-RemoteIt-Pin': st.pin } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const blob = await r.blob();
        if (st.lastScreenUrl && st.lastScreenUrl.startsWith('blob:')) URL.revokeObjectURL(st.lastScreenUrl);
        src = URL.createObjectURL(blob);
      } else {
        const d = await sendCmd('GET', `/api/screen?q=${q}`, undefined, { timeoutMs: 20000, noReconnect: true });
        if (d.image_base64) src = `data:image/jpeg;base64,${d.image_base64}`;
      }
      if (src) {
        st.lastScreenUrl = src;
        const existing = $('mScreenImg');
        if (existing) {
          existing.src = src;
        } else {
          $('mScreenBox').innerHTML = `<img id="mScreenImg" src="${src}" alt="Live PC screen" draggable="false" />`;
        }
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
    if ($('mFilesTopBtn')) $('mFilesTopBtn').hidden = !st.paired;
    if ($('mDeckTopBtn')) $('mDeckTopBtn').hidden = !st.paired;
    if (!st.paired) {
      if ($('mFilesPage')) $('mFilesPage').hidden = true;
      if ($('mFileSheet')) $('mFileSheet').hidden = true;
      if ($('mFilePreview')) $('mFilePreview').hidden = true;
    }
    $('mDot').classList.toggle('is-on', st.paired && !st.reconnecting);
    $('mSub').textContent = st.paired
      ? (st.reconnecting ? `${st.hostname} · Reconnecting…` : `${st.hostname} · ${tag}`)
      : `${tag} · Not paired`;

    const vEl = $('mVolVal');
    vEl.textContent = st.muted ? 'MUTED' : `${st.volume}%`;
    vEl.classList.toggle('is-muted', st.muted);
    $('mVolSlider').value = String(st.muted ? 0 : st.volume);
    if (!brightDragging && $('mBrightSlider')) {
      $('mBrightSlider').value = String(st.brightness);
    }
    if ($('mBrightVal')) $('mBrightVal').textContent = `${st.brightness}%`;
    $('mMuteBtn').classList.toggle('is-danger', st.muted);
    const dm = $('mDeckMute');
    if (dm) {
      dm.textContent = st.muted ? 'MUTE' : `${st.volume}%`;
      dm.classList.toggle('is-danger', st.muted);
    }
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
    $('mAutoScreenBtn').classList.toggle('is-on', st.autoScreen);
    if ($('mCamIdxBtn')) $('mCamIdxBtn').textContent = `Cam ${st.camIndex + 1}`;
    if ($('mAutoCamBtn')) {
      $('mAutoCamBtn').textContent = st.autoCam ? 'Auto: On' : 'Auto: Off';
      $('mAutoCamBtn').classList.toggle('is-on', st.autoCam);
    }
    $('mDevHost').textContent = st.hostname;
    $('mDevMode').textContent = tag;
    $('mCpuTxt').textContent = `${st.cpu}%`;
    $('mRamTxt').textContent = `${st.ram}%`;
    $('mCpuBar').style.width = `${Math.min(100, st.cpu)}%`;
    $('mRamBar').style.width = `${Math.min(100, st.ram)}%`;

    const setTempPill = (el, temp) => {
      if (!el) return;
      if (temp === null || temp === undefined) { el.hidden = true; return; }
      el.textContent = `${temp}°C`;
      el.classList.toggle('is-warm', temp >= 70 && temp < 85);
      el.classList.toggle('is-hot', temp >= 85);
      el.hidden = false;
    };
    const simMode = st.mode === 'simulated';
    const cpuTemp = simMode ? 54 : st.cpuTemp;
    const gpuName = simMode ? 'RTX 4060' : st.gpuName;
    const gpuPct = simMode ? 34 : st.gpu;
    const gpuTemp = simMode ? 61 : st.gpuTemp;
    setTempPill($('mCpuTemp'), cpuTemp);
    const gpuWrap = $('mGpuWrap');
    if (gpuWrap) {
      const hasGpu = gpuName || gpuPct !== null || gpuTemp !== null;
      gpuWrap.hidden = !hasGpu;
      if (hasGpu) {
        if ($('mGpuLabel')) $('mGpuLabel').textContent = gpuName ? `GPU · ${gpuName.replace(/^NVIDIA GeForce\s+/i, '')}` : 'GPU';
        if ($('mGpuTxt')) $('mGpuTxt').textContent = gpuPct !== null ? `${gpuPct}%` : '';
        if ($('mGpuBar')) $('mGpuBar').style.width = `${Math.min(100, Math.max(0, gpuPct ?? 0))}%`;
        setTempPill($('mGpuTemp'), gpuTemp);
      }
    }

    if (st.battery !== null && st.battery !== undefined) {
      $('mBattRow').hidden = false;
      $('mBattTxt').textContent = `${st.battery}%`;
    } else {
      $('mBattRow').hidden = true;
    }

    const np = simMode
      ? { playing: true, source: 'Spotify', title: 'Blinding Lights', artist: 'The Weeknd' }
      : st.nowPlaying;
    const npEl = $('mNowPlaying');
    const isPlaying = Boolean(np && np.playing);
    const ppBtn = $('mPlayPauseBtn');
    if (ppBtn) {
      ppBtn.classList.toggle('is-playing', isPlaying);
      ppBtn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
      ppBtn.innerHTML = isPlaying
        ? '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.5" height="16" rx="1.4"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.4"/></svg>'
        : '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
    }
    const lockBtn = $('mLockMediaBtn');
    if (lockBtn) {
      lockBtn.textContent = st.lockMedia ? 'Lock Screen: On' : 'Lock Screen: Off';
      lockBtn.classList.toggle('is-on', st.lockMedia);
    }
    if (typeof syncMediaSession === 'function') syncMediaSession(np);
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
    boBtn.textContent = st.blackout ? 'Curtain: On — Wake Screen' : 'Curtain: Off — Black Out Screen';
    boBtn.classList.toggle('is-warn', st.blackout);

    const pomoBadge = $('mPomoBadge');
    const pomoHint = $('mPomoHint');
    if (pomoBadge && pomoHint) {
      const pActive = Boolean(st.pomodoro && st.pomodoro.active && st.pomodoro.remaining > 0);
      pomoBadge.hidden = !pActive;
      pomoHint.hidden = pActive;
      if (pActive) pomoBadge.textContent = `${st.pomodoro.label || 'FOCUS'} · ${fmt(st.pomodoro.remaining)}`;
      document.querySelectorAll('[data-pomo]').forEach((b) => {
        if (b.dataset.pomo === 'stop') return;
        const [, lbl] = b.dataset.pomo.split(':');
        b.classList.toggle('is-mint', pActive && st.pomodoro.label === lbl);
      });
    }

    $('mPresClock').textContent = fmt(st.presSec);
    $('mPresToggle').textContent = st.presRunning ? 'Pause' : 'Start';

    $('mE2eeBadge').hidden = !(st.paired && st.mode === 'wan' && st.e2ee);
    const monBtn = $('mMonBtn');
    monBtn.hidden = st.monitorCount <= 1;
    monBtn.textContent = `Mon ${st.monitorIndex}`;

    const rdCard = $('mRevDropCard');
    if (st.sharedFile && st.sharedFile.available && st.sharedFile.filename) {
      $('mRevDropName').textContent = st.sharedFile.filename;
      const kb = Math.max(1, Math.round((st.sharedFile.size || 0) / 1024));
      $('mRevDropSize').textContent = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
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
    const labels = { cinema: 'Cinema mode', sleep: 'Sleep mode (30m)', panic: 'Boss key: muted, paused & hidden' };
    toast(labels[name] || name);
    if (name === 'cinema') {
      st.volume = 75; st.muted = false; st.brightness = 35;
      if ($('mBrightSlider')) $('mBrightSlider').value = '35';
      if ($('mBrightVal')) $('mBrightVal').textContent = '35%';
    } else if (name === 'sleep') {
      st.volume = 20; st.muted = false; st.brightness = 15;
      if ($('mBrightSlider')) $('mBrightSlider').value = '15';
      if ($('mBrightVal')) $('mBrightVal').textContent = '15%';
      st.timer = { active: true, action: 'shutdown', total: 1800, remaining: 1800 };
    } else if (name === 'panic') {
      st.muted = true;
    }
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
    else if (t.dataset.media) {
      if (t.dataset.media === 'play_pause') {
        st.nowPlaying = { ...st.nowPlaying, playing: !st.nowPlaying?.playing };
        render();
      }
      run(`Media: ${t.dataset.media.replace('_', ' ')}`, 'POST', '/api/media', { action: t.dataset.media });
    }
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
      ['mouse', 'laser', 'draw', 'present'].forEach((m) => {
        const el = $(`pm-${m}`);
        if (el) el.style.display = m === st.padMode ? 'flex' : 'none';
      });
      if (st.padMode === 'draw') resizeDrawCanvas();
      if (st.padMode !== 'laser' && st.mode !== 'simulated') sendCmd('POST', '/api/laser', { active: false }).catch(() => {});
    } else if (t.dataset.pomo) {
      if (t.dataset.pomo === 'stop') {
        st.pomodoro = { active: false, label: '', remaining: 0 };
        render();
        run('Focus timer stopped', 'POST', '/api/pomodoro', { action: 'stop' });
      } else {
        const [mins, label] = t.dataset.pomo.split(':');
        const m = Number(mins) || 25;
        st.pomodoro = { active: true, label: label || 'FOCUS', remaining: m * 60 };
        render();
        run(`${m}m ${label}`, 'POST', '/api/pomodoro', { action: 'start', minutes: m, label });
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
      if (st.activeTab !== 'screen' && st.autoCam && typeof stopAutoCam === 'function') stopAutoCam();
      if (st.activeTab === 'screen' && st.paired) loadMonitors();
      if (st.activeTab === 'apps' && st.paired) loadWindows();
      if (st.activeTab === 'dev' && st.paired) loadAudioDevices();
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
      if (Math.abs(accScroll) >= 14) {
        const delta = accScroll > 0 ? -1 : 1;
        accScroll = 0;
        fireMouse({ action: 'scroll', delta });
      }
    }
    function schedule() { if (!flushT) flushT = setTimeout(flush, 12); }

    pad.addEventListener('touchstart', (e) => {
      e.preventDefault();
      if (e.touches.length === e.changedTouches.length) {
        startTime = Date.now();
        moved = 0;
        maxFingers = 0;
      }
      maxFingers = Math.max(maxFingers, e.touches.length);
      if (e.touches.length === 1) {
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
      } else if (e.touches.length >= 2) {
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
      if (e.touches.length === 1) {
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
      } else if (e.touches.length === 0) {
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
    if (st.mode !== 'simulated') setTimeout(() => captureScreen(true), 180);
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

  // Voice Control (Advanced Hybrid AI Multilingual Assistant with CrystalizedBall)
  let voiceAssistant = null;
  if (typeof window.createVoiceAssistant === 'function') {
    voiceAssistant = window.createVoiceAssistant({
      getState: () => st,
      vol,
      run,
      sendCmd,
      startTimer,
      cancelTimer,
      runScene,
      setBlackout: async (active) => {
        st.blackout = Boolean(active);
        render();
        if (st.mode !== 'simulated') await sendCmd('POST', '/api/blackout', { active: st.blackout });
      },
      setBrightness: async (level) => {
        st.brightness = level;
        if ($('mBrightSlider')) $('mBrightSlider').value = String(level);
        if ($('mBrightVal')) $('mBrightVal').textContent = `${level}%`;
        if (st.mode !== 'simulated') await sendCmd('POST', '/api/brightness', { level });
      },
      ensureInstalledApps: async () => {
        if (!installedAppsLoaded) await loadInstalledApps(false);
        return installedApps;
      },
      switchTab: (tabName) => {
        const btn = $('mTabs')?.querySelector(`[data-mtab="${tabName}"]`);
        if (btn) btn.click();
      },
      openDeck: (fromHistory) => {
        if (typeof openDeck === 'function') openDeck(fromHistory);
      },
      captureScreen: async () => {
        if (typeof captureScreen === 'function') await captureScreen(false);
      },
      snapWebcam: async () => {
        $('mSnapCamBtn')?.click();
      },
      getMacros: () => (typeof macros !== 'undefined' && Array.isArray(macros) ? macros : []),
      getWolMac: () => {
        try {
          return ($('mWolInput')?.value || localStorage.getItem('remoteit_wol_mac') || '').trim();
        } catch {
          return ($('mWolInput')?.value || '').trim();
        }
      },
      getRelayBase: () => st.relayUrl || DEFAULT_RELAY,
      vibe,
      toast,
    });
    $('mVoiceBtn')?.addEventListener('click', () => voiceAssistant.open(true));
    $('mVoiceDockBtn')?.addEventListener('click', () => voiceAssistant.open(true));
  }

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

  // Quick Drop File Upload (no size limit — streams >8 MB files in 4 MB chunks)
  const blobToBase64 = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });

  $('mFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const openAfter = $('mDropOpenChk').checked;
    $('mDropLabel').textContent = `Sending ${file.name}…`;
    if (st.mode === 'simulated') {
      setTimeout(() => { $('mDropLabel').textContent = 'Choose Photo or File'; toast(`Sent ${file.name} (Demo)`); }, 500);
      return;
    }
    try {
      const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks
      let res;
      if (file.size <= CHUNK_SIZE * 2) {
        const b64 = await blobToBase64(file);
        res = await sendCmd('POST', '/api/upload', {
          filename: file.name,
          data_base64: b64,
          open_after: openAfter,
        }, { timeoutMs: 300000, noReconnect: true });
      } else {
        const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
        const uploadId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        let fallbackSingle = false;
        for (let idx = 0; idx < totalChunks; idx += 1) {
          const pct = Math.round((idx / totalChunks) * 100);
          $('mDropLabel').textContent = `Sending ${file.name} · ${pct}%`;
          const slice = file.slice(idx * CHUNK_SIZE, Math.min(file.size, (idx + 1) * CHUNK_SIZE));
          const b64 = await blobToBase64(slice);
          try {
            res = await sendCmd('POST', '/api/upload/chunk', {
              upload_id: uploadId,
              filename: file.name,
              chunk_index: idx,
              total_chunks: totalChunks,
              data_base64: b64,
              open_after: openAfter,
            }, { timeoutMs: 120000, noReconnect: true });
          } catch (chunkErr) {
            if (idx === 0 && /404|not found|unknown/i.test(String(chunkErr?.message || ''))) {
              fallbackSingle = true;
              break;
            }
            throw chunkErr;
          }
        }
        if (fallbackSingle) {
          $('mDropLabel').textContent = `Sending ${file.name}…`;
          const b64 = await blobToBase64(file);
          res = await sendCmd('POST', '/api/upload', {
            filename: file.name,
            data_base64: b64,
            open_after: openAfter,
          }, { timeoutMs: 300000, noReconnect: true });
        }
      }
      vibe([10, 30, 10]);
      toast(`Saved ${(res && res.filename) || file.name} to Downloads`);
    } catch (err) { toast(err.message); }
    finally { $('mDropLabel').textContent = 'Choose Photo or File'; }
  });

  // Brightness (live throttled while dragging)
  let brightLiveT = 0;
  let brightPending = null;
  $('mBrightSlider').addEventListener('pointerdown', () => { brightDragging = true; });
  $('mBrightSlider').addEventListener('pointerup', () => { brightDragging = false; lastBrightEditAt = Date.now(); });
  $('mBrightSlider').addEventListener('pointercancel', () => { brightDragging = false; });
  $('mBrightSlider').addEventListener('input', (e) => {
    brightDragging = true;
    lastBrightEditAt = Date.now();
    st.brightness = Number(e.target.value);
    $('mBrightVal').textContent = `${st.brightness}%`;
    if (st.mode !== 'simulated') {
      brightPending = st.brightness;
      if (!brightLiveT) {
        brightLiveT = setTimeout(() => {
          brightLiveT = 0;
          if (brightPending !== null) {
            const lv = brightPending; brightPending = null;
            sendCmd('POST', '/api/brightness', { level: lv }, { noReconnect: true }).catch(() => {});
          }
        }, 80);
      }
    }
  });
  $('mBrightSlider').addEventListener('change', (e) => {
    brightDragging = false;
    lastBrightEditAt = Date.now();
    if (brightLiveT) { clearTimeout(brightLiveT); brightLiveT = 0; }
    brightPending = null;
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
      if (!flushT) flushT = setTimeout(sendLaser, 14);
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

  let volLiveT = 0;
  let volPending = null;
  $('mVolSlider').addEventListener('pointerdown', () => { volDragging = true; });
  $('mVolSlider').addEventListener('pointerup', () => { volDragging = false; lastVolEditAt = Date.now(); });
  $('mVolSlider').addEventListener('pointercancel', () => { volDragging = false; });
  $('mVolSlider').addEventListener('change', (e) => {
    volDragging = false;
    lastVolEditAt = Date.now();
    if (volLiveT) { clearTimeout(volLiveT); volLiveT = 0; }
    volPending = null;
    vol('set', Number(e.target.value));
  });
  $('mVolSlider').addEventListener('input', (e) => {
    volDragging = true;
    lastVolEditAt = Date.now();
    st.volume = Number(e.target.value);
    if (st.volume > 0) st.muted = false;
    render();
    if (st.mode !== 'simulated') {
      volPending = st.volume;
      if (!volLiveT) {
        volLiveT = setTimeout(() => {
          volLiveT = 0;
          if (volPending !== null) {
            const v = volPending; volPending = null;
            sendCmd('POST', '/api/volume', { action: 'set', value: v }, { noReconnect: true }).catch(() => {});
          }
        }, 55);
      }
    }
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
    const mins = parseInt($('mCustomMins').value || '1', 10);
    if (!Number.isFinite(mins) || mins < 1) {
      toast('Enter a valid number of minutes');
      return;
    }
    startTimer(Math.min(1440, mins) * 60);
  });
  $('mCancelTimerBtn').addEventListener('click', cancelTimer);
  $('mUnpairBtn').addEventListener('click', unpair);
  $('mUnpairTop').addEventListener('click', unpair);
  $('mRefreshScreenBtn').addEventListener('click', () => captureScreen(false));
  const QUAL_ORDER = ['fast', 'balanced', 'hd'];
  const QUAL_LABEL = { fast: 'Fast', balanced: 'Bal', hd: 'HD' };
  const syncScreenQualBtn = () => {
    const b = $('mScreenQualBtn');
    if (!b) return;
    b.textContent = QUAL_LABEL[st.screenQuality] || 'Bal';
    b.classList.toggle('is-on', st.screenQuality === 'hd');
  };
  syncScreenQualBtn();
  if ($('mScreenQualBtn')) {
    $('mScreenQualBtn').addEventListener('click', () => {
      vibe(8);
      const idx = QUAL_ORDER.indexOf(st.screenQuality);
      st.screenQuality = QUAL_ORDER[(idx + 1) % QUAL_ORDER.length];
      try { localStorage.setItem('remoteit_screen_qual', st.screenQuality); } catch {}
      syncScreenQualBtn();
      toast(`Screen quality: ${st.screenQuality.toUpperCase()}`);
      if (st.paired) captureScreen(true);
    });
  }

  $('mAutoScreenBtn').addEventListener('click', () => {
    st.autoScreen = !st.autoScreen;
    if (st.autoScreen && st.autoCam && typeof stopAutoCam === 'function') stopAutoCam();
    render();
    if (st.autoScreen) captureScreen(true);
  });

  // Auto-screen loop (adaptive by quality mode; guarded by screenBusy)
  let lastAutoScreenAt = 0;
  setInterval(() => {
    if (!st.paired || st.mode === 'simulated' || !st.autoScreen || st.activeTab !== 'screen' || st.reconnecting || document.hidden) return;
    const isFast = st.screenQuality === 'fast';
    const isHd = st.screenQuality === 'hd';
    const gap = st.mode === 'lan'
      ? (isFast ? 160 : isHd ? 380 : 220)
      : (isFast ? 320 : isHd ? 750 : 450);
    if (Date.now() - lastAutoScreenAt < gap) return;
    lastAutoScreenAt = Date.now();
    captureScreen(true);
  }, 120);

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
    if (st.pomodoro.active) {
      st.pomodoro.remaining -= 1;
      if (st.pomodoro.remaining <= 0) {
        const doneLabel = st.pomodoro.label || 'FOCUS';
        st.pomodoro = { active: false, label: '', remaining: 0 };
        vibe([80, 60, 80]);
        toast(`${doneLabel} done!`);
      }
      render();
    }
    if (st.mode === 'wan' && ws && ws.readyState === WebSocket.OPEN && tick % 15 === 0) {
      try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
    }
    if (st.paired && st.mode !== 'simulated' && !st.reconnecting && !document.hidden && !screenBusy && tick % 5 === 0) {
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
                const body = `${st.hostname} CPU dropped to ${st.cpu}%`;
                try {
                  new Notification('RemoteIt', { body });
                } catch {
                  navigator.serviceWorker?.ready
                    .then((reg) => reg.showNotification('RemoteIt', { body }))
                    .catch(() => {});
                }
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
    if (st.deckOpen && typeof renderDeck === 'function') renderDeck();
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

  // --- Dedicated Landscape Stream Deck ---
  const DECK_PALETTE = ['#76DCB4', '#38BDF8', '#818CF8', '#F472B6', '#FB923C', '#FBBF24', '#34D399', '#A78BFA', '#60A5FA', '#F87171'];
  const BRAND_STYLES = [
    [/chrome/i, 'C', '#FBBC05'],
    [/edge/i, 'E', '#0EA5E9'],
    [/firefox/i, 'FF', '#FF7139'],
    [/brave/i, 'B', '#FB542B'],
    [/opera/i, 'O', '#FF1B2D'],
    [/arc\b/i, 'A', '#6366F1'],
    [/visual studio code|vs ?code/i, '<>', '#38BDF8'],
    [/visual studio/i, 'VS', '#A855F7'],
    [/cursor/i, 'CR', '#E2E8F0'],
    [/pycharm/i, 'PC', '#21D789'],
    [/intellij/i, 'IJ', '#FE315D'],
    [/webstorm/i, 'WS', '#00CDD7'],
    [/android studio/i, 'AS', '#3DDC84'],
    [/discord/i, 'D', '#5865F2'],
    [/spotify/i, '♪', '#1DB954'],
    [/telegram/i, 'TG', '#26A5E4'],
    [/whatsapp/i, 'WA', '#25D366'],
    [/steam/i, 'ST', '#66C0F4'],
    [/epic games/i, 'EG', '#E2E8F0'],
    [/riot|valorant/i, 'V', '#FF4655'],
    [/league of legends/i, 'LoL', '#C89B3C'],
    [/obs\b/i, '●', '#94A3B8'],
    [/photoshop/i, 'Ps', '#31A8FF'],
    [/premiere/i, 'Pr', '#9999FF'],
    [/after effects/i, 'Ae', '#9999FF'],
    [/illustrator/i, 'Ai', '#FF9A00'],
    [/lightroom/i, 'Lr', '#31A8FF'],
    [/blender/i, 'BL', '#EA7600'],
    [/figma/i, 'F', '#A259FF'],
    [/notion/i, 'N', '#F8FAFC'],
    [/obsidian/i, 'OB', '#8B5CF6'],
    [/slack/i, 'SL', '#E01E5A'],
    [/zoom/i, 'Z', '#2D8CFF'],
    [/teams/i, 'T', '#6264A7'],
    [/vlc/i, '▲', '#FF8800'],
    [/audacity/i, 'AU', '#3B82F6'],
    [/powershell/i, 'PS', '#3B82F6'],
    [/terminal|command prompt|cmd/i, '>_', '#76DCB4'],
    [/github/i, 'GH', '#E2E8F0'],
    [/git\b/i, 'G', '#F05032'],
    [/docker/i, 'DK', '#2496ED'],
    [/postman/i, 'PM', '#FF6C37'],
    [/word\b/i, 'W', '#2B579A'],
    [/excel\b/i, 'X', '#217346'],
    [/powerpoint/i, 'P', '#D24726'],
    [/outlook/i, 'O', '#0078D4'],
    [/onenote/i, 'ON', '#7719AA'],
    [/calculator/i, '±', '#F59E0B'],
    [/notepad|notes/i, 'N', '#E2E8F0'],
    [/paint/i, 'PT', '#F472B6'],
    [/explorer|files/i, 'F', '#60A5FA'],
    [/settings/i, '⚙', '#94A3B8'],
    [/7-?zip|winrar/i, 'ZIP', '#FBBF24'],
    [/youtube/i, '▶', '#FF4E45'],
    [/netflix/i, 'N', '#E50914'],
    [/google/i, 'G', '#4285F4'],
    [/capcut/i, 'CC', '#F8FAFC'],
    [/davinci/i, 'DR', '#38BDF8'],
    [/unity/i, 'U', '#CBD5E1'],
    [/unreal/i, 'UE', '#CBD5E1'],
    [/minecraft/i, 'MC', '#4ADE80'],
  ];
  const DEMO_INSTALLED_APPS = [
    { id: 'inst:demo-chrome', name: 'Google Chrome', category: 'Web', source: 'installed', running: true },
    { id: 'inst:demo-vscode', name: 'VS Code', category: 'Dev', source: 'installed', running: true },
    { id: 'inst:demo-spotify', name: 'Spotify', category: 'Media', source: 'installed', running: true },
    { id: 'inst:demo-discord', name: 'Discord', category: 'Social', source: 'installed', running: true },
    { id: 'inst:demo-steam', name: 'Steam', category: 'Games', source: 'installed', running: false },
    { id: 'inst:demo-obs', name: 'OBS Studio', category: 'Media', source: 'installed', running: false },
    { id: 'inst:demo-telegram', name: 'Telegram', category: 'Social', source: 'installed', running: false },
    { id: 'inst:demo-figma', name: 'Figma', category: 'Design', source: 'installed', running: false },
    { id: 'inst:demo-valorant', name: 'VALORANT', category: 'Games', source: 'installed', running: false },
    { id: 'inst:demo-ps', name: 'Photoshop', category: 'Design', source: 'installed', running: false },
    { id: 'inst:demo-pr', name: 'Premiere Pro', category: 'Media', source: 'installed', running: false },
    { id: 'inst:demo-blender', name: 'Blender', category: 'Design', source: 'installed', running: false },
    { id: 'inst:demo-notion', name: 'Notion', category: 'Tools', source: 'installed', running: false },
    { id: 'inst:demo-vlc', name: 'VLC Media Player', category: 'Media', source: 'installed', running: false },
    { id: 'inst:demo-terminal', name: 'Windows Terminal', category: 'Dev', source: 'installed', running: true },
    { id: 'inst:demo-docker', name: 'Docker Desktop', category: 'Dev', source: 'installed', running: false },
    { id: 'inst:demo-word', name: 'Microsoft Word', category: 'Office', source: 'installed', running: false },
    { id: 'inst:demo-explorer', name: 'File Explorer', category: 'Tools', source: 'installed', running: false },
  ];

  const normKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  function styleForApp(name, id) {
    const builtIn = APPS.find((a) => a.id === id);
    if (builtIn) return { abbr: builtIn.abbr, tint: builtIn.tint };
    for (const [re, abbr, tint] of BRAND_STYLES) {
      if (re.test(name)) return { abbr, tint };
    }
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    const tint = DECK_PALETTE[h % DECK_PALETTE.length];
    const words = String(name || '?').trim().split(/[\s\-_]+/).filter(Boolean);
    const abbr = words.length >= 2
      ? (words[0][0] + words[1][0]).toUpperCase()
      : String(name || '?').slice(0, 2).toUpperCase();
    return { abbr, tint };
  }

  let installedApps = [];
  let installedAppsLoaded = false;
  let installedAppsLoading = false;
  let deckFilter = 'all';
  let deckPinMode = false;
  let deckCcw = false;
  let deckOrientTimer = null;
  let deckPins = new Set();
  try {
    const rawPins = localStorage.getItem('remoteit_deck_pins');
    const parsedPins = rawPins ? JSON.parse(rawPins) : [];
    if (Array.isArray(parsedPins)) deckPins = new Set(parsedPins.map(String));
  } catch {}
  function saveDeckPins() {
    try { localStorage.setItem('remoteit_deck_pins', JSON.stringify([...deckPins])); } catch {}
  }
  function resetDeckApps() {
    installedApps = [];
    installedAppsLoaded = false;
    installedAppsLoading = false;
  }

  function syncDeckOrientation() {
    if (!st.deckOpen) return;
    const stage = $('mDeckStage');
    const rotBtn = $('mDeckRotate');
    if (!stage) return;
    const isPortrait = window.innerHeight > window.innerWidth;
    stage.classList.toggle('is-rotated', isPortrait);
    stage.classList.toggle('is-ccw', isPortrait && deckCcw);
    if (rotBtn) rotBtn.hidden = !isPortrait;
  }

  async function loadInstalledApps(forceRefresh = false) {
    if (installedAppsLoading) return;
    if (st.mode === 'simulated') {
      installedApps = DEMO_INSTALLED_APPS.slice();
      installedAppsLoaded = true;
      renderDeck();
      if (forceRefresh) toast(`Loaded ${installedApps.length} demo apps`);
      return;
    }
    if (!st.paired) return;
    if (installedAppsLoaded && !forceRefresh) {
      renderDeck();
      return;
    }
    installedAppsLoading = true;
    const cnt = $('mDeckCount');
    if (cnt) cnt.textContent = 'Scanning PC…';
    if (!installedAppsLoaded) {
      $('mDeckGrid').innerHTML = '<div class="deck-empty">Scanning apps on your PC…</div>';
    }
    try {
      const d = await sendCmd('GET', forceRefresh ? '/api/apps/installed?refresh=1' : '/api/apps/installed');
      installedApps = Array.isArray(d.apps) ? d.apps : [];
      installedAppsLoaded = true;
      if (forceRefresh) toast(`Found ${installedApps.length} apps`);
    } catch {
      // Fallback gracefully if connected to an older RemoteIt desktop agent
      installedApps = APPS.map((a) => ({ id: a.id, name: a.name, category: a.category, source: 'default', running: false }));
      installedAppsLoaded = true;
      if (forceRefresh) toast('Update PC app to scan all installed apps');
    } finally {
      installedAppsLoading = false;
      renderDeck();
    }
  }

  const BRAND_SVGS = [
    [/youtube/i, '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M23 7.1a3 3 0 0 0-2.1-2.1C19 4.5 12 4.5 12 4.5s-7 0-8.9.5A3 3 0 0 0 1 7.1C.5 9 .5 12 .5 12s0 3 .5 4.9a3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1c.5-1.9.5-4.9.5-4.9s0-3-.5-4.9ZM9.7 15.2V8.8L15.6 12l-5.9 3.2Z"/></svg>'],
    [/spotify/i, '<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.6 14.4a.75.75 0 0 1-1 .25c-2.8-1.7-6.3-2.1-10.5-1.15a.75.75 0 1 1-.33-1.46c4.6-1.05 8.5-.6 11.6 1.3a.75.75 0 0 1 .23 1.06Zm1.2-2.7a.9.9 0 0 1-1.24.3c-3.2-1.95-8-2.5-11.8-1.36a.9.9 0 0 1-.52-1.72c4.3-1.3 9.6-.68 13.26 1.54.42.26.56.82.3 1.24Zm.1-2.8C14.1 8.65 7.8 8.45 4.16 9.55a1.05 1.05 0 1 1-.61-2.01c4.18-1.27 11.1-1.02 15.48 1.58a1.05 1.05 0 0 1-1.13 1.78Z"/></svg>'],
    [/discord/i, '<svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor"><path d="M19.3 5.3A16.5 16.5 0 0 0 15.2 4c-.2.3-.4.8-.5 1.1a15.3 15.3 0 0 0-5.4 0C9.2 4.8 9 4.3 8.8 4a16.4 16.4 0 0 0-4.1 1.3C2.1 9.2 1.4 13 1.8 16.7a16.7 16.7 0 0 0 5 2.5c.4-.5.8-1.1 1.1-1.8-.6-.2-1.2-.5-1.7-.9l.4-.3c3.3 1.5 6.9 1.5 10.2 0l.4.3c-.5.4-1.1.7-1.7.9.3.7.7 1.3 1.1 1.8a16.6 16.6 0 0 0 5-2.5c.4-4.3-.7-8.1-2.3-11.4ZM8.7 14.4c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z"/></svg>'],
    [/chrome/i, '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><line x1="12" y1="8.5" x2="20.5" y2="8.5"/><line x1="9" y1="13.7" x2="4.7" y2="6.3"/><line x1="15" y1="13.7" x2="10.8" y2="20.9"/></svg>'],
    [/google/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5a4.7 4.7 0 0 1-2 3.1v2.6h3.3c1.9-1.8 3-4.4 3-7.5Z"/><path d="M12 22c2.7 0 5-.9 6.7-2.4l-3.3-2.6c-.9.6-2.1 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.9v2.7A10 10 0 0 0 12 22Z"/><path d="M6.3 13.8a6 6 0 0 1 0-3.6V7.5H2.9a10 10 0 0 0 0 9l3.4-2.7Z"/><path d="M12 6c1.5 0 2.8.5 3.9 1.5l2.9-2.9A10 10 0 0 0 2.9 7.5l3.4 2.7C7.1 7.8 9.4 6 12 6Z"/></svg>'],
    [/visual studio code|vs ?code/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 7 3 12 8 17"/><polyline points="16 7 21 12 16 17"/><line x1="13.5" y1="5" x2="10.5" y2="19"/></svg>'],
    [/terminal|powershell|cmd/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>'],
    [/steam/i, '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="15" cy="9.5" r="2.5"/><circle cx="9.5" cy="15" r="2"/><line x1="13" y1="11.5" x2="11" y2="13.5"/></svg>'],
    [/telegram/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>'],
    [/whatsapp/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/></svg>'],
    [/obs\b/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/></svg>'],
    [/figma/i, '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 3h3v6H9a3 3 0 0 1 0-6Z"/><path d="M12 3h3a3 3 0 0 1 0 6h-3V3Z"/><path d="M9 9h3v6H9a3 3 0 0 1 0-6Z"/><circle cx="15" cy="12" r="3"/><path d="M9 15h3v3a3 3 0 1 1-3-3Z"/></svg>'],
    [/calculator/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="11" x2="8" y2="11.01"/><line x1="12" y1="11" x2="12" y2="11.01"/><line x1="16" y1="11" x2="16" y2="11.01"/><line x1="8" y1="15" x2="8" y2="15.01"/><line x1="12" y1="15" x2="12" y2="15.01"/><line x1="16" y1="15" x2="16" y2="18"/></svg>'],
    [/notepad|notes/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>'],
    [/explorer|files/i, '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2Z"/></svg>'],
  ];

  function brandSvgFor(name) {
    for (const [re, svg] of BRAND_SVGS) {
      if (re.test(name)) return svg;
    }
    return null;
  }

  function buildDeckItems() {
    const items = [];
    const seen = new Set();
    for (const a of installedApps) {
      const k = normKey(a.name);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const s = styleForApp(a.name, a.id);
      items.push({
        key: `app:${a.id}`,
        kind: 'app',
        id: a.id,
        name: a.name,
        category: a.category || 'App',
        source: a.source || 'installed',
        running: Boolean(a.running),
        icon: typeof a.icon === 'string' && a.icon.startsWith('data:image/') ? a.icon : null,
        svg: brandSvgFor(a.name),
        abbr: s.abbr,
        tint: s.tint,
        pinned: deckPins.has(`app:${a.id}`),
      });
    }
    // Append quick default web apps (e.g. Google, YouTube) if not already present
    for (const a of APPS) {
      const k = normKey(a.name);
      if (seen.has(k)) continue;
      if (installedApps.some((x) => normKey(x.name).includes(k) && k.length >= 4)) continue;
      seen.add(k);
      items.push({
        key: `app:${a.id}`,
        kind: 'app',
        id: a.id,
        name: a.name,
        category: a.category || 'Quick',
        source: 'default',
        running: false,
        icon: null,
        svg: brandSvgFor(a.name),
        abbr: a.abbr,
        tint: a.tint,
        pinned: deckPins.has(`app:${a.id}`),
      });
    }
    macros.forEach((m, idx) => {
      const key = `macro:${m.label}:${m.value}`;
      const isUrl = /^https?:\/\//i.test(m.value);
      items.push({
        key,
        kind: 'macro',
        macroIdx: idx,
        name: m.label,
        value: m.value,
        running: false,
        icon: null,
        svg: null,
        abbr: isUrl ? '↗' : '⌘',
        tint: isUrl ? '#38BDF8' : '#76DCB4',
        pinned: deckPins.has(key),
      });
    });
    return items;
  }

  function renderDeck() {
    const grid = $('mDeckGrid');
    const cnt = $('mDeckCount');
    if (!grid) return;
    const q = ($('mDeckSearch')?.value || '').trim().toLowerCase();
    const all = buildDeckItems();
    const appTotal = all.filter((x) => x.kind === 'app').length;
    const filtered = all.filter((item) => {
      if (deckFilter === 'apps' && item.kind !== 'app') return false;
      if (deckFilter === 'macros' && item.kind !== 'macro') return false;
      if (deckFilter === 'running' && !item.running) return false;
      if (q && !item.name.toLowerCase().includes(q) && !(item.category || '').toLowerCase().includes(q)) return false;
      return true;
    });
    filtered.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const aCust = a.source === 'custom';
      const bCust = b.source === 'custom';
      if (aCust !== bCust) return aCust ? -1 : 1;
      if (a.running !== b.running) return a.running ? -1 : 1;
      if (a.kind !== b.kind && deckFilter === 'all') return a.kind === 'macro' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    if (cnt) {
      cnt.textContent = `${st.hostname} · ${appTotal} apps · ${macros.length} macros`;
    }
    grid.classList.toggle('deck-pin-mode', deckPinMode);
    if (!filtered.length) {
      const emptyMsg = deckFilter === 'running'
        ? 'No matching running apps detected.'
        : deckFilter === 'macros'
          ? 'No macros yet. Tap + Macro above.'
          : 'No apps match your filter.';
      grid.innerHTML = `<div class="deck-empty">${esc(emptyMsg)}</div>`;
      return;
    }
    grid.innerHTML = filtered.map((item) => {
      const dataAttr = item.kind === 'app'
        ? `data-dapp="${esc(item.id)}" data-dname="${esc(item.name)}"`
        : `data-dmacro="${item.macroIdx}"`;
      const leftBadge = item.pinned
        ? '<span class="deck-pin-dot" aria-hidden="true">★</span>'
        : item.kind === 'macro'
          ? '<span class="deck-tag">KEY</span>'
          : item.source === 'custom'
            ? '<span class="deck-tag">PC</span>'
            : '';
      const rightBadge = deckPinMode && item.kind === 'macro'
        ? `<span class="deck-key-del" role="button" tabindex="0" data-dmacro-del="${item.macroIdx}" aria-label="Remove macro">×</span>`
        : item.running
          ? '<span class="deck-run" title="Running"></span>'
          : '';
      const icoHtml = item.icon
        ? `<span class="deck-ico has-img"><img class="deck-logo" src="${item.icon}" alt="" loading="lazy" /></span>`
        : item.svg
          ? `<span class="deck-ico" style="color:${item.tint};border-color:${item.tint}38;background:${item.tint}18">${item.svg}</span>`
          : `<span class="deck-ico" style="color:${item.tint};border-color:${item.tint}38;background:${item.tint}18">${esc(item.abbr)}</span>`;
      return `<button type="button" class="deck-key${item.pinned ? ' is-pinned' : ''}" data-dkey="${esc(item.key)}" ${dataAttr}>
        ${leftBadge}${rightBadge}
        ${icoHtml}
        <span class="deck-name">${esc(item.name)}</span>
      </button>`;
    }).join('');
  }

  async function openDeck(fromHistory = false) {
    if (!st.paired) {
      toast('Pair a PC first');
      return;
    }
    vibe(10);
    st.deckOpen = true;
    document.body.classList.add('deck-open');
    const page = $('mDeckPage');
    page.hidden = false;
    $('mToast').hidden = true;
    if (!fromHistory && location.hash !== '#deck') {
      try { history.pushState({ deck: true }, '', '#deck'); } catch {}
    }
    // Request fullscreen + lock to landscape on supported mobile browsers (e.g. Android Chrome)
    try {
      const fsEl = document.documentElement;
      if (!document.fullscreenElement && fsEl.requestFullscreen) {
        await fsEl.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      }
      if (screen.orientation && typeof screen.orientation.lock === 'function') {
        await screen.orientation.lock('landscape').catch(() => {});
      }
    } catch {}
    syncDeckOrientation();
    clearTimeout(deckOrientTimer);
    deckOrientTimer = setTimeout(syncDeckOrientation, 220);
    render();
    renderDeck();
    loadInstalledApps(true);
  }

  function closeDeck(skipHistory = false) {
    if (!st.deckOpen) return;
    vibe(8);
    st.deckOpen = false;
    deckPinMode = false;
    clearTimeout(deckOrientTimer);
    document.body.classList.remove('deck-open');
    $('mDeckPage').hidden = true;
    $('mDeckStage').classList.remove('is-rotated', 'is-ccw');
    $('mDeckMacroForm').hidden = true;
    $('mDeckPinMode').classList.remove('is-on');
    $('mDeckAddMacro').classList.remove('is-on');
    try {
      if (screen.orientation && typeof screen.orientation.unlock === 'function') {
        screen.orientation.unlock();
      }
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {}
    if (!skipHistory) {
      try {
        if (history.state && history.state.deck) history.back();
        else if (location.hash === '#deck') history.replaceState(null, '', location.pathname + location.search);
      } catch {}
    }
  }

  $('mDeckLaunchBtn').addEventListener('click', () => openDeck(false));
  $('mDeckTopBtn').addEventListener('click', () => openDeck(false));
  $('mDeckExit').addEventListener('click', () => closeDeck(false));
  $('mDeckSearch').addEventListener('input', renderDeck);
  $('mDeckRefresh').addEventListener('click', () => { vibe(8); loadInstalledApps(true); });
  $('mDeckRotate').addEventListener('click', () => {
    vibe(8);
    deckCcw = !deckCcw;
    syncDeckOrientation();
  });
  $('mDeckPinMode').addEventListener('click', () => {
    vibe(8);
    deckPinMode = !deckPinMode;
    $('mDeckPinMode').classList.toggle('is-on', deckPinMode);
    toast(deckPinMode ? 'Tap any tile to pin / unpin' : 'Pin mode off');
    renderDeck();
  });
  $('mDeckAddMacro').addEventListener('click', () => {
    vibe(8);
    const f = $('mDeckMacroForm');
    f.hidden = !f.hidden;
    $('mDeckAddMacro').classList.toggle('is-on', !f.hidden);
    if (!f.hidden) $('mDeckMacroLabel').focus();
  });
  $('mDeckMacroCancel').addEventListener('click', () => {
    $('mDeckMacroForm').hidden = true;
    $('mDeckAddMacro').classList.remove('is-on');
  });
  $('mDeckMacroForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const label = $('mDeckMacroLabel').value.trim();
    const value = $('mDeckMacroValue').value.trim();
    if (!label || !value) return;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) && !/^https?:\/\//i.test(value)) {
      return toast('Only http:// or https:// URLs are allowed');
    }
    macros.push({ label, value });
    saveMacros();
    $('mDeckMacroLabel').value = '';
    $('mDeckMacroValue').value = '';
    $('mDeckMacroForm').hidden = true;
    $('mDeckAddMacro').classList.remove('is-on');
    renderMacros();
    toast(`Saved macro "${label}"`);
  });
  $('mDeckPage').addEventListener('click', (e) => {
    const fbtn = e.target.closest('[data-dfilter]');
    if (fbtn) {
      vibe(6);
      deckFilter = fbtn.dataset.dfilter;
      document.querySelectorAll('[data-dfilter]').forEach((b) => {
        const active = b === fbtn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderDeck();
      return;
    }
    const vbtn = e.target.closest('[data-dvol]');
    if (vbtn) { vol(vbtn.dataset.dvol); return; }
    const mbtn = e.target.closest('[data-dmedia]');
    if (mbtn) {
      run(mbtn.dataset.dmedia === 'play_pause' ? 'Play / Pause' : mbtn.dataset.dmedia, 'POST', '/api/media', { action: mbtn.dataset.dmedia });
      return;
    }
    const delBtn = e.target.closest('[data-dmacro-del]');
    if (delBtn) {
      e.stopPropagation();
      vibe(10);
      const idx = Number(delBtn.dataset.dmacroDel);
      if (idx >= 0 && idx < macros.length) {
        macros.splice(idx, 1);
        saveMacros();
        renderMacros();
        toast('Macro removed');
      }
      return;
    }
    const key = e.target.closest('.deck-key');
    if (!key) return;
    if (deckPinMode) {
      vibe(8);
      const dk = key.dataset.dkey;
      if (deckPins.has(dk)) { deckPins.delete(dk); toast('Unpinned'); }
      else { deckPins.add(dk); toast('Pinned to front'); }
      saveDeckPins();
      renderDeck();
      return;
    }
    key.classList.add('is-fired');
    setTimeout(() => key.classList.remove('is-fired'), 180);
    if (key.dataset.dapp) {
      const id = key.dataset.dapp;
      const name = key.dataset.dname || id;
      run(`Opened ${name}`, 'POST', '/api/open-app', { app_id: id });
    } else if (key.dataset.dmacro !== undefined) {
      const m = macros[Number(key.dataset.dmacro)];
      if (!m) return;
      if (/^https?:\/\//i.test(m.value)) run(`Opened ${m.label}`, 'POST', '/api/open-url', { url: m.value });
      else run(`Macro: ${m.label}`, 'POST', '/api/keyboard', { key: m.value });
    }
  });
  window.addEventListener('popstate', () => {
    if (st.deckOpen && location.hash !== '#deck') closeDeck(true);
  });
  window.addEventListener('resize', syncDeckOrientation);
  window.addEventListener('orientationchange', () => setTimeout(syncDeckOrientation, 120));
  document.addEventListener('fullscreenchange', () => setTimeout(syncDeckOrientation, 120));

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

  // --- Reverse Drop (PC -> Phone Download, chunked for large files) ---
  $('mRevDropBtn').addEventListener('click', async () => {
    const btn = $('mRevDropBtn');
    const origText = btn ? btn.textContent : 'Download';
    vibe(10);
    toast('Downloading…');
    if (btn) btn.disabled = true;
    try {
      const CHUNK_SIZE = 4 * 1024 * 1024;
      const expectedSize = Number(st.sharedFile?.size || 0);
      let filename = st.sharedFile?.filename || 'remoteit_file';
      let blob;
      if (expectedSize > CHUNK_SIZE * 2) {
        const parts = [];
        let offset = 0;
        let fallbackSingle = false;
        while (true) {
          const pct = expectedSize > 0 ? Math.min(99, Math.round((offset / expectedSize) * 100)) : 0;
          if (btn) btn.textContent = `${pct}%`;
          let c;
          try {
            c = await sendCmd('GET', `/api/shared-file/chunk?offset=${offset}&length=${CHUNK_SIZE}`, undefined, { timeoutMs: 120000, noReconnect: true });
          } catch (chunkErr) {
            if (offset === 0 && /404|not found|unknown/i.test(String(chunkErr?.message || ''))) {
              fallbackSingle = true;
              break;
            }
            throw chunkErr;
          }
          if (c.filename) filename = c.filename;
          if (c.data_base64) parts.push(bytesFromB64(c.data_base64));
          offset += Number(c.length || 0);
          if (c.eof || !c.length) break;
        }
        if (fallbackSingle) {
          if (btn) btn.textContent = '…';
          const d = await sendCmd('GET', '/api/shared-file/download', undefined, { timeoutMs: 300000, noReconnect: true });
          filename = d.filename || filename;
          blob = new Blob([bytesFromB64(d.data_base64)], { type: 'application/octet-stream' });
        } else {
          blob = new Blob(parts, { type: 'application/octet-stream' });
        }
      } else {
        const d = await sendCmd('GET', '/api/shared-file/download', undefined, { timeoutMs: 300000, noReconnect: true });
        filename = d.filename || filename;
        blob = new Blob([bytesFromB64(d.data_base64)], { type: 'application/octet-stream' });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toast(`Saved ${filename}`);
    } catch (e) { toast(e.message); }
    finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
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

  // --- Shake to Boss Key (2-spike guard prevents accidental triggers) ---
  (() => {
    let lastX = null, lastY = null, lastZ = null, lastShake = 0, spikeAt = 0;
    document.addEventListener('visibilitychange', () => {
      lastX = lastY = lastZ = null;
      spikeAt = 0;
      // Silent WAN auto-reconnect when waking phone browser
      if (!document.hidden && st.paired && st.mode === 'wan' && st.pin) {
        reconnectStart = 0;
        reconnectAttempts = 0;
        if (!ws || ws.readyState !== WebSocket.OPEN || st.reconnecting) {
          scheduleReconnect('PC disconnected');
        } else {
          try { ws.send(JSON.stringify({ type: 'ping' })); } catch {}
        }
      }
    });
    window.addEventListener('online', () => {
      if (st.paired && st.mode === 'wan' && st.pin) {
        reconnectStart = 0;
        reconnectAttempts = 0;
        scheduleReconnect('Network restored');
      }
    });
    window.addEventListener('devicemotion', (e) => {
      if (!st.paired || !st.shakeEnabled) return;
      const a = e.accelerationIncludingGravity || e.acceleration;
      if (!a || a.x == null) return;
      if (lastX !== null) {
        const delta = Math.abs(a.x - lastX) + Math.abs(a.y - lastY) + Math.abs(a.z - lastZ);
        const now = Date.now();
        if (delta > 26 && now - lastShake > 3000) {
          if (now - spikeAt < 450) {
            lastShake = now;
            spikeAt = 0;
            runScene('panic');
          } else {
            spikeAt = now;
          }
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

  // --- PWA Add to Home Screen (Android native prompt + iOS/fallback guide) ---
  (() => {
    const DISMISS_KEY = 'remoteit_install_dismissed';
    const DISMISS_MS = 7 * 24 * 60 * 60 * 1000;
    const ua = navigator.userAgent || '';
    const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isIosNonSafari = isIos && /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Instagram|FBAN|FBAV/i.test(ua);
    const standaloneMq = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;
    const isStandalone = () =>
      Boolean((standaloneMq && standaloneMq.matches) || window.navigator.standalone === true || document.referrer.startsWith('android-app://'));

    const topBtn = $('mInstallTopBtn');
    const banner = $('mInstallBanner');
    const bannerBtn = $('mInstallBannerBtn');
    const bannerClose = $('mInstallBannerClose');
    const card = $('mInstallCard');
    const cardBtn = $('mInstallCardBtn');
    const sheet = $('mInstallSheet');
    const sheetBackdrop = $('mInstallSheetBackdrop');
    const sheetDone = $('mInstallSheetDone');
    const stepsIos = $('mInstallStepsIos');
    const stepsOther = $('mInstallStepsOther');
    const iosNote = $('mInstallIosNote');

    let deferredPrompt = null;
    let installed = isStandalone();

    function isBannerDismissed() {
      try {
        const ts = Number(localStorage.getItem(DISMISS_KEY) || 0);
        return ts > 0 && Date.now() - ts < DISMISS_MS;
      } catch {
        return false;
      }
    }

    function syncInstallUi() {
      const show = !installed && !isStandalone();
      if (topBtn) topBtn.hidden = !show;
      if (card) card.hidden = !show;
      if (banner) banner.hidden = !show || isBannerDismissed();
    }

    function openInstallSheet() {
      if (!sheet) return;
      if (stepsIos) stepsIos.hidden = !isIos;
      if (stepsOther) stepsOther.hidden = isIos;
      if (iosNote) iosNote.hidden = !isIosNonSafari;
      sheet.hidden = false;
    }

    function closeInstallSheet() {
      if (sheet) sheet.hidden = true;
    }

    async function triggerInstall() {
      vibe(10);
      if (deferredPrompt) {
        const promptEvent = deferredPrompt;
        deferredPrompt = null;
        try {
          await promptEvent.prompt();
          const choice = await promptEvent.userChoice;
          if (choice && choice.outcome === 'accepted') {
            installed = true;
            syncInstallUi();
            toast('Added to Home Screen!');
          }
        } catch {
          openInstallSheet();
        }
        return;
      }
      openInstallSheet();
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      syncInstallUi();
    });

    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      installed = true;
      closeInstallSheet();
      syncInstallUi();
      toast('Added to Home Screen!');
    });

    if (standaloneMq && standaloneMq.addEventListener) {
      standaloneMq.addEventListener('change', () => {
        installed = isStandalone();
        syncInstallUi();
      });
    }

    if (topBtn) topBtn.addEventListener('click', triggerInstall);
    if (bannerBtn) bannerBtn.addEventListener('click', triggerInstall);
    if (cardBtn) cardBtn.addEventListener('click', triggerInstall);
    if (bannerClose) {
      bannerClose.addEventListener('click', () => {
        vibe(6);
        try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
        if (banner) banner.hidden = true;
      });
    }
    if (sheetBackdrop) sheetBackdrop.addEventListener('click', closeInstallSheet);
    if (sheetDone) sheetDone.addEventListener('click', closeInstallSheet);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && sheet && !sheet.hidden) closeInstallSheet();
    });

    syncInstallUi();
  })();

  // --- PC Webcam Peek ---
  let stopAutoCam = () => {};
  (() => {
    const camBox = $('mCamBox');
    const snapBtn = $('mSnapCamBtn');
    const autoBtn = $('mAutoCamBtn');
    const idxBtn = $('mCamIdxBtn');
    const saveBtn = $('mSaveCamBtn');
    if (!camBox || !snapBtn) return;

    let camBusy = false;
    let camTimer = null;

    async function captureWebcam(silent = false) {
      if (camBusy || st.reconnecting) return;
      if (st.mode === 'simulated') {
        camBox.innerHTML = `<div><strong style="color:var(--ink)">Cam ${st.camIndex + 1} (Demo)</strong><div style="margin-top:4px">PC webcam preview unavailable in demo mode</div></div>`;
        return;
      }
      camBusy = true;
      try {
        if (!silent) toast('Capturing webcam…');
        let src = null;
        if (st.mode === 'lan') {
          const r = await fetch(`${st.lanUrl}/api/webcam?index=${st.camIndex}&t=${Date.now()}`, {
            headers: { 'X-RemoteIt-Pin': st.pin },
          });
          if (!r.ok) throw new Error(r.status === 404 ? 'Update PC app for Webcam' : `HTTP ${r.status}`);
          const blob = await r.blob();
          src = URL.createObjectURL(blob);
          if (st.lastCamUrl && st.lastCamUrl.startsWith('blob:')) URL.revokeObjectURL(st.lastCamUrl);
        } else {
          const d = await sendCmd('GET', `/api/webcam?index=${st.camIndex}`, undefined, { timeoutMs: 20000, noReconnect: true });
          if (d && d.image_base64) {
            src = `data:${d.content_type || 'image/jpeg'};base64,${d.image_base64}`;
          } else {
            throw new Error('Webcam unavailable');
          }
        }
        st.lastCamUrl = src;
        const existing = $('mCamImg');
        if (existing) {
          existing.src = src;
        } else {
          camBox.innerHTML = `<img id="mCamImg" src="${src}" alt="PC webcam snapshot" draggable="false" />`;
        }
        if (saveBtn) saveBtn.hidden = false;
      } catch (e) {
        const rawMsg = String(e?.message || 'Webcam unavailable');
        const friendly = /Unknown endpoint|Unsupported command|HTTP 404/i.test(rawMsg)
          ? 'Update RemoteIt.exe on PC for Webcam'
          : rawMsg;
        if (!silent) toast(friendly);
        if (!st.lastCamUrl) camBox.textContent = friendly;
        if (st.autoCam) stopAutoCam();
      } finally {
        camBusy = false;
      }
    }

    stopAutoCam = () => {
      st.autoCam = false;
      if (camTimer) { clearInterval(camTimer); camTimer = null; }
      render();
    };

    snapBtn.addEventListener('click', () => { vibe(8); captureWebcam(false); });
    if (idxBtn) {
      idxBtn.addEventListener('click', () => {
        vibe(6);
        st.camIndex = (st.camIndex + 1) % 3;
        render();
        captureWebcam(false);
      });
    }
    if (autoBtn) {
      autoBtn.addEventListener('click', () => {
        vibe(8);
        if (st.autoCam) {
          stopAutoCam();
        } else {
          if (st.autoScreen) st.autoScreen = false;
          st.autoCam = true;
          render();
          captureWebcam(false);
          camTimer = setInterval(() => {
            if (!st.paired || document.hidden || st.activeTab !== 'screen' || st.reconnecting) return;
            captureWebcam(true);
          }, 700);
        }
      });
    }
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        if (!st.lastCamUrl) return;
        vibe(8);
        const a = document.createElement('a');
        a.href = st.lastCamUrl;
        a.download = `remoteit-cam-${Date.now()}.jpg`;
        a.click();
        toast('Webcam photo saved');
      });
    }
  })();

  // --- Mobile Lock Screen / Notification Media Controls (Media Session API) ---
  let syncMediaSession = () => {};
  (() => {
    const audioEl = $('mSilentAudio');
    const lockBtn = $('mLockMediaBtn');
    if (!audioEl || !lockBtn) return;

    // 30-second 16-bit mono PCM WAV with -90dB (±1 LSB) dither:
    // completely inaudible to humans, yet long & non-zero so iOS Safari/PWA
    // and Android Chrome reliably show the Lock Screen & Control Center widget.
    function createSilentWavUrl() {
      const sampleRate = 8000;
      const seconds = 30;
      const numSamples = sampleRate * seconds;
      const dataBytes = numSamples * 2;
      const buf = new ArrayBuffer(44 + dataBytes);
      const v = new DataView(buf);
      const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
      writeStr(0, 'RIFF');
      v.setUint32(4, 36 + dataBytes, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); // PCM
      v.setUint16(22, 1, true); // Mono
      v.setUint32(24, sampleRate, true);
      v.setUint32(28, sampleRate * 2, true);
      v.setUint16(32, 2, true);
      v.setUint16(34, 16, true); // 16-bit signed
      writeStr(36, 'data');
      v.setUint32(40, dataBytes, true);
      for (let i = 0; i < numSamples; i += 32) {
        v.setInt16(44 + i * 2, (i & 32) ? 1 : -1, true);
      }
      return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    }

    let wavUrl = null;
    let lastMetaKey = '';

    function updatePosition() {
      if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
      try {
        navigator.mediaSession.setPositionState({
          duration: 30,
          playbackRate: 1,
          position: Math.min(29, Math.max(0, Number(audioEl.currentTime || 0))),
        });
      } catch {}
    }

    function bindHandlers() {
      if (!('mediaSession' in navigator)) return;
      const sendMedia = (action, label) => {
        if (!st.paired) return;
        run(label, 'POST', '/api/media', { action });
      };
      try {
        navigator.mediaSession.setActionHandler('play', () => {
          audioEl.play().catch(() => {});
          if (st.nowPlaying) st.nowPlaying.playing = true;
          try { navigator.mediaSession.playbackState = 'playing'; } catch {}
          updatePosition();
          sendMedia('play_pause', 'Play');
          render();
        });
        navigator.mediaSession.setActionHandler('pause', () => {
          audioEl.pause();
          if (st.nowPlaying) st.nowPlaying.playing = false;
          try { navigator.mediaSession.playbackState = 'paused'; } catch {}
          updatePosition();
          sendMedia('play_pause', 'Pause');
          render();
        });
        navigator.mediaSession.setActionHandler('previoustrack', () => sendMedia('prev', 'Previous'));
        navigator.mediaSession.setActionHandler('nexttrack', () => sendMedia('next', 'Next'));
      } catch {}
    }

    syncMediaSession = (np) => {
      if (!st.lockMedia || !('mediaSession' in navigator)) return;
      const title = (np && np.title) || `${st.hostname || 'PC'} Remote`;
      const artist = (np && (np.artist || np.source)) || 'RemoteIt Media Control';
      const playing = Boolean(np && np.playing);
      const state = playing ? 'playing' : 'paused';
      const metaKey = `${title}|${artist}`;
      if (metaKey !== lastMetaKey) {
        lastMetaKey = metaKey;
        try {
          const iconBase = document.querySelector('link[rel="apple-touch-icon"]')?.href || location.href;
          navigator.mediaSession.metadata = new MediaMetadata({
            title,
            artist,
            album: 'RemoteIt',
            artwork: [
              { src: new URL('icon-192.png', iconBase).href, sizes: '192x192', type: 'image/png' },
              { src: new URL('icon-512.png', iconBase).href, sizes: '512x512', type: 'image/png' },
            ],
          });
        } catch {}
      }
      try { navigator.mediaSession.playbackState = state; } catch {}
      updatePosition();
    };

    lockBtn.addEventListener('click', async () => {
      vibe(10);
      if (!('mediaSession' in navigator)) {
        return toast('Lock screen controls unsupported in this browser');
      }
      if (st.lockMedia) {
        st.lockMedia = false;
        audioEl.pause();
        try { navigator.mediaSession.playbackState = 'none'; } catch {}
        render();
        toast('Lock screen controls off');
        return;
      }
      try {
        if (!wavUrl) {
          wavUrl = createSilentWavUrl();
          audioEl.src = wavUrl;
          audioEl.load();
        }
        await audioEl.play();
        st.lockMedia = true;
        lastMetaKey = '';
        bindHandlers();
        syncMediaSession(st.nowPlaying && st.nowPlaying.title ? st.nowPlaying : { playing: true, title: `${st.hostname || 'PC'} Remote`, artist: 'RemoteIt' });
        render();
        toast('Lock screen media controls active');
      } catch {
        toast('Tap again to enable lock screen controls');
      }
    });
  })();

  // --- Full PC File Explorer (Browse, Preview, Download, Upload, Open, Rename, Delete) ---
  (() => {
    const page = $('mFilesPage');
    const listEl = $('mFilesList');
    const rootsEl = $('mFilesRoots');
    const pathEl = $('mFilesPath');
    const countEl = $('mFilesCount');
    const searchEl = $('mFilesSearch');
    const upBtn = $('mFilesUpBtn');
    const hiddenBtn = $('mFilesHiddenBtn');
    const progWrap = $('mFilesProgress');
    const progLbl = $('mFilesProgressLabel');
    const progPct = $('mFilesProgressPct');
    const progFill = $('mFilesProgressFill');
    const sheet = $('mFileSheet');
    const previewEl = $('mFilePreview');
    if (!page || !listEl) return;

    const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);
    const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.webm', '.avi', '.wmv']);
    const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac']);
    const ARCHIVE_EXTS = new Set(['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2']);
    const TEXT_EXTS = new Set([
      '.txt', '.md', '.json', '.js', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.rs', '.go', '.java',
      '.c', '.cpp', '.h', '.cs', '.html', '.htm', '.css', '.scss', '.xml', '.yaml', '.yml',
      '.toml', '.ini', '.cfg', '.conf', '.log', '.csv', '.sh', '.bat', '.cmd', '.ps1', '.sql', '.env',
    ]);
    const DOC_EXTS = new Set(['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', ...TEXT_EXTS]);

    const fx = {
      roots: null,
      path: '',
      parent: '',
      showHidden: false,
      query: '',
      items: [],
      selected: null,
      busy: false,
      previewUrl: null,
    };

    const fmtBytes = (bytes) => {
      const b = Number(bytes) || 0;
      if (b < 1024) return `${b} B`;
      if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
      if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
      return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    };

    const fmtDate = (sec) => {
      const s = Number(sec) || 0;
      if (!s) return '';
      try {
        return new Date(s * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' });
      } catch {
        return '';
      }
    };

    const setProgress = (active, label = '', pct = 0) => {
      if (!progWrap) return;
      progWrap.hidden = !active;
      if (active) {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        progLbl.textContent = label;
        progPct.textContent = `${clamped}%`;
        progFill.style.width = `${clamped}%`;
      }
    };

    const fileBadge = (item) => {
      if (item.is_drive) return { cls: 'is-drive', label: 'HDD' };
      if (item.is_dir) return { cls: 'is-dir', label: 'DIR' };
      const ext = String(item.ext || '').toLowerCase();
      if (IMAGE_EXTS.has(ext)) return { cls: 'is-img', label: ext.slice(1).toUpperCase() || 'IMG' };
      if (VIDEO_EXTS.has(ext)) return { cls: 'is-vid', label: ext.slice(1).toUpperCase() || 'VID' };
      if (AUDIO_EXTS.has(ext)) return { cls: 'is-aud', label: ext.slice(1).toUpperCase() || 'AUD' };
      if (ARCHIVE_EXTS.has(ext)) return { cls: 'is-zip', label: ext.slice(1).toUpperCase() || 'ZIP' };
      if (DOC_EXTS.has(ext)) return { cls: 'is-doc', label: (ext.slice(1, 5) || 'DOC').toUpperCase() };
      return { cls: '', label: (ext.slice(1, 5) || 'FILE').toUpperCase() };
    };

    const canPreview = (item) => {
      if (!item || item.is_dir) return false;
      const ext = String(item.ext || '').toLowerCase();
      if (IMAGE_EXTS.has(ext) && Number(item.size || 0) <= 12 * 1024 * 1024) return 'image';
      if (TEXT_EXTS.has(ext) && Number(item.size || 0) <= 2 * 1024 * 1024) return 'text';
      return false;
    };

    const renderRoots = () => {
      if (!rootsEl || !fx.roots) return;
      rootsEl.innerHTML = '';
      const addChip = (label, targetPath) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `files-chip${fx.path === targetPath ? ' active' : ''}`;
        btn.textContent = label;
        btn.addEventListener('click', () => {
          vibe(6);
          if (searchEl) searchEl.value = '';
          fx.query = '';
          loadDir(targetPath);
        });
        rootsEl.appendChild(btn);
      };
      addChip('Drives', '__roots__');
      for (const s of fx.roots.shortcuts || []) {
        addChip(s.name, s.path);
      }
      for (const d of fx.roots.drives || []) {
        if (d.name && d.path !== fx.roots.home) addChip(d.name, d.path);
      }
    };

    const renderList = () => {
      listEl.innerHTML = '';
      if (!fx.items.length) {
        const empty = document.createElement('div');
        empty.className = 'files-empty';
        empty.textContent = fx.query ? `No files matching “${fx.query}”` : 'This folder is empty.';
        listEl.appendChild(empty);
        return;
      }
      for (const item of fx.items) {
        const row = document.createElement('div');
        row.className = 'file-row';
        const badge = fileBadge(item);

        const ico = document.createElement('div');
        ico.className = `file-ico ${badge.cls}`;
        if (item.is_dir && !item.is_drive) {
          ico.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
        } else if (item.is_drive) {
          ico.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="17" cy="12" r="1"/><line x1="6" y1="12" x2="10" y2="12"/></svg>';
        } else {
          ico.textContent = badge.label;
        }

        const meta = document.createElement('div');
        meta.className = 'file-meta';
        const nameEl = document.createElement('div');
        nameEl.className = 'file-name';
        nameEl.textContent = item.name;
        const subEl = document.createElement('div');
        subEl.className = 'file-sub';
        if (item.is_drive) {
          subEl.textContent = item.size > 0
            ? `${fmtBytes(item.free)} free of ${fmtBytes(item.size)}`
            : item.path;
        } else if (item.is_dir) {
          subEl.textContent = `Folder${item.mtime ? ` · ${fmtDate(item.mtime)}` : ''}`;
        } else {
          subEl.textContent = `${fmtBytes(item.size)}${item.mtime ? ` · ${fmtDate(item.mtime)}` : ''}`;
        }
        meta.append(nameEl, subEl);

        row.append(ico, meta);
        if (!item.is_drive) {
          const more = document.createElement('button');
          more.type = 'button';
          more.className = 'file-more-btn';
          more.setAttribute('aria-label', `Actions for ${item.name}`);
          more.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
          more.addEventListener('click', (ev) => {
            ev.stopPropagation();
            vibe(6);
            openFileSheet(item);
          });
          row.appendChild(more);
        }

        row.addEventListener('click', () => {
          vibe(6);
          if (item.is_dir) {
            if (searchEl) searchEl.value = '';
            fx.query = '';
            loadDir(item.path);
          } else {
            openFileSheet(item);
          }
        });
        listEl.appendChild(row);
      }
    };

    const loadRoots = async () => {
      if (st.mode === 'simulated') {
        fx.roots = {
          os: 'Windows',
          sep: '\\',
          home: 'C:\\Users\\Demo',
          shortcuts: [
            { name: 'Home', path: 'C:\\Users\\Demo' },
            { name: 'Desktop', path: 'C:\\Users\\Demo\\Desktop' },
            { name: 'Downloads', path: 'C:\\Users\\Demo\\Downloads' },
            { name: 'Documents', path: 'C:\\Users\\Demo\\Documents' },
          ],
          drives: [
            { name: 'C:', path: 'C:\\', free: 120 * 1024 ** 3, total: 512 * 1024 ** 3 },
            { name: 'D:', path: 'D:\\', free: 410 * 1024 ** 3, total: 1000 * 1024 ** 3 },
          ],
        };
        renderRoots();
        return;
      }
      const d = await sendCmd('GET', '/api/files/roots', undefined, { noReconnect: true });
      fx.roots = d;
      renderRoots();
    };

    const loadDir = async (targetPath = fx.path) => {
      countEl.textContent = 'Loading…';
      if (st.mode === 'simulated') {
        fx.path = targetPath || 'C:\\Users\\Demo';
        fx.parent = fx.path === '__roots__' ? '' : (fx.path === 'C:\\' ? '__roots__' : 'C:\\Users');
        fx.items = fx.path === '__roots__'
          ? fx.roots.drives.map((d) => ({ name: d.name, path: d.path, is_dir: true, is_drive: true, size: d.total, free: d.free, mtime: 0, ext: '' }))
          : [
              { name: 'Desktop', path: 'C:\\Users\\Demo\\Desktop', is_dir: true, size: 0, mtime: Math.floor(Date.now() / 1000) - 3600, ext: '' },
              { name: 'Downloads', path: 'C:\\Users\\Demo\\Downloads', is_dir: true, size: 0, mtime: Math.floor(Date.now() / 1000) - 7200, ext: '' },
              { name: 'Projects', path: 'C:\\Users\\Demo\\Projects', is_dir: true, size: 0, mtime: Math.floor(Date.now() / 1000) - 86400, ext: '' },
              { name: 'Presentation.pdf', path: 'C:\\Users\\Demo\\Presentation.pdf', is_dir: false, size: 2450120, mtime: Math.floor(Date.now() / 1000) - 1800, ext: '.pdf' },
              { name: 'notes.txt', path: 'C:\\Users\\Demo\\notes.txt', is_dir: false, size: 1240, mtime: Math.floor(Date.now() / 1000) - 900, ext: '.txt' },
            ].filter((it) => !fx.query || it.name.toLowerCase().includes(fx.query.toLowerCase()));
        pathEl.textContent = fx.path === '__roots__' ? 'This PC · Drives' : fx.path;
        countEl.textContent = `${fx.items.length} items (Demo)`;
        upBtn.disabled = !fx.parent;
        renderRoots();
        renderList();
        return;
      }

      try {
        const params = new URLSearchParams();
        if (targetPath) params.set('path', targetPath);
        if (fx.query) params.set('q', fx.query);
        if (fx.showHidden) params.set('show_hidden', '1');
        const d = await sendCmd('GET', `/api/files/list?${params.toString()}`, undefined, { timeoutMs: 25000, noReconnect: true });
        fx.path = d.path || targetPath || '';
        fx.parent = d.parent || '';
        fx.items = Array.isArray(d.items) ? d.items : [];
        pathEl.textContent = fx.path === '__roots__' ? 'This PC · Drives' : fx.path;
        countEl.textContent = d.truncated ? `Showing ${fx.items.length} of ${d.total} (use search)` : `${fx.items.length} item${fx.items.length === 1 ? '' : 's'}`;
        upBtn.disabled = !fx.parent;
        renderRoots();
        renderList();
      } catch (err) {
        const msg = String(err?.message || err || 'Failed to load folder');
        countEl.textContent = 'Unavailable';
        listEl.innerHTML = '';
        const box = document.createElement('div');
        box.className = 'files-empty';
        box.textContent = /404|unknown endpoint/i.test(msg)
          ? 'Update RemoteIt on your PC to v1.4.0+ to browse all PC files.'
          : msg;
        listEl.appendChild(box);
      }
    };

    const fetchFileBlob = async (item, labelPrefix = 'Downloading') => {
      const CHUNK_SIZE = 2 * 1024 * 1024;
      const total = Number(item.size || 0);
      const parts = [];
      let offset = 0;
      let mime = 'application/octet-stream';
      let filename = item.name || 'file';
      setProgress(true, `${labelPrefix} ${filename}…`, 0);
      try {
        while (true) {
          const pct = total > 0 ? Math.min(99, Math.round((offset / total) * 100)) : 50;
          setProgress(true, `${labelPrefix} ${filename}…`, pct);
          const q = new URLSearchParams({ path: item.path, offset: String(offset), length: String(CHUNK_SIZE) });
          const c = await sendCmd('GET', `/api/files/chunk?${q.toString()}`, undefined, { timeoutMs: 120000, noReconnect: true });
          if (c.filename) filename = c.filename;
          if (c.mime) mime = c.mime;
          if (c.data_base64) parts.push(bytesFromB64(c.data_base64));
          offset += Number(c.length || 0);
          if (c.eof || !c.length) break;
        }
        setProgress(true, `${filename} ready`, 100);
        return { blob: new Blob(parts, { type: mime }), filename, mime };
      } finally {
        setTimeout(() => setProgress(false), 450);
      }
    };

    const downloadItem = async (item) => {
      if (!item || item.is_dir || fx.busy) return;
      if (st.mode === 'simulated') {
        toast(`Downloaded ${item.name} (Demo)`);
        return;
      }
      fx.busy = true;
      try {
        const { blob, filename } = await fetchFileBlob(item, 'Downloading');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 6000);
        vibe([10, 25, 10]);
        toast(`Saved ${filename}`);
      } catch (err) {
        toast(err.message || 'Download failed');
      } finally {
        fx.busy = false;
      }
    };

    const closePreview = () => {
      if (previewEl) previewEl.hidden = true;
      if (fx.previewUrl) {
        URL.revokeObjectURL(fx.previewUrl);
        fx.previewUrl = null;
      }
      const body = $('mFilePreviewBody');
      if (body) body.innerHTML = '';
    };

    const previewItem = async (item) => {
      const kind = canPreview(item);
      if (!kind || fx.busy) return;
      if (st.mode === 'simulated') {
        $('mFilePreviewName').textContent = item.name;
        $('mFilePreviewMeta').textContent = fmtBytes(item.size);
        const body = $('mFilePreviewBody');
        body.innerHTML = '';
        const pre = document.createElement('pre');
        pre.textContent = 'RemoteIt Demo Preview\nFull PC File Explorer streams real files directly from your PC over E2EE.';
        body.appendChild(pre);
        previewEl.hidden = false;
        return;
      }
      fx.busy = true;
      try {
        const { blob, filename } = await fetchFileBlob(item, 'Loading');
        $('mFilePreviewName').textContent = filename;
        $('mFilePreviewMeta').textContent = fmtBytes(item.size);
        const body = $('mFilePreviewBody');
        body.innerHTML = '';
        if (fx.previewUrl) {
          URL.revokeObjectURL(fx.previewUrl);
          fx.previewUrl = null;
        }
        if (kind === 'image') {
          fx.previewUrl = URL.createObjectURL(blob);
          const img = document.createElement('img');
          img.src = fx.previewUrl;
          img.alt = filename;
          body.appendChild(img);
        } else {
          const pre = document.createElement('pre');
          pre.textContent = await blob.text();
          body.appendChild(pre);
        }
        previewEl.hidden = false;
      } catch (err) {
        toast(err.message || 'Preview failed');
      } finally {
        fx.busy = false;
      }
    };

    const closeFileSheet = () => {
      if (sheet) sheet.hidden = true;
    };

    const openFileSheet = (item) => {
      fx.selected = item;
      $('mFileSheetName').textContent = item.name;
      $('mFileSheetInfo').textContent = item.is_dir
        ? `Folder · ${item.path}`
        : `${fmtBytes(item.size)} · ${item.path}`;
      const pKind = canPreview(item);
      $('mFileActPreview').hidden = !pKind;
      $('mFileActDownload').hidden = Boolean(item.is_dir);
      sheet.hidden = false;
    };

    const openFilesPage = async () => {
      if (!st.paired) return;
      vibe(8);
      page.hidden = false;
      if (!fx.roots) {
        try { await loadRoots(); } catch {}
      }
      await loadDir(fx.path || (fx.roots && fx.roots.home) || '');
    };

    const closeFilesPage = () => {
      closeFileSheet();
      closePreview();
      page.hidden = true;
    };

    $('mFilesTopBtn')?.addEventListener('click', openFilesPage);
    $('mOpenFilesCardBtn')?.addEventListener('click', openFilesPage);
    $('mFilesClose')?.addEventListener('click', closeFilesPage);
    $('mFilesRefreshBtn')?.addEventListener('click', () => { vibe(6); loadDir(fx.path); });
    $('mFilesUpBtn')?.addEventListener('click', () => {
      if (!fx.parent) return;
      vibe(6);
      if (searchEl) searchEl.value = '';
      fx.query = '';
      loadDir(fx.parent);
    });
    hiddenBtn?.addEventListener('click', () => {
      fx.showHidden = !fx.showHidden;
      hiddenBtn.classList.toggle('is-on', fx.showHidden);
      vibe(6);
      loadDir(fx.path);
    });

    let searchTimer = 0;
    searchEl?.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        fx.query = searchEl.value.trim();
        loadDir(fx.path);
      }, 240);
    });

    $('mFilesMkdirBtn')?.addEventListener('click', async () => {
      if (!fx.path || fx.path === '__roots__') {
        toast('Open a folder first');
        return;
      }
      const name = window.prompt('New folder name:');
      if (!name || !name.trim()) return;
      if (st.mode === 'simulated') {
        toast(`Created folder ${name.trim()} (Demo)`);
        return;
      }
      try {
        await sendCmd('POST', '/api/files/mkdir', { path: fx.path, name: name.trim() }, { noReconnect: true });
        vibe(10);
        toast(`Created ${name.trim()}`);
        loadDir(fx.path);
      } catch (err) {
        toast(err.message || 'Could not create folder');
      }
    });

    $('mFilesUploadInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!fx.path || fx.path === '__roots__') {
        toast('Open a PC folder first to upload there');
        return;
      }
      if (st.mode === 'simulated') {
        toast(`Uploaded ${file.name} to ${fx.path} (Demo)`);
        return;
      }
      if (fx.busy) return;
      fx.busy = true;
      try {
        const CHUNK_SIZE = 2 * 1024 * 1024;
        if (file.size <= CHUNK_SIZE * 2) {
          setProgress(true, `Uploading ${file.name}…`, 35);
          const b64 = await blobToBase64(file);
          await sendCmd('POST', '/api/upload', {
            filename: file.name,
            data_base64: b64,
            open_after: false,
            target_dir: fx.path,
          }, { timeoutMs: 300000, noReconnect: true });
        } else {
          const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
          const uploadId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
          for (let idx = 0; idx < totalChunks; idx += 1) {
            setProgress(true, `Uploading ${file.name}…`, (idx / totalChunks) * 100);
            const slice = file.slice(idx * CHUNK_SIZE, Math.min(file.size, (idx + 1) * CHUNK_SIZE));
            const b64 = await blobToBase64(slice);
            await sendCmd('POST', '/api/upload/chunk', {
              upload_id: uploadId,
              filename: file.name,
              chunk_index: idx,
              total_chunks: totalChunks,
              data_base64: b64,
              open_after: false,
              target_dir: fx.path,
            }, { timeoutMs: 120000, noReconnect: true });
          }
        }
        setProgress(true, `Uploaded ${file.name}`, 100);
        vibe([10, 30, 10]);
        toast(`Uploaded ${file.name}`);
        loadDir(fx.path);
      } catch (err) {
        toast(err.message || 'Upload failed');
      } finally {
        fx.busy = false;
        setTimeout(() => setProgress(false), 500);
      }
    });

    $('mFileSheetClose')?.addEventListener('click', closeFileSheet);
    sheet?.addEventListener('click', (ev) => { if (ev.target === sheet) closeFileSheet(); });
    $('mFilePreviewClose')?.addEventListener('click', closePreview);
    previewEl?.addEventListener('click', (ev) => { if (ev.target === previewEl) closePreview(); });
    $('mFilePreviewDl')?.addEventListener('click', () => {
      if (fx.selected) downloadItem(fx.selected);
    });

    $('mFileActPreview')?.addEventListener('click', () => {
      const item = fx.selected;
      closeFileSheet();
      if (item) previewItem(item);
    });

    $('mFileActDownload')?.addEventListener('click', () => {
      const item = fx.selected;
      closeFileSheet();
      if (item) downloadItem(item);
    });

    $('mFileActOpenPc')?.addEventListener('click', async () => {
      const item = fx.selected;
      closeFileSheet();
      if (!item) return;
      if (st.mode === 'simulated') {
        toast(`Opened ${item.name} on PC (Demo)`);
        return;
      }
      try {
        await sendCmd('POST', '/api/files/open', { path: item.path }, { noReconnect: true });
        vibe(10);
        toast(`Opened ${item.name} on PC`);
      } catch (err) {
        toast(err.message || 'Could not open on PC');
      }
    });

    $('mFileActRename')?.addEventListener('click', async () => {
      const item = fx.selected;
      closeFileSheet();
      if (!item) return;
      const next = window.prompt('Rename to:', item.name);
      if (!next || !next.trim() || next.trim() === item.name) return;
      if (st.mode === 'simulated') {
        toast(`Renamed to ${next.trim()} (Demo)`);
        return;
      }
      try {
        await sendCmd('POST', '/api/files/rename', { path: item.path, new_name: next.trim() }, { noReconnect: true });
        vibe(10);
        toast(`Renamed to ${next.trim()}`);
        loadDir(fx.path);
      } catch (err) {
        toast(err.message || 'Rename failed');
      }
    });

    $('mFileActDelete')?.addEventListener('click', async () => {
      const item = fx.selected;
      closeFileSheet();
      if (!item) return;
      if (!window.confirm(`Delete “${item.name}” on your PC? (Moves to Recycle Bin on Windows)`)) return;
      if (st.mode === 'simulated') {
        toast(`Deleted ${item.name} (Demo)`);
        return;
      }
      try {
        const res = await sendCmd('POST', '/api/files/delete', { path: item.path }, { noReconnect: true });
        vibe(12);
        toast(res && res.trashed ? `Moved ${item.name} to Recycle Bin` : `Deleted ${item.name}`);
        loadDir(fx.path);
      } catch (err) {
        toast(err.message || 'Delete failed');
      }
    });
  })();

  if ($('mLanUrlInput')) {
    $('mLanUrlInput').value = st.lanUrl;
  }
  renderApps();
  renderMacros();
  const qsParams = new URLSearchParams(location.search);
  if (qsParams.get('demo') === '1') {
    st.mode = 'simulated';
    st.pin = st.demoCode;
    st.hostname = 'DEMO-PC';
    st.monitorCount = 2;
    st.monitorIndex = 1;
    st.paired = true;
    render();
  } else {
    render();
    if (st.mode === 'wan') openWs().catch(() => {});
    const code = qsParams.get('code');
    if (code) {
      codeSlots.setValue(code, true);
    }
  }
})();
