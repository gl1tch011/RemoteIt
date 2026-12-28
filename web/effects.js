// Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
// Lightweight 60fps interactive effects & live hardware-linked controls.
(() => {
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 0. Scroll-reactive fixed navbar glass + top reading progress hairline + active nav link
  const nav = document.querySelector('.aave-nav');
  const progressBar = document.getElementById('scrollProgressBar');
  const navLinks = Array.from(document.querySelectorAll('.aave-nav-links a[href^="#"]'));
  const navSections = navLinks
    .map((a) => ({ a, sec: document.querySelector(a.getAttribute('href')) }))
    .filter((item) => item.sec);

  const onScroll = () => {
    const y = window.scrollY;
    if (nav) nav.classList.toggle('is-scrolled', y > 18);
    if (progressBar) {
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const ratio = Math.min(1, Math.max(0, y / max));
      progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
    if (navSections.length) {
      let activeLink = null;
      const offset = y + 160;
      for (const item of navSections) {
        if (item.sec.offsetTop <= offset) activeLink = item.a;
      }
      navLinks.forEach((a) => a.classList.toggle('is-active', a === activeLink));
    }
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // 1. Scroll-Reveal Choreography (.fx-reveal + automatic card staggering)
  const autoRevealNodes = [
    ...document.querySelectorAll('.fx-reveal'),
    ...document.querySelectorAll('.split-head, .tri-cards .aave-card, .install-hub, .compare-shell, .trust-six .trust-tile, .faq-centered-wrap, .rating-strip-inner, .comments-shell'),
  ];
  const seenReveal = new Set();
  autoRevealNodes.forEach((el) => {
    if (seenReveal.has(el)) return;
    seenReveal.add(el);
    if (!el.classList.contains('fx-reveal')) el.classList.add('fx-reveal');
  });

  // Stagger sibling cards cleanly (short 45ms cadence)
  document.querySelectorAll('.tri-cards, .trust-six').forEach((grid) => {
    Array.from(grid.children).forEach((child, idx) => {
      child.style.setProperty('--rd', `${Math.min(idx * 45, 240)}ms`);
    });
  });

  if (reduced || !('IntersectionObserver' in window)) {
    seenReveal.forEach((el) => el.classList.add('is-in'));
  } else {
    const revIo = new IntersectionObserver((entries) => {
      for (const ent of entries) {
        if (ent.isIntersecting) {
          ent.target.classList.add('is-in');
          revIo.unobserve(ent.target);
        }
      }
    }, { threshold: 0.1, rootMargin: '0px 0px -32px 0px' });
    seenReveal.forEach((el) => revIo.observe(el));
  }

  // 2. Animated Metric Counter Roll-Up
  if (!reduced && 'IntersectionObserver' in window) {
    const counters = document.querySelectorAll('[data-count]');
    const cntIo = new IntersectionObserver((entries) => {
      for (const ent of entries) {
        if (!ent.isIntersecting) continue;
        const el = ent.target;
        cntIo.unobserve(el);
        const target = parseInt(el.dataset.count, 10);
        const prefix = el.dataset.countPrefix || '';
        const suffix = el.dataset.countSuffix || '';
        if (Number.isNaN(target) || target === 0) continue;
        const start = performance.now();
        const dur = 820;
        const step = (now) => {
          const t = Math.min(1, (now - start) / dur);
          const eased = 1 - Math.pow(1 - t, 3);
          const val = Math.round(eased * target);
          el.textContent = `${prefix}${val}${suffix}`;
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }
    }, { threshold: 0.4 });
    counters.forEach((el) => cntIo.observe(el));
  }

  // 3. Mouse-Tracking Specular Spotlight on Frosted Glass Surfaces
  document.querySelectorAll('.fx-spot, .aave-card, .trust-tile, .install-hub, .compare-shell, .rating-strip-inner, .comments-shell').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${(e.clientX - r.left).toFixed(1)}px`);
      card.style.setProperty('--my', `${(e.clientY - r.top).toFixed(1)}px`);
    });
  });

  // 4. Smooth 3D Perspective Tilt on Hero 2-Device Hardware Stage
  const heroStage = document.getElementById('heroHwStage');
  if (heroStage && !reduced) {
    heroStage.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = heroStage.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      const rx = (-py * 4.2).toFixed(2);
      const ry = (px * 5.0).toFixed(2);
      heroStage.style.transform = `perspective(1200px) rotateX(${rx}deg) rotateY(${ry}deg)`;
    });
    heroStage.addEventListener('pointerleave', () => {
      heroStage.style.transform = '';
    });
  }

  // 5. Interactive Hero Hardware Sync (Copy Code, New Code Scramble, Live Phone->PC Volume Sync)
  const heroDigitsWrap = document.getElementById('heroDigits');
  const heroCopyBtn = document.getElementById('heroCopyPinBtn');
  const heroNewBtn = document.getElementById('heroNewPinBtn');
  const feedRow1 = document.getElementById('heroFeedRow1');
  const feedRow2 = document.getElementById('heroFeedRow2');
  const heroPhoneVolVal = document.getElementById('heroPhoneVolVal');
  const heroPhoneEq = document.getElementById('heroPhoneEq');
  const heroVolTrack = document.getElementById('heroVolTrack');
  const heroVolFill = document.getElementById('heroVolFill');
  const dashVolVal = document.getElementById('dashVolVal');
  const bentoVolRange = document.getElementById('bentoVolRange');
  const bentoVolVal = document.getElementById('bentoVolVal');

  const pushHeroActivity = (htmlText) => {
    if (!feedRow1 || !feedRow2) return;
    const prevHtml = feedRow1.querySelector('.feed-text')?.innerHTML || 'Focused <strong>Spotify</strong>';
    const r2Text = feedRow2.querySelector('.feed-text');
    const r2Time = feedRow2.querySelector('.feed-time');
    if (r2Text) r2Text.innerHTML = prevHtml;
    if (r2Time) r2Time.textContent = '3s';
    const r1Text = feedRow1.querySelector('.feed-text');
    if (r1Text) r1Text.innerHTML = htmlText;
    feedRow1.classList.remove('is-new');
    void feedRow1.offsetWidth;
    feedRow1.classList.add('is-new');
  };

  const getHeroPin = () => {
    if (!heroDigitsWrap) return '849201';
    return Array.from(heroDigitsWrap.querySelectorAll('span')).map((s) => s.textContent).join('');
  };

  if (heroCopyBtn && heroDigitsWrap) {
    heroCopyBtn.addEventListener('click', async () => {
      const pin = getHeroPin();
      try { await navigator.clipboard.writeText(pin); } catch (e) {}
      const orig = heroCopyBtn.textContent;
      heroCopyBtn.textContent = '✓ Copied';
      heroDigitsWrap.querySelectorAll('span').forEach((s) => s.classList.add('is-flash'));
      pushHeroActivity(`Copied PIN <strong>${pin.slice(0, 3)} ${pin.slice(3)}</strong>`);
      setTimeout(() => {
        heroCopyBtn.textContent = orig;
        heroDigitsWrap.querySelectorAll('span').forEach((s) => s.classList.remove('is-flash'));
      }, 1300);
    });
  }

  if (heroNewBtn && heroDigitsWrap) {
    let scrambling = false;
    heroNewBtn.addEventListener('click', () => {
      if (scrambling) return;
      scrambling = true;
      const spans = Array.from(heroDigitsWrap.querySelectorAll('span'));
      const nextPin = Array.from({ length: 6 }, () => String(Math.floor(Math.random() * 10)));
      if (reduced) {
        spans.forEach((s, i) => { s.textContent = nextPin[i]; });
        pushHeroActivity(`Rotated PIN to <strong>${nextPin.slice(0, 3).join('')} ${nextPin.slice(3).join('')}</strong>`);
        scrambling = false;
        return;
      }
      let step = 0;
      const timer = setInterval(() => {
        step += 1;
        spans.forEach((s, i) => {
          if (step >= 5 + i * 2) {
            s.textContent = nextPin[i];
            s.classList.add('is-flash');
          } else {
            s.textContent = String(Math.floor(Math.random() * 10));
          }
        });
        if (step >= 18) {
          clearInterval(timer);
          pushHeroActivity(`Rotated PIN to <strong>${nextPin.slice(0, 3).join('')} ${nextPin.slice(3).join('')}</strong>`);
          setTimeout(() => {
            spans.forEach((s) => s.classList.remove('is-flash'));
            scrambling = false;
          }, 420);
        }
      }, 36);
    });
  }

  const syncAllVolume = (pct, logFeed = false) => {
    const v = Math.max(0, Math.min(100, Math.round(pct)));
    if (heroPhoneVolVal) heroPhoneVolVal.textContent = `${v}%`;
    if (heroVolFill) heroVolFill.style.width = `${v}%`;
    if (heroVolTrack) heroVolTrack.setAttribute('aria-valuenow', String(v));
    if (heroPhoneEq) {
      const bars = heroPhoneEq.querySelectorAll('i');
      const lit = Math.round((v / 100) * bars.length);
      bars.forEach((b, i) => b.classList.toggle('on', i < lit));
    }
    if (dashVolVal) dashVolVal.textContent = `${v}%`;
    if (bentoVolRange && bentoVolRange.value !== String(v)) bentoVolRange.value = String(v);
    if (bentoVolVal) bentoVolVal.textContent = `${v}%`;
    if (logFeed) pushHeroActivity(`Volume set to <strong>${v}%</strong>`);
  };

  if (heroVolTrack) {
    let dragging = false;
    const setFromPointer = (e, logFeed) => {
      const r = heroVolTrack.getBoundingClientRect();
      const pct = ((e.clientX - r.left) / r.width) * 100;
      syncAllVolume(pct, logFeed);
    };
    heroVolTrack.addEventListener('pointerdown', (e) => {
      dragging = true;
      heroVolTrack.setPointerCapture?.(e.pointerId);
      setFromPointer(e, false);
    });
    heroVolTrack.addEventListener('pointermove', (e) => {
      if (dragging) setFromPointer(e, false);
    });
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      setFromPointer(e, true);
    };
    heroVolTrack.addEventListener('pointerup', endDrag);
    heroVolTrack.addEventListener('pointercancel', () => { dragging = false; });
    heroVolTrack.addEventListener('keydown', (e) => {
      const cur = parseInt(heroVolTrack.getAttribute('aria-valuenow') || '68', 10);
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        syncAllVolume(cur + 5, true);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        syncAllVolume(cur - 5, true);
      }
    });
  }

  // 6. Magnetic Cursor-Pull Buttons (subtle, restrained)
  if (!reduced) {
    document.querySelectorAll('[data-mag]').forEach((btn) => {
      btn.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        const r = btn.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) * 0.18;
        const dy = (e.clientY - (r.top + r.height / 2)) * 0.24;
        const cx = Math.max(-7, Math.min(7, dx));
        const cy = Math.max(-5, Math.min(5, dy));
        btn.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      });
      btn.addEventListener('pointerleave', () => {
        btn.style.transform = '';
      });
    });
  }

  // 7. Decrypted Text Cipher Reveal on Encryption Spec
  const CIPHER = 'ABCDEF0123456789#$%&*+<>?/@';
  const runDecrypt = (el) => {
    const target = el.dataset.decrypt || el.textContent;
    if (reduced) {
      el.textContent = target;
      return;
    }
    let frame = 0;
    const total = Math.max(18, Math.min(32, target.length));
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
    }, 26);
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

  // 8. Interactive Card 1: Stream Deck Tiles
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

  // 9. Interactive Card 3: Voice Command Transcript Cycler (blur-bridged crossfade)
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
    let swapTimer = 0;
    orbBtn.addEventListener('click', () => {
      idx = (idx + 1) % prompts.length;
      if (reduced) {
        orbText.textContent = prompts[idx];
        return;
      }
      clearTimeout(swapTimer);
      orbText.classList.add('is-swapping');
      swapTimer = setTimeout(() => {
        orbText.textContent = prompts[idx];
        orbText.classList.remove('is-swapping');
      }, 130);
    });
  }

  // 10. Interactive Card 2: Working Audio & Brightness Sliders (synced with Command Center)
  const dashBriVal = document.getElementById('dashBriVal');
  if (bentoVolRange) {
    bentoVolRange.addEventListener('input', () => syncAllVolume(bentoVolRange.value, false));
  }
  const briInp = document.getElementById('bentoBriRange');
  const briOut = document.getElementById('bentoBriVal');
  if (briInp && briOut) {
    const syncBri = () => {
      briOut.textContent = `${briInp.value}%`;
      if (dashBriVal) dashBriVal.textContent = `${briInp.value}%`;
    };
    briInp.addEventListener('input', syncBri);
    syncBri();
  }

  // Shared sliding pill glider helper
  const attachGlider = (container, itemSelector, gliderClass) => {
    if (!container) return null;
    const glider = document.createElement('span');
    glider.className = gliderClass;
    glider.setAttribute('aria-hidden', 'true');
    container.prepend(glider);
    container.classList.add('has-glider');

    const moveTo = (btn, instant = false) => {
      if (!btn) return;
      if (instant) glider.style.transition = 'none';
      glider.style.width = `${btn.offsetWidth}px`;
      glider.style.height = `${btn.offsetHeight}px`;
      glider.style.transform = `translate3d(${btn.offsetLeft}px, ${btn.offsetTop}px, 0)`;
      if (instant) {
        void glider.offsetWidth;
        glider.style.transition = '';
      }
    };

    const sync = (instant = false) => {
      const active = container.querySelector(`${itemSelector}.active`);
      if (active) moveTo(active, instant);
    };

    requestAnimationFrame(() => sync(true));
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => sync(true));
    }
    window.addEventListener('resize', () => sync(true), { passive: true });
    return { moveTo, sync };
  };

  // 11. Interactive Card 3: Mode Pills (Fast / Balanced / HD) with sliding pill
  const laserGroup = document.querySelector('.mini-laser-modes');
  const laserGlider = attachGlider(laserGroup, '.mini-laser-mode', 'mini-mode-glider');
  if (laserGroup && laserGlider) {
    laserGroup.querySelectorAll('.mini-laser-mode').forEach((btn) => {
      btn.addEventListener('click', () => {
        laserGroup.querySelectorAll('.mini-laser-mode').forEach((b) => b.classList.toggle('active', b === btn));
        laserGlider.moveTo(btn, reduced);
      });
    });
  }

  // 12. OS Switcher Install Tabs with sliding pill glider + blur-bridged panel enter
  const tabBar = document.querySelector('.install-tabs');
  const tabs = document.querySelectorAll('.install-tab');
  const panels = document.querySelectorAll('.install-panel');
  const tabGlider = attachGlider(tabBar, '.install-tab', 'install-tab-glider');
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.osTab;
      tabs.forEach((t) => {
        const on = t === tab;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      if (tabGlider) tabGlider.moveTo(tab, reduced);
      panels.forEach((p) => {
        const show = p.dataset.osPanel === target;
        p.hidden = !show;
        if (show) {
          p.classList.remove('is-entering');
          void p.offsetWidth;
          p.classList.add('is-entering');
        }
      });
    });
  });

  // 13. Smooth WAAPI Accordion Transitions for FAQ <details>
  if (!reduced && 'animate' in Element.prototype) {
    document.querySelectorAll('.aave-faq-list details').forEach((details) => {
      const summary = details.querySelector('summary');
      const content = details.querySelector('p');
      if (!summary || !content) return;
      let anim = null;

      summary.addEventListener('click', (e) => {
        e.preventDefault();
        if (anim) anim.cancel();

        if (details.open) {
          const startH = `${details.offsetHeight}px`;
          const endH = `${summary.offsetHeight + 42}px`;
          content.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease-out', fill: 'forwards' });
          anim = details.animate(
            [{ height: startH }, { height: endH }],
            { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
          );
          anim.onfinish = () => {
            details.open = false;
            content.getAnimations().forEach((a) => a.cancel());
            anim = null;
          };
        } else {
          const startH = `${details.offsetHeight}px`;
          details.open = true;
          const endH = `${details.offsetHeight}px`;
          anim = details.animate(
            [{ height: startH }, { height: endH }],
            { duration: 260, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
          );
          content.animate(
            [
              { opacity: 0, transform: 'translateY(-4px)', filter: 'blur(2px)' },
              { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' },
            ],
            { duration: 240, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
          );
          anim.onfinish = () => { anim = null; };
        }
      });
    });
  }

  // 14. Enhanced Copy Buttons with Checkmark Animation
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
