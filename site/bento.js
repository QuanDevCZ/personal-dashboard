// Bento board — drag to reorder (grip or long-press), spring physics + tilt, resize, keyboard.
// Behaviour ported from Kokonut UI's bento-grid (React/motion) to plain JS. Maths in bento-core.js.
import {
  COLS, clampSpan, moveItem, normalizeLayout, sameLayout, hitIndex, springStep, settled, tiltFor,
  MOVE_SPRING, LIFT_SPRING, TILT_SPRING,
} from './bento-core.js';

const KEY = 'jarvis-bento-v1';
const LONG_PRESS_MS = 350;
const PRESS_SLOP = 8;
const INTERACTIVE = 'input, textarea, button, a, select, summary, label, [role="radio"], .hm, .chart';

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const save = (l) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* private mode */ } };
const forget = () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } };

/**
 * grid: the CSS grid element. cells: [{ id, el, span, label }] in default order.
 * Returns { reset() }.
 */
export function mountBento(grid, cells, { onChange } = {}) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const byId = new Map(cells.map((c) => [c.id, c]));
  const defaults = cells.map(({ id, span }) => ({ id, span }));
  let layout = normalizeLayout(load(), defaults);

  const live = document.createElement('div');
  live.className = 'sr';
  live.setAttribute('aria-live', 'polite');
  grid.after(live);
  const say = (t) => { live.textContent = t; };

  // Physics state per card.
  const bodies = new Map(cells.map((c) => [c.id, {
    x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, lift: { x: 0, v: 0 }, rx: { x: 0, v: 0 }, ry: { x: 0, v: 0 },
    pinned: false, liftTarget: 0, rxT: 0, ryT: 0,
  }]));

  grid.classList.add('bento');
  for (const c of cells) {
    c.el.classList.remove('c5', 'c7', 'c12');
    c.el.classList.add('cell');
    c.el.dataset.cell = c.id;
    c.el.insertAdjacentHTML('beforeend', `
      <button type="button" class="bento-grip" aria-label="Move ${c.label}. Arrow keys move, Shift plus left or right arrow resizes."></button>
      <span class="bento-resize" aria-hidden="true"><svg viewBox="0 0 10 10"><path d="M9 3v6H3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span>`);
  }

  const apply = (l) => l.forEach((it, i) => {
    const el = byId.get(it.id).el;
    el.style.order = String(i);
    el.style.setProperty('--span', it.span);
  });

  /** Layout-space rects (offsets ignore transforms). */
  const measure = () => layout.map((it) => {
    const el = byId.get(it.id).el;
    return { id: it.id, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
  });

  /** Change the layout and FLIP every card that moved so it springs to its new slot. */
  function relayout(next, skipId) {
    const before = new Map(measure().map((r) => [r.id, r]));
    layout = next;
    apply(layout);
    for (const r of measure()) {
      if (r.id === skipId) continue;
      const b = before.get(r.id);
      const body = bodies.get(r.id);
      if (reduce) { body.x = { x: 0, v: 0 }; body.y = { x: 0, v: 0 }; continue; }
      body.x.x += b.x - r.x;
      body.y.x += b.y - r.y;
    }
    kick();
    onChange?.(layout);
    resetBtn?.toggleAttribute('hidden', sameLayout(layout, defaults));
  }

  /* ---------------- animation loop ---------------- */
  let raf = 0;
  let last = 0;
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function frame(t) {
    const dt = Math.min(0.064, (t - last) / 1000);
    last = t;
    let busy = false;
    for (const [id, b] of bodies) {
      if (!b.pinned) {
        b.x = springStep(b.x, 0, MOVE_SPRING, dt);
        b.y = springStep(b.y, 0, MOVE_SPRING, dt);
      }
      b.lift = springStep(b.lift, b.liftTarget, LIFT_SPRING, dt);
      b.rx = springStep(b.rx, b.rxT, TILT_SPRING, dt);
      b.ry = springStep(b.ry, b.ryT, TILT_SPRING, dt);
      const still = !b.pinned && settled(b.x, 0) && settled(b.y, 0) && settled(b.lift, b.liftTarget, 0.002) &&
        settled(b.rx, b.rxT, 0.05) && settled(b.ry, b.ryT, 0.05);
      paint(id, b, still);
      if (!still) busy = true;
    }
    raf = busy ? requestAnimationFrame(frame) : 0;
  }
  function paint(id, b, still) {
    const el = byId.get(id).el;
    if (still && b.liftTarget === 0) {
      el.style.transform = '';
      el.classList.remove('moving');
      return;
    }
    el.classList.add('moving');
    const s = 1 + 0.025 * b.lift.x;
    el.style.transform = `translate3d(${b.x.x.toFixed(2)}px, ${b.y.x.toFixed(2)}px, 0) perspective(900px) rotateX(${b.rx.x.toFixed(2)}deg) rotateY(${b.ry.x.toFixed(2)}deg) scale(${s.toFixed(4)})`;
  }

  /* ---------------- drag ---------------- */
  let drag = null; // { id, pointerId, grabX, grabY, lastX, lastY, lastT, vx, vy, snapshot, el }
  let press = null; // { id, pointerId, x, y, timer }

  function lift(id, e) {
    const c = byId.get(id);
    const b = bodies.get(id);
    const g = grid.getBoundingClientRect();
    const r = measure().find((m) => m.id === id);
    drag = {
      id, pointerId: e.pointerId, el: c.el, snapshot: layout.map((x) => ({ ...x })),
      grabX: e.clientX - (g.left + r.x + b.x.x), grabY: e.clientY - (g.top + r.y + b.y.x),
      lastX: e.clientX, lastY: e.clientY, lastT: performance.now(), vx: 0, vy: 0,
    };
    b.pinned = true;
    b.liftTarget = reduce ? 0 : 1;
    c.el.classList.add('lifted');
    document.body.classList.add('bento-dragging');
    try { c.el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    say(`${c.label} lifted. Drag to move, release to drop.`);
    kick();
  }

  function follow(e) {
    const b = bodies.get(drag.id);
    const g = grid.getBoundingClientRect();
    const now = performance.now();
    const dtm = Math.max(1, now - drag.lastT);
    drag.vx = drag.vx * 0.7 + ((e.clientX - drag.lastX) / dtm) * 0.3;
    drag.vy = drag.vy * 0.7 + ((e.clientY - drag.lastY) / dtm) * 0.3;
    drag.lastX = e.clientX; drag.lastY = e.clientY; drag.lastT = now;

    // Reorder when the pointer is well inside another card.
    const px = e.clientX - g.left;
    const py = e.clientY - g.top;
    const rects = measure().map((r) => ({ ...r, x: r.x + r.w * 0.15, y: r.y + r.h * 0.15, w: r.w * 0.7, h: r.h * 0.7 }));
    const to = hitIndex(rects, px, py, drag.id);
    const from = layout.findIndex((l) => l.id === drag.id);
    if (to >= 0 && to !== from) relayout(moveItem(layout, from, to), drag.id);

    // Pin the dragged card under the pointer, relative to its (possibly new) slot.
    const slot = measure().find((m) => m.id === drag.id);
    b.x = { x: e.clientX - g.left - drag.grabX - slot.x, v: 0 };
    b.y = { x: e.clientY - g.top - drag.grabY - slot.y, v: 0 };
    if (!reduce) { b.ryT = tiltFor(drag.vx); b.rxT = -tiltFor(drag.vy); }
    kick();
  }

  function drop(cancel) {
    const b = bodies.get(drag.id);
    const c = byId.get(drag.id);
    if (cancel) relayout(drag.snapshot, null);
    b.pinned = false;
    b.liftTarget = 0; b.rxT = 0; b.ryT = 0;
    if (reduce) { b.x = { x: 0, v: 0 }; b.y = { x: 0, v: 0 }; }
    c.el.classList.remove('lifted');
    document.body.classList.remove('bento-dragging');
    try { c.el.releasePointerCapture(drag.pointerId); } catch { /* ignore */ }
    const pos = layout.findIndex((l) => l.id === drag.id) + 1;
    say(cancel ? `${c.label} move cancelled.` : `${c.label} dropped at position ${pos} of ${layout.length}.`);
    if (!cancel) save(layout);
    drag = null;
    kick();
  }

  grid.addEventListener('pointerdown', (e) => {
    const cellEl = e.target.closest('.cell');
    if (!cellEl || drag || e.button > 0) return;
    const id = cellEl.dataset.cell;
    if (e.target.closest('.bento-grip')) { e.preventDefault(); lift(id, e); return; }
    if (e.target.closest('.bento-resize')) { e.preventDefault(); startResize(id, e); return; }
    if (e.target.closest(INTERACTIVE) || e.pointerType === 'touch') return; // touch: use the grip
    press = { id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(() => {
      const p = press;
      press = null;
      if (p) lift(p.id, { pointerId: p.pointerId, clientX: p.x, clientY: p.y });
    }, LONG_PRESS_MS) };
  });
  window.addEventListener('pointermove', (e) => {
    if (press && e.pointerId === press.pointerId) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > PRESS_SLOP) { clearTimeout(press.timer); press = null; }
      else { press.x = e.clientX; press.y = e.clientY; }
    }
    if (drag && e.pointerId === drag.pointerId) follow(e);
    if (rz && e.pointerId === rz.pointerId) resizeMove(e);
  });
  const end = (e) => {
    if (press && e.pointerId === press.pointerId) { clearTimeout(press.timer); press = null; }
    if (drag && e.pointerId === drag.pointerId) drop(e.type === 'pointercancel');
    if (rz && e.pointerId === rz.pointerId) resizeEnd();
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag) drop(true); });
  // A long-press must not also select text or open the context menu.
  grid.addEventListener('contextmenu', (e) => { if (drag) e.preventDefault(); });

  /* ---------------- resize ---------------- */
  let rz = null;
  function startResize(id, e) {
    const it = layout.find((l) => l.id === id);
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    rz = { id, pointerId: e.pointerId, startX: e.clientX, startSpan: it.span, colW: (grid.clientWidth + gap) / COLS };
    document.body.classList.add('bento-resizing');
  }
  function resizeMove(e) {
    const span = clampSpan(rz.startSpan + Math.round((e.clientX - rz.startX) / rz.colW));
    const cur = layout.find((l) => l.id === rz.id);
    if (span !== cur.span) {
      relayout(layout.map((l) => (l.id === rz.id ? { ...l, span } : l)), null);
      say(`${byId.get(rz.id).label}: ${span} of ${COLS} columns.`);
    }
  }
  function resizeEnd() {
    rz = null;
    document.body.classList.remove('bento-resizing');
    save(layout);
  }

  /* ---------------- keyboard (grip focused) ---------------- */
  grid.addEventListener('keydown', (e) => {
    const grip = e.target.closest('.bento-grip');
    if (!grip) return;
    const id = grip.closest('.cell').dataset.cell;
    const i = layout.findIndex((l) => l.id === id);
    const label = byId.get(id).label;
    if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const span = clampSpan(layout[i].span + (e.key === 'ArrowRight' ? 1 : -1));
      relayout(layout.map((l) => (l.id === id ? { ...l, span } : l)), null);
      save(layout);
      say(`${label}: ${span} of ${COLS} columns.`);
      e.preventDefault();
      return;
    }
    const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
    if (!dir) return;
    const to = Math.max(0, Math.min(layout.length - 1, i + dir));
    if (to !== i) {
      relayout(moveItem(layout, i, to), null);
      save(layout);
      say(`${label} moved to position ${to + 1} of ${layout.length}.`);
    }
    e.preventDefault();
  });

  /* ---------------- reset ---------------- */
  // Lives in the sidebar's bottom section (falls back to the footer).
  const home = document.getElementById('side-bottom') || document.querySelector('.foot');
  let resetBtn = null;
  if (home) {
    home.insertAdjacentHTML('beforeend', `<button type="button" class="side-link" id="bento-reset" hidden>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg><span>Reset layout</span></button>`);
    resetBtn = document.getElementById('bento-reset');
    resetBtn.addEventListener('click', reset);
  }
  function reset() {
    forget();
    relayout(defaults.map((d) => ({ ...d })), null);
    say('Layout reset.');
  }

  apply(layout);
  resetBtn?.toggleAttribute('hidden', sameLayout(layout, defaults));
  return { reset, get layout() { return layout; } };
}
