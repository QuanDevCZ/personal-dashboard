// Pure maths for Mission Control. No DOM, no fs — runs in the browser and in `node --test`.

const DAY = 864e5;

/** 'YYYY-MM-DD' in local time. */
export const ymd = (d) => {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

/** End of a 'YYYY-MM-DD' day, local time, as ms. */
export const endOfDay = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
};

/**
 * Profit from a ticket-tracker ledger, computed the same way the app does:
 * tickets = qty × (price − cost) per sale, plus the profit of every pulling job.
 * Returns totals and a daily series with a running total, oldest first.
 */
export function profit(ledger) {
  const byDay = new Map();
  const add = (date, v) => { if (date) byDay.set(date, (byDay.get(date) || 0) + v); };
  let tickets = 0;
  let pulls = 0;
  for (const lot of ledger?.lots || []) {
    for (const s of lot.sales || []) {
      const v = (+s.qty || 0) * ((+s.price || 0) - (+lot.cost || 0));
      tickets += v;
      add(s.date, v);
    }
  }
  for (const p of ledger?.pulls || []) {
    const v = +p.profit || 0;
    pulls += v;
    add(p.date, v);
  }
  let run = 0;
  const series = [...byDay.keys()].sort().map((date) => {
    run += byDay.get(date);
    return { date, value: byDay.get(date), total: run };
  });
  return { total: tickets + pulls, tickets, pulls, firstDate: series[0]?.date ?? null, series };
}

/** First date the running total reached `target`, or null. */
export const crossDate = (series, target) => series.find((d) => d.total >= target)?.date ?? null;

/**
 * A continuous daily running-total series for the last `days` days ending `today`
 * (days = Infinity → from the first sale). Days without sales repeat the total.
 */
export function windowSeries(series, days, today = new Date()) {
  if (!series.length) return [];
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const first = new Date(series[0].date + 'T00:00:00');
  const start = Number.isFinite(days) ? new Date(end.getTime() - (days - 1) * DAY) : first;
  const map = new Map(series.map((d) => [d.date, d.total]));
  let total = 0;
  for (const d of series) if (d.date < ymd(start)) total = d.total;
  const out = [];
  for (let t = new Date(start); t <= end; t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)) {
    const k = ymd(t);
    if (map.has(k)) total = map.get(k);
    out.push({ date: k, total });
  }
  return out;
}

/** Profit earned in the last `days` days and in the `days` before that. */
export function periodDelta(series, days, today = new Date()) {
  const end = endOfDay(ymd(today));
  const a = end - days * DAY;
  const b = a - days * DAY;
  let cur = 0;
  let prev = 0;
  for (const d of series) {
    const t = endOfDay(d.date);
    if (t > a && t <= end) cur += d.value;
    else if (t > b && t <= a) prev += d.value;
  }
  return { cur, prev, pct: prev ? (cur - prev) / Math.abs(prev) : null };
}

/** Count of projects shipped 4/4 (ship string starting "4/4"), ignoring abandoned ones. */
export const shippedCount = (projects) =>
  (projects || []).filter((p) => p.status !== 'abandoned' && /^4\/4/.test(p.ship || '')).length;

/**
 * Progress of one mission.
 * ctx = { money: profit() result | null, shipped: number | null, now: ms }
 * status: 'done' | 'live' | 'late' | 'pending' (no value known yet).
 */
export function missionProgress(m, ctx) {
  const now = ctx.now ?? Date.now();
  let value = null;
  let doneOn = null;
  if (m.source === 'ledger' && ctx.money) {
    value = ctx.money.total;
    doneOn = crossDate(ctx.money.series, m.target);
  } else if (m.source === 'projects' && ctx.shipped != null) {
    value = ctx.shipped;
  } else if (m.source === 'manual') {
    value = m.value ?? null;
    doneOn = m.doneOn ?? null;
  }
  const deadline = endOfDay(m.deadline);
  const msLeft = deadline - now;
  const pct = value == null ? 0 : Math.max(0, Math.min(1, value / m.target));
  let status;
  if (value == null) status = msLeft < 0 ? 'late' : 'pending';
  else if (value >= m.target) status = 'done';
  else status = msLeft < 0 ? 'late' : 'live';
  return { id: m.id, value, target: m.target, pct, status, msLeft, doneOn };
}

/** The active mission with the nearest deadline (for the hero countdown), or null. */
export function nextMission(missions, results) {
  let best = null;
  results.forEach((r, i) => {
    if (r.status !== 'live' && r.status !== 'pending') return;
    if (!best || r.msLeft < best.r.msLeft) best = { m: missions[i], r };
  });
  return best;
}

/** Countdown text: 'T-04d 11:32:07'; past the deadline: 'T+02d 01:00:00'. */
export function tminus(ms) {
  const sign = ms < 0 ? '+' : '-';
  let s = Math.floor(Math.abs(ms) / 1000);
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const z = (n) => String(n).padStart(2, '0');
  return `T${sign}${z(d)}d ${z(h)}:${z(m)}:${z(s)}`;
}

/** "Nice" axis ticks from 0 to ≥ max: returns the tick values. */
export function niceTicks(max, count = 4) {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((s) => s >= raw);
  const out = [];
  for (let v = 0; v < max + step * 0.001; v += step) out.push(+v.toFixed(6));
  if (out[out.length - 1] < max) out.push(+(out[out.length - 1] + step).toFixed(6));
  return out;
}

/**
 * Smooth SVG path through pixel points [[x,y],...] using monotone cubic
 * interpolation (Fritsch–Carlson), so the line never overshoots the data.
 */
export function linePath(pts) {
  const n = pts.length;
  if (!n) return '';
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  const dx = [];
  const sl = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    sl.push(dx[i] ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0);
  }
  const t = [sl[0]];
  for (let i = 1; i < n - 1; i++) t.push(sl[i - 1] * sl[i] <= 0 ? 0 : (sl[i - 1] + sl[i]) / 2);
  t.push(sl[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (sl[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / sl[i];
    const b = t[i + 1] / sl[i];
    const h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * sl[i]; t[i + 1] = k * b * sl[i]; }
  }
  const r = (v) => Math.round(v * 100) / 100;
  let d = `M${r(pts[0][0])},${r(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${r(pts[i][0] + h)},${r(pts[i][1] + t[i] * h)} ${r(pts[i + 1][0] - h)},${r(pts[i + 1][1] - t[i + 1] * h)} ${r(pts[i + 1][0])},${r(pts[i + 1][1])}`;
  }
  return d;
}

/** Public projection of the private registry: whitelisted fields only, no abandoned projects. */
export const PUBLIC_FIELDS = ['id', 'name', 'kind', 'status', 'ship', 'lastActivity'];
export function toPublic(registry) {
  return (registry?.projects || [])
    .filter((p) => p.status !== 'abandoned')
    .map((p) => Object.fromEntries(PUBLIC_FIELDS.map((k) => [k, p[k] ?? null])));
}

/** Upsert today's snapshot into a history array (one entry per date, sorted). */
export function upsertSnapshot(history, snap) {
  const out = (history || []).filter((h) => h.date !== snap.date);
  out.push(snap);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
