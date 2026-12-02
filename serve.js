// Zero-dep local server for JARVIS / Mission Control.
//   /            → site/          (the same files GitHub Pages publishes)
//   /private/*   → data/jarvis/   (PRIVATE: activity, check-ins, logo — never published)
//   POST /private/checkin → appends one check-in to data/jarvis/checkins.json
//   POST /private/step    → ticks a weekly plan step
//   POST /private/income  → { action: 'add', entry } | { action: 'delete', id }  (data/jarvis/income.json)
//   POST /private/goals   → { why, missions }  → site/data/goals.json (public on the next push)
//   POST /private/open    → { project } → opens that project's folder (from config.json) in VS Code
//   GET /manifest.webmanifest → the JARVIS app manifest (local only; index.html gets the link here)
// Bound to 127.0.0.1 only, because it can write files.
// Usage: node serve.js [port] [--open]   (--open: open JARVIS in its own app window once ready)
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { extname, join, normalize, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cleanCheckin, upsertCheckin, toggleStep, cleanIncome, incomeStats, validateGoals, applyIncomeMilestones, projectPath,
} from './site/stats.js';
import { makeAssistant } from './assist-server.js';

const here = dirname(fileURLToPath(import.meta.url));
const SITE = join(here, 'site');
const PRIV = join(here, 'data', 'jarvis');
const CHECKINS = join(PRIV, 'checkins.json');
const PLANS = join(PRIV, 'plans.json');
const INCOME = join(PRIV, 'income.json');
const GOALS = join(SITE, 'data', 'goals.json');
const CONFIG = join(PRIV, 'config.json');

const sendJSON = (res, code, data) => res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
const assistant = makeAssistant({ root: here, readBody: (req, limit) => readBody(req, limit), sendJSON });

const readJSON = async (file, fallback) => (existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : fallback);
const writeJSON = (file, data) => writeFile(file, JSON.stringify(data, null, 2) + '\n');

/** Keep income goals' public doneOn in sync with the private income log. */
async function syncIncomeMilestones(goals) {
  const income = await readJSON(INCOME, { entries: [] });
  return { ...goals, missions: applyIncomeMilestones(goals.missions, incomeStats(income.entries)) };
}
const port = +process.argv[2] || 4330;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

// Makes the local dashboard an installable app (own window, name and icon). Served only here,
// so the public GitHub page stays a plain website.
const MANIFEST = JSON.stringify({
  name: 'JARVIS', short_name: 'JARVIS', description: 'Private dashboard and coach',
  start_url: '/', scope: '/', display: 'standalone',
  background_color: '#0c0c0e', theme_color: '#0c0c0e',
  icons: [
    { src: '/icons/jarvis-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icons/jarvis-512.png', sizes: '512x512', type: 'image/png' },
  ],
});
const APP_HEAD = '<link rel="manifest" href="/manifest.webmanifest">\n<link rel="apple-touch-icon" href="/icons/jarvis-192.png">\n';

