// Pure helpers for collect.js (no fs) — tested in collect-lib.test.js.

/** Normalise a Windows/POSIX path for prefix matching: forward slashes, lower case, no trailing slash. */
export const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * Which project does a working directory belong to? Longest matching path wins,
 * so `Desktop/Projects/forge-recovery` never counts as `forge`.
 * projects: [{ id, abs }]  (abs = absolute path). Returns the id or null.
 */
export function attribute(cwd, projects) {
  const c = normPath(cwd);
  let best = null;
  for (const p of projects) {
    const a = normPath(p.abs);
    if ((c === a || c.startsWith(a + '/')) && (!best || a.length > best.len)) best = { id: p.id, len: a.length };
  }
  return best ? best.id : null;
}

/**
 * Active minutes from a list of event times (ms). Gaps up to `idleMin` minutes count as
 * work; a longer gap starts a new stretch. Every stretch counts at least 1 minute.
 */
export function activeMinutes(times, idleMin = 10) {
  if (!times.length) return 0;
  const t = [...times].sort((a, b) => a - b);
  let ms = 0;
  let stretches = 1;
  for (let i = 1; i < t.length; i++) {
    const gap = t[i] - t[i - 1];
    if (gap <= idleMin * 60e3) ms += gap;
    else stretches++;
  }
  return Math.max(stretches, Math.round(ms / 60e3));
}

/** Local 'YYYY-MM-DD' for a timestamp. */
export const dayOf = (ms) => {
  const d = new Date(ms);
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

/**
 * Group events [{ id, t }] into { 'YYYY-MM-DD': { id: minutes } } using activeMinutes
 * per project per day.
 */
export function minutesByDay(events, idleMin = 10) {
  const groups = new Map();
  for (const e of events) {
    const k = dayOf(e.t) + '|' + e.id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e.t);
  }
  const out = {};
  for (const [k, ts] of groups) {
    const [day, id] = k.split('|');
    (out[day] ||= {})[id] = activeMinutes(ts, idleMin);
  }
  return out;
}

/** Count commits [{ id, t }] per day per project: { day: { id: n } }. */
export function commitsByDay(commits) {
  const out = {};
  for (const c of commits) {
    const day = dayOf(c.t);
    (out[day] ||= {})[c.id] = (out[day][c.id] || 0) + 1;
  }
  return out;
}

/**
 * Keep history that the sources have forgotten. Claude Code deletes session logs after
 * ~30 days, so a past day's minutes can only shrink to 0 by deletion: keep the larger value.
 * Commits come from git, which never forgets: inside the new window, git wins.
 * Returns all days from both lists, oldest first.
 */
export function mergeHistory(prevDays, newDays) {
  const byDate = new Map((prevDays || []).map((d) => [d.date, d]));
  for (const nd of newDays) {
    const pd = byDate.get(nd.date);
    if (!pd) { byDate.set(nd.date, nd); continue; }
    const projects = {};
    for (const id of new Set([...Object.keys(pd.projects), ...Object.keys(nd.projects)])) {
      const minutes = Math.max(pd.projects[id]?.minutes || 0, nd.projects[id]?.minutes || 0);
      const commits = nd.projects[id]?.commits || 0;
      if (minutes || commits) projects[id] = { minutes, commits };
    }
    byDate.set(nd.date, { date: nd.date, projects });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Merge minute and commit maps into a continuous list of days (oldest first) from
 * `since` to `until` (both 'YYYY-MM-DD'): [{ date, projects: { id: { minutes, commits } } }].
 */
export function mergeDays(minutes, commits, since, until) {
  const days = [];
  const [y, m, d] = since.split('-').map(Number);
  for (let t = new Date(y, m - 1, d); dayOf(t.getTime()) <= until; t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)) {
    const date = dayOf(t.getTime());
    const projects = {};
    for (const [id, v] of Object.entries(minutes[date] || {})) (projects[id] ||= { minutes: 0, commits: 0 }).minutes = v;
    for (const [id, v] of Object.entries(commits[date] || {})) (projects[id] ||= { minutes: 0, commits: 0 }).commits = v;
    days.push({ date, projects });
  }
  return days;
}
