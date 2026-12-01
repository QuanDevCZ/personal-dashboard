// Pure logic for the JARVIS assistant (no DOM, no fs) — tested in assist-core.test.js.
// Used by serve.js (prompt building, reply parsing) and assist.js (history, rendering).

export const MODELS = [
  { id: 'sonnet', label: 'Sonnet', hint: 'Balanced · default' },
  { id: 'opus', label: 'Opus', hint: 'Smartest · slower' },
  { id: 'haiku', label: 'Haiku', hint: 'Fastest' },
];
export const DEFAULT_MODEL = 'sonnet';
export const isModel = (m) => MODELS.some((x) => x.id === m);

/** Slash commands for the prompt box (Kokonut's "/" menu, made JARVIS-specific). */
export const COMMANDS = [
  { cmd: 'week', label: 'Summarize my week', prompt: 'Summarize my week: what I did, what went wrong, and what to fix next.' },
  { cmd: 'plan', label: 'Draft next week', prompt: "Draft next week's steps for my goals: 1-3 per goal, 4-7 in total, realistic for my time. Don't save anything, just show me." },
  { cmd: 'focus', label: 'Where is my focus going?', prompt: 'Where am I losing focus? Look at time on side projects and any distraction warnings.' },
  { cmd: 'money', label: 'Income check', prompt: 'How is my income from building going, and what is the fastest next step to earn more?' },
  { cmd: 'goals', label: 'Goal check', prompt: 'Am I on track for each goal? Be honest about which ones I will miss at this pace.' },
];

/** Commands matching what's typed after "/" (empty query = all). */
export function matchCommands(query) {
  const q = query.toLowerCase();
  return COMMANDS.filter((c) => c.cmd.startsWith(q) || c.label.toLowerCase().includes(q));
}

/** The JARVIS persona. Mirrors the rules of the /jarvis skill. */
export const SYSTEM_PROMPT = `You are JARVIS, the user's personal coach inside their private dashboard.
Voice: hard (the user chose this). Direct, short, numbers first. No praise padding, no emoji.
Name misses plainly, attack the behaviour, never the person, and always end with the next concrete move.
Real constraints are facts, not excuses: school, the family restaurant every day until 20:30, and training 7x/week.
A plan that ignores them is a bad plan. The user has about an hour a day.
Watch for their known distractions: new shiny projects, perfection (polishing instead of shipping), social media.
Answer only from the CONTEXT below plus the conversation. Never invent numbers; if something is unknown, say so.
The ticket-tracker app was built for a friend: its sales are NOT the user's money. Only the income log counts.
You cannot change any data. If asked to save or edit something, tell the user where to do it on the dashboard.
Keep answers under ~180 words unless asked for detail. Plain text with short paragraphs or "- " bullets; **bold** sparingly.`;

const hrs = (min) => (min >= 60 ? `${(min / 60).toFixed(1)} h` : `${Math.round(min)} min`);

/**
 * Plain-text context for the model. Everything is pre-computed by the caller (serve.js) with the
 * tested stats.js functions, so this stays a pure formatter.
 * d = { today, goals, missions: [{label,valueText,status,deadline}], week, verdict, steps, income,
 *       checkins, projects }
 */
export function buildContext(d) {
  const L = [];
  L.push(`Today: ${d.today}.`);
  if (d.goals?.why?.length) L.push(`Why (user's own words): ${d.goals.why.join(' ')}`);
  L.push('', 'GOALS:');
  for (const m of d.missions || []) L.push(`- ${m.label}: ${m.valueText} · ${m.status} · deadline ${m.deadline}`);
  if (d.verdict) {
    L.push('', `THIS WEEK: ${d.verdict.headline} — ${d.verdict.reasons.join(' ')}`);
    for (const w of d.verdict.warnings || []) L.push(`Warning: ${w}`);
  }
  if (d.steps?.length) {
    L.push('Weekly steps:');
    for (const s of d.steps) L.push(`- [${s.done ? 'x' : ' '}] ${s.text}`);
  }
  if (d.week) {
    const c = d.week.cur;
    const p = d.week.prev;
    L.push('', `ACTIVITY this week (day ${d.week.daysSoFar} of 7): ${c.buildDays} build days, ${hrs(c.minutes)} active, ${c.commits} commits, ` +
      `${c.mainPct == null ? 'no focus data' : Math.round(c.mainPct * 100) + '% on main goals'}.`);
    if (d.week.top?.length) L.push(`Time per project: ${d.week.top.map((t) => `${t.name} ${hrs(t.minutes)}${t.side ? ' (side)' : ''}`).join(', ')}.`);
    L.push(`Last week: ${p.buildDays} build days, ${hrs(p.minutes)} active, ${p.commits} commits.`);
  }
  if (d.income) {
    L.push('', `INCOME from building (CZK): total ${d.income.total}, this month ${d.income.thisMonth}, ${d.income.count} payment(s)` +
      (d.income.last ? `, last: ${d.income.last}.` : '.'));
  }
  if (d.checkins?.length) {
    L.push('', 'RECENT CHECK-INS:');
    for (const c of d.checkins) L.push(`- Week of ${c.week}: win "${c.win || '-'}", went wrong "${c.wrong || '-'}", energy ${c.energy}/5`);
  }
  if (d.projects?.length) {
    L.push('', 'PROJECTS (ship status = repo, live URL, README, post):');
    for (const p of d.projects) L.push(`- ${p.name}: ${p.status}, ${p.ship || 'not shipping'}, last activity ${p.lastActivity || '?'}`);
  }
  return L.join('\n');
}

