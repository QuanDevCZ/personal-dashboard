import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchCommands, isModel, buildContext, trimHistory, buildPrompt, parseClaude, chatTitle, groupChats, mdLite,
  SYSTEM_PROMPT, COMMANDS,
} from './assist-core.js';

test('matchCommands filters by command or label', () => {
  assert.equal(matchCommands('').length, COMMANDS.length);
  assert.deepEqual(matchCommands('we').map((c) => c.cmd), ['week', 'plan']); // label 'Draft next week' matches too
  assert.deepEqual(matchCommands('mo').map((c) => c.cmd), ['money']);
  assert.deepEqual(matchCommands('focus').map((c) => c.cmd), ['focus']);
  assert.equal(matchCommands('zzz').length, 0);
});

test('isModel accepts only the three aliases', () => {
  assert.ok(isModel('sonnet') && isModel('opus') && isModel('haiku'));
  assert.ok(!isModel('gpt') && !isModel(''));
});

test('system prompt keeps the hard rules and the friend-money rule', () => {
  assert.match(SYSTEM_PROMPT, /hard/);
  assert.match(SYSTEM_PROMPT, /restaurant/);
  assert.match(SYSTEM_PROMPT, /NOT the user's money/);
});

test('buildContext formats every section that has data', () => {
  const ctx = buildContext({
    today: 'Monday 30 November 2026',
    goals: { why: ['Build a business.'] },
    missions: [{ label: '3 testimonials', valueText: '0 / 3', status: 'Live', deadline: '2027-01-31' }],
    verdict: { headline: 'ON TRACK', reasons: ['0 of 4 steps done.'], warnings: ['Zero slack.'] },
    steps: [{ text: 'Ask Sauna Asia', done: false }, { text: 'Post', done: true }],
    week: { daysSoFar: 1, cur: { buildDays: 1, minutes: 90, commits: 3, mainPct: 0.75 }, prev: { buildDays: 6, minutes: 600, commits: 13 }, top: [{ name: 'JARVIS', minutes: 49, side: false }] },
    income: { total: 200, thisMonth: 200, count: 1, last: '200 CZK on 2026-11-28' },
    checkins: [{ week: '2026-11-23', win: 'shipped', wrong: 'phone', energy: 3 }],
    projects: [{ name: 'Portfolio', status: 'building', ship: '1/4', lastActivity: '2026-11-22' }],
  });
  for (const s of ['Today: Monday', 'Why', '3 testimonials: 0 / 3', 'ON TRACK', 'Warning: Zero slack.', '[ ] Ask Sauna Asia', '[x] Post',
    '1 build days, 1.5 h active, 3 commits, 75% on main goals', 'JARVIS 49 min', 'total 200', 'energy 3/5', 'Portfolio: building, 1/4']) {
    assert.ok(ctx.includes(s), `missing: ${s}`);
  }
  assert.equal(buildContext({ today: 'x' }).includes('INCOME'), false);
});

test('trimHistory keeps the newest messages within the budget', () => {
  const m = (t) => ({ role: 'user', text: t });
  const h = [m('a'.repeat(50)), m('b'.repeat(50)), m('c'.repeat(50))];
  assert.deepEqual(trimHistory(h, 120).map((x) => x.text[0]), ['b', 'c']);
  assert.deepEqual(trimHistory([m('x'.repeat(500))], 10).length, 1); // always keeps the last
  assert.deepEqual(trimHistory([], 10), []);
});

test('buildPrompt puts context, turns and the question in order', () => {
  const p = buildPrompt('CTX', [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'yo' }], 'next?');
  assert.ok(p.indexOf('CTX') < p.indexOf('User: hi') && p.indexOf('JARVIS: yo') < p.indexOf('User: next?'));
  assert.equal(buildPrompt('CTX', [], 'q').includes('CONVERSATION'), false);
});

test('parseClaude reads results and errors', () => {
  assert.deepEqual(parseClaude('{"type":"result","is_error":false,"result":" Hi "}'), { text: 'Hi' });
  assert.ok(parseClaude('{"is_error":true,"result":"Rate limited"}').error.includes('Rate limited'));
  assert.ok(parseClaude('{"subtype":"error_max_turns","result":""}').error);
  assert.ok(parseClaude('not json').error);
  assert.ok(parseClaude('{"result":""}').error);
});

test('chatTitle trims long first messages', () => {
  assert.equal(chatTitle('  hello   there '), 'hello there');
  assert.ok(chatTitle('x'.repeat(80)).endsWith('…'));
  assert.equal(chatTitle(''), 'New chat');
});

test('groupChats buckets by day, newest first', () => {
  const now = new Date(2026, 10, 30, 22);
  const at = (d, h = 12) => new Date(2026, 10, d, h).getTime();
  const g = groupChats([
    { id: 'old', updated: at(1) }, { id: 'today2', updated: at(30, 9) }, { id: 'today1', updated: at(30, 20) },
    { id: 'yday', updated: at(29) }, { id: 'week', updated: at(25) },
  ], now);
  assert.deepEqual(g.map(([n, l]) => [n, l.map((c) => c.id)]), [
    ['Today', ['today1', 'today2']], ['Yesterday', ['yday']], ['Last 7 days', ['week']], ['Older', ['old']],
  ]);
});

test('mdLite renders lists, bold and paragraphs, and escapes HTML', () => {
  assert.equal(mdLite('Hi **there**\n\n- one\n- `two`'), '<p>Hi <strong>there</strong></p><ul><li>one</li><li><code>two</code></li></ul>');
  assert.equal(mdLite('1. a\n2. b'), '<ol><li>a</li><li>b</li></ol>');
  assert.equal(mdLite('## Plan'), '<p class="md-h"><strong>Plan</strong></p>');
  assert.equal(mdLite('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(mdLite('line1\nline2'), '<p>line1<br>line2</p>');
});
