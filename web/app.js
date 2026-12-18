(() => {
  'use strict';

  const APPS = [
    { id: 'google', name: 'Google', category: 'Web' },
    { id: 'youtube', name: 'YouTube', category: 'Media' },
    { id: 'chrome', name: 'Chrome', category: 'Web' },
    { id: 'vscode', name: 'VS Code', category: 'Dev' },
    { id: 'terminal', name: 'Terminal', category: 'Dev' },
    { id: 'spotify', name: 'Spotify', category: 'Media' },
    { id: 'discord', name: 'Discord', category: 'Social' },
    { id: 'calculator', name: 'Calculator', category: 'Tools' },
    { id: 'notes', name: 'Notes', category: 'Tools' },
    { id: 'files', name: 'Files', category: 'Tools' },
  ];

  const TRACKS = ['Lo-Fi Beats — Chillhop', 'Night Drive — Synthwave', 'Deep Focus — Instrumental'];

  const DEFAULT_RELAY_URL = 'https://remoteit-732466503105.us-east1.run.app';
  const isLanHost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);

  const state = {
    mode: isLanHost ? 'live' : 'wan', // 'wan' | 'live' | 'simulated'
    paired: false,
    demoCode: '482910',
    relayUrl: window.location.hostname.endsWith('.run.app') ? window.location.origin : DEFAULT_RELAY_URL,
    baseUrl: isLanHost ? window.location.origin : 'http://192.168.1.10:8765',
    pin: '',
    lastScreenDataUrl: null,
    phoneOS: 'android',
    phoneTab: 'remote',
    devTab: 'desktop',
    hostname: 'WORKSTATION-PC',
    volume: 60,
    muted: false,
    power: 'online',
    activeApp: 'terminal',
    openApps: ['terminal'],
    browserUrl: 'https://www.google.com',
    searchQuery: '',
    playing: true,
    trackIdx: 0,
    cpu: 24,
    ram: 51,
    cmdCount: 0,
    selectedTimerAction: 'shutdown',
    timer: { active: false, action: null, total: 0, remaining: 0 },
    logs: [],
  };

  const isRemote = () => state.mode === 'wan' || state.mode === 'live';

  const formatCode = (c) => {
    const d = String(c || '').replace(/\D/g, '').slice(0, 6);
    return d.length === 6 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nowTime = () => new Date().toTimeString().slice(0, 8);
  const shortTime = () => new Date().toTimeString().slice(0, 5);

  function formatDur(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${p(h)}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
  }

  let toastTimer = null;
  let hudTimer = null;

  function showToast(msg) {
    const el = $('phoneToast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function showVolHud() {
    const hud = $('pcVolHud');
    $('pcVolHudText').textContent = state.muted ? 'MUTED' : `${state.volume}%`;
    $('pcVolHudBar').style.width = `${state.muted ? 0 : state.volume}%`;
    hud.hidden = false;
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => { hud.hidden = true; }, 1800);
  }

  function recordLog(method, path, res, status = 200, ms = Math.floor(5 + Math.random() * 12)) {
    state.cmdCount += 1;
    const safeRes = res && res.image_base64 ? { content_type: 'image/jpeg', bytes: res.image_base64.length } : res;
    state.logs.unshift({ time: nowTime(), method, path, res: safeRes, status, ms });
    if (state.logs.length > 60) state.logs.pop();
    $('statCmds').textContent = String(state.cmdCount);
    $('logCount').textContent = String(state.logs.length);
    renderConsole();
  }

  // --- WAN WebSocket Relay Transport ---
  let wanWs = null;
  let wanPending = new Map();
  let wanPairWaiter = null;

  function toClientWsUrl(url) {
    let u = String(url || DEFAULT_RELAY_URL).trim().replace(/\/+$/, '');
    if (u.startsWith('https://')) u = 'wss://' + u.slice(8);
    else if (u.startsWith('http://')) u = 'ws://' + u.slice(7);
    if (!u.endsWith('/ws/client')) u += '/ws/client';
    return u;
  }

  function closeWanWs() {
    if (wanWs) {
      try { wanWs.close(); } catch {}
      wanWs = null;
    }
    for (const { reject } of wanPending.values()) reject(new Error('Disconnected'));
    wanPending.clear();
    if (wanPairWaiter) {
      wanPairWaiter.reject(new Error('Disconnected'));
      wanPairWaiter = null;
    }
  }

  function ensureWanWs() {
    return new Promise((resolve, reject) => {
      if (wanWs && wanWs.readyState === WebSocket.OPEN) {
        resolve(wanWs);
        return;
      }
      closeWanWs();
      const ws = new WebSocket(toClientWsUrl(state.relayUrl));
      wanWs = ws;
      const timer = setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) {
          ws.close();
          reject(new Error('WAN relay connection timed out'));
        }
      }, 10000);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(ws);
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('Unable to reach WAN relay'));
      });
      ws.addEventListener('close', () => {
        if (wanWs === ws) wanWs = null;
        if (state.mode === 'wan' && state.paired) {
          state.paired = false;
          showToast('WAN connection closed');
          renderAll();
        }
      });
      ws.addEventListener('message', (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'paired' && wanPairWaiter) {
          const w = wanPairWaiter; wanPairWaiter = null; w.resolve(msg);
        } else if (msg.type === 'pair_error' && wanPairWaiter) {
          const w = wanPairWaiter; wanPairWaiter = null; w.reject(new Error(msg.detail || 'Pairing failed'));
        } else if (msg.type === 'res' && msg.reqId && wanPending.has(msg.reqId)) {
          const p = wanPending.get(msg.reqId);
          wanPending.delete(msg.reqId);
          p.resolve(msg);
        } else if (msg.type === 'agent_offline') {
          state.paired = false;
          showToast('PC went offline');
          renderAll();
        } else if (msg.type === 'code_rotated' && msg.code) {
          state.pin = msg.code;
          showToast(`New code: ${formatCode(msg.code)}`);
          renderAll();
        }
      });
    });
  }

  async function pairOverWan(code) {
    const start = performance.now();
    const ws = await ensureWanWs();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        if (wanPairWaiter) { wanPairWaiter = null; reject(new Error('Pairing timed out')); }
      }, 10000);
      wanPairWaiter = {
        resolve: (msg) => {
          clearTimeout(t);
          recordLog('WS', '/ws/client (pair)', msg, 200, Math.round(performance.now() - start));
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(t);
          recordLog('WS', '/ws/client (pair)', { detail: err.message }, 404, Math.round(performance.now() - start));
          reject(err);
        },
      };
      ws.send(JSON.stringify({ type: 'pair', code }));
    });
  }

  async function callAgent(method, path, body) {
    const start = performance.now();
    if (state.mode === 'wan') {
      if (!wanWs || wanWs.readyState !== WebSocket.OPEN) {
        throw new Error('Not connected to WAN relay');
      }
      const reqId = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));
      const msg = await new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          if (wanPending.has(reqId)) { wanPending.delete(reqId); reject(new Error('PC timed out')); }
        }, 15000);
        wanPending.set(reqId, {
          resolve: (m) => { clearTimeout(t); resolve(m); },
          reject: (e) => { clearTimeout(t); reject(e); },
        });
        wanWs.send(JSON.stringify({ type: 'cmd', reqId, method, path, body }));
      });
      const ms = Math.round(performance.now() - start);
      recordLog(method, path, msg.data, msg.status, ms);
      if (msg.status >= 400) throw new Error(msg.data?.detail || `HTTP ${msg.status}`);
      return msg.data;
    }

    const res = await fetch(`${state.baseUrl.replace(/\/+$/, '')}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-RemoteIt-Pin': state.pin,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const ms = Math.round(performance.now() - start);
    const data = await res.json().catch(() => ({}));
    recordLog(method, path, data, res.status, ms);
    if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
    return data;
  }

  function ensureOnline() {
    if (state.mode === 'simulated' && state.power !== 'online') {
      showToast(`PC is ${state.power} — wake it first`);
      return false;
    }
    return true;
  }

  const otpInstances = {};

  function getOtpInputs(group) {
    const inst = otpInstances[group];
    return inst ? [inst] : [];
  }

  function getOtpValue(group) {
    return otpInstances[group] ? otpInstances[group].getValue() : '';
  }

  function setOtpValue(group, code) {
    if (otpInstances[group]) otpInstances[group].setValue(code || '', false);
  }

  function setAllOtpStatus(s) {
    Object.values(otpInstances).forEach((inst) => inst.setStatus(s));
  }

  function showPairError(msg) {
    ['heroPairErr', 'phonePairErr'].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.textContent = msg || '';
      el.hidden = !msg;
    });
  }

  function initOtpGroups() {
    if (typeof window.mountCodeSlots !== 'function') return;
    const isLight = window.matchMedia('(prefers-color-scheme: light)').matches;
    const common = {
      length: 6,
      gap: 5,
      radius: 11,
      accentColor: '#76dcb4',
      inkColor: isLight ? '#111827' : '#f5f5f5',
      slotColor: isLight ? '#f1f5f9' : '#171719',
      digitColor: isLight ? '#0f172a' : '#fafafa',
      dangerColor: '#ff8585',
      onChange: () => showPairError(''),
      onComplete: (code) => attemptPair(code),
    };
    if ($('heroCodeSlots')) {
      otpInstances.hero = window.mountCodeSlots($('heroCodeSlots'), { ...common, slotSize: 42 });
    }
    if ($('phoneCodeSlots')) {
      otpInstances.phone = window.mountCodeSlots($('phoneCodeSlots'), { ...common, slotSize: 38 });
    }
  }

  async function attemptPair(rawCode) {
    const code = String(rawCode || '').replace(/\D/g, '');
    if (code.length !== 6) {
      showPairError('Enter all 6 digits.');
      return false;
    }
    showPairError('');
    if (state.mode === 'wan') {
      state.pin = code;
      try {
        const pairRes = await pairOverWan(code);
        state.hostname = pairRes.hostname || 'PC';
        const status = await callAgent('GET', '/api/status');
        state.volume = status.volume ?? 60;
        state.muted = Boolean(status.muted);
        state.cpu = status.cpu_percent ?? 0;
        state.ram = status.memory_percent ?? 0;
        if (status.power_timer?.active) {
          state.timer = {
            active: true,
            action: status.power_timer.action,
            total: status.power_timer.total_seconds,
            remaining: status.power_timer.remaining_seconds,
          };
        }
        state.power = 'online';
        setAllOtpStatus('success');
        setTimeout(() => { state.paired = true; showToast(`Paired (WAN) with ${state.hostname}`); renderAll(); }, 580);
        return true;
      } catch (err) {
        state.paired = false;
        setAllOtpStatus('error');
        showPairError(err.message || 'No online PC with that code');
        renderAll();
        return false;
      }
    }
    if (state.mode === 'live') {
      state.pin = code;
      try {
        const pairRes = await callAgent('POST', '/api/pair', { code });
        state.hostname = pairRes.hostname || 'PC';
        const status = await callAgent('GET', '/api/status');
        state.volume = status.volume ?? 60;
        state.muted = Boolean(status.muted);
        state.cpu = status.cpu_percent ?? 0;
        state.ram = status.memory_percent ?? 0;
        setAllOtpStatus('success');
        setTimeout(() => { state.paired = true; showToast(`Paired (LAN) with ${state.hostname}`); renderAll(); }, 580);
        return true;
      } catch (err) {
        state.paired = false;
        setAllOtpStatus('error');
        showPairError(err.message || 'Incorrect pairing code');
        renderAll();
        return false;
      }
    }
    if (code !== state.demoCode) {
      recordLog('POST', '/api/pair', { detail: 'Incorrect pairing code' }, 401);
      setAllOtpStatus('error');
      showPairError(`Incorrect code. Try ${formatCode(state.demoCode)}.`);
      return false;
    }
    state.pin = code;
    recordLog('POST', '/api/pair', { paired: true, hostname: state.hostname, os: 'Windows', version: '0.3.0' }, 200);
    setAllOtpStatus('success');
    setTimeout(() => { state.paired = true; showToast(`Paired with ${state.hostname}`); renderAll(); }, 580);
    return true;
  }

  function unpairDevice() {
    if (state.mode === 'wan' && wanWs && wanWs.readyState === WebSocket.OPEN) {
      try { wanWs.send(JSON.stringify({ type: 'unpair' })); } catch {}
    }
    state.paired = false;
    state.lastScreenDataUrl = null;
    setAllOtpStatus('idle');
    setOtpValue('hero', '');
    setOtpValue('phone', '');
    showPairError('');
    showToast('Unpaired');
    renderAll();
  }

  async function regenerateCode() {
    if (isRemote() && state.paired) {
      try {
        const data = await callAgent('POST', '/api/pair/regenerate');
        if (data.code) {
          state.pin = data.code;
          showToast(`New code: ${formatCode(data.code)}`);
        }
        renderAll();
      } catch (err) { showToast(err.message); }
      return;
    }
    const next = String(Math.floor(100000 + Math.random() * 900000));
    state.demoCode = next;
    state.pin = next;
    recordLog('POST', '/api/pair/regenerate', { code: next, formatted: formatCode(next) }, 200);
    showToast(`New code: ${formatCode(next)}`);
    renderAll();
  }

  async function handleVolume(action, value) {
    if (!ensureOnline()) return;
    if (action === 'up') { state.volume = Math.min(100, state.volume + 10); state.muted = false; }
    else if (action === 'down') { state.volume = Math.max(0, state.volume - 10); }
    else if (action === 'mute') { state.muted = !state.muted; }
    else if (action === 'set') { state.volume = Math.max(0, Math.min(100, Number(value))); if (state.volume > 0) state.muted = false; }
    showToast(state.muted ? 'Muted' : `Volume ${state.volume}%`);
    showVolHud();
    renderAll();
    if (isRemote()) {
      try {
        const data = await callAgent('POST', '/api/volume', action === 'set' ? { action, value } : { action });
        state.volume = data.volume;
        state.muted = data.muted;
        renderAll();
      } catch (err) { showToast(err.message); }
      return;
    }
    recordLog('POST', '/api/volume', { volume: state.volume, muted: state.muted });
  }

  async function handleOpenGoogle(query = '') {
    if (!ensureOnline()) return;
    const q = query.trim();
    const url = q ? `https://www.google.com/search?q=${encodeURIComponent(q)}` : 'https://www.google.com';
    if (isRemote()) {
      try {
        if (q) await callAgent('POST', '/api/open-url', { url: q });
        else await callAgent('POST', '/api/open-google');
        showToast(q ? `Searched "${q}"` : 'Opened Google');
      } catch (err) { showToast(err.message); }
      return;
    }
    state.searchQuery = q;
    state.browserUrl = url;
    if (!state.openApps.includes('chrome')) state.openApps.push('chrome');
    state.activeApp = 'chrome';
    recordLog('POST', q ? '/api/open-url' : '/api/open-google', { url, opened: true });
    showToast(q ? `Searched "${q}"` : 'Opened Google');
    renderAll();
  }

  async function handleLaunchApp(appId) {
    if (!ensureOnline()) return;
    if (appId === 'google') return handleOpenGoogle();
    const app = APPS.find((a) => a.id === appId);
    if (!app) return;
    if (isRemote()) {
      try {
        await callAgent('POST', '/api/open-app', { app_id: appId });
        showToast(`Opened ${app.name}`);
      } catch (err) { showToast(err.message); }
      return;
    }
    if (!state.openApps.includes(appId)) state.openApps.push(appId);
    state.activeApp = appId;
    recordLog('POST', '/api/open-app', { app_id: appId, name: app.name, opened: true });
    showToast(`Opened ${app.name}`);
    renderAll();
  }

  async function handleMedia(action) {
    if (!ensureOnline()) return;
    if (isRemote()) {
      try {
        await callAgent('POST', '/api/media', { action });
        showToast(`Media: ${action}`);
      } catch (err) { showToast(err.message); }
      return;
    }
    if (action === 'play_pause') state.playing = !state.playing;
    else if (action === 'next') state.trackIdx = (state.trackIdx + 1) % TRACKS.length;
    else if (action === 'prev') state.trackIdx = (state.trackIdx - 1 + TRACKS.length) % TRACKS.length;
    recordLog('POST', '/api/media', { action, playing: state.playing, track: TRACKS[state.trackIdx] });
    showToast(action === 'play_pause' ? (state.playing ? 'Playing' : 'Paused') : `Track: ${action}`);
    renderAll();
  }

  async function handlePower(action) {
    if (!ensureOnline()) return;
    if (isRemote()) {
      try {
        await callAgent('POST', '/api/power', { action });
        showToast(`Sent ${action}`);
      } catch (err) { showToast(err.message); }
      return;
    }
    recordLog('POST', '/api/power', { action, executed: true });
    if (action === 'lock') state.power = 'locked';
    else if (action === 'sleep') state.power = 'sleeping';
    else if (action === 'shutdown') { state.power = 'off'; state.timer = { active: false, action: null, total: 0, remaining: 0 }; }
    else if (action === 'restart') {
      state.power = 'restarting';
      renderAll();
      setTimeout(() => { state.power = 'online'; showToast('PC restarted'); renderAll(); }, 2000);
      return;
    }
    showToast(`PC ${action}`);
    renderAll();
  }

  async function handleStartTimer(seconds) {
    if (!ensureOnline()) return;
    if (isRemote()) {
      try {
        const data = await callAgent('POST', '/api/power/timer', { action: state.selectedTimerAction, seconds });
        state.timer = { active: data.active, action: data.action, total: data.total_seconds, remaining: data.remaining_seconds };
        showToast(`${state.selectedTimerAction} in ${formatDur(seconds)}`);
        renderAll();
      } catch (err) { showToast(err.message); }
      return;
    }
    state.timer = { active: true, action: state.selectedTimerAction, total: seconds, remaining: seconds };
    recordLog('POST', '/api/power/timer', { ...state.timer });
    showToast(`${state.selectedTimerAction} in ${formatDur(seconds)}`);
    renderAll();
  }

  async function handleCancelTimer() {
    if (!state.timer.active && state.mode === 'simulated') return;
    if (isRemote()) {
      try {
        await callAgent('DELETE', '/api/power/timer');
      } catch (err) { showToast(err.message); return; }
    } else {
      recordLog('DELETE', '/api/power/timer', { active: false });
    }
    state.timer = { active: false, action: null, total: 0, remaining: 0 };
    showToast('Timer cancelled');
    renderAll();
  }

  function renderAppGrid() {
    const q = ($('appFilterInput').value || '').trim().toLowerCase();
    const list = APPS.filter((a) => a.name.toLowerCase().includes(q));
    $('appGrid').innerHTML = list.map((a) =>
      `<button type="button" class="app-tile" data-app="${esc(a.id)}"><strong>${esc(a.name)}</strong><span>${esc(a.category)}</span></button>`
    ).join('') || `<p class="muted" style="grid-column:span 2;margin:8px 0">No matching apps.</p>`;
  }

  function renderPCWindow() {
    const title = $('pcWinTitle');
    const badge = $('pcWinBadge');
    const body = $('pcWinBody');
    const app = state.activeApp;

    if (isRemote() && state.paired && state.lastScreenDataUrl) {
      title.textContent = `${state.hostname} — Live Screen`;
      badge.textContent = state.mode === 'wan' ? 'WAN' : 'LAN';
      body.innerHTML = `<img src="${state.lastScreenDataUrl}" alt="Live PC screen" style="width:100%;height:100%;object-fit:contain;display:block;border-radius:6px" />`;
      return;
    }

    if (app === 'terminal') {
      title.textContent = 'Terminal — python server/main.py';
      badge.textContent = state.paired ? 'paired' : 'waiting to pair';
      body.innerHTML = `<div class="mono" style="display:flex;flex-direction:column;gap:4px">
        <div class="log-ok">RemoteIt Desktop Agent v0.1.0</div>
        <div>Web / API &nbsp;&nbsp;: ${esc(state.baseUrl)}</div>
        <div class="muted">Listening on 0.0.0.0:8765</div>
        <div class="pc-pair-box sans">
          <div>
            <div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em;font-weight:600">Pairing Code</div>
            <div class="pc-pair-digits tabular">${esc(formatCode(state.demoCode))}</div>
          </div>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn-soft btn-xs" data-copy-code>Copy</button>
            <button type="button" class="btn btn-outline btn-xs" data-regen-code>New Code</button>
          </div>
        </div>
        ${state.logs.slice(0, 4).map((l) => `<div class="muted">[${l.time}] <span style="color:var(--ink)">${l.method} ${esc(l.path)}</span> → ${l.status} (${l.ms}ms)</div>`).join('')}
      </div>`;
    } else if (app === 'chrome') {
      title.textContent = 'Google Chrome';
      badge.textContent = state.browserUrl;
      body.innerHTML = `<div style="display:flex;flex-direction:column;gap:18px;align-items:center;padding-top:16px;text-align:center">
        <div style="width:100%;padding:7px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);text-align:left" class="mono truncate">${esc(state.browserUrl)}</div>
        <div style="font-size:30px;font-weight:800;letter-spacing:-0.03em;color:var(--accent)">Google</div>
        <div style="width:100%;max-width:340px;padding:9px 16px;border:1px solid var(--border);border-radius:999px;background:var(--bg);text-align:left">
          ${state.searchQuery ? esc(state.searchQuery) : '<span class="muted">Search Google or type a URL</span>'}
        </div>
        <p class="muted" style="margin:0">${state.searchQuery ? `Showing results for <strong>${esc(state.searchQuery)}</strong>` : 'Opened remotely from RemoteIt'}</p>
      </div>`;
    } else if (app === 'spotify') {
      title.textContent = 'Spotify';
      badge.textContent = state.playing ? 'playing' : 'paused';
      body.innerHTML = `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center">
        <strong style="font-size:16px">${esc(TRACKS[state.trackIdx])}</strong>
        <span class="muted">${state.playing ? 'Playing' : 'Paused'} · Volume ${state.muted ? 'Muted' : state.volume + '%'}</span>
      </div>`;
    } else {
      const meta = APPS.find((a) => a.id === app) || { name: app, category: 'App' };
      title.textContent = meta.name;
      badge.textContent = meta.category;
      body.innerHTML = `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center">
        <strong style="font-size:16px">${esc(meta.name)}</strong>
        <span class="muted">Launched via POST /api/open-app</span>
      </div>`;
    }

    $('pcTaskbarApps').innerHTML = state.openApps.map((id) => {
      const a = APPS.find((x) => x.id === id) || { name: id };
      return `<button type="button" class="tb-btn ${id === state.activeApp ? 'active' : ''}" data-app="${esc(id)}">${esc(a.name)}</button>`;
    }).join('');
  }

  function renderMiniScreen() {
    if (isRemote() && state.paired && state.lastScreenDataUrl) {
      $('miniScreen').innerHTML = `<img src="${state.lastScreenDataUrl}" alt="Live PC screen" style="width:100%;height:170px;object-fit:contain;border-radius:6px" />`;
      return;
    }
    const app = APPS.find((a) => a.id === state.activeApp)?.name || state.activeApp;
    $('miniScreen').innerHTML = `
      <div class="row-between"><strong>${esc(state.mode === 'wan' ? state.hostname : app)}</strong><span class="muted">${state.power.toUpperCase()}</span></div>
      <div class="mini-screen-center">
        <strong>${state.mode === 'wan' ? 'Tap Refresh for live screen' : (state.power === 'online' ? esc(app) : 'PC ' + esc(state.power))}</strong>
        <div class="muted truncate">${state.activeApp === 'chrome' && state.mode === 'simulated' ? esc(state.browserUrl) : (state.mode === 'wan' ? 'Streams over WAN WebSocket' : 'Mirrored live from desktop')}</div>
        ${state.timer.active ? `<div class="text-warn strong" style="margin-top:6px">${esc(state.timer.action)} in ${formatDur(state.timer.remaining)}</div>` : ''}
      </div>
      <div class="row-between muted"><span>Vol ${state.muted ? 'Muted' : state.volume + '%'}</span><span>${nowTime()}</span></div>
    `;
  }

  function renderConsole() {
    const el = $('consoleList');
    if (state.logs.length === 0) {
      el.innerHTML = `<div class="log-row muted">No requests yet. Pair with a PC or try the simulated demo.</div>`;
      return;
    }
    el.innerHTML = state.logs.map((l) => `
      <div class="log-row">
        <div class="row-between">
          <span><span class="muted">${l.time}</span> <strong class="accent">${l.method}</strong> ${esc(l.path)}</span>
          <span class="${l.status < 400 ? 'log-ok' : 'log-err'}">${l.status} · ${l.ms}ms</span>
        </div>
        <div class="muted truncate">${esc(JSON.stringify(l.res))}</div>
      </div>
    `).join('');
  }

  function renderAll() {
    $('phoneClock').textContent = shortTime();
    $('pcTaskClock').textContent = shortTime();

    const volText = state.muted ? 'MUTED' : `${state.volume}%`;
    $('volLabel').textContent = volText;
    $('heroVolVal').textContent = volText;
    $('volSlider').value = String(state.muted ? 0 : state.volume);
    $('heroVolSlider').value = String(state.muted ? 0 : state.volume);
    $('muteBtn').textContent = state.muted ? 'Unmute' : 'Mute';
    $('heroMuteBtn').textContent = state.muted ? 'Unmute' : 'Mute';
    $('pcTaskVol').textContent = `Vol ${volText}`;
    $('statVol').textContent = volText;

    $('mediaTrackMini').textContent = TRACKS[state.trackIdx];
    $('playPauseBtn').textContent = state.playing ? 'Pause' : 'Play';

    const shownCode = isRemote() && state.paired && state.pin ? state.pin : state.demoCode;
    const formatted = formatCode(shownCode);
    document.querySelectorAll('[data-demo-code]').forEach((el) => { el.textContent = formatCode(state.demoCode); });
    $('devPinReadout').textContent = formatted;

    const modeTag = state.mode === 'wan' ? 'WAN' : state.mode === 'live' ? 'LAN' : 'Demo';
    $('heroCardTitle').textContent = state.paired ? 'Quick Remote' : 'Pair with Computer';
    $('heroModeText').textContent = state.paired
      ? `${modeTag} · ${state.hostname}`
      : `${modeTag} · Not paired`;
    $('heroModeText').className = `status-inline ${state.paired ? '' : 'is-warn'}`;
    $('heroPairForm').hidden = state.paired;
    $('heroRemoteView').hidden = !state.paired;
    $('headerCtaBtn').textContent = state.paired ? 'Live Studio' : 'Pair Now';
    if ($('heroSwitchDemoBtn')) {
      $('heroSwitchDemoBtn').textContent = state.mode === 'simulated' ? 'Auto-fill' : 'Try Demo';
    }

    $('phonePairGate').hidden = state.paired;
    $('phoneBody').hidden = !state.paired;
    $('phoneTabs').hidden = !state.paired;
    $('phoneSub').textContent = state.paired
      ? `${state.hostname} · ${modeTag}`
      : `${modeTag} · Enter 6-digit code`;

    $('phoneModeVal').textContent = state.mode === 'wan' ? 'WAN Relay' : state.mode === 'live' ? 'LAN HTTP' : 'Simulated';
    $('phoneUrlVal').textContent = (state.mode === 'wan' ? state.relayUrl : state.baseUrl).replace(/^https?:\/\//, '');
    $('devHost').textContent = state.hostname;

    const pill = $('phoneStatusPill');
    if (!state.paired) {
      pill.textContent = modeTag.toUpperCase();
      pill.className = 'pill pill-warn';
    } else {
      pill.textContent = state.power === 'online' ? 'PAIRED' : state.power.toUpperCase();
      pill.className = `pill ${state.power === 'online' ? 'pill-ok' : 'pill-warn'}`;
    }

    const overlay = $('pcOverlay');
    if (state.power === 'online') {
      overlay.hidden = true;
    } else {
      overlay.hidden = false;
      $('pcOverlayTitle').textContent =
        state.power === 'locked' ? 'Computer Locked'
        : state.power === 'sleeping' ? 'Sleeping'
        : state.power === 'restarting' ? 'Restarting...'
        : 'Computer Shut Down';
    }

    const active = state.timer.active;
    $('timerActiveView').hidden = !active;
    $('timerSetupView').hidden = active;
    $('pcTimerBanner').hidden = !active;
    if (active) {
      $('timerActionLabel').textContent = `${state.timer.action} IN`;
      $('timerClock').textContent = formatDur(state.timer.remaining);
      const pct = state.timer.total > 0 ? (state.timer.remaining / state.timer.total) * 100 : 0;
      $('timerBar').style.width = `${pct}%`;
      $('pcTimerText').textContent = `${state.timer.action.toUpperCase()} in ${formatDur(state.timer.remaining)}`;
    }

    $('statCpu').textContent = `${state.cpu}%`;
    $('statRam').textContent = `${state.ram}%`;
    $('devCpu').textContent = `${state.cpu}%`;
    $('devRam').textContent = `${state.ram}%`;
    $('devPower').textContent = state.power;

    renderPCWindow();
    if (state.phoneTab === 'screen') renderMiniScreen();
  }

  // API Tester samples
  const SAMPLES = {
    'GET /api/status': '{}',
    'POST /api/volume': '{\n  "action": "set",\n  "value": 75\n}',
    'POST /api/open-google': '{}',
    'POST /api/open-url': '{\n  "url": "RemoteIt GitHub"\n}',
    'POST /api/open-app': '{\n  "app_id": "vscode"\n}',
    'POST /api/power/timer': '{\n  "action": "shutdown",\n  "seconds": 30\n}',
    'DELETE /api/power/timer': '{}',
  };

  // Event bindings
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.vol) handleVolume(t.dataset.vol);
    else if (t.dataset.volSet !== undefined) handleVolume('set', Number(t.dataset.volSet));
    else if (t.dataset.media) handleMedia(t.dataset.media);
    else if (t.dataset.power) handlePower(t.dataset.power);
    else if (t.dataset.timer) handleStartTimer(Number(t.dataset.timer));
    else if (t.dataset.app) handleLaunchApp(t.dataset.app);
    else if (t.dataset.timerAction) {
      state.selectedTimerAction = t.dataset.timerAction;
      document.querySelectorAll('[data-timer-action]').forEach((b) => {
        b.className = b === t ? 'btn btn-primary' : 'btn btn-soft';
      });
    } else if (t.dataset.ptab) {
      state.phoneTab = t.dataset.ptab;
      document.querySelectorAll('.phone-tab-panel').forEach((p) => { p.hidden = p.id !== `tab-${state.phoneTab}`; });
      document.querySelectorAll('.ptab').forEach((b) => { b.classList.toggle('active', b === t); });
      if (state.phoneTab === 'screen') renderMiniScreen();
    } else if (t.dataset.dtab) {
      state.devTab = t.dataset.dtab;
      document.querySelectorAll('.dev-panel').forEach((p) => { p.hidden = p.id !== `dev-${state.devTab}`; });
      document.querySelectorAll('.dtab').forEach((b) => { b.classList.toggle('active', b === t); });
    } else if (t.dataset.fillDemo) {
      setOtpValue(t.dataset.fillDemo, state.demoCode);
      showPairError('');
    } else if (t.dataset.switchDemo) {
      closeWanWs();
      state.mode = 'simulated';
      state.hostname = 'WORKSTATION-PC';
      setOtpValue(t.dataset.switchDemo, state.demoCode);
      showPairError('');
      renderAll();
      attemptPair(state.demoCode);
    } else if ('unpair' in t.dataset) {
      unpairDevice();
    } else if ('copyCode' in t.dataset) {
      const c = isRemote() && state.paired && state.pin ? state.pin : state.demoCode;
      if (navigator.clipboard) navigator.clipboard.writeText(c).catch(() => {});
      showToast(`Copied ${formatCode(c)}`);
    } else if ('regenCode' in t.dataset) {
      regenerateCode();
    }
  });

  $('volSlider').addEventListener('change', (e) => handleVolume('set', Number(e.target.value)));
  $('heroVolSlider').addEventListener('change', (e) => handleVolume('set', Number(e.target.value)));
  $('phoneGoogleBtn').addEventListener('click', () => handleOpenGoogle());
  $('heroGoogleBtn').addEventListener('click', () => handleOpenGoogle());
  $('searchForm').addEventListener('submit', (e) => { e.preventDefault(); handleOpenGoogle($('searchInput').value); $('searchInput').value = ''; });
  $('appFilterInput').addEventListener('input', renderAppGrid);
  $('customTimerForm').addEventListener('submit', (e) => { e.preventDefault(); handleStartTimer(Math.max(1, parseInt($('customMins').value || '1', 10)) * 60); });
  $('cancelTimerBtn').addEventListener('click', handleCancelTimer);
  $('pcCancelTimerBtn').addEventListener('click', handleCancelTimer);
  $('wakePcBtn').addEventListener('click', () => { state.power = 'online'; showToast('PC online'); renderAll(); });
  $('refreshScreenBtn').addEventListener('click', async () => {
    if (isRemote() && state.paired) {
      try {
        showToast('Capturing screen...');
        if (state.mode === 'live') {
          const r = await fetch(`${state.baseUrl.replace(/\/+$/, '')}/api/screen?t=${Date.now()}`, {
            headers: { 'X-RemoteIt-Pin': state.pin },
          });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          state.lastScreenDataUrl = URL.createObjectURL(await r.blob());
          renderMiniScreen();
          renderPCWindow();
          showToast('Screen updated');
        } else {
          const data = await callAgent('GET', '/api/screen');
          if (data.image_base64) {
            state.lastScreenDataUrl = `data:image/jpeg;base64,${data.image_base64}`;
            renderMiniScreen();
            renderPCWindow();
            showToast('Screen updated');
          }
        }
      } catch (err) { showToast(err.message); }
      return;
    }
    recordLog('GET', '/api/screen', { content_type: 'image/jpeg' });
    renderMiniScreen();
    showToast('Screen refreshed');
  });
  $('clearLogsBtn').addEventListener('click', () => { state.logs = []; $('logCount').textContent = '0'; renderConsole(); });

  $('osAndroidBtn').addEventListener('click', () => {
    $('phoneFrame').classList.remove('is-ios');
    $('phoneOsTag').textContent = 'AND';
    $('osAndroidBtn').classList.add('active');
    $('osIosBtn').classList.remove('active');
  });
  $('osIosBtn').addEventListener('click', () => {
    $('phoneFrame').classList.add('is-ios');
    $('phoneOsTag').textContent = 'iOS';
    $('osIosBtn').classList.add('active');
    $('osAndroidBtn').classList.remove('active');
  });

  $('panePhoneBtn').addEventListener('click', () => {
    $('phonePane').classList.remove('is-hidden');
    $('devPane').classList.remove('is-open');
    $('panePhoneBtn').classList.add('active');
    $('paneDevBtn').classList.remove('active');
  });
  $('paneDevBtn').addEventListener('click', () => {
    $('phonePane').classList.add('is-hidden');
    $('devPane').classList.add('is-open');
    $('paneDevBtn').classList.add('active');
    $('panePhoneBtn').classList.remove('active');
  });

  $('apiSelect').addEventListener('change', () => { $('apiBody').value = SAMPLES[$('apiSelect').value] || '{}'; });
  $('runApiBtn').addEventListener('click', async () => {
    const key = $('apiSelect').value;
    let body = {};
    try { body = JSON.parse($('apiBody').value || '{}'); }
    catch (err) { $('apiResponse').textContent = `Invalid JSON: ${err.message}`; return; }
    if (key === 'GET /api/status') {
      if (isRemote()) {
        try { $('apiResponse').textContent = JSON.stringify(await callAgent('GET', '/api/status'), null, 2); }
        catch (err) { $('apiResponse').textContent = err.message; }
        return;
      }
      const res = { hostname: state.hostname, volume: state.volume, muted: state.muted, cpu_percent: state.cpu, memory_percent: state.ram, power_timer: state.timer };
      recordLog('GET', '/api/status', res);
      $('apiResponse').textContent = JSON.stringify(res, null, 2);
      return;
    }
    if (key === 'POST /api/volume') await handleVolume(body.action || 'up', body.value);
    else if (key === 'POST /api/open-google') await handleOpenGoogle();
    else if (key === 'POST /api/open-url') await handleOpenGoogle(body.url || '');
    else if (key === 'POST /api/open-app') await handleLaunchApp(body.app_id || 'vscode');
    else if (key === 'POST /api/power/timer') { state.selectedTimerAction = body.action || 'shutdown'; await handleStartTimer(Number(body.seconds || 30)); }
    else if (key === 'DELETE /api/power/timer') await handleCancelTimer();
    $('apiResponse').textContent = JSON.stringify(state.logs[0]?.res ?? { ok: true }, null, 2);
  });

  // Connect Modal (WAN / Simulated / LAN)
  let draftMode = state.mode;
  function syncModalMode(m) {
    draftMode = m;
    $('modeWanBtn').classList.toggle('active', m === 'wan');
    $('modeSimBtn').classList.toggle('active', m === 'simulated');
    $('modeLiveBtn').classList.toggle('active', m === 'live');
    if (m === 'wan') {
      $('cfgUrlLabel').textContent = 'WAN Relay URL';
      $('cfgUrl').value = state.relayUrl;
      $('cfgUrl').disabled = false;
      $('cfgPin').value = state.pin;
    } else if (m === 'live') {
      $('cfgUrlLabel').textContent = 'LAN Desktop Agent URL';
      $('cfgUrl').value = state.baseUrl;
      $('cfgUrl').disabled = false;
      $('cfgPin').value = state.pin;
    } else {
      $('cfgUrlLabel').textContent = 'Simulated Demo (no PC required)';
      $('cfgUrl').value = state.relayUrl;
      $('cfgUrl').disabled = true;
      $('cfgPin').value = state.demoCode;
    }
  }
  function openModal() {
    $('connectMsg').textContent = '';
    syncModalMode(state.mode);
    $('connectModal').hidden = false;
  }
  $('openConnectBtn').addEventListener('click', openModal);
  $('phoneOpenConnectBtn').addEventListener('click', openModal);
  $('closeConnectBtn').addEventListener('click', () => { $('connectModal').hidden = true; });
  $('modeWanBtn').addEventListener('click', () => syncModalMode('wan'));
  $('modeSimBtn').addEventListener('click', () => syncModalMode('simulated'));
  $('modeLiveBtn').addEventListener('click', () => syncModalMode('live'));
  $('heroPairForm').addEventListener('submit', (e) => {
    e.preventDefault();
    attemptPair(getOtpValue('hero'));
  });
  $('phonePairForm').addEventListener('submit', (e) => {
    e.preventDefault();
    attemptPair(getOtpValue('phone'));
  });
  $('phoneGateConnectBtn').addEventListener('click', openModal);
  $('phoneStatusPill').addEventListener('click', () => {
    if (state.paired) unpairDevice();
    else getOtpInputs('phone')[0]?.focus();
  });
  $('copyCodeBtn').addEventListener('click', () => {
    const c = isRemote() && state.paired && state.pin ? state.pin : state.demoCode;
    if (navigator.clipboard) navigator.clipboard.writeText(c).catch(() => {});
    showToast(`Copied ${formatCode(c)}`);
  });
  $('regenCodeBtn').addEventListener('click', regenerateCode);

  $('connectForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const enteredPin = $('cfgPin').value.replace(/\D/g, '').trim();
    if (draftMode === 'wan') state.relayUrl = $('cfgUrl').value.trim() || DEFAULT_RELAY_URL;
    else if (draftMode === 'live') state.baseUrl = $('cfgUrl').value.trim();
    if (state.mode === 'wan' && draftMode !== 'wan') closeWanWs();
    state.mode = draftMode;
    $('connectMsg').textContent = state.mode === 'wan' ? 'Connecting via WAN relay...' : state.mode === 'live' ? 'Verifying pairing code...' : 'Pairing...';
    if (state.mode === 'simulated') {
      state.hostname = 'WORKSTATION-PC';
    }
    const ok = await attemptPair(enteredPin || (state.mode === 'simulated' ? state.demoCode : ''));
    if (ok) {
      $('connectMsg').textContent = `Paired with ${state.hostname}.`;
      setTimeout(() => { $('connectModal').hidden = true; }, 450);
    } else {
      $('connectMsg').textContent = $('heroPairErr').textContent || 'Pairing failed.';
    }
  });

  // 1s tick
  let appTick = 0;
  setInterval(() => {
    appTick += 1;
    if (state.mode === 'simulated' && state.power === 'online') {
      state.cpu = Math.max(8, Math.min(86, state.cpu + Math.floor(Math.random() * 5) - 2));
    }
    if (state.timer.active) {
      state.timer.remaining -= 1;
      if (state.timer.remaining <= 0) {
        const act = state.timer.action;
        state.timer = { active: false, action: null, total: 0, remaining: 0 };
        if (state.mode === 'simulated') handlePower(act);
        return;
      }
    }
    if (state.mode === 'wan' && wanWs && wanWs.readyState === WebSocket.OPEN && appTick % 20 === 0) {
      try { wanWs.send(JSON.stringify({ type: 'ping' })); } catch {}
    }
    if (state.paired && isRemote() && appTick % 5 === 0) {
      callAgent('GET', '/api/status').then((s) => {
        state.volume = s.volume ?? state.volume;
        state.muted = Boolean(s.muted);
        state.cpu = s.cpu_percent ?? state.cpu;
        state.ram = s.memory_percent ?? state.ram;
        renderAll();
      }).catch(() => {});
    }
    renderAll();
  }, 1000);

  initOtpGroups();
  $('apiBody').value = SAMPLES['GET /api/status'];
  renderAppGrid();
  renderConsole();
  renderAll();
  if (state.mode === 'wan') ensureWanWs().catch(() => {});

  const params = new URLSearchParams(window.location.search);
  const urlCode = params.get('code');
  if (urlCode) {
    setOtpValue('hero', urlCode);
    setOtpValue('phone', urlCode);
    attemptPair(urlCode);
  }
})();