/** Open JARVIS as a standalone Chrome window (no tabs, no address bar). Fixed command, no user input. */
function openAppWindow() {
  const child = spawn(`start "" chrome --app=http://localhost:${port}/`, { shell: true, detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => console.log(`Open http://localhost:${port} in Chrome yourself.`));
  child.unref();
}

const inside = (base, rel) => {
  const file = normalize(join(base, rel));
  return file === base || file.startsWith(base + sep) ? file : null;
};

async function sendFile(res, file) {
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}

async function readBody(req, limit = 8192) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);

  // Every POST writes data, starts Claude or opens VS Code, so only this page may send one.
  // Browsers always attach Origin to a POST and other sites can't fake a localhost one, so a page
  // you happen to visit can't quietly call these endpoints while start.cmd is running.
  if (req.method === 'POST') {
    const origin = req.headers.origin || '';
    if (origin !== `http://localhost:${port}` && origin !== `http://127.0.0.1:${port}`) { res.writeHead(403).end('Forbidden'); return; }
  }

  if (path === '/private/checkin') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    try {
      const entry = cleanCheckin(JSON.parse(await readBody(req)), new Date());
      if (!entry) { res.writeHead(400).end('Invalid check-in'); return; }
      const list = existsSync(CHECKINS) ? JSON.parse(await readFile(CHECKINS, 'utf8')) : [];
      const next = upsertCheckin(list, entry);
      await writeFile(CHECKINS, JSON.stringify(next, null, 2) + '\n');
      res.writeHead(200, { 'Content-Type': TYPES['.json'] }).end(JSON.stringify(entry));
    } catch (e) {
      res.writeHead(400).end('Bad request');
    }
    return;
  }

  if (path === '/private/step') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    try {
      const { week, id, done } = JSON.parse(await readBody(req, 1024));
      if (typeof week !== 'string' || typeof id !== 'string') { res.writeHead(400).end('Invalid step'); return; }
      const plans = JSON.parse(await readFile(PLANS, 'utf8'));
      const next = toggleStep(plans, week, id, !!done, new Date());
      if (!next) { res.writeHead(404).end('No such step'); return; }
      await writeFile(PLANS, JSON.stringify(next, null, 2) + '\n');
      res.writeHead(200, { 'Content-Type': TYPES['.json'] }).end(JSON.stringify(next.weeks.find((w) => w.week === week)));
    } catch (e) {
      res.writeHead(400).end('Bad request');
    }
    return;
  }

  if (path === '/private/ask' || path === '/private/chat-delete') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    try {
      await (path === '/private/ask' ? assistant.ask(req, res) : assistant.remove(req, res));
    } catch (e) {
      if (!res.headersSent) sendJSON(res, 500, { error: 'Server error: ' + e.message });
    }
    return;
  }

  if (path === '/private/income') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    try {
      const body = JSON.parse(await readBody(req, 2048));
      const log = await readJSON(INCOME, { currency: 'CZK', entries: [] });
      if (body.action === 'add') {
        const entry = cleanIncome(body.entry);
        if (!entry) { res.writeHead(400).end('Invalid entry: needs a date and an amount above 0.'); return; }
        log.entries.push({ id: 'i' + Date.now().toString(36), ...entry });
        log.entries.sort((a, b) => a.date.localeCompare(b.date));
      } else if (body.action === 'delete' && typeof body.id === 'string') {
        log.entries = log.entries.filter((e) => e.id !== body.id);
      } else { res.writeHead(400).end('Unknown action'); return; }
      await writeJSON(INCOME, log);
      await writeJSON(GOALS, await syncIncomeMilestones(await readJSON(GOALS, {})));
      res.writeHead(200, { 'Content-Type': TYPES['.json'] }).end(JSON.stringify(log));
    } catch (e) {
      res.writeHead(400).end('Bad request');
    }
    return;
  }

  if (path === '/private/goals') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    try {
      const v = validateGoals(JSON.parse(await readBody(req, 16384)));
      if (!v.ok) { res.writeHead(400).end(v.error); return; }
      const current = await readJSON(GOALS, {});
      const next = await syncIncomeMilestones({ ...current, why: v.why.length ? v.why : current.why, missions: v.missions });
      await writeJSON(GOALS, next);
      res.writeHead(200, { 'Content-Type': TYPES['.json'] }).end(JSON.stringify(next));
    } catch (e) {
      res.writeHead(400).end('Bad request');
    }
    return;
  }

  if (path === '/private/open') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    try {
      const { project } = JSON.parse(await readBody(req, 512));
      const dir = projectPath(await readJSON(CONFIG, {}), project);
      if (!dir || !existsSync(dir)) { res.writeHead(404).end('Unknown project'); return; }
      // `code` is a .cmd on Windows, which Node only runs through a shell; the path is quoted
      // and projectPath() already rejected anything that could break out of the quotes.
      const child = spawn(`code "${dir}"`, { shell: true, detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => {});
      child.unref();
      sendJSON(res, 200, { ok: true });
    } catch (e) {
      res.writeHead(400).end('Bad request');
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  if (path.startsWith('/private/')) {
    const file = inside(PRIV, path.slice('/private/'.length));
    if (!file || file.endsWith('config.json')) { res.writeHead(404).end(); return; }
    return sendFile(res, file);
  }
  if (path === '/manifest.webmanifest') {
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' }).end(MANIFEST);
    return;
  }
  const file = inside(SITE, path.endsWith('/') ? path + 'index.html' : path);
  if (!file) { res.writeHead(403).end(); return; }
  if (file.endsWith('index.html')) {
    try {
      const html = (await readFile(file, 'utf8')).replace('</head>', APP_HEAD + '</head>');
      res.writeHead(200, { 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' }).end(html);
    } catch { res.writeHead(404).end('Not found'); }
    return;
  }
  return sendFile(res, file);
});

server.on('error', (e) => {
  // start.cmd clicked while JARVIS is already running: just bring up another window.
  if (e.code === 'EADDRINUSE') {
    console.log(`JARVIS is already running on port ${port}.`);
    if (process.argv.includes('--open')) openAppWindow();
    process.exit(0);
  }
  throw e;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`JARVIS → http://localhost:${port}   (keep this window open; close it to stop JARVIS)`);
  if (process.argv.includes('--open')) openAppWindow();
});
