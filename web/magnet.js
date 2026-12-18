/**
 * Magnet — Vanilla JS port of the React Bits <Magnet /> component.
 * Exact spring-physics solver, smoothstep edge falloff, 3D tilt, scale,
 * and exclusive nearest-magnet arbitration across all mounted instances.
 *
 * Declarative usage:
 *   <a data-magnet data-magnet-padding="70" data-magnet-strength="3.5" data-magnet-max="12">...</a>
 */
(() => {
  'use strict';

  const DEFAULT_SPRING = { stiffness: 170, damping: 16, mass: 1 };
  const smoothstep = (e0, e1, v) => {
    const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  const registry = new Set();
  const field = { pointer: null, owner: null };
  let detach = null;

  const reach = (rect, pointer) => {
    const dx = pointer.x - (rect.left + rect.width / 2);
    const dy = pointer.y - (rect.top + rect.height / 2);
    const outside = Math.hypot(
      Math.max(0, Math.abs(dx) - rect.width / 2),
      Math.max(0, Math.abs(dy) - rect.height / 2)
    );
    return { dx, dy, outside };
  };

  const arbitrate = () => {
    let winner = null;
    let nearest = Infinity;
    let closest = Infinity;
    for (const entry of registry) {
      const s = entry.settings;
      let near = null;
      if (field.pointer && !s.disabled && !entry.reduce) {
        near = reach(entry.wrapper.getBoundingClientRect(), field.pointer);
        if (near.outside > s.padding) near = null;
      }
      if (!s.exclusive) {
        if (near || entry.active) entry.wake();
        continue;
      }
      if (!near) continue;
      const center = Math.hypot(near.dx, near.dy);
      if (near.outside < nearest || (near.outside === nearest && center < closest)) {
        winner = entry;
        nearest = near.outside;
        closest = center;
      }
    }
    const previous = field.owner;
    field.owner = winner;
    if (previous && previous !== winner) previous.wake();
    if (winner) winner.wake();
  };

  const attach = () => {
    const onMove = (e) => {
      if (e.pointerType === 'touch') return;
      field.pointer = { x: e.clientX, y: e.clientY };
      arbitrate();
    };
    const onLeave = () => {
      field.pointer = null;
      arbitrate();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('scroll', arbitrate, { passive: true, capture: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('blur', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('scroll', arbitrate, { capture: true });
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('blur', onLeave);
    };
  };

  function mountMagnet(el, opts = {}) {
    if (!el || el.dataset.magnetMounted) return null;
    el.dataset.magnetMounted = '1';

    // Wrap target in stationary outer wrapper so getBoundingClientRect doesn't jitter
    const wrapper = document.createElement('span');
    wrapper.style.position = 'relative';
    wrapper.style.display = el.classList.contains('full') ? 'block' : 'inline-block';
    const inner = document.createElement('span');
    inner.style.display = el.classList.contains('full') ? 'block' : 'inline-block';
    inner.style.willChange = 'transform';

    el.parentNode.insertBefore(wrapper, el);
    inner.appendChild(el);
    wrapper.appendChild(inner);

    const settings = {
      padding: Math.max(0, Number(opts.padding ?? el.dataset.magnetPadding ?? 72)),
      strength: Math.max(0.1, Number(opts.magnetStrength ?? el.dataset.magnetStrength ?? 3.6)),
      maxOffset: opts.maxOffset ?? (el.dataset.magnetMax ? Number(el.dataset.magnetMax) : 14),
      exclusive: opts.exclusive ?? true,
      axis: opts.axis ?? 'both',
      tilt: Number(opts.tilt ?? el.dataset.magnetTilt ?? 3),
      scale: Number(opts.scale ?? el.dataset.magnetScale ?? 1.02),
      stiffness: Math.max(1, opts.spring?.stiffness ?? DEFAULT_SPRING.stiffness),
      damping: Math.max(0, opts.spring?.damping ?? DEFAULT_SPRING.damping),
      mass: Math.max(0.01, opts.spring?.mass ?? DEFAULT_SPRING.mass),
      disabled: Boolean(opts.disabled),
    };

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const current = { x: 0, y: 0, tiltX: 0, tiltY: 0, scale: 1 };
    const velocity = { x: 0, y: 0, tiltX: 0, tiltY: 0, scale: 0 };
    let active = false;
    let raf = 0;
    let last = 0;

    const solve = (target, dt) => {
      let resting = true;
      for (const key of Object.keys(current)) {
        const force = settings.stiffness * (target[key] - current[key]) - settings.damping * velocity[key];
        velocity[key] += (force / settings.mass) * dt;
        current[key] += velocity[key] * dt;
        const eps = key === 'scale' ? 0.001 : 0.05;
        if (Math.abs(target[key] - current[key]) > eps || Math.abs(velocity[key]) > eps) resting = false;
      }
      return resting;
    };

    const measure = () => {
      const target = { x: 0, y: 0, tiltX: 0, tiltY: 0, scale: 1 };
      if (settings.disabled || reduce || !field.pointer) return { target, engaged: false };
      if (settings.exclusive && field.owner !== entry) return { target, engaged: false };
      const rect = wrapper.getBoundingClientRect();
      const { dx, dy, outside } = reach(rect, field.pointer);
      if (outside > settings.padding) return { target, engaged: false };
      const pull = settings.padding > 0 ? 1 - smoothstep(settings.padding * 0.5, settings.padding, outside) : 1;
      let x = settings.axis === 'y' ? 0 : (dx / settings.strength) * pull;
      let y = settings.axis === 'x' ? 0 : (dy / settings.strength) * pull;
      if (settings.maxOffset !== undefined && settings.maxOffset !== null) {
        const len = Math.hypot(x, y);
        if (len > settings.maxOffset) {
          x *= settings.maxOffset / len;
          y *= settings.maxOffset / len;
        }
      }
      const nx = Math.max(-1, Math.min(1, dx / Math.max(rect.width / 2, 1)));
      const ny = Math.max(-1, Math.min(1, dy / Math.max(rect.height / 2, 1)));
      target.x = x;
      target.y = y;
      target.tiltX = -ny * settings.tilt * pull;
      target.tiltY = nx * settings.tilt * pull;
      target.scale = 1 + (settings.scale - 1) * pull;
      return { target, engaged: true };
    };

    const apply = () => {
      const { x, y, tiltX, tiltY, scale } = current;
      const turned = Math.abs(tiltX) > 0.01 || Math.abs(tiltY) > 0.01;
      inner.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)${
        turned ? ` perspective(800px) rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg)` : ''
      }${Math.abs(scale - 1) > 0.0005 ? ` scale(${scale.toFixed(4)})` : ''}`;
    };

    const frame = (now) => {
      raf = 0;
      const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
      last = now;
      const { target, engaged } = measure();
      if (engaged !== active) {
        active = engaged;
        entry.active = engaged;
        if (engaged) wrapper.setAttribute('data-magnet-active', '');
        else wrapper.removeAttribute('data-magnet-active');
      }
      const steps = Math.ceil(dt / (1 / 120));
      let resting = true;
      for (let i = 0; i < steps; i++) resting = solve(target, dt / steps);
      if (resting) {
        for (const key of Object.keys(current)) { current[key] = target[key]; velocity[key] = 0; }
      }
      apply();
      if (!resting) raf = requestAnimationFrame(frame);
      else last = 0;
    };

    function wake() {
      if (!raf) raf = requestAnimationFrame(frame);
    }

    const entry = { wrapper, settings, reduce, wake, active: false };
    registry.add(entry);
    if (!detach) detach = attach();
    return entry;
  }

  window.mountMagnet = mountMagnet;
  window.initMagnets = () => {
    document.querySelectorAll('[data-magnet]').forEach((el) => mountMagnet(el));
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', window.initMagnets);
  } else {
    window.initMagnets();
  }
})();
