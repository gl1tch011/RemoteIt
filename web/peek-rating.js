// PeekRating — Vanilla JS port of the React Bits <PeekRating /> component.
(() => {
  'use strict';

  const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const reducedMotion = () =>
    typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const SVG_SHAPES = {
    star: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M12 2.6l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.5l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.6z"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-9.5-9C.9 8 2.8 4.5 6.5 4.5c2 0 3.6 1.1 4.5 2.5.9-1.4 2.5-2.5 4.5-2.5 3.7 0 5.6 3.5 4 7-2 4.4-7.5 9-7.5 9z"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  };

  function mountPeekRating(container, options = {}) {
    if (!container) return null;

    const cfg = {
      count: options.count ?? 5,
      shape: options.shape ?? 'star',
      labels: Array.isArray(options.labels) ? options.labels : [],
      activeColor: options.activeColor ?? '#ffb627',
      idleColor: options.idleColor ?? '#52525b',
      tipColor: options.tipColor ?? '#202023',
      tipTextColor: options.tipTextColor ?? '#f5f5f5',
      size: options.size ?? 28,
      lift: options.lift ?? 6,
      magnify: options.magnify ?? 1.15,
      riseDuration: options.riseDuration ?? 320,
      popScale: options.popScale ?? 1.3,
      showTip: options.showTip !== false,
      allowClear: options.allowClear !== false,
      readOnly: Boolean(options.readOnly),
      disabled: Boolean(options.disabled),
      ariaLabel: options.ariaLabel ?? 'Rating',
      className: options.className ?? '',
      onChange: options.onChange,
      onPreview: options.onPreview,
    };

    let value = clamp(options.value ?? options.defaultValue ?? 0, 0, cfg.count);
    const interactive = !cfg.readOnly && !cfg.disabled;
    const tipHeight = clamp(Math.round(cfg.size * 0.72), 25, 34);
    const tipRoom = interactive && cfg.showTip ? tipHeight + Math.max(0, cfg.magnify - 1) * cfg.size + 5 : 0;

    const root = document.createElement('div');
    root.className = `peek-rating${cfg.className ? ` ${cfg.className}` : ''}`;
    root.setAttribute('role', cfg.readOnly ? 'img' : 'radiogroup');
    root.setAttribute('aria-label', cfg.readOnly ? `${value} of ${cfg.count}` : cfg.ariaLabel);
    if (cfg.disabled) root.setAttribute('aria-disabled', 'true');
    root.style.setProperty('--pr-active', cfg.activeColor);
    root.style.setProperty('--pr-idle', cfg.idleColor);
    root.style.setProperty('--pr-tip', cfg.tipColor);
    root.style.setProperty('--pr-tip-height', `${tipHeight}px`);
    root.style.setProperty('--pr-tip-text', cfg.tipTextColor);
    root.style.setProperty('--pr-size', `${cfg.size}px`);
    root.style.setProperty('--pr-gap', `${Math.round(cfg.size * 0.22)}px`);
    root.style.setProperty('--pr-room', `${cfg.lift + tipRoom}px`);
    root.style.setProperty('--pr-rise', `${cfg.riseDuration}ms`);

    const row = document.createElement('div');
    row.className = 'peek-rating__row';
    root.appendChild(row);

    let tip = null;
    if (interactive && cfg.showTip) {
      tip = document.createElement('span');
      tip.className = 'peek-rating__tip';
      tip.setAttribute('aria-hidden', 'true');
      row.appendChild(tip);
    }

    const starEls = [];
    const liftEls = [];
    const glyphEls = [];
    const svgMarkup = SVG_SHAPES[cfg.shape] || SVG_SHAPES.star;

    for (let i = 0; i < cfg.count; i += 1) {
      const star = document.createElement(cfg.readOnly ? 'span' : 'button');
      star.className = 'peek-rating__star';
      if (!cfg.readOnly) {
        star.type = 'button';
        star.setAttribute('role', 'radio');
        star.setAttribute('aria-label', cfg.labels[i] ? `${i + 1} of ${cfg.count}, ${cfg.labels[i]}` : `${i + 1} of ${cfg.count}`);
        star.addEventListener('click', (e) => {
          if (interactive && e.detail === 0) commit(cfg.allowClear && value === i + 1 ? 0 : i + 1, false);
        });
      } else {
        star.setAttribute('aria-hidden', 'true');
      }

      const liftEl = document.createElement('span');
      liftEl.className = 'peek-rating__lift';

      const glyphEl = document.createElement('span');
      glyphEl.className = 'peek-rating__glyph';
      glyphEl.innerHTML = svgMarkup;

      liftEl.appendChild(glyphEl);
      star.appendChild(liftEl);
      row.appendChild(star);

      starEls.push(star);
      liftEls.push(liftEl);
      glyphEls.push(glyphEl);
    }

    const st = { hover: null, pressing: false, pointerId: null, settled: false, rect: null, rtl: false };

    function paint() {
      const previewing = st.hover !== null && !st.settled;
      const shown = previewing ? st.hover + 1 : value;
      const still = reducedMotion();

      if (cfg.readOnly) {
        root.setAttribute('aria-label', `${value} of ${cfg.count}`);
      }

      for (let i = 0; i < cfg.count; i += 1) {
        const star = starEls[i];
        if (!cfg.readOnly) {
          const checked = value === i + 1;
          star.setAttribute('aria-checked', String(checked));
          star.tabIndex = !interactive ? -1 : (value === 0 ? i === 0 : checked) ? 0 : -1;
        }
        const lifted = previewing && !still && i <= st.hover;
        liftEls[i].style.transform = lifted
          ? `translateY(${-cfg.lift * Math.max(0.25, 1 - (st.hover - i) * 0.22)}px) scale(${i === st.hover ? cfg.magnify : 1})`
          : 'translateY(0px) scale(1)';
        glyphEls[i].dataset.lit = String(i < shown);
      }

      if (!tip) return;
      if (previewing && cfg.showTip) {
        const slot = row.clientWidth / cfg.count || cfg.size;
        const visual = st.rtl ? cfg.count - 1 - st.hover : st.hover;
        const wasHidden = tip.dataset.show !== 'true';
        if (wasHidden) tip.style.transition = 'none';
        tip.textContent = cfg.labels[st.hover] ?? String(st.hover + 1);
        tip.style.transform = `translate(calc(${slot * (visual + 0.5)}px - 50%), 0)`;
        if (wasHidden) {
          void tip.offsetWidth;
          tip.style.transition = '';
        }
        tip.dataset.show = 'true';
      } else {
        tip.dataset.show = 'false';
      }
    }

    function setHover(index) {
      if (index === st.hover) return;
      st.hover = index;
      if (index !== null) st.settled = false;
      paint();
      cfg.onPreview?.(index === null ? null : index + 1);
    }

    function measure() {
      st.rect = row.getBoundingClientRect();
      st.rtl = getComputedStyle(row).direction === 'rtl';
    }

    function indexAt(x, y) {
      if (!st.rect || !st.rect.width) return null;
      if (st.pressing && (y < st.rect.top - cfg.size || y > st.rect.bottom + cfg.size)) return null;
      const idx = clamp(Math.floor(((x - st.rect.left) / st.rect.width) * cfg.count), 0, cfg.count - 1);
      return st.rtl ? cfg.count - 1 - idx : idx;
    }

    function commit(next, pop = true) {
      value = clamp(next, 0, cfg.count);
      st.settled = true;
      paint();
      cfg.onChange?.(value);
      const glyph = glyphEls[value - 1];
      if (pop && value > 0 && cfg.popScale > 1 && glyph && typeof glyph.animate === 'function' && !reducedMotion()) {
        glyph.getAnimations().forEach((a) => a.cancel());
        glyph.animate(
          [
            { transform: 'scale(1)', easing: EASE_OUT },
            { transform: `scale(${cfg.popScale})`, offset: 0.35, easing: EASE_OUT },
            { transform: 'scale(1)' },
          ],
          { duration: 300 }
        );
      }
    }

    if (interactive) {
      row.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse') return;
        root.removeAttribute('data-instant');
        measure();
      });
      row.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || st.pointerId !== null) return;
        root.removeAttribute('data-instant');
        try { row.setPointerCapture(e.pointerId); } catch {}
        st.pointerId = e.pointerId;
        st.pressing = true;
        measure();
        setHover(indexAt(e.clientX, e.clientY));
      });
      row.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' && !st.pressing) return;
        if (st.pressing && e.pointerId !== st.pointerId) return;
        if (!st.pressing && !st.rect) measure();
        setHover(indexAt(e.clientX, e.clientY));
      });
      const endPress = (e) => {
        if (!st.pressing || e.pointerId !== st.pointerId) return;
        st.pressing = false;
        st.pointerId = null;
        if (e.type === 'pointerup' && st.hover !== null) {
          const next = st.hover + 1;
          commit(cfg.allowClear && next === value ? 0 : next);
        }
        if (e.type !== 'pointerup' || e.pointerType !== 'mouse') setHover(null);
      };
      row.addEventListener('pointerup', endPress);
      row.addEventListener('pointercancel', endPress);
      row.addEventListener('lostpointercapture', endPress);
      row.addEventListener('pointerleave', () => { if (!st.pressing) setHover(null); });

      root.addEventListener('keydown', (e) => {
        const min = cfg.allowClear ? 0 : 1;
        let next;
        switch (e.key) {
          case 'ArrowRight':
          case 'ArrowLeft': {
            const rtl = getComputedStyle(root).direction === 'rtl';
            next = clamp(value + ((e.key === 'ArrowRight') !== rtl ? 1 : -1), min, cfg.count);
            break;
          }
          case 'ArrowUp': next = clamp(value + 1, min, cfg.count); break;
          case 'ArrowDown': next = clamp(value - 1, min, cfg.count); break;
          case 'Home': next = 1; break;
          case 'End': next = cfg.count; break;
          case 'Backspace':
          case 'Delete':
            if (!cfg.allowClear) return;
            next = 0;
            break;
          case ' ':
          case 'Enter': {
            const idx = starEls.indexOf(e.target);
            if (idx === -1) return;
            next = cfg.allowClear && idx + 1 === value ? 0 : idx + 1;
            break;
          }
          default: return;
        }
        e.preventDefault();
        root.setAttribute('data-instant', 'true');
        st.hover = null;
        commit(next, false);
        starEls[Math.max(next, 1) - 1]?.focus();
      });

      const reset = () => {
        st.pressing = false;
        st.pointerId = null;
        setHover(null);
      };
      document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });
      window.addEventListener('blur', reset);
    }

    container.innerHTML = '';
    container.appendChild(root);
    paint();

    return {
      setValue(v) {
        value = clamp(Number(v) || 0, 0, cfg.count);
        st.hover = null;
        st.settled = true;
        paint();
      },
      getValue() {
        return value;
      },
    };
  }

  window.mountPeekRating = mountPeekRating;
})();
