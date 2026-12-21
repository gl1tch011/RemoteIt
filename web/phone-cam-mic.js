// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
// Phone-to-PC Virtual Webcam & Virtual Microphone Studio (USB + LAN + WAN E2EE)
(() => {
  'use strict';

  function createPhoneCamMicStudio(deps) {
    const { api, getState, getPin, toast, vibe, sendWanMedia } = deps;
    const $ = (id) => document.getElementById(id);

    const els = {
      card: $('mPhoneMediaCard'),
      previewWrap: $('mPmPreviewWrap'),
      video: $('mPmVideo'),
      placeholder: $('mPmPlaceholder'),
      transportBadge: $('mPmTransportBadge'),
      statsBadge: $('mPmStatsBadge'),
      usbBanner: $('mPmUsbBanner'),
      usbBannerText: $('mPmUsbBannerText'),
      usbSwitchBtn: $('mPmUsbSwitchBtn'),
      camBtn: $('mPmCamBtn'),
      micBtn: $('mPmMicBtn'),
      flipBtn: $('mPmFlipBtn'),
      torchBtn: $('mPmTorchBtn'),
      mirrorBtn: $('mPmMirrorBtn'),
      qualitySel: $('mPmQualitySel'),
      gainRange: $('mPmGainRange'),
      gainVal: $('mPmGainVal'),
      nsChk: $('mPmNsChk'),
      vuFill: $('mPmVuFill'),
      camStatusDot: $('mPmCamDot'),
      camStatusTxt: $('mPmCamStatus'),
      micStatusDot: $('mPmMicDot'),
      micStatusTxt: $('mPmMicStatus'),
      installCamBtn: $('mPmInstallCamBtn'),
      driverHint: $('mPmDriverHint'),
    };

    if (!els.card) return null;

    const PRESETS = {
      '720p30': { width: 1280, height: 720, fps: 30 },
      '1080p30': { width: 1920, height: 1080, fps: 30 },
      '1080p60': { width: 1920, height: 1080, fps: 60 },
    };

    const params = new URLSearchParams(location.search);
    const isUsbOrigin =
      params.get('usb') === '1' ||
      location.hostname === '127.0.0.1' ||
      location.hostname === 'localhost' ||
      location.hostname.startsWith('192.168.42.') ||
      location.hostname.startsWith('172.20.10.');

    const state = {
      camOn: false,
      micOn: false,
      facing: 'environment',
      torch: false,
      mirror: false,
      preset: isUsbOrigin ? '1080p30' : '720p30',
      gain: 1.0,
      noiseSuppression: true,
      mediaWs: null,
      videoStream: null,
      audioStream: null,
      audioCtx: null,
      audioNode: null,
      canvas: document.createElement('canvas'),
      ctx: null,
      frameTimer: null,
      encoding: false,
      wakeLock: null,
      lastStatus: null,
      statusTimer: null,
      sentFrames: 0,
      lastFpsTs: performance.now(),
      localFps: 0,
    };
    state.ctx = state.canvas.getContext('2d', { alpha: false, desynchronized: true });

    if (els.qualitySel) {
      els.qualitySel.value = state.preset;
    }

    function getTransport() {
      const appSt = getState();
      if (isUsbOrigin) return 'usb';
      if (appSt.mode === 'lan') return 'lan';
      return 'wan';
    }

    function updateTransportBadge() {
      const tr = getTransport();
      if (!els.transportBadge) return;
      if (tr === 'usb') {
        els.transportBadge.textContent = '⚡ USB Direct';
        els.transportBadge.className = 'pm-badge is-usb';
      } else if (tr === 'lan') {
        els.transportBadge.textContent = '📶 Wi-Fi LAN';
        els.transportBadge.className = 'pm-badge is-lan';
      } else {
        els.transportBadge.textContent = '🌐 WAN E2EE';
        els.transportBadge.className = 'pm-badge is-wan';
      }
    }

    async function acquireWakeLock() {
      if (!('wakeLock' in navigator) || state.wakeLock) return;
      try {
        state.wakeLock = await navigator.wakeLock.request('screen');
        state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
      } catch {}
    }

    function releaseWakeLock() {
      if (state.wakeLock) {
        try { state.wakeLock.release(); } catch {}
        state.wakeLock = null;
      }
    }

    // --- Direct Binary WebSocket (/ws/media) for USB & LAN ---
    function openLocalMediaWs() {
      return new Promise((resolve, reject) => {
        if (state.mediaWs && state.mediaWs.readyState === WebSocket.OPEN) {
          return resolve(state.mediaWs);
        }
        const appSt = getState();
        const base = (appSt.lanUrl || location.origin).replace(/\/+$/, '');
        const wsBase = base.startsWith('https://')
          ? 'wss://' + base.slice(8)
          : base.startsWith('http://')
            ? 'ws://' + base.slice(7)
            : base;
        const tr = getTransport();
        const pin = encodeURIComponent(getPin() || '');
        const url = `${wsBase}/ws/media?pin=${pin}&transport=${tr}`;
        const sock = new WebSocket(url);
        sock.binaryType = 'arraybuffer';
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            try { sock.close(); } catch {}
            reject(new Error('Media socket timeout'));
          }
        }, 5000);
        sock.onopen = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            state.mediaWs = sock;
            resolve(sock);
          }
        };
        sock.onmessage = (ev) => {
          if (typeof ev.data === 'string') {
            try {
              const msg = JSON.parse(ev.data);
              if ((msg.type === 'stats' || msg.type === 'status') && msg.data) {
                applyServerStatus(msg.data);
              }
            } catch {}
          }
        };
        sock.onerror = () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error('Could not connect to PC media socket'));
          }
        };
        sock.onclose = () => {
          if (state.mediaWs === sock) state.mediaWs = null;
        };
      });
    }

    function closeLocalMediaWs() {
      if (state.mediaWs) {
        try { state.mediaWs.close(); } catch {}
        state.mediaWs = null;
      }
    }

    async function sendBinaryFrame(kindByte, h1, h2, h3, payloadBytes) {
      const tr = getTransport();
      if (tr === 'usb' || tr === 'lan') {
        const sock = state.mediaWs;
        if (!sock || sock.readyState !== WebSocket.OPEN) return;
        // Backpressure protection: drop video frame if >384KB queued
        if (kindByte === 1 && sock.bufferedAmount > 384 * 1024) return;
        const packet = new Uint8Array(6 + payloadBytes.byteLength);
        packet[0] = kindByte;
        packet[1] = (h1 >> 8) & 0xff;
        packet[2] = h1 & 0xff;
        packet[3] = (h2 >> 8) & 0xff;
        packet[4] = h2 & 0xff;
        packet[5] = h3 & 0xff;
        packet.set(payloadBytes, 6);
        sock.send(packet.buffer);
      } else {
        // WAN E2EE fire-and-forget media frame
        if (typeof sendWanMedia === 'function') {
          if (kindByte === 1) {
            await sendWanMedia('video', payloadBytes, {});
          } else {
            await sendWanMedia('audio', payloadBytes, { sr: h1, ch: h2 });
          }
        }
      }
    }

    async function notifyServerStart(camFlag, micFlag) {
      const p = PRESETS[state.preset] || PRESETS['720p30'];
      const tr = getTransport();
      const payload = {
        cam: camFlag,
        mic: micFlag,
        width: p.width,
        height: p.height,
        fps: p.fps,
        sample_rate: state.audioCtx ? Math.round(state.audioCtx.sampleRate) : 48000,
        channels: 1,
        transport: tr,
      };
      if (tr === 'usb' || tr === 'lan') {
        const sock = await openLocalMediaWs();
        sock.send(JSON.stringify({ type: 'start', ...payload }));
      } else {
        const res = await api('POST', '/api/media-hub/start', payload);
        if (res) applyServerStatus(res);
      }
    }

    async function notifyServerStop(camFlag, micFlag) {
      const tr = getTransport();
      if (tr === 'usb' || tr === 'lan') {
        if (state.mediaWs && state.mediaWs.readyState === WebSocket.OPEN) {
          state.mediaWs.send(JSON.stringify({ type: 'stop', cam: camFlag, mic: micFlag }));
        }
        if (!state.camOn && !state.micOn) closeLocalMediaWs();
      } else {
        api('POST', '/api/media-hub/stop', { cam: camFlag, mic: micFlag }).catch(() => {});
      }
    }

    // --- Camera Capture & Streaming ---
    async function startCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        toast('Camera requires HTTPS or localhost/USB');
        return;
      }
      const p = PRESETS[state.preset] || PRESETS['720p30'];
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: state.facing },
            width: { ideal: p.width },
            height: { ideal: p.height },
            frameRate: { ideal: p.fps, max: p.fps },
          },
          audio: false,
        });
        state.videoStream = stream;
        if (els.video) {
          els.video.srcObject = stream;
          els.video.style.transform = state.mirror ? 'scaleX(-1)' : '';
          await els.video.play().catch(() => {});
        }
        state.camOn = true;
        await acquireWakeLock();
        await notifyServerStart(true, state.micOn);
        startVideoLoop();
        renderUi();
        toast(`Virtual Camera ON (${p.width}×${p.height})`);
      } catch (err) {
        toast(err && err.message ? err.message : 'Camera permission denied');
        stopCamera();
      }
    }

    function startVideoLoop() {
      clearInterval(state.frameTimer);
      const p = PRESETS[state.preset] || PRESETS['720p30'];
      const tr = getTransport();
      // Target FPS: full preset on USB/LAN, smart cap on WAN for crisp fluid playback
      const targetFps = tr === 'wan' ? Math.min(p.fps, 24) : p.fps;
      const intervalMs = Math.max(15, Math.round(1000 / targetFps));
      const jpegQuality = tr === 'usb' ? 0.88 : tr === 'lan' ? 0.80 : 0.62;

      state.canvas.width = p.width;
      state.canvas.height = p.height;
      state.sentFrames = 0;
      state.lastFpsTs = performance.now();

      state.frameTimer = setInterval(() => {
        if (!state.camOn || state.encoding || !els.video || els.video.readyState < 2) return;
        state.encoding = true;
        try {
          const vw = els.video.videoWidth || p.width;
          const vh = els.video.videoHeight || p.height;
          const cw = state.canvas.width;
          const ch = state.canvas.height;
          const ctx = state.ctx;
          ctx.save();
          if (state.mirror) {
            ctx.translate(cw, 0);
            ctx.scale(-1, 1);
          }
          // Cover-fit video into target 16:9 canvas cleanly
          const scale = Math.max(cw / vw, ch / vh);
          const sw = cw / scale;
          const sh = ch / scale;
          const sx = (vw - sw) / 2;
          const sy = (vh - sh) / 2;
          ctx.drawImage(els.video, sx, sy, sw, sh, 0, 0, cw, ch);
          ctx.restore();

          state.canvas.toBlob(async (blob) => {
            try {
              if (blob && state.camOn) {
                const buf = new Uint8Array(await blob.arrayBuffer());
                await sendBinaryFrame(1, cw, ch, 0, buf);
                state.sentFrames += 1;
                const now = performance.now();
                if (now - state.lastFpsTs >= 1000) {
                  state.localFps = Math.round((state.sentFrames * 1000) / (now - state.lastFpsTs));
                  state.sentFrames = 0;
                  state.lastFpsTs = now;
                  updateStatsBadge();
                }
              }
            } catch {} finally {
              state.encoding = false;
            }
          }, 'image/jpeg', jpegQuality);
        } catch {
          state.encoding = false;
        }
      }, intervalMs);
    }

    function stopCamera() {
      clearInterval(state.frameTimer);
      state.frameTimer = null;
      state.encoding = false;
      state.torch = false;
      if (state.videoStream) {
        state.videoStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        state.videoStream = null;
      }
      if (els.video) els.video.srcObject = null;
      const wasOn = state.camOn;
      state.camOn = false;
      state.localFps = 0;
      if (!state.micOn) releaseWakeLock();
      if (wasOn) notifyServerStop(true, false);
      renderUi();
    }

    // --- Microphone 48kHz PCM Capture & Streaming ---
    async function startMic() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        toast('Microphone requires HTTPS or localhost/USB');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: {
            channelCount: 1,
            sampleRate: { ideal: 48000 },
            echoCancellation: state.noiseSuppression,
            noiseSuppression: state.noiseSuppression,
            autoGainControl: true,
          },
        });
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const ctx = new AudioCtx({ sampleRate: 48000 });
        if (ctx.state === 'suspended') await ctx.resume();
        const src = ctx.createMediaStreamSource(stream);
        const bufSize = getTransport() === 'wan' ? 2048 : 1024;
        const proc = ctx.createScriptProcessor(bufSize, 1, 1);

        const actualSr = Math.round(ctx.sampleRate || 48000);
        proc.onaudioprocess = (ev) => {
          if (!state.micOn) return;
          const input = ev.inputBuffer.getChannelData(0);
          const gain = state.gain;
          const pcm = new Int16Array(input.length);
          let sumSq = 0;
          for (let i = 0; i < input.length; i++) {
            let s = input[i] * gain;
            if (s > 1) s = 1;
            else if (s < -1) s = -1;
            sumSq += s * s;
            pcm[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
          }
          const rms = Math.min(1, Math.sqrt(sumSq / input.length) * 2.5);
          if (els.vuFill) els.vuFill.style.width = `${Math.round(rms * 100)}%`;

          const bytes = new Uint8Array(pcm.buffer);
          sendBinaryFrame(2, actualSr, 1, 0, bytes).catch(() => {});
        };

        // Keep processor alive with silent gain sink
        const muteSink = ctx.createGain();
        muteSink.gain.value = 0;
        src.connect(proc);
        proc.connect(muteSink);
        muteSink.connect(ctx.destination);

        state.audioStream = stream;
        state.audioCtx = ctx;
        state.audioNode = proc;
        state.micOn = true;
        await acquireWakeLock();
        await notifyServerStart(state.camOn, true);
        renderUi();
        toast(`Virtual Mic ON (${Math.round(actualSr / 1000)}kHz)`);
      } catch (err) {
        toast(err && err.message ? err.message : 'Microphone permission denied');
        stopMic();
      }
    }

    function stopMic() {
      if (state.audioNode) {
        try { state.audioNode.disconnect(); } catch {}
        state.audioNode = null;
      }
      if (state.audioCtx) {
        try { state.audioCtx.close(); } catch {}
        state.audioCtx = null;
      }
      if (state.audioStream) {
        state.audioStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        state.audioStream = null;
      }
      if (els.vuFill) els.vuFill.style.width = '0%';
      const wasOn = state.micOn;
      state.micOn = false;
      if (!state.camOn) releaseWakeLock();
      if (wasOn) notifyServerStop(false, true);
      renderUi();
    }

    function stopAll() {
      stopCamera();
      stopMic();
      closeLocalMediaWs();
    }

    async function toggleTorch() {
      if (!state.videoStream) return;
      const track = state.videoStream.getVideoTracks()[0];
      if (!track || !track.applyConstraints) return toast('Flash not supported on this camera');
      try {
        state.torch = !state.torch;
        await track.applyConstraints({ advanced: [{ torch: state.torch }] });
        renderUi();
      } catch {
        state.torch = false;
        toast('Flash unavailable on this lens');
        renderUi();
      }
    }

    function updateStatsBadge() {
      if (!els.statsBadge) return;
      const parts = [];
      if (state.camOn) {
        const fps = state.lastStatus && state.lastStatus.cam_fps ? state.lastStatus.cam_fps : state.localFps;
        const p = PRESETS[state.preset] || PRESETS['720p30'];
        parts.push(`${p.height}p · ${fps} fps`);
      }
      if (state.micOn) parts.push('48kHz Mic');
      els.statsBadge.textContent = parts.length ? parts.join(' · ') : 'Standby';
      els.statsBadge.hidden = parts.length === 0;
    }

    function applyServerStatus(data) {
      if (!data) return;
      state.lastStatus = data;

      // Camera driver status
      const camReady = Boolean(data.cam_drivers && data.cam_drivers.ready);
      if (els.camStatusDot) els.camStatusDot.className = 'pm-dot ' + (data.cam_active ? 'is-live' : camReady ? 'is-ok' : 'is-warn');
      if (els.camStatusTxt) {
        if (data.cam_active) {
          els.camStatusTxt.textContent = `Cam Live → ${data.cam_device || 'Virtual Camera'}`;
        } else if (camReady) {
          els.camStatusTxt.textContent = `Cam Ready (${(data.cam_drivers.backends || []).join(', ')})`;
        } else {
          els.camStatusTxt.textContent = 'Virtual Cam driver not installed';
        }
      }
      if (els.installCamBtn) els.installCamBtn.hidden = camReady;

      // Mic driver status
      const micReady = Boolean(data.mic_driver_installed);
      if (els.micStatusDot) els.micStatusDot.className = 'pm-dot ' + (data.mic_active ? 'is-live' : micReady ? 'is-ok' : 'is-warn');
      if (els.micStatusTxt) {
        if (data.mic_active) {
          els.micStatusTxt.textContent = `Mic Live → ${data.mic_device || 'Virtual Cable'}`;
        } else if (micReady) {
          els.micStatusTxt.textContent = `Mic Ready (${data.mic_device || 'VB-Cable'})`;
        } else {
          els.micStatusTxt.textContent = 'Install VB-Cable on PC for Mic';
        }
      }

      if (els.driverHint) {
        if (data.cam_error) {
          els.driverHint.textContent = data.cam_error;
          els.driverHint.hidden = false;
        } else if (data.mic_error) {
          els.driverHint.textContent = data.mic_error;
          els.driverHint.hidden = false;
        } else {
          els.driverHint.hidden = true;
        }
      }

      // USB Auto-Detect Upgrade Banner
      const usb = data.usb;
      if (els.usbBanner && usb) {
        if (usb.ready && usb.usb_url && getTransport() !== 'usb') {
          els.usbBannerText.textContent = `⚡ ${usb.device_name || 'Phone'} detected via USB — switch for zero-latency 1080p60`;
          els.usbSwitchBtn.dataset.url = usb.usb_url;
          els.usbBanner.hidden = false;
        } else {
          els.usbBanner.hidden = true;
        }
      }

      updateStatsBadge();
    }

    async function refreshStatus() {
      const appSt = getState();
      if (!appSt.paired || appSt.mode === 'demo') return;
      try {
        const res = await api('GET', '/api/media-hub/status');
        if (res) applyServerStatus(res);
      } catch {}
    }

    function renderUi() {
      updateTransportBadge();
      updateStatsBadge();
      if (els.video) els.video.hidden = !state.camOn;
      if (els.placeholder) els.placeholder.hidden = state.camOn;
      if (els.camBtn) {
        els.camBtn.classList.toggle('is-mint', state.camOn);
        els.camBtn.textContent = state.camOn ? '● Stop Camera' : 'Start Virtual Cam';
      }
      if (els.micBtn) {
        els.micBtn.classList.toggle('is-mint', state.micOn);
        els.micBtn.textContent = state.micOn ? '● Stop Mic' : 'Start Virtual Mic';
      }
      if (els.torchBtn) {
        els.torchBtn.classList.toggle('is-on', state.torch);
        els.torchBtn.disabled = !state.camOn;
      }
      if (els.mirrorBtn) els.mirrorBtn.classList.toggle('is-on', state.mirror);
      if (els.gainVal) els.gainVal.textContent = `${Math.round(state.gain * 100)}%`;
    }

    // Bind events
    if (els.camBtn) {
      els.camBtn.addEventListener('click', () => {
        vibe(14);
        if (state.camOn) stopCamera();
        else startCamera();
      });
    }
    if (els.micBtn) {
      els.micBtn.addEventListener('click', () => {
        vibe(14);
        if (state.micOn) stopMic();
        else startMic();
      });
    }
    if (els.flipBtn) {
      els.flipBtn.addEventListener('click', async () => {
        vibe(10);
        state.facing = state.facing === 'environment' ? 'user' : 'environment';
        if (state.camOn) {
          stopCamera();
          await startCamera();
        }
      });
    }
    if (els.torchBtn) {
      els.torchBtn.addEventListener('click', () => { vibe(8); toggleTorch(); });
    }
    if (els.mirrorBtn) {
      els.mirrorBtn.addEventListener('click', () => {
        vibe(8);
        state.mirror = !state.mirror;
        if (els.video) els.video.style.transform = state.mirror ? 'scaleX(-1)' : '';
        renderUi();
      });
    }
    if (els.qualitySel) {
      els.qualitySel.addEventListener('change', async () => {
        state.preset = els.qualitySel.value;
        if (state.camOn) {
          stopCamera();
          await startCamera();
        }
      });
    }
    if (els.gainRange) {
      els.gainRange.addEventListener('input', () => {
        state.gain = Number(els.gainRange.value) / 100;
        if (els.gainVal) els.gainVal.textContent = `${Math.round(state.gain * 100)}%`;
      });
    }
    if (els.nsChk) {
      els.nsChk.addEventListener('change', async () => {
        state.noiseSuppression = els.nsChk.checked;
        if (state.micOn) {
          stopMic();
          await startMic();
        }
      });
    }
    if (els.installCamBtn) {
      els.installCamBtn.addEventListener('click', async () => {
        vibe(10);
        toast('Launching camera driver installer on PC…');
        try {
          const res = await api('POST', '/api/media-hub/install-cam-driver', {});
          toast((res && res.detail) || 'Approve UAC prompt on PC');
          setTimeout(refreshStatus, 2500);
        } catch (err) {
          toast((err && err.message) || 'Install failed');
        }
      });
    }
    if (els.usbSwitchBtn) {
      els.usbSwitchBtn.addEventListener('click', () => {
        const u = els.usbSwitchBtn.dataset.url;
        if (u) {
          stopAll();
          location.href = u;
        }
      });
    }

    window.addEventListener('pagehide', stopAll);
    renderUi();

    return {
      refreshStatus,
      stopAll,
      startPolling() {
        clearInterval(state.statusTimer);
        refreshStatus();
        state.statusTimer = setInterval(refreshStatus, 4000);
      },
      stopPolling() {
        clearInterval(state.statusTimer);
        state.statusTimer = null;
      },
    };
  }

  window.createPhoneCamMicStudio = createPhoneCamMicStudio;
})();
