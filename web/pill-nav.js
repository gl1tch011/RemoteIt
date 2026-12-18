/**
 * PillNav — Vanilla JS port of the React Bits <PillNav /> component.
 * Frosted glass capsule bar, rising circular hover fill with rolling dual-face
 * label, spring-damped sliding active dot (with velocity stretch), intro unroll,
 * and automatic scroll-spy tracking for hash links.
 */
(() => {
  'use strict';

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

  window.mountPillNav = function mountPillNav(container, options = {}) {
    if (!container) return { setActive() {} };
    const items = options.items || [];
    const bounce = clamp(options.bounce ?? 0.3, 0, 1);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const nav = document.createElement('nav');
    nav.className = 'pill-nav';
    nav.setAttribute('aria-label', options.ariaLabel || 'Primary navigation');

    const bar = document.createElement('div');
    bar.className = 'pill-nav__bar pill-nav__surface';

    const track = document.createElement('div');
    track.className = 'pill-nav__track';

    const list = document.createElement('ul');
    list.className = 'pill-nav__list';

    const slots = [];
    const links = [];

    items.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'pill-nav__slot';

      const a = document.createElement('a');
      a.className = 'pill-nav__item';
      a.href = item.href || '#';
      if (item.external) { a.target = '_blank'; a.rel = 'noreferrer'; }

      const fill = document.createElement('span');
      fill.className = 'pill-nav__fill';
      fill.setAttribute('aria-hidden', 'true');

      const face = document.createElement('span');
      face.className = 'pill-nav__face';
      face.textContent = item.label;

      const alt = document.createElement('span');
      alt.className = 'pill-nav__face-alt';
      alt.setAttribute('aria-hidden', 'true');
      alt.textContent = item.label;

      a.appendChild(fill);
      a.appendChild(face);
      a.appendChild(alt);
      li.appendChild(a);
      list.appendChild(li);
      slots.push(li);
      links.push(a);

      li.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'touch') return;
        st.hover = index;
        sync();
      });
      a.addEventListener('click', () => {
        if (!item.external) {
          st.active = index;
          sync();
          wake();
        }
      });
    });

    track.addEventListener('pointerleave', () => {
      st.hover = -1;
      sync();
    });

    const dot = document.createElement('span');
    dot.className = 'pill-nav__dot';
    dot.setAttribute('aria-hidden', 'true');

    const rim = document.createElement('span');
    rim.className = 'pill-nav__rim';

    track.appendChild(list);
    track.appendChild(dot);
    bar.appendChild(track);
    bar.appendChild(rim);
    nav.appendChild(bar);
    container.innerHTML = '';
    container.appendChild(nav);

    const st = {
      active: options.defaultActiveIndex ?? 0,
      hover: -1,
      dotX: 0,
      dotV: 0,
      dotA: 0,
    };
    const rects = [];
    let raf = 0;
    let last = 0;

    function measure() {
      slots.forEach((slot, i) => {
        rects[i] = { left: slot.offsetLeft, width: slot.offsetWidth };
        const reach = Math.ceil(2 * Math.sqrt((slot.offsetWidth / 2) ** 2 + slot.offsetHeight ** 2)) + 2;
        slot.style.setProperty('--pn-fill', `${reach}px`);
      });
    }

    function sync() {
      slots.forEach((slot, i) => {
        const hovered = st.hover === i;
        slot.toggleAttribute('data-lit', hovered);
        slot.toggleAttribute('data-hover', hovered);
        if (i === st.active) links[i].setAttribute('aria-current', 'page');
        else links[i].removeAttribute('aria-current');
      });
      nav.toggleAttribute('data-dot-lit', st.hover >= 0 && st.hover === st.active);
    }

    function tick(now) {
      raf = 0;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
      last = now;
      const target = rects[st.active];
      let busy = false;

      if (target) {
        const center = target.left + target.width / 2;
        if (st.dotA < 0.02 || reduce) {
          st.dotX = center;
          st.dotV = 0;
        } else {
          const k = 360;
          const steps = Math.ceil(dt / (1 / 240));
          const h = dt / steps;
          for (let i = 0; i < steps; i++) {
            st.dotV += (-k * (st.dotX - center) - 2 * (1 - 0.5 * bounce) * Math.sqrt(k) * st.dotV) * h;
            st.dotX += st.dotV * h;
          }
        }
        st.dotA += (1 - st.dotA) * (reduce ? 1 : 1 - Math.exp(-dt / 0.1));
        if (Math.abs(st.dotX - center) > 0.05 || Math.abs(st.dotV) > 0.5 || st.dotA < 0.999) busy = true;
      }

      const pull = clamp(Math.abs(st.dotV) / 700, 0, 2.2);
      dot.style.transform = `translate3d(${st.dotX}px, 0, 0) scaleX(${1 + pull})`;
      dot.style.opacity = `${st.dotA}`;

      if (busy) raf = requestAnimationFrame(tick);
    }

    function wake() {
      if (!raf) { last = 0; raf = requestAnimationFrame(tick); }
    }

    function setActive(href) {
      const idx = items.findIndex((it) => it.href === href);
      if (idx >= 0 && idx !== st.active) {
        st.active = idx;
        sync();
        wake();
      }
    }

    measure();
    sync();
    wake();

    if (!reduce && options.intro !== false) {
      const w = bar.offsetWidth;
      const h = bar.offsetHeight;
      bar.animate(
        [
          { clipPath: `inset(0px ${Math.max(0, w - h)}px 0px 0px round ${h / 2}px)` },
          { clipPath: `inset(0px 0px 0px 0px round ${h / 2}px)` },
        ],
        { duration: 680, delay: 60, easing: EASE_OUT, fill: 'backwards' }
      );
      slots.forEach((slot, i) => {
        slot.animate(
          [
            { opacity: 0, transform: 'translateX(-8px)' },
            { opacity: 1, transform: 'translateX(0)' },
          ],
          { duration: 480, delay: 140 + i * 45, easing: EASE_OUT, fill: 'backwards' }
        );
      });
    }

    const ro = new ResizeObserver(() => { measure(); wake(); });
    ro.observe(track);

    // Optional scroll-spy for hash links
    if (options.scrollSpy) {
      const hashItems = items.map((it, i) => ({ it, i, el: it.href?.startsWith('#') ? document.querySelector(it.href) : null })).filter((x) => x.el);
      if (hashItems.length) {
        const io = new IntersectionObserver(
          (entries) => {
            const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
            if (visible) {
              const found = hashItems.find((x) => x.el === visible.target);
              if (found && st.active !== found.i) {
                st.active = found.i;
                sync();
                wake();
              }
            }
          },
          { rootMargin: '-25% 0px -55% 0px', threshold: [0.1, 0.35] }
        );
        hashItems.forEach((x) => io.observe(x.el));
      }
    }

    return { setActive };
  };
})();
