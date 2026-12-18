/**
 * Lightweight, touch-reactive dot-field background for RemoteIt Mobile.
 * Uses Canvas 2D so it runs smoothly at low battery on Android & iOS browsers,
 * with selectable presets ('glow' | 'hex' | 'off') persisted in localStorage.
 */
(() => {
  'use strict';

  window.initMobileDotBg = function initMobileDotBg(containerId, selectId, storageKey = 'remoteit_bg_mobile') {
    const host = document.getElementById(containerId);
    if (!host) return;
    const mqLight = window.matchMedia('(prefers-color-scheme: light)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let canvas = null;
    let ctx = null;
    let raf = 0;
    let width = 1;
    let height = 1;
    let dpr = 1;
    let mode = localStorage.getItem(storageKey) || 'glow';
    if (!['glow', 'hex', 'off'].includes(mode)) mode = 'glow';

    const pointer = { x: -999, y: -999, active: false, strength: 0 };
    let t = 0;

    function resize() {
      if (!canvas) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, window.innerWidth);
      height = Math.max(1, window.innerHeight);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function lerp(a, b, k) { return a + (b - a) * k; }

    function draw() {
      raf = 0;
      if (!ctx || mode === 'off') return;
      t += reduced ? 0 : 0.018;
      pointer.strength += ((pointer.active ? 1 : 0) - pointer.strength) * 0.14;

      ctx.clearRect(0, 0, width, height);
      const spacing = mode === 'hex' ? 24 : 22;
      const rowStep = mode === 'hex' ? spacing * 0.866 : spacing;
      const radius = 1.45;
      const isLight = mqLight.matches;
      const lensR = 135;

      // Subtle gradient #5227FF -> #FF9FFC
      const c1 = isLight ? [82, 39, 255] : [118, 80, 255];
      const c2 = isLight ? [210, 82, 220] : [255, 159, 252];

      let rowIdx = 0;
      for (let y = spacing / 2; y < height + spacing; y += rowStep, rowIdx++) {
        const offsetX = mode === 'hex' && (rowIdx & 1) ? spacing / 2 : 0;
        for (let x = offsetX + spacing / 2; x < width + spacing; x += spacing) {
          const wave = reduced ? 0 : Math.sin(x * 0.02 + t) * Math.cos(y * 0.02 - t * 0.7) * 2.4;
          let dx = x + wave;
          let dy = y + wave * 0.7;

          const rx = dx - pointer.x;
          const ry = dy - pointer.y;
          const dist = Math.hypot(rx, ry);
          let glow = 0;
          if (pointer.strength > 0.01 && dist < lensR) {
            const q = 1 - dist / lensR;
            glow = q * q * pointer.strength;
            const push = glow * 14;
            if (dist > 0.001) {
              dx += (rx / dist) * push;
              dy += (ry / dist) * push;
            }
          }

          const g = Math.min(1, Math.max(0, (x / width + y / height) * 0.5));
          const r = Math.round(lerp(c1[0], c2[0], g));
          const gr = Math.round(lerp(c1[1], c2[1], g));
          const b = Math.round(lerp(c1[2], c2[2], g));
          const alpha = (isLight ? 0.24 : 0.34) + glow * (isLight ? 0.45 : 0.6);

          ctx.fillStyle = `rgba(${r},${gr},${b},${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(dx, dy, radius + glow * 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reduced || pointer.strength > 0.01) {
        raf = requestAnimationFrame(draw);
      }
    }

    function start() {
      if (canvas) return;
      canvas = document.createElement('canvas');
      canvas.className = 'dot-field__canvas';
      canvas.setAttribute('aria-hidden', 'true');
      host.innerHTML = '';
      host.appendChild(canvas);
      ctx = canvas.getContext('2d');
      resize();
      if (!raf) raf = requestAnimationFrame(draw);
    }

    function stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      if (canvas) { canvas.remove(); canvas = null; ctx = null; }
    }

    function apply(next) {
      mode = next;
      localStorage.setItem(storageKey, mode);
      if (mode === 'off') {
        host.hidden = true;
        stop();
      } else {
        host.hidden = false;
        start();
        if (!raf) raf = requestAnimationFrame(draw);
      }
    }

    const onMove = (e) => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.active = true; if (!raf && mode !== 'off') raf = requestAnimationFrame(draw); };
    const onUp = () => { pointer.active = false; };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onMove, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onUp, { passive: true });
    window.addEventListener('resize', resize, { passive: true });
    mqLight.addEventListener('change', () => { if (mode !== 'off' && !raf) raf = requestAnimationFrame(draw); });

    const sel = document.getElementById(selectId);
    if (sel) {
      sel.value = mode;
      sel.addEventListener('change', () => apply(sel.value));
    }

    apply(mode);
  };
})();
