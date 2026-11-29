// Writes the PUBLIC data for Mission Control from the private registry.
// Run after every /track:   node export.js
// data/projects.json (private, gitignored) → site/data/public.json + one snapshot/day in site/data/history.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { toPublic, shippedCount, upsertSnapshot, ymd } from './site/stats.js';

const root = dirname(fileURLToPath(import.meta.url));
const REG = join(root, 'data', 'projects.json');
const PUB = join(root, 'site', 'data', 'public.json');
const HIST = join(root, 'site', 'data', 'history.json');

const reg = JSON.parse(readFileSync(REG, 'utf8'));
const projects = toPublic(reg);
const today = ymd(new Date());

writeFileSync(PUB, JSON.stringify({ updated: today, projects }, null, 2) + '\n');

const history = existsSync(HIST) ? JSON.parse(readFileSync(HIST, 'utf8')) : [];
const snap = {
  date: today,
  shipped: shippedCount(projects),
  active: projects.filter((p) => p.status === 'building').length,
  total: projects.length,
  ships: Object.fromEntries(projects.map((p) => [p.id, p.ship])), // for the perfection detector
};
writeFileSync(HIST, JSON.stringify(upsertSnapshot(history, snap), null, 2) + '\n');

console.log(`public.json: ${projects.length} projects · shipped ${snap.shipped} · history ${today}`);
