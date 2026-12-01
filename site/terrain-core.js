// Pure maths for the activity terrain (tested in terrain-core.test.js).
// Ported from Kokonut UI "Activity Terrain" by @dorianbaffier (MIT, https://kokonutui.com),
// rewritten without React/Tailwind for this zero-dependency dashboard.

export const DAYS = 7;
export const GAP = 0.18;      // space between columns, in cells
export const MAX_HEIGHT = 4.2; // tallest column, in cells
const DAY_MS = 86_400_000;

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** A gentle overshoot, so each column pops as it lands. */
export function easeOutBack(t) {
  const c = 1.4;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
}

/** Resistance past an edge: the further out, the less it moves. */
export function rubber(value, min, max) {
  if (value < min) return min - 0.18 * (1 - Math.exp((value - min) / 0.18));
  if (value > max) return max + 0.18 * (1 - Math.exp((max - value) / 0.18));
  return value;
}

/** 'YYYY-MM-DD' → Date at UTC midnight. */
export function parseDay(value) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/**
 * GitHub-style levels 0–4: 0 for an empty day, the rest by quartiles of the non-zero days,
 * so one huge day doesn't wash every other day out to level 1.
 */
export function levelsFor(values) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (!nz.length) return values.map(() => 0);
  const q = (p) => nz[Math.min(nz.length - 1, Math.floor(p * nz.length))];
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
  return values.map((v) => (v <= 0 ? 0 : v < q1 ? 1 : v < q2 ? 2 : v < q3 ? 3 : 4));
}

/**
 * One cell per value (oldest first, last one on `endDate`). Columns are weeks, rows run Mon→Sun.
 * Height is relative to the busiest day.
 */
export function buildCells(values, endDate) {
  const end = parseDay(endDate);
  const start = new Date(end.getTime() - (values.length - 1) * DAY_MS);
  const offset = (start.getUTCDay() + 6) % 7; // Monday = row 0
  const max = Math.max(1, ...values);
  const levels = levelsFor(values);
  return values.map((count, index) => {
    const slot = index + offset;
    return {
      index,
      col: Math.floor(slot / DAYS),
      row: slot % DAYS,
      count,
      level: levels[index],
      height: 0.06 + (count / max) ** 0.85 * MAX_HEIGHT,
      date: new Date(start.getTime() + index * DAY_MS),
    };
  });
}

/** 3D point (x across weeks, y up, z across days) → canvas px for a pose { yaw, pitch, scale, cx, cy }. */
export function project(pose, x, y, z) {
  const cos = Math.cos(pose.yaw);
  const sin = Math.sin(pose.yaw);
  const xr = x * cos - z * sin;
  const zr = x * sin + z * cos;
  return [pose.cx + xr * pose.scale, pose.cy + (zr * Math.cos(pose.pitch) - y * Math.sin(pose.pitch)) * pose.scale];
}

/** The faces of one column that face the camera, top last. tone = how much to darken. */
export function visibleFaces(pose, x0, z0, h) {
  const x1 = x0 + 1 - GAP;
  const z1 = z0 + 1 - GAP;
  const p = (x, y, z) => project(pose, x, y, z);
  const faces = [];
  const sin = Math.sin(pose.yaw);
  const cos = Math.cos(pose.yaw);
  if (h > 0.02 && pose.pitch > 0.01) {
    const z = cos > 0 ? z1 : z0;
    faces.push({ points: [p(x0, 0, z), p(x1, 0, z), p(x1, h, z), p(x0, h, z)], tone: 0.22 });
    if (Math.abs(sin) > 0.001) {
      const x = sin > 0 ? x1 : x0;
      faces.push({ points: [p(x, 0, z0), p(x, 0, z1), p(x, h, z1), p(x, h, z0)], tone: 0.38 });
    }
  }
  faces.push({ points: [p(x0, h, z0), p(x1, h, z0), p(x1, h, z1), p(x0, h, z1)], tone: 0 });
  return faces;
}

/** Point-in-polygon (ray casting). */
export function insidePoly(points, x, y) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * Daily series for the terrain from activity.json: the last `weeks` weeks ending `today`,
 * starting on a Monday like the GitHub graph starts on its first row. Missing days are 0.
 * Returns { dates, minutes, commits, endDate }.
 */
export function terrainSeries(activity, weeks, today) {
  const end = parseDay(today);
  const backToMonday = (end.getUTCDay() + 6) % 7;
  const n = (weeks - 1) * DAYS + backToMonday + 1;
  const byDate = new Map((activity?.days || []).map((d) => [d.date, d]));
  const dates = [];
  const minutes = [];
  const commits = [];
  for (let i = n - 1; i >= 0; i--) {
    const date = new Date(end.getTime() - i * DAY_MS).toISOString().slice(0, 10);
    const ps = Object.values(byDate.get(date)?.projects || {});
    dates.push(date);
    minutes.push(ps.reduce((a, p) => a + (p.minutes || 0), 0));
    commits.push(ps.reduce((a, p) => a + (p.commits || 0), 0));
  }
  return { dates, minutes, commits, endDate: today };
}
