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
 * My income from my own log (data/jarvis/income.json, private): entries [{ id, date, amount, note }].
 * Returns the total, this month's sum, the entry count and a daily series with a running total.
 */
export function incomeStats(entries, today = new Date()) {
  const byDay = new Map();
  let total = 0;
  for (const e of entries || []) {
    const v = +e.amount || 0;
    if (!e.date || !v) continue;
    total += v;
    byDay.set(e.date, (byDay.get(e.date) || 0) + v);
  }
  let run = 0;
  const series = [...byDay.keys()].sort().map((date) => {
    run += byDay.get(date);
    return { date, value: byDay.get(date), total: run };
  });
  const month = ymd(today).slice(0, 7);
  const thisMonth = series.filter((d) => d.date.startsWith(month)).reduce((a, d) => a + d.value, 0);
  return { total, thisMonth, count: (entries || []).filter((e) => +e.amount).length, firstDate: series[0]?.date ?? null, series };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s) => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00'));
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Validate one income entry from the form. Returns a clean entry (without id) or null. */
export function cleanIncome(body) {
  const amount = Math.round(Number(body?.amount) * 100) / 100;
  if (!validDate(body?.date) || !(amount > 0) || amount > 10_000_000) return null;
  return { date: body.date, amount, note: text(body?.note, 200) };
}

/**
 * Validate the goals editor payload { why: [..], missions: [..] }.
 * Returns { ok: true, why, missions } or { ok: false, error }. Mission ids are re-numbered 01, 02…
 */
export function validateGoals(body) {
  const why = (Array.isArray(body?.why) ? body.why : []).map((l) => text(l, 200)).filter(Boolean).slice(0, 3);
  const list = Array.isArray(body?.missions) ? body.missions : null;
  if (!list) return { ok: false, error: 'missions must be a list' };
  if (list.length > 8) return { ok: false, error: 'At most 8 goals — focus beats a long list.' };
  const missions = [];
  for (const [i, m] of list.entries()) {
    const label = text(m?.label, 60);
    const source = m?.source;
    const unit = text(m?.unit, 20) || (source === 'income' ? 'CZK' : '');
    const target = Number(m?.target);
    if (!label) return { ok: false, error: `Goal ${i + 1} needs a name.` };
    if (!['manual', 'income', 'projects'].includes(source)) return { ok: false, error: `Goal ${i + 1}: unknown source.` };
    if (!(target > 0) || target > 10_000_000) return { ok: false, error: `Goal ${i + 1}: target must be above 0.` };
    if (!validDate(m?.deadline)) return { ok: false, error: `Goal ${i + 1}: pick a deadline.` };
    const out = { id: String(i + 1).padStart(2, '0'), label, source, target, unit, deadline: m.deadline };
    if (source === 'manual') {
      const v = m?.value;
      out.value = v === null || v === '' || v === undefined ? null : Math.max(0, Number(v));
      if (out.value !== null && Number.isNaN(out.value)) return { ok: false, error: `Goal ${i + 1}: progress must be a number.` };
    }
    if (validDate(m?.doneOn)) out.doneOn = m.doneOn;
    missions.push(out);
  }
  return { ok: true, why, missions };
}

/**
 * Record when income goals were reached, so the public page can show "done" without the amount.
 * Returns a new missions list; doneOn is set for reached goals and removed for goals no longer reached.
 */
