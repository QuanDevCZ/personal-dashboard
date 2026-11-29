// Zero-dep local server for JARVIS / Mission Control.
//   /            → site/          (the same files GitHub Pages publishes)
//   /private/*   → data/jarvis/   (PRIVATE: activity, check-ins, logo — never published)
//   POST /private/checkin → appends one check-in to data/jarvis/checkins.json
// Bound to 127.0.0.1 only, because it can write files.   Usage: node serve.js [port]
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanCheckin, upsertCheckin, toggleStep } from './site/stats.js';

const here = dirname(fileURLToPath(import.meta.url));
const SITE = join(here, 'site');
const PRIV = join(here, 'data', 'jarvis');
const CHECKINS = join(PRIV, 'checkins.json');
const PLANS = join(PRIV, 'plans.json');
const port = +process.argv[2] || 4330;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
};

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

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);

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

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  if (path.startsWith('/private/')) {
    const file = inside(PRIV, path.slice('/private/'.length));
    if (!file || file.endsWith('config.json')) { res.writeHead(404).end(); return; }
    return sendFile(res, file);
  }
  const file = inside(SITE, path.endsWith('/') ? path + 'index.html' : path);
  if (!file) { res.writeHead(403).end(); return; }
  return sendFile(res, file);
}).listen(port, '127.0.0.1', () => console.log(`JARVIS → http://localhost:${port}`));
