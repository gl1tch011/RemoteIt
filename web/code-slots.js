/**
 * CodeSlots — Vanilla JS port of the React Bits <CodeSlots /> component.
 * Zero external dependencies. Supports spring bounce landing, cascade drain,
 * error shake + right-to-left clear, success merge + checkmark wash,
 * single hidden OTP input (mobile autofill & paste friendly), and keyboard nav.
 *
 * Usage:
 *   const cs = window.mountCodeSlots(el, { length: 6, onChange, onComplete });
 *   cs.setStatus('success' | 'error' | 'idle');
 *   cs.setValue('482910');
 *   cs.getValue();
 *   cs.focus();
 */
(() => {
  'use strict';

  const digitsOf = (raw) => String(raw ?? '').replace(/\D/g, '');
  const clamp01 = (v) => Math.min(1, Math.max(0, v));

  function makeSpring(initial, opts) {
    return {
      v: initial,
      vel: 0,
      to: initial,
      delay: 0,
      opts,
      set(to, delayMs = 0) {
        this.to = to;
        this.delay = delayMs;
      },
      jump(v) {
        this.v = v;
        this.vel = 0;
        this.to = v;
        this.delay = 0;
      },
      step(dt) {
        if (this.delay > 0) {
          this.delay = Math.max(0, this.delay - dt * 1000);
          return true;
        }
        const duration = Math.max(0.08, this.opts.settle || 0.3);
        const bounce = Math.min(0.6, Math.max(0, this.opts.bounce ?? 0.2));
        const zeta = 1 - bounce;
        const omega = (2 * Math.PI) / duration;
        const f = 1 + 2 * dt * zeta * omega;
        const oo = omega * omega;
        const hoo = dt * oo;
        const hhoo = dt * hoo;
        const inv = 1 / (f + hhoo);
        const nv = (f * this.v + dt * this.vel + hhoo * this.to) * inv;
        this.vel = (this.vel + hoo * (this.to - this.v)) * inv;
        this.v = nv;
        if (Math.abs(this.to - this.v) < 0.002 && Math.abs(this.vel) < 0.008) {
          this.v = this.to;
          this.vel = 0;
          return false;
        }
        return true;
      },
    };
  }

  window.mountCodeSlots = function mountCodeSlots(container, options = {}) {
    if (!container) return { setStatus() {}, setValue() {}, getValue: () => '', focus() {}, clear() {} };

    const cfg = {
      length: options.length ?? 6,
      accentColor: options.accentColor ?? '#76dcb4',
      inkColor: options.inkColor ?? '#f5f5f5',
      slotColor: options.slotColor ?? '#171719',
      digitColor: options.digitColor ?? '#fafafa',
      dangerColor: options.dangerColor ?? '#ff8585',
      slotSize: options.slotSize ?? 44,
      gap: options.gap ?? 5,
      radius: options.radius ?? 12,
      bounce: options.bounce ?? 0.2,
      settle: options.settle ?? 0.3,
      rise: options.rise ?? 8,
      cascade: options.cascade ?? 20,
      ariaLabel: options.ariaLabel ?? 'One-time pairing code',
      onChange: options.onChange || null,
      onComplete: options.onComplete || null,
    };

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const n = cfg.length;
    const height = Math.round(cfg.slotSize * 1.18);
    const pitch = cfg.slotSize + cfg.gap;
    const totalWidth = n * pitch - cfg.gap + 10;
    const checkSize = Math.round(cfg.slotSize * 0.6);

    const root = document.createElement('div');
    root.className = 'code-slots';
    root.style.width = `${totalWidth}px`;
    root.style.setProperty('--cs-accent', cfg.accentColor);
    root.style.setProperty('--cs-ink', cfg.inkColor);
    root.style.setProperty('--cs-slot', cfg.slotColor);
    root.style.setProperty('--cs-digit', cfg.digitColor);
    root.style.setProperty('--cs-danger', cfg.dangerColor);
    root.style.setProperty('--cs-height', `${height}px`);
    root.style.setProperty('--cs-gap', `${cfg.gap}px`);
    root.style.setProperty('--cs-radius', `${Math.min(cfg.radius, cfg.slotSize / 2)}px`);
    root.style.setProperty('--cs-font', `${Math.round(cfg.slotSize * 0.5)}px`);

    const row = document.createElement('div');
    row.className = 'code-slots__row';
    row.dataset.status = 'idle';

    const input = document.createElement('input');
    input.className = 'code-slots__input';
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'one-time-code';
    input.pattern = '[0-9]*';
    input.setAttribute('aria-label', cfg.ariaLabel);

    const cells = document.createElement('div');
    cells.className = 'code-slots__cells';

    const slotEls = [];
    const digitEls = [];
    const dashEls = [];
    const springs = [];

    for (let i = 0; i < n; i++) {
      const slot = document.createElement('span');
      slot.className = 'code-slots__slot';
      slot.setAttribute('aria-hidden', 'true');

      const dash = document.createElement('span');
      dash.className = 'code-slots__dash';

      const digit = document.createElement('span');
      digit.className = 'code-slots__digit';
      digit.style.opacity = '0';

      slot.appendChild(dash);
      slot.appendChild(digit);
      cells.appendChild(slot);
      slotEls.push(slot);
      digitEls.push(digit);
      dashEls.push(dash);
      springs.push(makeSpring(0, cfg));
    }

    const wash = document.createElement('span');
    wash.className = 'code-slots__wash';
    wash.setAttribute('aria-hidden', 'true');
    const check = document.createElement('span');
    check.className = 'code-slots__check';
    check.innerHTML = `<svg width="${checkSize}" height="${checkSize}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>`;
    wash.appendChild(check);

    const caret = document.createElement('span');
    caret.className = 'code-slots__caret';
    caret.setAttribute('aria-hidden', 'true');
    const caretLine = document.createElement('span');
    caretLine.className = 'code-slots__caret-line';
    caret.appendChild(caretLine);

    const sr = document.createElement('span');
    sr.className = 'code-slots__sr';
    sr.setAttribute('aria-live', 'polite');

    row.appendChild(input);
    row.appendChild(cells);
    row.appendChild(wash);
    row.appendChild(caret);
    root.appendChild(row);
    root.appendChild(sr);
    container.innerHTML = '';
    container.appendChild(root);

    let slots = Array(n).fill('');
    let active = 0;
    let focused = false;
    let status = 'idle';
    let draining = false;
    let errorTimer = null;

    const openSpring = makeSpring(0, { settle: 0.34, bounce: 0 });
    const checkSpring = makeSpring(0, { settle: 0.36, bounce: cfg.bounce });
    let raf = 0;
    let last = 0;

    const firstEmpty = () => {
      const i = slots.indexOf('');
      return i === -1 ? n - 1 : i;
    };
    const isFull = () => slots.every(Boolean);

    function syncAttrs() {
      const editing = focused && status === 'idle' && !draining;
      if (editing) root.setAttribute('data-focused', '');
      else root.removeAttribute('data-focused');
      row.dataset.status = status;
      input.readOnly = status === 'success';
      input.value = slots.join('');

      for (let i = 0; i < n; i++) {
        const ch = slots[i];
        const isAct = editing && i === active;
        if (isAct) slotEls[i].setAttribute('data-active', '');
        else slotEls[i].removeAttribute('data-active');
        if (ch && !isAct) slotEls[i].setAttribute('data-filled', '');
        else slotEls[i].removeAttribute('data-filled');
        dashEls[i].style.display = !isAct && !ch ? '' : 'none';
      }

      const showCaret = editing && !slots[active];
      if (showCaret) caret.setAttribute('data-show', '');
      else caret.removeAttribute('data-show');
      caret.style.left = `calc((100% + var(--cs-gap)) * ${(active + 0.5) / n} - var(--cs-gap) / 2 - 0.75px)`;

      sr.textContent = status === 'success'
        ? 'Code accepted'
        : status === 'error'
          ? 'Code rejected. Try again.'
          : `${slots.filter(Boolean).length} of ${n} digits entered`;
    }

    function drawFrame(now) {
      raf = 0;
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000 || 0.016));
      last = now;
      let busy = false;
      const sink = Math.round(height * 0.36);

      if (openSpring.step(dt)) busy = true;
      if (checkSpring.step(dt)) busy = true;

      const open = clamp01(openSpring.v);
      cells.style.gap = `${cfg.gap * (1 - open)}px`;
      cells.style.opacity = open < 0.52 ? '1' : String(clamp01(1 - (open - 0.52) / 0.48));
      wash.style.opacity = String(open);
      const c = checkSpring.v;
      check.style.opacity = String(clamp01(c));
      check.style.transform = `translateY(${(1 - c) * 6}px) scale(${0.85 + 0.15 * Math.max(c, 0)})`;

      for (let i = 0; i < n; i++) {
        if (springs[i].step(dt)) busy = true;
        const delay = (0.28 * i) / Math.max(n - 1, 1);
        const drop = clamp01((open - delay) / (1 - delay));
        const y = (1 - springs[i].v) * cfg.rise + drop * sink;
        const alpha = clamp01(springs[i].v) * (1 - clamp01(drop / 0.6));
        digitEls[i].style.transform = `translateY(${y}px)`;
        digitEls[i].style.opacity = String(alpha);
      }

      if (busy) raf = requestAnimationFrame(drawFrame);
    }

    function wake() {
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame(drawFrame);
    }

    function commit(next, fireComplete = true) {
      const wasFull = isFull();
      slots = next;
      const code = slots.join('');
      syncAttrs();
      if (cfg.onChange) cfg.onChange(code);
      if (fireComplete && !wasFull && isFull() && cfg.onComplete) {
        cfg.onComplete(code);
      }
    }

    function insert(raw, from = active) {
      if (isFull() || draining || status === 'success') return;
      const digits = digitsOf(raw);
      if (!digits) return;
      if (status === 'error') setStatus('idle');
      const next = [...slots];
      const step = reduce ? 0 : cfg.cascade;
      let i = from;
      let count = 0;
      for (const ch of digits) {
        if (i >= n) break;
        next[i] = ch;
        digitEls[i].textContent = ch;
        if (reduce) springs[i].jump(1);
        else { springs[i].jump(0); springs[i].set(1, count * step); }
        i += 1;
        count += 1;
      }
      if (!count) return;
      active = Math.min(i, n - 1);
      if (navigator.vibrate) try { navigator.vibrate(6); } catch {}
      commit(next, true);
      wake();
    }

    function clearSlot(i, stepBack = false) {
      if (!slots[i]) {
        if (stepBack) { active = i; syncAttrs(); }
        return;
      }
      const next = [...slots];
      next[i] = '';
      if (reduce) springs[i].jump(0);
      else springs[i].set(0, 0);
      if (stepBack) active = i;
      commit(next, false);
      wake();
    }

    function setStatus(nextStatus) {
      status = nextStatus;
      clearTimeout(errorTimer);
      root.classList.remove('is-shaking');
      if (status === 'success') {
        if (reduce) { openSpring.jump(1); checkSpring.jump(1); }
        else { openSpring.set(1, 0); checkSpring.set(1, 200); }
        syncAttrs();
        wake();
        return;
      }
      if (reduce) { openSpring.jump(0); checkSpring.jump(0); }
      else { checkSpring.set(0, 0); openSpring.set(0, 40); }

      if (status === 'error') {
        const filled = slots.map((c, i) => (c ? i : -1)).filter((i) => i >= 0).reverse();
        if (filled.length) {
          draining = true;
          const hold = reduce ? 260 : 180;
          if (!reduce) {
            void root.offsetWidth;
            root.classList.add('is-shaking');
            filled.forEach((i, k) => springs[i].set(0, hold + k * cfg.cascade));
          }
          active = 0;
          syncAttrs();
          wake();
          if (navigator.vibrate) try { navigator.vibrate([20, 30, 20]); } catch {}
          errorTimer = setTimeout(() => {
            draining = false;
            filled.forEach((i) => { springs[i].jump(0); digitEls[i].textContent = ''; });
            status = 'idle';
            commit(Array(n).fill(''), false);
            input.focus();
          }, hold + (reduce ? 0 : (filled.length - 1) * cfg.cascade + cfg.settle * 1000));
          return;
        }
      }
      syncAttrs();
      wake();
    }

    function setValue(raw, triggerComplete = false) {
      const clean = digitsOf(raw).slice(0, n);
      const next = Array.from({ length: n }, (_, i) => clean[i] ?? '');
      const step = reduce ? 0 : cfg.cascade;
      let k = 0;
      for (let i = 0; i < n; i++) {
        digitEls[i].textContent = next[i];
        if (next[i]) {
          if (reduce) springs[i].jump(1);
          else { springs[i].jump(0); springs[i].set(1, k * step); k += 1; }
        } else {
          springs[i].jump(0);
        }
      }
      slots = next;
      active = firstEmpty();
      syncAttrs();
      wake();
      if (triggerComplete && isFull() && cfg.onComplete) cfg.onComplete(clean);
    }

    input.addEventListener('keydown', (e) => {
      if (draining || status === 'success' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); insert(e.key); }
      else if (e.key === 'Backspace') {
        e.preventDefault();
        if (slots[active]) clearSlot(active);
        else if (active > 0) clearSlot(active - 1, true);
      } else if (e.key === 'Delete') { e.preventDefault(); clearSlot(active); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); active = Math.max(0, active - 1); syncAttrs(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); active = Math.min(n - 1, active + 1); syncAttrs(); }
    });

    input.addEventListener('paste', (e) => {
      if (draining || status === 'success') return;
      e.preventDefault();
      const d = digitsOf((e.clipboardData || window.clipboardData).getData('text'));
      insert(d, d.length >= n ? 0 : active);
    });

    input.addEventListener('input', (e) => {
      if (draining || status === 'success') return;
      if (e.inputType === 'deleteContentBackward') {
        if (slots[active]) clearSlot(active);
        else if (active > 0) clearSlot(active - 1, true);
        return;
      }
      if (e.data == null) {
        const full = digitsOf(input.value);
        slots.fill('');
        if (full) insert(full, 0);
        else { active = 0; syncAttrs(); }
        return;
      }
      const d = digitsOf(e.data);
      if (d) insert(d, d.length >= n ? 0 : active);
      else input.value = slots.join('');
    });

    row.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (!draining && status !== 'success') {
        const rect = row.getBoundingClientRect();
        const i = Math.floor(((e.clientX - rect.left) + cfg.gap / 2) / ((rect.width + cfg.gap) / n));
        active = Math.max(0, Math.min(i, firstEmpty()));
        syncAttrs();
      }
      input.focus();
    });

    input.addEventListener('focus', () => { focused = true; syncAttrs(); });
    input.addEventListener('blur', () => { focused = false; syncAttrs(); });

    syncAttrs();
    wake();

    return {
      setStatus,
      setValue,
      getValue: () => slots.join(''),
      clear: () => { setStatus('idle'); setValue('', false); },
      focus: () => input.focus(),
    };
  };
})();