export function applyIncomeMilestones(missions, income) {
  return (missions || []).map((m) => {
    if (m.source !== 'income') return m;
    const when = crossDate(income.series, m.target);
    const { doneOn, ...rest } = m;
    return when ? { ...rest, doneOn: when } : rest;
  });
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
 * ctx = { income: incomeStats() result | null, shipped: number | null, now: ms }
 * status: 'done' | 'live' | 'late' | 'pending' (no value known yet).
 * Income goals without private data (the public page) fall back to the recorded doneOn.
 */
export function missionProgress(m, ctx) {
  const now = ctx.now ?? Date.now();
  let value = null;
  let doneOn = null;
  if (m.source === 'income' && ctx.income) {
    value = ctx.income.total;
    doneOn = crossDate(ctx.income.series, m.target);
  } else if (m.source === 'income' && m.doneOn) {
    value = m.target; // reached — amount stays private
    doneOn = m.doneOn;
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

/* ---------------- JARVIS (private, local only) ---------------- */

/** 'YYYY-MM-DD' of the Monday of the week containing `d`. */
export const mondayOf = (d) => ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));

const dayTotals = (day) => {
  let minutes = 0;
  let commits = 0;
  for (const p of Object.values(day?.projects || {})) { minutes += p.minutes || 0; commits += p.commits || 0; }
  return { minutes, commits };
};

/** A day counts as a build day with at least 15 active minutes or one commit. */
export const isBuildDay = (day) => { const t = dayTotals(day); return t.minutes >= 15 || t.commits > 0; };

/**
 * Summary of the current week (Monday to today) and last week, from activity.json.
 * focus comes from activity.projects[].focus ('main' | 'side').
 */
export function weekSummary(activity, today = new Date()) {
  const info = new Map((activity?.projects || []).map((p) => [p.id, p]));
  const back = (n) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - n);
  const offset = (today.getDay() + 6) % 7; // days since Monday
  const mon = ymd(back(offset));
  const prevMon = ymd(back(offset + 7));
  const prevSun = ymd(back(offset + 1));
  const sum = (from, to) => {
    const days = (activity?.days || []).filter((d) => d.date >= from && d.date <= to);
    const per = {};
    let main = 0;
    let side = 0;
    let commits = 0;
    for (const d of days) {
      for (const [id, p] of Object.entries(d.projects)) {
        const m = p.minutes || 0;
        per[id] = (per[id] || 0) + m;
        if (info.get(id)?.focus === 'main') main += m; else side += m;
        commits += p.commits || 0;
      }
    }
    const top = Object.entries(per).sort((a, b) => b[1] - a[1])[0];
    return {
      buildDays: days.filter(isBuildDay).length,
      per, // minutes per project id
      minutes: main + side,
      main,
      side,
      commits,
      mainPct: main + side ? main / (main + side) : null,
      top: top && top[1] > 0
        ? { id: top[0], name: info.get(top[0])?.name || top[0], minutes: top[1], focus: info.get(top[0])?.focus || 'side' }
        : null,
    };
  };
  return { week: mon, daysSoFar: offset + 1, cur: sum(mon, ymd(today)), prev: sum(prevMon, prevSun) };
}

/** Heat level 0-4 for a day: 0 none, 1 under 30 min, 2 under 90, 3 under 180, 4 at least 180. A commit lifts 0 to 1. */
export function heatLevel(day) {
  const { minutes, commits } = dayTotals(day);
  if (minutes >= 180) return 4;
  if (minutes >= 90) return 3;
  if (minutes >= 30) return 2;
  return minutes > 0 || commits > 0 ? 1 : 0;
}

/** Heatmap grid: `weeks` columns (oldest first) x 7 rows (Monday to Sunday). Future days are flagged. */
export function heatmap(activity, weeks = 8, today = new Date()) {
  const byDate = new Map((activity?.days || []).map((d) => [d.date, d]));
  const offset = (today.getDay() + 6) % 7;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset - (weeks - 1) * 7);
  const t = ymd(today);
  const cols = [];
  for (let w = 0; w < weeks; w++) {
    const col = [];
    for (let i = 0; i < 7; i++) {
      const date = ymd(new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + i));
      const day = byDate.get(date);
      col.push({ date, future: date > t, level: date > t ? 0 : heatLevel(day), ...dayTotals(day) });
    }
    cols.push(col);
  }
  return cols;
}

/** Validate a check-in from the form. Returns a clean entry or null. */
export function cleanCheckin(body, now = new Date()) {
  const txt = (v) => (typeof v === 'string' ? v.trim().slice(0, 500) : '');
  const win = txt(body?.win);
  const wrong = txt(body?.wrong);
  const energy = Number(body?.energy);
  if (!win && !wrong) return null;
  if (!Number.isInteger(energy) || energy < 1 || energy > 5) return null;
  return { week: mondayOf(now), date: ymd(now), win, wrong, energy };
}

