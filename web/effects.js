// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
// Lightweight 60fps interactive effects & Clerk-style micro-widgets.
(() => {
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 0. Scroll-reactive fixed navbar glass blur (aave.com style)
  const nav = document.querySelector('.aave-nav');
  if (nav) {
    const onScroll = () => nav.classList.toggle('is-scrolled', window.scrollY > 18);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // 1. Mouse-Tracking Card Spotlight
  document.querySelectorAll('.fx-card').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - r.left}px`);
      card.style.setProperty('--my', `${e.clientY - r.top}px`);
    });
  });

  // 2. Smooth 3D Perspective Tilt on Hero Mockup
  const tiltEl = document.getElementById('heroTiltCard');
  if (tiltEl && !reduced) {
    tiltEl.addEventListener('pointermove', (e) => {
      const r = tiltEl.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      const rx = (-py * 7).toFixed(2);
      const ry = (px * 8).toFixed(2);
      tiltEl.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
    });
    tiltEl.addEventListener('pointerleave', () => {
      tiltEl.style.transform = 'rotateX(0deg) rotateY(0deg)';
    });
  }

  // 3. Magnetic Cursor-Pull Buttons
  if (!reduced) {
    document.querySelectorAll('[data-mag]').forEach((btn) => {
      btn.addEventListener('pointermove', (e) => {
        const r = btn.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) * 0.22;
        const dy = (e.clientY - (r.top + r.height / 2)) * 0.28;
        const cx = Math.max(-10, Math.min(10, dx));
        const cy = Math.max(-7, Math.min(7, dy));
        btn.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      });
      btn.addEventListener('pointerleave', () => {
        btn.style.transform = '';
      });
    });
  }

  // 4. React Bits-Style Decrypted Text Cipher Animation
  const CIPHER = 'ABCDEF0123456789#$%&*+<>?/@';
  const runDecrypt = (el) => {
    const target = el.dataset.decrypt || el.textContent;
    if (reduced) {
      el.textContent = target;
      return;
    }
    let frame = 0;
    const total = Math.max(18, Math.min(34, target.length));
    clearInterval(el._decTimer);
    el._decTimer = setInterval(() => {
      frame += 1;
      const revealed = Math.floor((frame / total) * target.length);
      let out = '';
      for (let i = 0; i < target.length; i += 1) {
        const ch = target[i];
        if (ch === ' ' || ch === '·' || i < revealed) {
          out += ch;
        } else {
          out += CIPHER[Math.floor(Math.random() * CIPHER.length)];
        }
      }
      el.textContent = out;
      if (frame >= total) {
        clearInterval(el._decTimer);
        el.textContent = target;
      }
    }, 28);
  };

  document.querySelectorAll('[data-decrypt]').forEach((el) => {
    const triggerParent = el.closest('.decrypt-badge') || el;
    triggerParent.addEventListener('mouseenter', () => runDecrypt(el));
    triggerParent.addEventListener('click', () => runDecrypt(el));
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        for (const ent of entries) {
          if (ent.isIntersecting) {
            runDecrypt(el);
            io.unobserve(ent.target);
          }
        }
      }, { threshold: 0.4 });
      io.observe(triggerParent);
    }
  });

  // 5. Interactive Bento Widget: Stream Deck Tiles
  const deckStatus = document.getElementById('bentoDeckStatus');
  document.querySelectorAll('.mini-deck-tile').forEach((tile) => {
    tile.addEventListener('click', () => {
      tile.classList.toggle('is-running');
      const running = tile.classList.contains('is-running');
      const label = tile.dataset.app || 'App';
      if (deckStatus) {
        deckStatus.textContent = running ? `● Focused ${label}` : `○ Stopped ${label}`;
      }
    });
  });

  // 6. Interactive Bento Widget: Voice Orb Transcript Cycler
  const orbBtn = document.getElementById('bentoOrbBtn');
  const orbText = document.getElementById('bentoOrbTranscript');
  if (orbBtn && orbText) {
    const prompts = [
      '“Set brightness to 40% and open Spotify”',
      '“Mute system volume and lock PC”',
      '“Open YouTube and play lofi beats”',
      '“Set shutdown timer for 30 minutes”',
    ];
    let idx = 0;
    orbBtn.addEventListener('click', () => {
      idx = (idx + 1) % prompts.length;
      orbText.textContent = prompts[idx];
    });
  }

  // 7. Interactive Bento Widget: Working Audio & Brightness Sliders
  const bindSlider = (inputId, outId) => {
    const inp = document.getElementById(inputId);
    const out = document.getElementById(outId);
    if (!inp || !out) return;
    const sync = () => { out.textContent = `${inp.value}%`; };
    inp.addEventListener('input', sync);
    sync();
  };
  bindSlider('bentoVolRange', 'bentoVolVal');
  bindSlider('bentoBriRange', 'bentoBriVal');

  // 8. Interactive Bento Widget: Live Screen & Air Laser
  const laserScreen = document.getElementById('bentoLaserScreen');
  const laserDot = document.getElementById('bentoLaserDot');
  const laserMeta = document.getElementById('bentoLaserMeta');
  if (laserScreen && laserDot) {
    let hovering = false;
    let angle = 0;
    laserScreen.addEventListener('pointerenter', () => { hovering = true; });
    laserScreen.addEventListener('pointerleave', () => { hovering = false; });
    laserScreen.addEventListener('pointermove', (e) => {
      const r = laserScreen.getBoundingClientRect();
      const x = Math.max(8, Math.min(92, ((e.clientX - r.left) / r.width) * 100));
      const y = Math.max(14, Math.min(84, ((e.clientY - r.top) / r.height) * 100));
      laserDot.style.left = `${x.toFixed(1)}%`;
      laserDot.style.top = `${y.toFixed(1)}%`;
    });
    if (!reduced) {
      const tick = () => {
        if (!hovering) {
          angle += 0.025;
          const x = 50 + Math.sin(angle) * 32;
          const y = 48 + Math.sin(angle * 1.6) * 22;
          laserDot.style.left = `${x.toFixed(1)}%`;
          laserDot.style.top = `${y.toFixed(1)}%`;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
    document.querySelectorAll('.mini-laser-mode').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.mini-laser-mode').forEach((b) => b.classList.toggle('active', b === btn));
        if (laserMeta) laserMeta.textContent = btn.dataset.meta || 'Balanced · 30fps';
      });
    });
  }

  // 9. OS Switcher Install Tabs
  const tabs = document.querySelectorAll('.install-tab');
  const panels = document.querySelectorAll('.install-panel');
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.osTab;
      tabs.forEach((t) => {
        const on = t === tab;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      panels.forEach((p) => {
        p.hidden = p.dataset.osPanel !== target;
      });
    });
  });

  // 10. Enhanced Copy Buttons with Checkmark Animation
  document.querySelectorAll('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const el = document.getElementById(btn.dataset.copyTarget);
      if (!el) return;
      try {
        await navigator.clipboard.writeText(el.textContent.trim());
        btn.textContent = '✓ Copied!';
        setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
      } catch (e) {}
    });
  });
})();
