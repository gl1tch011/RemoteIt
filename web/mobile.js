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
    timerAction: 'shutdown',
    timer: { active: false, action: null, total: 0, remaining: 0 },
    autoScreen: false,
    activeTab: 'remote',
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

  // Mount React Bits <CodeSlots />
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

  function closeWs() {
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
        if (ws === sock) ws = null;
        if (st.mode === 'wan' && st.paired) { st.paired = false; codeSlots.clear(); toast('PC disconnected'); render(); }
      };
      sock.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'paired' && pairWaiter) { const w = pairWaiter; pairWaiter = null; w.resolve(m); }
        else if (m.type === 'pair_error' && pairWaiter) { const w = pairWaiter; pairWaiter = null; w.reject(new Error(m.detail || 'Pairing failed')); }
        else if (m.type === 'res' && m.reqId && pending.has(m.reqId)) {
          const p = pending.get(m.reqId); pending.delete(m.reqId); p.resolve(m);
        } else if (m.type === 'agent_offline') {
          st.paired = false; codeSlots.clear(); toast('PC went offline'); render();
        }
      };
    });
  }

  async function sendCmd(method, path, body) {
    if (st.mode === 'wan') {
      if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Not connected');
      const reqId = String(Date.now() + Math.random());
      const res = await new Promise((resolve, reject) => {
        const t = setTimeout(() => { pending.delete(reqId); reject(new Error('PC timed out')); }, 15000);
        pending.set(reqId, { resolve: (m) => { clearTimeout(t); resolve(m); }, reject: (e) => { clearTimeout(t); reject(e); } });
        ws.send(JSON.stringify({ type: 'cmd', reqId, method, path, body }));
      });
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
      st.pin = code; st.hostname = 'DEMO-PC';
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
      } else {
        const info = await sendCmd('POST', '/api/pair', { code });
        st.hostname = info.hostname || 'PC';
      }
      codeSlots.setStatus('success');
      vibe([12, 40, 12]);
      sendCmd('GET', '/api/status').then((s) => {
        st.volume = s.volume ?? st.volume;
        st.muted = Boolean(s.muted);
        st.cpu = s.cpu_percent ?? st.cpu;
        st.ram = s.memory_percent ?? st.ram;
        render();
      }).catch(() => {});
      setTimeout(() => { st.paired = true; toast(`Paired with ${st.hostname}`); render(); }, 650);
    } catch (err) {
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

  async function captureScreen(silent = false) {
    if (st.mode === 'simulated') {
      $('mScreenBox').innerHTML = `<div><strong style="color:var(--ink)">${esc(st.hostname)}</strong><div style="margin-top:4px">Simulated demo · Vol ${st.muted ? 'Muted' : st.volume + '%'}</div></div>`;
      return;
    }
    try {
      if (!silent) toast('Capturing…');
      if (st.mode === 'lan') {
        const r = await fetch(`${st.lanUrl}/api/screen?t=${Date.now()}`, { headers: { 'X-RemoteIt-Pin': st.pin } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        $('mScreenBox').innerHTML = `<img src="${URL.createObjectURL(await r.blob())}" alt="Live PC screen" />`;
      } else {
        const d = await sendCmd('GET', '/api/screen');
        if (d.image_base64) $('mScreenBox').innerHTML = `<img src="data:image/jpeg;base64,${d.image_base64}" alt="Live PC screen" />`;
      }
      if (!silent) toast('Screen updated');
    } catch (e) { if (!silent) toast(e.message); }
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

    $('mLanUrlWrap').hidden = st.mode !== 'lan';
    document.querySelectorAll('[data-mmode]').forEach((b) => b.classList.toggle('active', b.dataset.mmode === st.mode));
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.vol) vol(t.dataset.vol);
    else if (t.dataset.media) run(`Media: ${t.dataset.media.replace('_', ' ')}`, 'POST', '/api/media', { action: t.dataset.media });
    else if (t.dataset.power) run(`Sent ${t.dataset.power}`, 'POST', '/api/power', { action: t.dataset.power });
    else if (t.dataset.timer) startTimer(Number(t.dataset.timer));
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
    } else if (t.dataset.mmode) {
      closeWs();
      st.mode = t.dataset.mmode;
      setErr('');
      codeSlots.clear();
      if (st.mode === 'simulated') codeSlots.setValue(st.demoCode, false);
      render();
    }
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

  let tick = 0;
  setInterval(() => {
    tick += 1;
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
        st.volume = s.volume ?? st.volume;
        st.muted = Boolean(s.muted);
        st.cpu = Math.round(s.cpu_percent ?? st.cpu);
        st.ram = Math.round(s.memory_percent ?? st.ram);
        render();
      }).catch(() => {});
      if (st.autoScreen && st.activeTab === 'screen') captureScreen(true);
    }
  }, 1000);

  renderApps();
  render();
  if (st.mode === 'wan') openWs().catch(() => {});

  const code = new URLSearchParams(location.search).get('code');
  if (code) codeSlots.setValue(code, true);
})();
