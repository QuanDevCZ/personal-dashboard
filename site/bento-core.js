// Pure logic for the bento board (no DOM) — tested in bento-core.test.js.
// Behaviour ported from Kokonut UI's bento-grid (React); the code here is our own.

export const COLS = 12;
export const MIN_SPAN = 4;

/** Spring config from stiffness k and damping ratio zeta (Kokonut's tuning). */
export const spring = (k, zeta) => ({ k, c: 2 * Math.sqrt(k) * zeta });
export const MOVE_SPRING = spring(420, 0.76);
export const LIFT_SPRING = spring(520, 0.82);
export const TILT_SPRING = spring(260, 0.6);
export const STEP = 1 / 120;
export const MAX_TILT = 7;

export const clampSpan = (span, min = MIN_SPAN, max = COLS) =>
  Math.max(min, Math.min(max, Math.round(Number(span) || max)));

/** Move one entry of a list from index `from` to index `to` (returns a new list). */
export function moveItem(list, from, to) {
  if (from === to || from < 0 || from >= list.length) return [...list];
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, x);
  return out;
}

/**
 * Reconcile a saved layout with the cards that exist now.
 * defaults: [{ id, span }] in default order. saved: [{ id, span }] or anything else.
 * Keeps saved order and spans for known ids, drops unknown ids, appends new cards at their
 * default position.
 */
export function normalizeLayout(saved, defaults) {
  const known = new Map(defaults.map((d) => [d.id, d]));
  const out = [];
  const seen = new Set();
  if (Array.isArray(saved)) {
    for (const s of saved) {
      if (!s || !known.has(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push({ id: s.id, span: clampSpan(s.span) });
    }
  }
  defaults.forEach((d, i) => {
    if (seen.has(d.id)) return;
    out.splice(Math.min(i, out.length), 0, { id: d.id, span: clampSpan(d.span) });
  });
  return out;
}

/** True when two layouts have the same order and spans. */
export const sameLayout = (a, b) =>
  a.length === b.length && a.every((x, i) => x.id === b[i].id && x.span === b[i].span);

/**
 * Which slot is the pointer over? rects: [{ id, x, y, w, h }] in current layout order.
 * Returns the index of the card under (px, py), ignoring `draggedId`, or -1.
 */
export function hitIndex(rects, px, py, draggedId) {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (r.id === draggedId) continue;
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return i;
  }
  return -1;
}

/**
 * Advance a 1-D damped spring toward `target` by `dt` seconds using fixed sub-steps.
 * state: { x, v }. Returns a new state.
 */
export function springStep(state, target, cfg, dt) {
  let { x, v } = state;
  let t = dt;
  while (t > 1e-9) {
    const h = Math.min(STEP, t);
    const a = -cfg.k * (x - target) - cfg.c * v;
    v += a * h;
    x += v * h;
    t -= h;
  }
  return { x, v };
}

/** Is a spring at rest (close to target and nearly still)? */
export const settled = (s, target, eps = 0.1) => Math.abs(s.x - target) < eps && Math.abs(s.v) < eps * 10;

/** Tilt in degrees from pointer velocity (px/ms), clamped to ±MAX_TILT. */
export const tiltFor = (v) => Math.max(-MAX_TILT, Math.min(MAX_TILT, v * 6));
