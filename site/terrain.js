// Activity terrain: a GitHub-style contribution graph that tilts up into 3D columns.
// Ported from Kokonut UI "Activity Terrain" by @dorianbaffier (MIT, https://kokonutui.com).
// No React, no Tailwind: one function, a canvas and CSS variables. Maths in terrain-core.js.
//
// Usage:
//   import { mountTerrain } from './terrain.js';
//   const t = mountTerrain(document.getElementById('box'), {
//     values: [0, 3, 5, ...],          // one number per day, oldest first
//     endDate: '2026-12-01',           // the day of the last value
//     describe: (i, value, date) => `${value} commits on ${date}`,   // readout when a day is hovered
//     summary: (total, weeks) => `${total} commits in the last ${weeks} weeks`, // readout otherwise
//     defaultFlat: false,              // true = start as the flat GitHub grid
//   });
//   t.update(newValues, newEndDate);   // redraw with new data
//   t.destroy();                       // remove listeners/observers
// Colours come from CSS: --terrain-0 … --terrain-4, --terrain-hover, --terrain-text on the element.
import { DAYS, MAX_HEIGHT, clamp, easeOutBack, rubber, buildCells, project, visibleFaces, insidePoly } from './terrain-core.js';

const DEG = Math.PI / 180;
const PITCH_TERRAIN = 56 * DEG;  // tilt of the terrain view; 0 = flat, looking straight down
const YAW_TERRAIN = 18 * DEG;
const YAW_LIMIT = 38 * DEG;
const PITCH_LIMIT = 66 * DEG;
const DRAG_YAW = 0.32 * DEG;     // radians per px
const DRAG_PITCH = 0.36 * DEG;
const SPIN_HALF_LIFE = 0.16;     // a flick keeps spinning, halving its speed this often (s)
const SPIN_IN = (YAW_TERRAIN * Math.LN2) / SPIN_HALF_LIFE;
const PITCH_STIFFNESS = 140;
const PITCH_DAMPING = 2 * Math.sqrt(PITCH_STIFFNESS);
const EDGE_STIFFNESS = 180;
const BUMP_STIFFNESS = 400;
const BUMP_DAMPING = 2 * Math.sqrt(BUMP_STIFFNESS) * 0.7;
const BUMP = 0.45;               // hovered column lifts by this much
const WAVE = 0.7;                // columns rise in a wave from where you grabbed
const PADDING = 28;
const REST_EPSILON = 0.0005;
const LABELS = ['Mon', '', 'Wed', '', 'Fri', '', ''];

