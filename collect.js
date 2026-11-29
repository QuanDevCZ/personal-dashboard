// Collects PRIVATE build activity for JARVIS: git commits + Claude Code session time,
// per project per day, for the last N weeks.   Run: node collect.js
// Reads  data/jarvis/config.json  and  ~/.claude/projects/**/*.jsonl
// Writes data/jarvis/activity.json   (gitignored — never published)
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, createReadStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { attribute, minutesByDay, commitsByDay, mergeDays, mergeHistory, dayOf } from './collect-lib.js';

const root = dirname(fileURLToPath(import.meta.url));
const DIR = join(root, 'data', 'jarvis');
const cfg = JSON.parse(readFileSync(join(DIR, 'config.json'), 'utf8'));
const weeks = cfg.weeks || 8;
const projects = cfg.projects.map((p) => ({ ...p, abs: p.path }));

// Start on a Monday so the heatmap columns are whole weeks.
const now = new Date();
const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - (weeks - 1) * 7);
const sinceMs = monday.getTime();
const since = dayOf(sinceMs);
const until = dayOf(now.getTime());

/* ---------- git commits ---------- */
const commits = [];
for (const p of projects) {
  if (p.id === 'setup' || !existsSync(join(p.abs, '.git'))) continue;
  try {
    const out = execFileSync('git', ['-C', p.abs, 'log', '--all', '--no-merges', `--since=${since}`, '--format=%at'], { encoding: 'utf8' });
    for (const line of out.split('\n')) if (line.trim()) commits.push({ id: p.id, t: +line * 1000 });
  } catch (e) {
    console.warn(`git failed for ${p.id}: ${e.message.split('\n')[0]}`);
  }
}

/* ---------- Claude Code session logs ---------- */
const events = [];
const logRoot = join(homedir(), '.claude', 'projects');
let files = 0;
let unmatched = 0;
const jsonl = [];
if (existsSync(logRoot)) {
  for (const d of readdirSync(logRoot)) {
    const dir = join(logRoot, d);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue;
      const full = join(dir, f);
      if (statSync(full).mtimeMs >= sinceMs) jsonl.push(full); // untouched since the window → skip
    }
  }
}
for (const file of jsonl) {
  files++;
  const rl = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    // Cheap pre-filter: only parse lines that carry both fields.
    if (!line.includes('"timestamp"') || !line.includes('"cwd"')) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    const t = Date.parse(rec.timestamp);
    if (!(t >= sinceMs) || !rec.cwd) continue;
    // Only count turns that are real work: user prompts and assistant replies.
    if (rec.type !== 'user' && rec.type !== 'assistant') continue;
    const id = attribute(rec.cwd, projects);
    if (id) events.push({ id, t });
    else unmatched++;
  }
}

/* ---------- new project folders (shiny-project lock) ---------- */
// The first run records every existing folder as the baseline; anything that appears later and
// isn't in config.json is a NEW project. Adding it to config.json acknowledges it.
const WATCH_ROOTS = [join(homedir(), 'Desktop', 'Projects'), join(homedir(), 'Desktop', 'Study & Goals')];
const WATCH = join(DIR, 'watch.json');
const tracked = new Set(projects.map((p) => p.abs.toLowerCase().replace(/[\\/]+$/, '')));
const folders = [];
for (const r of WATCH_ROOTS) {
  if (!existsSync(r)) continue;
  for (const name of readdirSync(r)) {
    const full = join(r, name);
    try { if (statSync(full).isDirectory() && !name.startsWith('.')) folders.push({ name, path: full, created: dayOf(statSync(full).birthtimeMs) }); } catch { /* unreadable */ }
  }
}
let watch = existsSync(WATCH) ? JSON.parse(readFileSync(WATCH, 'utf8')) : null;
if (!watch) {
  watch = { baselineAt: until, baseline: folders.map((f) => f.path) };
  writeFileSync(WATCH, JSON.stringify(watch, null, 2) + '\n');
}
const baseline = new Set(watch.baseline.map((p) => p.toLowerCase()));
const newProjects = folders.filter((f) => !baseline.has(f.path.toLowerCase()) && !tracked.has(f.path.toLowerCase()));

/* ---------- write ---------- */
const OUT = join(DIR, 'activity.json');
const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).days : [];
const days = mergeHistory(prev, mergeDays(minutesByDay(events), commitsByDay(commits), since, until));
const out = {
  generated: new Date().toISOString(),
  since,
  until,
  projects: cfg.projects.map(({ id, name, focus }) => ({ id, name, focus })),
  newProjects,
  days,
};
writeFileSync(join(DIR, 'activity.json'), JSON.stringify(out) + '\n');

const totMin = days.reduce((a, d) => a + Object.values(d.projects).reduce((b, p) => b + p.minutes, 0), 0);
console.log(`activity.json: ${since} → ${until} · ${commits.length} commits · ${files} session logs · ${Math.round(totMin / 60)} h active` +
  (unmatched ? ` · ${unmatched} events outside known projects` : '') +
  (newProjects.length ? ` · NEW projects: ${newProjects.map((p) => p.name).join(', ')}` : ''));
