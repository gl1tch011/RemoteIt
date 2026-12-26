// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
// Lightweight seasonal New Year overlay: Santa hat on brand badge, subtle top lights, and gentle snowfall.
(function () {
  if (document.getElementById('ny-theme-style')) return;

  const style = document.createElement('style');
  style.id = 'ny-theme-style';
  style.textContent = `
    .brand-badge { position: relative !important; overflow: visible !important; }
    .ny-santa-hat {
      position: absolute;
      top: -12px;
      left: -10px;
      width: 28px;
      height: 24px;
      pointer-events: none;
      transform: rotate(-16deg);
      filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.55));
      z-index: 3;
    }
    .ny-lights {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: 3px;
      z-index: 60;
      pointer-events: none;
      display: flex;
      justify-content: space-around;
      align-items: center;
      overflow: hidden;
    }
    .ny-bulb {
      width: 5px;
      height: 5px;
      border-radius: 50%;
      opacity: 0.72;
      animation: ny-twinkle 2.8s ease-in-out infinite;
    }
    @keyframes ny-twinkle {
      0%, 100% { opacity: 0.35; transform: scale(0.88); }
      50% { opacity: 0.95; transform: scale(1.12); }
    }
    .ny-hero-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      color: #fde68a;
      background: rgba(225, 29, 72, 0.14);
      border: 1px solid rgba(251, 191, 36, 0.32);
      margin-left: 8px;
      vertical-align: middle;
    }
    #ny-snow-canvas {
      position: fixed;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 4;
    }
    @media (prefers-reduced-motion: reduce) {
      .ny-bulb { animation: none; opacity: 0.65; }
      #ny-snow-canvas { display: none; }
    }
  `;
  document.head.appendChild(style);

  // 1. Perch crisp SVG Santa Hat on every .brand-badge
  const SANTA_SVG = `
    <svg class="ny-santa-hat" viewBox="0 0 36 30" fill="none" aria-hidden="true">
      <path d="M5 20C6 10 15 4 26 6C29 6.6 31.5 8.5 32 11C28 10 25 11.5 23.5 14.5C22.5 16.5 23 18.5 24 20H5Z" fill="url(#nyHatRed)"/>
      <path d="M24 6C28 6.5 31.5 9 32.5 12.2" stroke="#9f1239" stroke-width="1.2" stroke-linecap="round"/>
      <rect x="3" y="18.5" width="23" height="5.5" rx="2.75" fill="#f8fafc"/>
      <rect x="3.5" y="19" width="22" height="2" rx="1" fill="#ffffff" opacity="0.9"/>
      <circle cx="32.2" cy="12.5" r="3.4" fill="#f8fafc"/>
      <circle cx="31.5" cy="11.6" r="1.1" fill="#ffffff"/>
      <defs>
        <linearGradient id="nyHatRed" x1="8" y1="6" x2="26" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#f43f5e"/>
          <stop offset="100%" stop-color="#be123c"/>
        </linearGradient>
      </defs>
    </svg>
  `.trim();

  function mountFestiveUI() {
    document.querySelectorAll('.brand-badge').forEach((badge) => {
      if (!badge.querySelector('.ny-santa-hat')) {
        badge.insertAdjacentHTML('beforeend', SANTA_SVG);
      }
    });

    // 2. Subtle New Year 2027 pill next to desktop hero eyebrow
    const eyebrow = document.querySelector('.hero-copy .eyebrow-pill');
    if (eyebrow && !document.querySelector('.ny-hero-badge')) {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;';
      eyebrow.parentNode.insertBefore(wrap, eyebrow);
      wrap.appendChild(eyebrow);
      const pill = document.createElement('span');
      pill.className = 'ny-hero-badge';
      pill.textContent = '❄ Happy New Year 2027';
      wrap.appendChild(pill);
    }

    // 3. Subtle top micro fairy-lights strip on desktop
    if (window.innerWidth >= 640 && !document.querySelector('.ny-lights')) {
      const strip = document.createElement('div');
      strip.className = 'ny-lights';
      strip.setAttribute('aria-hidden', 'true');
      const colors = ['#76dcb4', '#fbbf24', '#f43f5e', '#38bdf8'];
      const count = 20;
      for (let i = 0; i < count; i++) {
        const b = document.createElement('span');
        b.className = 'ny-bulb';
        const c = colors[i % colors.length];
        b.style.background = c;
        b.style.boxShadow = `0 0 8px ${c}`;
        b.style.animationDelay = `${((i % 5) * 0.55).toFixed(2)}s`;
        strip.appendChild(b);
      }
      document.body.appendChild(strip);
    }

    // 4. Gentle GPU-light snowfall canvas
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (document.getElementById('ny-snow-canvas')) return;

    const canvas = document.createElement('canvas');
    canvas.id = 'ny-snow-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0, h = 0;
    const isMob = window.innerWidth < 640;
    const flakeCount = isMob ? 20 : 38;
    const flakes = [];

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });

    for (let i = 0; i < flakeCount; i++) {
      flakes.push({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 1.1 + Math.random() * 2.1,
        vy: 0.35 + Math.random() * 0.75,
        vx: -0.22 + Math.random() * 0.44,
        phase: Math.random() * Math.PI * 2,
        a: 0.22 + Math.random() * 0.45,
      });
    }

    let rafId = 0;
    function tick() {
      if (document.hidden) {
        rafId = 0;
        return;
      }
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.phase += 0.014;
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.phase) * 0.25;
        if (f.y > h + 6) { f.y = -6; f.x = Math.random() * w; }
        if (f.x < -8) f.x = w + 8;
        if (f.x > w + 8) f.x = -8;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(240, 248, 255, ${f.a.toFixed(2)})`;
        ctx.fill();
      }
      rafId = requestAnimationFrame(tick);
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !rafId) rafId = requestAnimationFrame(tick);
    });
    rafId = requestAnimationFrame(tick);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountFestiveUI, { once: true });
  } else {
    mountFestiveUI();
  }
})();