/** One check-in per week: a second save in the same week replaces the first. Newest last. */
export function upsertCheckin(list, entry) {
  return [...(list || []).filter((c) => c.week !== entry.week), entry].sort((a, b) => a.week.localeCompare(b.week));
}

/* ---------------- Distraction detectors ---------------- */

/**
 * Shiny-project lock: new project folders (not in the tracked list) count against you while
 * you're not on track. Once you're back on track the lock releases.
 * statusWithoutLocks = verdict(...).status computed with locks: [].
 */
export const shinyLocks = (newProjects, statusWithoutLocks) =>
  statusWithoutLocks === 'on' || statusWithoutLocks === 'ready' ? [] : [...(newProjects || [])];

/**
 * Perfection detector: real work on a project in the last `days` days, but its 4/4 ship status
 * hasn't moved since the snapshot closest to `days` ago. Needs at least `minSpan` days of history.
 * Returns [{ id, name, commits, minutes, ship }].
 */
export function perfectionFlags({ activity, history, names = {}, today = new Date(), days = 14, minCommits = 3, minMinutes = 120, minSpan = 7 }) {
  const snaps = (history || []).filter((h) => h.ships);
  if (snaps.length < 2) return [];
  const t = ymd(today);
  const from = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
  const latest = snaps[snaps.length - 1];
  const base = [...snaps].reverse().find((s) => s.date <= from) || snaps[0];
  const span = Math.round((Date.parse(latest.date) - Date.parse(base.date)) / 864e5);
  if (span < minSpan) return [];
  const work = {};
  for (const d of activity?.days || []) {
    if (d.date <= from || d.date > t) continue;
    for (const [id, p] of Object.entries(d.projects)) {
      (work[id] ||= { commits: 0, minutes: 0 });
      work[id].commits += p.commits || 0;
      work[id].minutes += p.minutes || 0;
    }
  }
  const out = [];
  for (const [id, w] of Object.entries(work)) {
    const now = latest.ships[id];
    if (!now || /^4\/4/.test(now)) continue;
    if (base.ships[id] !== now) continue;
    if (w.commits >= minCommits || w.minutes >= minMinutes) out.push({ id, name: names[id] || id, ...w, ship: now });
  }
  return out.sort((a, b) => b.minutes - a.minutes);
}

/* ---------------- Weekly plan + verdict ---------------- */

/** The plan entry for the week starting `week` ('YYYY-MM-DD' Monday), or null. */
export const planForWeek = (plans, week) => (plans?.weeks || []).find((w) => w.week === week) || null;

/** Tick or untick one step. Returns a new plans object, or null if the step doesn't exist. */
export function toggleStep(plans, week, id, done, now = new Date()) {
  const w = planForWeek(plans, week);
  if (!w || !w.steps.some((s) => s.id === id)) return null;
  return {
    ...plans,
    weeks: plans.weeks.map((x) => (x.week !== week ? x : {
      ...x,
      steps: x.steps.map((s) => (s.id !== id ? s : { ...s, done: !!done, doneAt: done ? ymd(now) : null })),
    })),
  };
}

/* ---------------- Next move ---------------- */

// Steps that are a message to someone, not a build session: no editor to open.
const MESSAGE_STEP = /^(ask|email|e-mail|message|text|call|send|post|reply|dm)\b/i;

/** The project a step is about: the longest project name found in its text (case-insensitive). */
export function stepProject(text, projects = []) {
  const t = String(text || '').toLowerCase();
  let best = null;
  for (const p of projects) {
    const name = String(p?.name || '').toLowerCase();
    if (name.length < 3 || !t.includes(name)) continue;
    if (!best || name.length > best.name.length) best = { id: p.id, name: p.name };
  }
  return best;
}

