// JARVIS session brief — run by a Claude Code SessionStart hook.
// Reads the hook's JSON on stdin (for `cwd`), prints a 3-4 line brief as a hook JSON response:
//   systemMessage     → shown to me in the terminal
//   additionalContext → given to Claude so it knows where I stand
// Fast on purpose: no git, no log scan — it uses the last collect.js output. Silent on any error.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mondayOf, ymd, planForWeek, verdict, weekSummary, isBuildDay, shinyLocks } from './site/stats.js';
import { attribute } from './collect-lib.js';

const root = dirname(fileURLToPath(import.meta.url));
const read = (p, fallback) => { try { return JSON.parse(readFileSync(join(root, p), 'utf8')); } catch { return fallback; } };

function stdinJSON() {
  try { return JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { return {}; }
}

try {
  const hook = stdinJSON();
  if (!existsSync(join(root, 'data', 'jarvis', 'activity.json'))) process.exit(0);
  const goals = read('site/data/goals.json', {});
  const activity = read('data/jarvis/activity.json', { days: [], projects: [] });
  const plans = read('data/jarvis/plans.json', { weeks: [] });
  const cfg = read('data/jarvis/config.json', { projects: [] });

  const now = new Date();
  let week = mondayOf(now);
  let plan = planForWeek(plans, week);
  let upcoming = false;
  if (!plan && now.getDay() === 0) {
    const next = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    if (planForWeek(plans, next)) { week = next; plan = planForWeek(plans, next); upcoming = true; }
  }
  const ws = weekSummary(activity, now);
  const build = (goals.habits || []).find((h) => h.id === 'build');
  const today = (activity.days || []).find((d) => d.date === ymd(now));
  const input = { plan, buildDays: ws.cur.buildDays, buildTarget: build?.target || 0, todayBuilt: isBuildDay(today), today: now };
  const v = upcoming
    ? { status: 'ready', headline: 'PLAN SET', reasons: [`Next week's ${plan.steps.length} steps start tomorrow.`] }
    : verdict({ ...input, locks: shinyLocks(activity.newProjects, verdict({ ...input, locks: [] }).status) });

  const lines = [`JARVIS · ${v.headline} — ${v.reasons[0]}`];
  const open = (plan?.steps || []).filter((s) => !s.done);
  if (open.length) lines.push(`Open: ${open.slice(0, 3).map((s) => s.text).join(' | ')}${open.length > 3 ? ` (+${open.length - 3})` : ''}`);
  lines.push(`Week: ${ws.cur.buildDays}/${build?.target ?? '-'} build days · ${Math.round(ws.cur.minutes / 6) / 10} h · ${ws.cur.mainPct == null ? '-' : Math.round(ws.cur.mainPct * 100) + '%'} on main goals`);

  const here = hook.cwd ? attribute(hook.cwd, cfg.projects.map((p) => ({ id: p.id, abs: p.path }))) : null;
  const proj = cfg.projects.find((p) => p.id === here);
  if (proj && proj.focus === 'side' && proj.id !== 'setup' && open.length) {
    lines.push(`⚠ ${proj.name} is a SIDE project and you have ${open.length} open step${open.length === 1 ? '' : 's'} on main goals. Is this the best use of the hour?`);
  }

  const msg = lines.join('\n');
  process.stdout.write(JSON.stringify({
    systemMessage: msg,
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `The user's JARVIS status at session start (private, from their dashboard):\n${msg}` },
  }));
} catch {
  process.exit(0); // never block a session
}
