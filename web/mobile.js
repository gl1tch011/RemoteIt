(() => {
  'use strict';

  const DEFAULT_RELAY = 'https://remoteit-732466503105.us-east1.run.app';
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

  const isLan =
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1' ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);

  const st = {
    mode: isLan ? 'lan' : 'wan', // wan | simulated | lan
    paired: false,
    demoCode: '482910',
    relayUrl: location.hostname.endsWith('.run.app') ? location.origin : DEFAULT_RELAY,
    lanUrl: isLan ? location.origin : 'http://192.168.1.10:8765',
    pin: '',
    hostname: 'WORKSTATION-PC',
    volume: 60,
    muted: false,
    cpu: 22,
    ram: 48,
    timerAction: 'shutdown',
    timer: { active: false, action: null, total: 0, remaining: 0 },
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (sec) => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const p = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${p(h)}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
  };

  let toastT = null;
  function toast(msg) {
    const el = $('mToast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { el.hidden = true; }, 2000);
  }

  function setErr(msg) {
    const el = $('mPairErr');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  // OTP inputs
  const otpInputs = Array.from(document.querySelectorAll('#mOtpRow input'));
  otpInputs.forEach((inp, idx) => {
    inp.addEventListener('input', () => {
      inp.value = inp.value.replace(/\D/g, '').slice(-1);
      setErr('');
      if (inp.value && idx < otpInputs.length - 1) otpInputs[idx + 1].focus();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !inp.value && idx > 0) otpInputs[idx - 1].focus();
    });
    inp.addEventListener('paste', (e) => {
      const txt = (e.clipboardData || window.clipboardData).getData('text').replace(/\D/g, '').slice(0, 6);
      if (!txt) return;
      e.preventDefault();
      txt.split('').forEach((c, i) => { if (otpInputs[i]) otpInputs[i].value = c; });
      otpInputs[Math.min(txt.length, 5)].focus();
      setErr('');
    });
  });
  const getOtp = () => otpInputs.map((i) => i.value.replace(/\D/g, '')).join('');
  const setOtp = (code) => { const d = String(code || '').replace(/\D/g, ''); otpInputs.forEach((i, idx) => { i.value = d[idx] || ''; }); };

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
        if (st.mode === 'wan' && st.paired) { st.paired = false; toast('PC disconnected'); render(); }
      };
      sock.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'paired' && pairWaiter) { const w = pairWaiter; pairWaiter = null; w.resolve(m); }
        else if (m.type === 'pair_error' && pairWaiter) { const w = pairWaiter; pairWaiter = null; w.reject(new Error(m.detail || 'Pairing failed')); }
        else if (m.type === 'res' && m.reqId && pending.has(m.reqId)) {
          const p = pending.get(m.reqId); pending.delete(m.reqId); p.resolve(m);
        } else if (m.type === 'agent_offline') {
          st.paired = false; toast('PC went offline'); render();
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
    if (code.length !== 6) { setErr('Enter all 6 digits.'); return; }
    setErr('');
    if (st.mode === 'simulated') {
      if (code !== st.demoCode) { setErr(`Demo code is 482 910.`); return; }
      st.pin = code; st.hostname = 'DEMO-PC'; st.paired = true; toast('Paired (Demo)'); render(); return;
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
      const status = await sendCmd('GET', '/api/status');
      st.volume = status.volume ?? 60;
      st.muted = Boolean(status.muted);
      st.cpu = status.cpu_percent ?? 0;
      st.ram = status.memory_percent ?? 0;
      st.paired = true;
      toast(`Paired with ${st.hostname}`);
      render();
    } catch (err) {
      st.paired = false;
      setErr(err.message || 'Pairing failed');
      render();
    }
  }

  function unpair() {
    if (st.mode === 'wan' && ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'unpair' })); } catch {}
    }
    st.paired = false;
    setOtp('');
    $('mScreenBox').textContent = 'Tap Refresh to capture your PC screen.';
    toast('Unpaired');
    render();
  }

  async function vol(action, value) {
    if (st.mode === 'simulated') {
      if (action === 'up') { st.volume = Math.min(100, st.volume + 10); st.muted = false; }
      else if (action === 'down') st.volume = Math.max(0, st.volume - 10);
      else if (action === 'mute') st.muted = !st.muted;
      else { st.volume = Math.max(0, Math.min(100, Number(value))); if (st.volume > 0) st.muted = false; }
      toast(st.muted ? 'Muted' : `Volume ${st.volume}%`);
      render();
      return;
    }
    try {
      const d = await sendCmd('POST', '/api/volume', action === 'set' ? { action, value } : { action });
      st.volume = d.volume; st.muted = d.muted;
      toast(st.muted ? 'Muted' : `Volume ${st.volume}%`);
      render();
    } catch (e) { toast(e.message); }
  }

  async function run(label, method, path, body) {
    if (st.mode === 'simulated') { toast(label); return; }
    try { await sendCmd(method, path, body); toast(label); } catch (e) { toast(e.message); }
  }

  async function startTimer(sec) {
    if (st.mode === 'simulated') {
      st.timer = { active: true, action: st.timerAction, total: sec, remaining: sec };
      toast(`${st.timerAction} in ${fmt(sec)}`);
      render();
      return;
    }
    try {
      const d = await sendCmd('POST', '/api/power/timer', { action: st.timerAction, seconds: sec });
      st.timer = { active: d.active, action: d.action, total: d.total_seconds, remaining: d.remaining_seconds };
      toast(`${st.timerAction} in ${fmt(sec)}`);
      render();
    } catch (e) { toast(e.message); }
  }

  async function cancelTimer() {
    if (st.mode !== 'simulated') {
      try { await sendCmd('DELETE', '/api/power/timer'); } catch (e) { toast(e.message); return; }
    }
    st.timer = { active: false, action: null, total: 0, remaining: 0 };
    toast('Timer cancelled');
    render();
  }

  function renderApps() {
    const q = ($('mAppFilter').value || '').trim().toLowerCase();
    $('mAppGrid').innerHTML = APPS.filter((a) => a.name.toLowerCase().includes(q)).map((a) =>
      `<button type="button" class="m-app-tile" data-app="${esc(a.id)}"><strong>${esc(a.name)}</strong><span>${esc(a.category)}</span></button>`
    ).join('');
  }

  function render() {
    const tag = st.mode === 'wan' ? 'WAN' : st.mode === 'lan' ? 'LAN' : 'DEMO';
    $('mGate').hidden = st.paired;
    $('mMain').hidden = !st.paired;
    $('mTabs').hidden = !st.paired;
    $('mSub').textContent = st.paired ? `${st.hostname} · ${tag}` : `${tag} · Enter 6-digit code`;
    const pill = $('mPill');
    pill.textContent = st.paired ? 'PAIRED' : tag;
    pill.className = `pill ${st.paired ? 'pill-ok' : 'pill-warn'}`;

    const vt = st.muted ? 'MUTED' : `${st.volume}%`;
    $('mVolVal').textContent = vt;
    $('mVolSlider').value = String(st.muted ? 0 : st.volume);
    $('mMuteBtn').textContent = st.muted ? 'Unmute' : 'Mute';

    const a = st.timer.active;
    $('mTimerActive').hidden = !a;
    $('mTimerSetup').hidden = a;
    if (a) {
      $('mTimerLabel').textContent = `${st.timer.action} IN`;
      $('mTimerClock').textContent = fmt(st.timer.remaining);
      $('mTimerBar').style.width = `${st.timer.total > 0 ? (st.timer.remaining / st.timer.total) * 100 : 0}%`;
    }
    $('mDevMode').textContent = tag;
    $('mDevHost').textContent = st.hostname;
    $('mDevStats').textContent = `${st.cpu}% / ${st.ram}%`;

    if ($('mLanUrlWrap')) $('mLanUrlWrap').hidden = st.mode !== 'lan';
    document.querySelectorAll('[data-mmode]').forEach((b) => b.classList.toggle('active', b.dataset.mmode === st.mode));
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.vol) vol(t.dataset.vol);
    else if (t.dataset.volSet !== undefined) vol('set', Number(t.dataset.volSet));
    else if (t.dataset.media) run(`Media: ${t.dataset.media}`, 'POST', '/api/media', { action: t.dataset.media });
    else if (t.dataset.power) run(`Sent ${t.dataset.power}`, 'POST', '/api/power', { action: t.dataset.power });
    else if (t.dataset.timer) startTimer(Number(t.dataset.timer));
    else if (t.dataset.app) {
      const a = APPS.find((x) => x.id === t.dataset.app);
      run(`Opened ${a ? a.name : t.dataset.app}`, 'POST', '/api/open-app', { app_id: t.dataset.app });
    } else if (t.dataset.tact) {
      st.timerAction = t.dataset.tact;
      document.querySelectorAll('[data-tact]').forEach((b) => { b.className = b === t ? 'btn btn-primary m-btn' : 'btn btn-soft m-btn'; });
    } else if (t.dataset.mtab) {
      document.querySelectorAll('.m-panel').forEach((p) => { p.hidden = p.id !== `mp-${t.dataset.mtab}`; });
      document.querySelectorAll('.m-tab').forEach((b) => b.classList.toggle('active', b === t));
    } else if (t.dataset.mmode) {
      closeWs();
      st.mode = t.dataset.mmode;
      setErr('');
      if (st.mode === 'simulated') setOtp(st.demoCode);
      render();
    }
  });

  $('mPairForm').addEventListener('submit', (e) => { e.preventDefault(); pair(getOtp()); });
  $('mTryDemoBtn').addEventListener('click', () => { closeWs(); st.mode = 'simulated'; setOtp(st.demoCode); render(); pair(st.demoCode); });
  $('mVolSlider').addEventListener('change', (e) => vol('set', e.target.value));
  $('mGoogleBtn').addEventListener('click', () => run('Opened Google', 'POST', '/api/open-google'));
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
  $('mPill').addEventListener('click', () => { if (st.paired) unpair(); });
  $('mRefreshScreenBtn').addEventListener('click', async () => {
    if (st.mode === 'simulated') {
      $('mScreenBox').innerHTML = `<div><strong>${esc(st.hostname)}</strong><div class="muted" style="margin-top:4px">Simulated demo screen · Vol ${st.muted ? 'Muted' : st.volume + '%'}</div></div>`;
      return;
    }
    try {
      toast('Capturing...');
      if (st.mode === 'lan') {
        const r = await fetch(`${st.lanUrl}/api/screen?t=${Date.now()}`, { headers: { 'X-RemoteIt-Pin': st.pin } });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const blobUrl = URL.createObjectURL(await r.blob());
        $('mScreenBox').innerHTML = `<img src="${blobUrl}" alt="Live PC screen" />`;
      } else {
        const d = await sendCmd('GET', '/api/screen');
        if (d.image_base64) $('mScreenBox').innerHTML = `<img src="data:image/jpeg;base64,${d.image_base64}" alt="Live PC screen" />`;
      }
      toast('Screen updated');
    } catch (e) { toast(e.message); }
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
        st.cpu = s.cpu_percent ?? st.cpu;
        st.ram = s.memory_percent ?? st.ram;
        render();
      }).catch(() => {});
    }
  }, 1000);

  renderApps();
  render();

  const code = new URLSearchParams(location.search).get('code');
  if (code) { setOtp(code); pair(code); }
})();
