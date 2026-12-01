// JARVIS assistant backend, used by serve.js. Runs `claude -p` (Claude Code headless) on the
// user's own Claude plan: zero extra cost, local only, NO tools and NO MCP — it can only talk.
// Chats are saved privately in data/jarvis/chats.json (gitignored).
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  missionProgress, shippedCount, incomeStats, weekSummary, verdict, planForWeek, mondayOf, isBuildDay, ymd,
  shinyLocks,
} from './site/stats.js';
import { SYSTEM_PROMPT, DEFAULT_MODEL, isModel, buildContext, buildPrompt, parseClaude, chatTitle } from './site/assist-core.js';

const TIMEOUT_MS = 120_000;
const CLAUDE = process.platform === 'win32' && existsSync(join(homedir(), '.local', 'bin', 'claude.exe'))
  ? join(homedir(), '.local', 'bin', 'claude.exe')
  : 'claude';

export function makeAssistant({ root, readBody, sendJSON }) {
  const PRIV = join(root, 'data', 'jarvis');
  const CHATS = join(PRIV, 'chats.json');
  const read = async (file, fallback) => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; } };
  let busy = false;

  /** Summarise the private dashboard data with the same tested functions the page uses. */
  async function context() {
    const [goals, pub, activity, plans, checkins, income] = await Promise.all([
      read(join(root, 'site', 'data', 'goals.json'), { missions: [], habits: [] }),
      read(join(root, 'site', 'data', 'public.json'), { projects: [] }),
      read(join(PRIV, 'activity.json'), { days: [], projects: [] }),
      read(join(PRIV, 'plans.json'), { weeks: [] }),
      read(join(PRIV, 'checkins.json'), []),
      read(join(PRIV, 'income.json'), { entries: [] }),
    ]);
    const now = new Date();
    const inc = incomeStats(income.entries, now);
    const shipped = shippedCount(pub.projects);
    const STATUS = { done: 'complete', live: 'in progress', late: 'OVERDUE', pending: 'not started / no data' };
    const missions = (goals.missions || []).map((m) => {
      const r = missionProgress(m, { income: inc, shipped, now: now.getTime() });
      const valueText = m.unit === 'flag'
        ? (r.value == null ? 'not decided yet' : r.value >= 1 ? 'achieved' : 'missed')
        : m.source === 'income' ? (r.status === 'done' ? `reached (${r.value} CZK earned so far)` : `${r.value ?? 0} / ${m.target} CZK`) : `${r.value ?? 0} / ${m.target} ${m.unit || ''}`.trim();
      return { label: m.label, valueText, status: STATUS[r.status], deadline: m.deadline };
    });
    const week = weekSummary(activity, now);
    const info = new Map((activity.projects || []).map((p) => [p.id, p]));
    const top = Object.entries(week.cur.per || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([id, minutes]) => ({ name: info.get(id)?.name || id, minutes, side: info.get(id)?.focus !== 'main' }));
    const plan = planForWeek(plans, mondayOf(now));
    const build = (goals.habits || []).find((h) => h.id === 'build');
    const today = (activity.days || []).find((d) => d.date === ymd(now));
    const input = { plan, buildDays: week.cur.buildDays, buildTarget: build?.target || 0, todayBuilt: isBuildDay(today), today: now };
    const v = verdict({ ...input, locks: shinyLocks(activity.newProjects, verdict({ ...input, locks: [] }).status) });
    const last = [...(income.entries || [])].sort((a, b) => b.date.localeCompare(a.date))[0];
    return buildContext({
      today: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      goals, missions, verdict: v, steps: plan?.steps || [],
      week: { ...week, top },
      income: { total: inc.total, thisMonth: inc.thisMonth, count: inc.count, last: last ? `${last.amount} CZK on ${last.date}` : null },
      checkins: [...checkins].slice(-2),
      projects: pub.projects,
    });
  }

  /** Run claude -p once. Resolves { text } or { error }. `signal` aborts (the user pressed stop). */
  function runClaude(prompt, model, signal) {
    return new Promise((resolve) => {
      const args = ['-p', '--output-format', 'json', '--no-session-persistence', '--model', model,
        '--tools', '', '--strict-mcp-config', '--system-prompt', SYSTEM_PROMPT];
      let child;
      try {
        child = spawn(CLAUDE, args, { cwd: PRIV, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) {
        resolve({ error: `Could not start Claude Code (${e.message}). Is it installed and logged in?` });
        return;
      }
      let out = '';
      let err = '';
      let done = false;
      const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
      const timer = setTimeout(() => { child.kill(); finish({ error: 'JARVIS took longer than 2 minutes. Try a shorter question or the Haiku model.' }); }, TIMEOUT_MS);
      signal.addEventListener('abort', () => { child.kill(); finish({ error: 'Stopped.', stopped: true }); });
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', (e) => finish({ error: `Could not start Claude Code (${e.message}). Is it installed and logged in?` }));
      child.on('close', () => {
        const r = parseClaude(out);
        if (r.error && !out.trim() && err.trim()) finish({ error: err.trim().split('\n').slice(-2).join(' ').slice(0, 300) });
        else finish(r);
      });
      child.stdin.end(prompt);
    });
  }

  /** POST /private/ask  { chatId?, message, model? } → { chat } */
  async function ask(req, res) {
    if (busy) return sendJSON(res, 429, { error: 'JARVIS is still answering the last question.' });
    let body;
    try { body = JSON.parse(await readBody(req, 8192)); } catch { return sendJSON(res, 400, { error: 'Bad request' }); }
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
    if (!message) return sendJSON(res, 400, { error: 'Type a question first.' });
    const model = isModel(body.model) ? body.model : DEFAULT_MODEL;

    busy = true;
    const ac = new AbortController();
    res.on('close', () => { if (!res.writableEnded) ac.abort(); }); // browser pressed stop / closed the tab
    try {
      const store = await read(CHATS, { chats: [] });
      let chat = store.chats.find((c) => c.id === body.chatId);
      const prompt = buildPrompt(await context(), chat?.messages || [], message);
      const r = await runClaude(prompt, model, ac.signal);
      if (r.stopped) return; // client is gone
      if (r.error) return sendJSON(res, 502, { error: r.error });
      const now = Date.now();
      if (!chat) {
        chat = { id: 'c' + now.toString(36), title: chatTitle(message), created: now, updated: now, messages: [] };
        store.chats.push(chat);
      }
      chat.messages.push({ role: 'user', text: message, at: now }, { role: 'assistant', text: r.text, at: Date.now(), model });
      chat.updated = Date.now();
      await writeFile(CHATS, JSON.stringify(store, null, 2) + '\n');
      sendJSON(res, 200, { chat });
    } finally {
      busy = false;
    }
  }

  /** POST /private/chat-delete { id } → { ok } */
  async function remove(req, res) {
    let body;
    try { body = JSON.parse(await readBody(req, 512)); } catch { return sendJSON(res, 400, { error: 'Bad request' }); }
    const store = await read(CHATS, { chats: [] });
    store.chats = store.chats.filter((c) => c.id !== body.id);
    await writeFile(CHATS, JSON.stringify(store, null, 2) + '\n');
    sendJSON(res, 200, { ok: true });
  }

  return { ask, remove, context };
}