const hexToRgb = (value) => {
  const hex = value.trim().replace('#', '');
  const n = parseInt(hex.length === 3 ? hex.replace(/./g, '$&$&') : hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const shade = ([r, g, b], amount) => {
  const k = 1 - amount;
  return `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
};
const fmtDay = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtMonth = (d) => d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }); // GitHub's "Sep", not "Sept"

export function mountTerrain(root, opts = {}) {
  const describe = opts.describe || ((i, v, d) => `${v} on ${fmtDay(d)}`);
  const summary = opts.summary || ((total, weeks) => `${total} in the last ${weeks} weeks`);
  let cells = [];
  let weeks = 1;
  let total = 0;
  let palette = null;
  let flat = !!opts.defaultFlat;

  root.classList.add('terrain');
  root.innerHTML = `
    <div class="tr-head">
      <p class="tr-read" aria-live="polite"></p>
      <div class="tr-toggle" role="group" aria-label="View">
        <button type="button" data-flat="1">Flat</button><button type="button" data-flat="0">Terrain</button>
      </div>
    </div>
    <canvas class="tr-canvas" role="img" tabindex="0"></canvas>
    <div class="tr-foot">
      <span class="tr-hint">Drag to turn · arrow keys read each day</span>
      <span class="tr-legend"><span>Less</span>${[0, 1, 2, 3, 4].map((l) => `<i style="background:var(--terrain-${l})"></i>`).join('')}<span>More</span></span>
    </div>`;
  const canvas = root.querySelector('canvas');
  const read = root.querySelector('.tr-read');
  const buttons = [...root.querySelectorAll('.tr-toggle button')];

  const s = {
    yaw: 0, yawSpeed: 0,
    pitch: 0, pitchSpeed: 0, pitchTarget: flat ? 0 : PITCH_TERRAIN, // intro tilts up from flat
    bumps: new Float64Array(0), bumpSpeeds: new Float64Array(0),
    hovered: -1, origin: { col: 0, row: 3 },
    width: 0, height: 0, dpr: 1,
    drag: null, raf: 0, last: 0, visible: false, started: false,
    reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  };

  function setData(values, endDate) {
    cells = buildCells(values, endDate);
    weeks = (cells.at(-1)?.col ?? 0) + 1;
    total = values.reduce((a, n) => a + n, 0);
    s.bumps = new Float64Array(cells.length);
    s.bumpSpeeds = new Float64Array(cells.length);
    s.hovered = -1;
    canvas.setAttribute('aria-label', `${summary(total, weeks)}. Use the arrow keys to read each day.`);
    readout();
  }
  function readout() {
    const c = cells[s.hovered];
    read.textContent = c ? describe(c.index, c.count, c.date) : summary(total, weeks);
  }
  function syncButtons() {
    for (const b of buttons) b.setAttribute('aria-pressed', String((b.dataset.flat === '1') === flat));
  }

  function readPalette() {
    const st = getComputedStyle(root);
    const v = (n, f) => st.getPropertyValue(n).trim() || f;
    return {
      levels: [0, 1, 2, 3, 4].map((l) => hexToRgb(v(`--terrain-${l}`, '#888888'))),
      hover: hexToRgb(v('--terrain-hover', '#ffffff')),
      text: v('--terrain-text', '#888888'),
      font: st.fontFamily,
    };
  }

  // How tall a column stands right now: the rise travels as a wave from the origin.
  function columnHeight(cell, lift) {
    const span = Math.hypot(weeks, DAYS) || 1;
    const d = Math.hypot(cell.col - s.origin.col, cell.row - s.origin.row) / span;
    const local = clamp(lift * (1 + WAVE) - d * WAVE, 0, 1);
    return cell.height * easeOutBack(local) + s.bumps[cell.index];
  }

  // Fit the whole board, at its current turn and tilt, into the canvas.
  function pose() {
    const lift = clamp(s.pitch / PITCH_TERRAIN, 0, 1.2);
    const probe = { yaw: s.yaw, pitch: s.pitch, scale: 1, cx: 0, cy: 0 };
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, z] of [[0, 0], [weeks, 0], [0, DAYS], [weeks, DAYS]]) {
      for (const y of [0, MAX_HEIGHT * Math.min(lift, 1)]) {
        const [px, py] = project(probe, x - weeks / 2, y, z - DAYS / 2);
        minX = Math.min(minX, px); maxX = Math.max(maxX, px);
        minY = Math.min(minY, py); maxY = Math.max(maxY, py);
      }
    }
    const scale = Math.min((s.width - PADDING * 2) / (maxX - minX), (s.height - PADDING * 2) / (maxY - minY));
    return {
      yaw: s.yaw, pitch: s.pitch, scale, lift,
      cx: s.width / 2 - ((minX + maxX) / 2) * scale,
      cy: s.height / 2 - ((minY + maxY) / 2) * scale + 6,
    };
  }

  // Back to front: the further a column's base, the earlier it's drawn.
  function ordered(p) {
    const sin = Math.sin(p.yaw);
    const cos = Math.cos(p.yaw);
    const depth = (c) => (c.col + 0.5 - weeks / 2) * sin + (c.row + 0.5 - DAYS / 2) * cos;
    return [...cells].sort((a, b) => depth(a) - depth(b));
  }

  // Month and weekday labels lie on the ground; they fade out as the terrain rises.
  function drawLabels(ctx, p) {
    const alpha = clamp(1 - p.lift * 1.6, 0, 1);
    if (!alpha) return;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = palette.text;
    ctx.font = `11px ${palette.font}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let month = -1;
    for (const cell of cells) {
      if (cell.row !== 0 && cell.index !== 0) continue;
      const m = cell.date.getUTCMonth();
      if (m !== month && cell.col < weeks - 1) {
        month = m;
        const [x, y] = project(p, cell.col - weeks / 2, 0, -0.75 - DAYS / 2);
        ctx.fillText(fmtMonth(cell.date), x, y);
      }
    }
    ctx.textAlign = 'right';
    LABELS.forEach((label, row) => {
      if (!label) return;
      const [x, y] = project(p, -0.35 - weeks / 2, 0, row + 0.4 - DAYS / 2);
      ctx.fillText(label, x, y);
    });
    ctx.globalAlpha = 1;
  }

  function draw() {
    const ctx = canvas.getContext('2d');
    if (!ctx || !s.width) return;
    palette ??= readPalette();
    const p = pose();
    ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
    ctx.clearRect(0, 0, s.width, s.height);
    drawLabels(ctx, p);
    ctx.lineJoin = 'round';
    for (const cell of ordered(p)) {
      const color = cell.index === s.hovered ? palette.hover : palette.levels[cell.level];
      for (const face of visibleFaces(p, cell.col - weeks / 2, cell.row - DAYS / 2, columnHeight(cell, p.lift))) {
        ctx.beginPath();
        face.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.closePath();
        const fill = shade(color, face.tone);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = fill; // a hairline in the same colour closes the seams
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }
    }
  }

  function hitTest(x, y) {
    const p = pose();
    const list = ordered(p);
    for (let i = list.length - 1; i >= 0; i--) {
      const cell = list[i];
      for (const face of visibleFaces(p, cell.col - weeks / 2, cell.row - DAYS / 2, columnHeight(cell, p.lift))) {
        if (insidePoly(face.points, x, y)) return cell;
      }
    }
    return null;
  }

  function stepSprings(dt) {
    let energy = 0;
    if (!s.drag) {
      s.yawSpeed *= 0.5 ** (dt / SPIN_HALF_LIFE); // spin coasts…
      let target = s.yaw;                         // …then the edge pulls it back in range
      if (s.pitchTarget === 0) target = 0;        // flat is always square on
      else if (s.yaw > YAW_LIMIT) target = YAW_LIMIT;
      else if (s.yaw < -YAW_LIMIT) target = -YAW_LIMIT;
      if (target !== s.yaw) s.yawSpeed += ((target - s.yaw) * EDGE_STIFFNESS - s.yawSpeed * 2 * Math.sqrt(EDGE_STIFFNESS)) * dt;
      s.yaw += s.yawSpeed * dt;
      energy = Math.max(energy, Math.abs(s.yawSpeed), Math.abs(target - s.yaw));
      s.pitchSpeed += ((s.pitchTarget - s.pitch) * PITCH_STIFFNESS - s.pitchSpeed * PITCH_DAMPING) * dt;
      s.pitch += s.pitchSpeed * dt;
      energy = Math.max(energy, Math.abs(s.pitchSpeed), Math.abs(s.pitchTarget - s.pitch));
    }
    for (let i = 0; i < s.bumps.length; i++) {
      const target = i === s.hovered && s.pitch > 0.1 ? BUMP : 0;
      s.bumpSpeeds[i] += ((target - s.bumps[i]) * BUMP_STIFFNESS - s.bumpSpeeds[i] * BUMP_DAMPING) * dt;
      s.bumps[i] += s.bumpSpeeds[i] * dt;
      energy = Math.max(energy, Math.abs(s.bumpSpeeds[i]) * 0.1, Math.abs(target - s.bumps[i]));
    }
    return energy;
  }

  function tick(now) {
    s.raf = 0;
    const dt = s.last ? Math.min((now - s.last) / 1000, 1 / 30) : 1 / 60;
    s.last = now;
    const energy = stepSprings(dt);
    draw();
    if ((s.drag || energy > REST_EPSILON) && s.visible) s.raf = requestAnimationFrame(tick);
    else s.last = 0;
  }

  // Swing round from straight on as it tilts up, coasting to the resting turn.
  function turnIn() {
    if (Math.abs(s.yaw) > 2 * DEG) return;
    if (s.reduceMotion) s.yaw = YAW_TERRAIN;
    else s.yawSpeed = SPIN_IN;
  }

  function wake() {
    if (s.reduceMotion) { // no travel: everything lands where it's going
      s.pitch = s.pitchTarget;
      s.yaw = s.pitchTarget === 0 ? 0 : clamp(s.yaw, -YAW_LIMIT, YAW_LIMIT);
      s.pitchSpeed = 0; s.yawSpeed = 0;
      s.bumps.fill(0);
      draw();
      return;
    }
    if (!s.raf && s.visible) s.raf = requestAnimationFrame(tick);
  }

  function setView(nextFlat, origin) {
    flat = nextFlat;
    syncButtons();
    s.origin = origin ?? { col: nextFlat ? weeks : 0, row: 3 };
    s.pitchTarget = nextFlat ? 0 : PITCH_TERRAIN;
    s.yawSpeed = 0;
    if (!nextFlat) turnIn();
    wake();
  }

  function hover(cell) {
    const index = cell ? cell.index : -1;
    if (index === s.hovered) return;
    s.hovered = index;
    readout();
    if (s.reduceMotion) draw(); else wake();
  }

  const local = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /* ---------- events ---------- */
  const on = (el, type, fn, o) => { el.addEventListener(type, fn, o); return () => el.removeEventListener(type, fn, o); };
  const off = [];

  off.push(on(canvas, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const { x, y } = local(e);
    canvas.setPointerCapture(e.pointerId);
    const cell = hitTest(x, y);
    if (cell) s.origin = { col: cell.col, row: cell.row };
    s.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: s.yaw, pitch: s.pitch, moved: false, samples: [{ t: e.timeStamp, x: e.clientX, y: e.clientY }] };
    s.yawSpeed = 0; s.pitchSpeed = 0;
    canvas.classList.add('dragging');
    hover(cell);
    wake();
  }));

  off.push(on(canvas, 'pointermove', (e) => {
    const drag = s.drag;
    if (!drag || drag.id !== e.pointerId) {
      if (e.pointerType === 'mouse') { const { x, y } = local(e); hover(hitTest(x, y)); }
      return;
    }
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true;
    if (!drag.moved) return;
    s.yaw = rubber(drag.yaw + dx * DRAG_YAW, -YAW_LIMIT, YAW_LIMIT);
    s.pitch = rubber(drag.pitch + dy * DRAG_PITCH, 0, PITCH_LIMIT);
    drag.samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
    if (drag.samples.length > 5) drag.samples.shift();
    if (s.reduceMotion) draw(); else wake();
  }));

  const release = (e) => {
    const drag = s.drag;
    if (!drag || drag.id !== e.pointerId) return;
    s.drag = null;
    canvas.classList.remove('dragging');
    if (!drag.moved) { wake(); return; }
    // Velocity from the last few samples, in px per second.
    const first = drag.samples[0];
    const last = drag.samples.at(-1) ?? first;
    const dt = Math.max((last.t - first.t) / 1000, 0.016);
    const recent = e.timeStamp - last.t < 80;
    s.yawSpeed = recent ? ((last.x - first.x) / dt) * DRAG_YAW : 0;
    s.pitchSpeed = recent ? ((last.y - first.y) / dt) * DRAG_PITCH : 0;
    // Land on whichever view the throw is heading for.
    flat = s.pitch + s.pitchSpeed * 0.15 < PITCH_TERRAIN / 2;
    syncButtons();
    s.pitchTarget = flat ? 0 : PITCH_TERRAIN;
    wake();
  };
  off.push(on(canvas, 'pointerup', release), on(canvas, 'pointercancel', release), on(canvas, 'lostpointercapture', release));
  off.push(on(canvas, 'pointerleave', (e) => { if (!s.drag && e.pointerType === 'mouse') hover(null); }));
  off.push(on(canvas, 'blur', () => { if (!s.drag) hover(null); }));

  off.push(on(canvas, 'keydown', (e) => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!move) return;
    e.preventDefault();
    const cur = cells[s.hovered] ?? cells.at(-1);
    if (!cur) return;
    const next = cells.find((c) => c.col === cur.col + move[0] && c.row === cur.row + move[1]);
    hover(next ?? cur);
  }));

  for (const b of buttons) off.push(on(b, 'click', () => { const f = b.dataset.flat === '1'; if (f !== flat) setView(f); }));

  /* ---------- lifecycle: size, visibility ---------- */
  const resize = new ResizeObserver(([entry]) => {
    s.width = entry.contentRect.width;
    s.height = entry.contentRect.height;
    s.dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(s.width * s.dpr);
    canvas.height = Math.round(s.height * s.dpr);
    draw();
  });
  resize.observe(canvas);

  let onScreen = false;
  const update = () => {
    s.visible = onScreen && !document.hidden;
    if (s.visible) {
      if (!s.started) { s.started = true; if (s.pitchTarget > 0) turnIn(); }
      wake();
    } else if (s.raf) {
      cancelAnimationFrame(s.raf); s.raf = 0; s.last = 0;
    }
  };
  const io = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; update(); });
  io.observe(canvas);
  off.push(on(document, 'visibilitychange', update));

  setData(opts.values || [], opts.endDate || new Date().toISOString().slice(0, 10));
  syncButtons();

  return {
    update(values, endDate) { setData(values, endDate); draw(); },
    repaint() { palette = null; draw(); },
    destroy() {
      off.forEach((f) => f()); resize.disconnect(); io.disconnect();
      cancelAnimationFrame(s.raf); root.innerHTML = '';
    },
  };
}