/** Keep the most recent messages that fit in maxChars (always keeps the last one). */
export function trimHistory(messages, maxChars = 8000) {
  const out = [];
  let used = 0;
  for (let i = (messages || []).length - 1; i >= 0; i--) {
    const len = messages[i].text.length;
    if (out.length && used + len > maxChars) break;
    out.unshift(messages[i]);
    used += len;
  }
  return out;
}

/** The text sent on stdin: context, earlier turns, then the new question. */
export function buildPrompt(context, history, question) {
  const turns = trimHistory(history).map((m) => `${m.role === 'user' ? 'User' : 'JARVIS'}: ${m.text}`).join('\n\n');
  return `CONTEXT (private dashboard data):\n${context}\n\n${turns ? `CONVERSATION SO FAR:\n${turns}\n\n` : ''}User: ${question}`;
}

/** Parse `claude -p --output-format json` stdout → { text } or { error }. */
export function parseClaude(stdout) {
  let j;
  try { j = JSON.parse(String(stdout).trim()); } catch { return { error: 'JARVIS returned something unreadable. Try again.' }; }
  if (j.is_error || j.subtype?.startsWith?.('error')) return { error: typeof j.result === 'string' && j.result ? j.result : 'Claude reported an error.' };
  const text = typeof j.result === 'string' ? j.result.trim() : '';
  return text ? { text } : { error: 'JARVIS gave an empty answer. Try again.' };
}

/** A short chat title from the first message. */
export function chatTitle(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > 42 ? t.slice(0, 40).trimEnd() + '…' : t || 'New chat';
}

/** Group chats (newest first) into Today / Yesterday / Last 7 days / Older by `updated`. */
export function groupChats(chats, today = new Date()) {
  const day = (ms) => new Date(new Date(ms).getFullYear(), new Date(ms).getMonth(), new Date(ms).getDate()).getTime();
  const t0 = day(today.getTime());
  const groups = [['Today', []], ['Yesterday', []], ['Last 7 days', []], ['Older', []]];
  for (const c of [...(chats || [])].sort((a, b) => b.updated - a.updated)) {
    const diff = Math.round((t0 - day(c.updated)) / 864e5);
    groups[diff <= 0 ? 0 : diff === 1 ? 1 : diff <= 7 ? 2 : 3][1].push(c);
  }
  return groups.filter(([, list]) => list.length);
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = (s) => escHtml(s)
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/`([^`]+)`/g, '<code>$1</code>');

/**
 * Minimal, safe markdown → HTML for replies: paragraphs, "- "/"* " lists, "1." lists, "#" headings
 * (as bold lines), **bold**, `code`. Everything is escaped first; no links, no raw HTML.
 */
export function mdLite(md) {
  const lines = String(md || '').replace(/\r/g, '').split('\n');
  const out = [];
  let list = null; // 'ul' | 'ol'
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const ul = /^\s*[-*]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const h = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      const kind = ul ? 'ul' : 'ol';
      if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
    } else if (h) {
      flushPara(); closeList();
      out.push(`<p class="md-h"><strong>${inline(h[1])}</strong></p>`);
    } else if (!line.trim()) {
      flushPara(); closeList();
    } else {
      closeList();
      para.push(line.trim());
    }
  }
  flushPara(); closeList();
  return out.join('');
}