/**
 * The one thing to do next: the open steps of this week's plan, in plan order (JARVIS orders them).
 * `skip` rotates through the open steps (wraps around).
 * Returns null when there's no plan, or
 * { allDone: true, total } when everything is ticked, or
 * { step, kind: 'build' | 'message', project: { id, name } | null, prompt, index, open, total }.
 */
export function nextMove(plan, projects = [], skip = 0) {
  if (!plan?.steps?.length) return null;
  const open = plan.steps.filter((s) => !s.done);
  if (!open.length) return { allDone: true, total: plan.steps.length };
  const index = ((skip % open.length) + open.length) % open.length;
  const step = open[index];
  const kind = MESSAGE_STEP.test(step.text.trim()) ? 'message' : 'build';
  const project = stepProject(step.text, projects);
  const where = project ? ` in ${project.name}` : '';
  const prompt = kind === 'message'
    ? `Help me write this${where ? ` (it's about ${project.name})` : ''}: "${step.text}". Draft it short and in my voice (read how-i-write.md). Give me only the text, ready to send.`
    : `My next move this week${where}: "${step.text}". Read plan.txt and CLAUDE.md first. Then help me finish it in one short sitting (I have under an hour), and tell me when it's done.`;
  return { step, kind, project, prompt, index, open: open.length, total: plan.steps.length };
}

/** Folder for a project id from config.json, or null. Rejects paths that could break a shell quote. */
export function projectPath(config, id) {
  const p = (config?.projects || []).find((x) => x.id === id);
  if (!p || typeof p.path !== 'string' || !p.path || /["%\r\n]/.test(p.path)) return null;
  return p.path;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Am I on track this week? Hard-toned on purpose.
 * input: { plan (planForWeek result), buildDays, buildTarget, todayBuilt, locks: [{ name }], today }
 * Rules:
 *  - steps: done must keep pace with the week: at least floor(total × daysElapsed / 7)
 *  - build days: the target must still be reachable with the days left
 *  - any shiny project started while off track = off track
 * Returns { status: 'on' | 'off' | 'none', headline, reasons: [], warnings: [], done, total, expected }.
 */
export function verdict({ plan, buildDays = 0, buildTarget = 0, todayBuilt = false, locks = [], today = new Date() }) {
  const d = ((today.getDay() + 6) % 7) + 1; // Monday = 1 … Sunday = 7
  const dayName = DAYS[today.getDay()];
  const reasons = [];
  const warnings = [];
  if (!plan || !plan.steps?.length) {
    return { status: 'none', headline: 'NO PLAN', reasons: ['No plan for this week. A week without a plan is a week you drift. Run /jarvis plan.'], warnings, done: 0, total: 0, expected: 0 };
  }
  const total = plan.steps.length;
  const done = plan.steps.filter((s) => s.done).length;
  const expected = Math.floor((total * d) / 7);

  if (done < expected) {
    const behind = expected - done;
    reasons.push(`${done} of ${total} steps done and it's ${dayName}. Behind by ${behind}.`);
  }

  if (buildTarget) {
    const left = 7 - d + (todayBuilt ? 0 : 1); // days that can still become build days, today included
    const need = Math.max(0, buildTarget - buildDays);
    if (need > left) reasons.push(`Build days: ${buildDays} of ${buildTarget}, only ${left} day${left === 1 ? '' : 's'} left. The target is already lost this week.`);
    else if (need > 0 && need === left) warnings.push(`Need ${need} more build day${need === 1 ? '' : 's'} in the last ${left}. Zero slack.`);
  }

  for (const l of locks) reasons.push(`New project "${l.name}" started while off track. Close it and finish your steps.`);

  if (reasons.length) return { status: 'off', headline: 'OFF TRACK', reasons, warnings, done, total, expected };
  const good = done === total
    ? `All ${total} steps done. Week cleared.`
    : `${done} of ${total} steps done. On pace — keep moving, ${total - done} to go.`;
  return { status: 'on', headline: 'ON TRACK', reasons: [good], warnings, done, total, expected };
}
