import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  incomeStats, cleanIncome, validateGoals, applyIncomeMilestones, crossDate, windowSeries, periodDelta, shippedCount, missionProgress,
  nextMission, tminus, niceTicks, linePath, toPublic, upsertSnapshot, PUBLIC_FIELDS,
  mondayOf, isBuildDay, weekSummary, heatLevel, heatmap, cleanCheckin, upsertCheckin,
  planForWeek, toggleStep, verdict, shinyLocks, perfectionFlags, nextMove, stepProject, projectPath,
} from './stats.js';

/* ---------------- Distraction detectors ---------------- */
test('shinyLocks: only while not on track', () => {
  const np = [{ name: 'cool-idea' }];
  assert.deepEqual(shinyLocks(np, 'on'), []);
  assert.deepEqual(shinyLocks(np, 'ready'), []);
  assert.deepEqual(shinyLocks(np, 'off'), np);
  assert.deepEqual(shinyLocks(np, 'none'), np);
  assert.deepEqual(shinyLocks(undefined, 'off'), []);
});

test('perfectionFlags: work without ship progress', () => {
  const today = new Date(2026, 11, 20, 12);
  const history = [
    { date: '2026-12-01', ships: { p: '1/4', s: '2/4', d: '4/4' } },
    { date: '2026-12-20', ships: { p: '1/4', s: '3/4', d: '4/4' } },
  ];
  const activity = { days: [
    { date: '2026-12-10', projects: { p: { minutes: 50, commits: 2 }, s: { minutes: 300, commits: 5 }, d: { minutes: 200, commits: 4 } } },
    { date: '2026-12-15', projects: { p: { minutes: 90, commits: 1 } } },
    { date: '2026-11-20', projects: { p: { minutes: 999, commits: 99 } } }, // outside the window
  ] };
  const f = perfectionFlags({ activity, history, names: { p: 'Portfolio' }, today });
  assert.deepEqual(f, [{ id: 'p', name: 'Portfolio', commits: 3, minutes: 140, ship: '1/4' }]);
});

test('perfectionFlags stays quiet without enough history', () => {
  const today = new Date(2026, 11, 20, 12);
  const activity = { days: [{ date: '2026-12-19', projects: { p: { minutes: 500, commits: 9 } } }] };
  assert.deepEqual(perfectionFlags({ activity, history: [{ date: '2026-12-19', ships: { p: '1/4' } }], today }), []);
  assert.deepEqual(perfectionFlags({ activity, history: [{ date: '2026-12-17', ships: { p: '1/4' } }, { date: '2026-12-20', ships: { p: '1/4' } }], today }), []);
});

/* ---------------- Plan + verdict ---------------- */
const mkPlan = (doneFlags) => ({
  weeks: [{ week: '2026-11-30', steps: doneFlags.map((d, i) => ({ id: 's' + i, text: 't' + i, goal: '02', done: d, doneAt: null })) }],
});
const day = (n) => new Date(2026, 10, 29 + n, 12); // n=1 → Mon 30 Nov … n=7 → Sun 6 Dec

test('planForWeek finds the week or null', () => {
  assert.equal(planForWeek(mkPlan([false]), '2026-11-30').steps.length, 1);
  assert.equal(planForWeek(mkPlan([false]), '2026-12-07'), null);
  assert.equal(planForWeek(null, '2026-11-30'), null);
});

test('toggleStep ticks with a date and unticks; unknown step → null', () => {
  const p = toggleStep(mkPlan([false, false]), '2026-11-30', 's1', true, day(2));
  assert.deepEqual(p.weeks[0].steps[1], { id: 's1', text: 't1', goal: '02', done: true, doneAt: '2026-12-01' });
  assert.equal(p.weeks[0].steps[0].done, false);
  const q = toggleStep(p, '2026-11-30', 's1', false);
  assert.equal(q.weeks[0].steps[1].doneAt, null);
  assert.equal(toggleStep(p, '2026-11-30', 'nope', true), null);
  assert.equal(toggleStep(p, '2027-01-04', 's1', true), null);
});

test('verdict: no plan', () => {
  const v = verdict({ plan: null, today: day(1) });
  assert.equal(v.status, 'none');
  assert.equal(v.headline, 'NO PLAN');
});

test('verdict: step pace — Thursday with 4 steps needs 2', () => {
  const thu = day(4);
  assert.equal(verdict({ plan: planForWeek(mkPlan([true, false, false, false]), '2026-11-30'), today: thu }).status, 'off');
  const v = verdict({ plan: planForWeek(mkPlan([true, true, false, false]), '2026-11-30'), today: thu });
  assert.equal(v.status, 'on');
  assert.equal(v.expected, 2);
  const off = verdict({ plan: planForWeek(mkPlan([false, false, false, false]), '2026-11-30'), today: thu });
  assert.match(off.reasons[0], /0 of 4 steps done and it's Thursday\. Behind by 2\./);
});

test('verdict: Monday with nothing done is still on track; Sunday needs everything', () => {
  assert.equal(verdict({ plan: planForWeek(mkPlan([false, false, false, false]), '2026-11-30'), today: day(1) }).status, 'on');
  assert.equal(verdict({ plan: planForWeek(mkPlan([true, true, true, false]), '2026-11-30'), today: day(7) }).status, 'off');
  const v = verdict({ plan: planForWeek(mkPlan([true, true]), '2026-11-30'), today: day(7) });
  assert.match(v.reasons[0], /Week cleared/);
});

test('verdict: build days — lost, zero slack, fine', () => {
  const plan = planForWeek(mkPlan([true, true, true, true]), '2026-11-30');
  // Saturday, 1 build day, today not built: 2 days left, need 3 → lost
  assert.equal(verdict({ plan, buildDays: 1, buildTarget: 4, todayBuilt: false, today: day(6) }).status, 'off');
  // Saturday, 2 build days: need 2, left 2 → warning only
  const w = verdict({ plan, buildDays: 2, buildTarget: 4, todayBuilt: false, today: day(6) });
  assert.equal(w.status, 'on');
  assert.match(w.warnings[0], /Zero slack/);
  // today already built counts: Saturday, 3 days incl. today, need 1, left 1 (Sunday)
  assert.equal(verdict({ plan, buildDays: 3, buildTarget: 4, todayBuilt: true, today: day(6) }).warnings.length, 1);
});

test('verdict: a locked shiny project forces off track', () => {
  const plan = planForWeek(mkPlan([true, true, true, true]), '2026-11-30');
  const v = verdict({ plan, locks: [{ name: 'cool-idea' }], today: day(2) });
  assert.equal(v.status, 'off');
  assert.match(v.reasons[0], /cool-idea/);
});

/* ---------------- JARVIS ---------------- */
const act = {
  projects: [{ id: 'm', name: 'Main', focus: 'main' }, { id: 's', name: 'Side', focus: 'side' }],
  days: [
    { date: '2026-11-17', projects: { s: { minutes: 60, commits: 0 } } }, // last week, Tue
    { date: '2026-11-22', projects: { m: { minutes: 10, commits: 1 } } }, // last week, Sun
    { date: '2026-11-24', projects: { m: { minutes: 90, commits: 2 }, s: { minutes: 30, commits: 0 } } }, // this week, Tue
    { date: '2026-11-25', projects: { s: { minutes: 10, commits: 0 } } }, // not a build day
  ],
};
const wed = new Date(2026, 10, 25, 20);

test('mondayOf treats Sunday as the end of the week', () => {
  assert.equal(mondayOf(new Date(2026, 10, 29)), '2026-11-23');
  assert.equal(mondayOf(new Date(2026, 10, 23)), '2026-11-23');
});

test('isBuildDay: 15 minutes or a commit', () => {
  assert.equal(isBuildDay(act.days[3]), false);
  assert.equal(isBuildDay(act.days[1]), true);
});

test('weekSummary splits main vs side and compares to last week', () => {
  const w = weekSummary(act, wed);
  assert.equal(w.week, '2026-11-23');
  assert.equal(w.daysSoFar, 3);
  assert.equal(w.cur.buildDays, 1);
  assert.equal(w.cur.minutes, 130);
  assert.equal(w.cur.main, 90);
  assert.ok(Math.abs(w.cur.mainPct - 90 / 130) < 1e-9);
  assert.equal(w.cur.top.name, 'Main');
  assert.equal(w.prev.minutes, 70);
  assert.equal(w.prev.buildDays, 2);
});

test('weekSummary on empty data', () => {
  const w = weekSummary({ projects: [], days: [] }, wed);
  assert.equal(w.cur.mainPct, null);
  assert.equal(w.cur.top, null);
});

test('heatLevel thresholds', () => {
  const d = (minutes, commits = 0) => ({ projects: { a: { minutes, commits } } });
  assert.deepEqual([d(0), d(0, 1), d(29), d(30), d(90), d(180)].map(heatLevel), [0, 1, 1, 2, 3, 4]);
});

test('heatmap is weeks x 7, Monday first, future days flagged', () => {
  const g = heatmap(act, 2, wed);
  assert.equal(g.length, 2);
  assert.equal(g[0][0].date, '2026-11-16');
  assert.equal(g[1][1].date, '2026-11-24');
  assert.equal(g[1][1].level, 3);
  assert.equal(g[1][3].future, true);
});

test('cleanCheckin validates and trims', () => {
  const sun = new Date(2026, 10, 29, 21);
  assert.deepEqual(cleanCheckin({ win: '  shipped ', wrong: '', energy: 4 }, sun),
    { week: '2026-11-23', date: '2026-11-29', win: 'shipped', wrong: '', energy: 4 });
  assert.equal(cleanCheckin({ win: '', wrong: '', energy: 3 }, sun), null);
  assert.equal(cleanCheckin({ win: 'x', energy: 6 }, sun), null);
  assert.equal(cleanCheckin({ win: 'x', energy: '3' }, sun).energy, 3);
  assert.equal(cleanCheckin({ win: 'x'.repeat(900), energy: 1 }, sun).win.length, 500);
});

test('upsertCheckin keeps one entry per week', () => {
  let l = upsertCheckin([], { week: '2026-11-23', win: 'a' });
  l = upsertCheckin(l, { week: '2026-11-16', win: 'b' });
  l = upsertCheckin(l, { week: '2026-11-23', win: 'c' });
  assert.deepEqual(l.map((c) => c.win), ['b', 'c']);
});

const entries = [
  { id: 'a', date: '2026-09-20', amount: 44, note: 'site' },
  { id: 'b', date: '2026-09-18', amount: 110, note: '' },
  { id: 'c', date: '2026-09-20', amount: 30 },
  { id: 'd', date: '2026-09-21', amount: 0 }, // ignored
];

test('incomeStats: total, running series, this month, count', () => {
  const s = incomeStats(entries, new Date(2026, 8, 25));
  assert.equal(s.total, 184);
  assert.equal(s.thisMonth, 184);
  assert.equal(s.count, 3);
  assert.equal(s.firstDate, '2026-09-18');
  assert.deepEqual(s.series, [
    { date: '2026-09-18', value: 110, total: 110 },
    { date: '2026-09-20', value: 74, total: 184 },
  ]);
  assert.equal(incomeStats(entries, new Date(2026, 9, 2)).thisMonth, 0); // October
});

test('incomeStats survives an empty or missing log', () => {
  assert.deepEqual(incomeStats(null), { total: 0, thisMonth: 0, count: 0, firstDate: null, series: [] });
});

test('cleanIncome validates date and amount, trims the note', () => {
  assert.deepEqual(cleanIncome({ date: '2026-11-28', amount: '200', note: '  first site  ' }), { date: '2026-11-28', amount: 200, note: 'first site' });
  assert.equal(cleanIncome({ date: '2026-11-28', amount: 0 }), null);
  assert.equal(cleanIncome({ date: '2026-11-28', amount: -5 }), null);
  assert.equal(cleanIncome({ date: '28.11.2026', amount: 5 }), null);
  assert.equal(cleanIncome({ date: '2026-13-45', amount: 5 }), null);
  assert.equal(cleanIncome({ date: '2026-11-28', amount: 1e9 }), null);
});

test('validateGoals cleans, renumbers and rejects bad input', () => {
  const ok = validateGoals({
    why: ['  Build it. ', '', 'b', 'c', 'd'],
    missions: [
      { id: '07', label: ' First money ', source: 'income', target: 1, deadline: '2026-12-01', doneOn: '2026-11-28' },
      { label: '3 testimonials', source: 'manual', target: 3, unit: 'testimonials', value: '1', deadline: '2027-01-31' },
      { label: 'Honours', source: 'manual', target: 1, unit: 'flag', value: null, deadline: '2027-01-29' },
    ],
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.why, ['Build it.', 'b', 'c']);
  assert.deepEqual(ok.missions.map((m) => m.id), ['01', '02', '03']);
  assert.equal(ok.missions[0].unit, 'CZK');
  assert.equal(ok.missions[0].doneOn, '2026-11-28');
  assert.equal(ok.missions[1].value, 1);
  assert.equal(ok.missions[2].value, null);
  assert.equal('value' in ok.missions[0], false);

  const bad = (m) => validateGoals({ missions: [{ label: 'x', source: 'manual', target: 1, deadline: '2027-01-01', ...m }] });
  assert.equal(bad({ label: '' }).ok, false);
  assert.equal(bad({ source: 'ledger' }).ok, false);
  assert.equal(bad({ target: 0 }).ok, false);
  assert.equal(bad({ deadline: 'soon' }).ok, false);
  assert.equal(bad({ value: 'lots' }).ok, false);
  assert.equal(validateGoals({ missions: Array(9).fill({ label: 'x', source: 'manual', target: 1, deadline: '2027-01-01' }) }).ok, false);
  assert.equal(validateGoals({}).ok, false);
});

test('applyIncomeMilestones records and clears doneOn for income goals only', () => {
  const income = incomeStats(entries);
  const out = applyIncomeMilestones([
    { id: '01', source: 'income', target: 100 },
    { id: '02', source: 'income', target: 1e6, doneOn: '2026-01-01' },
    { id: '03', source: 'manual', target: 1, doneOn: '2026-01-01' },
  ], income);
  assert.equal(out[0].doneOn, '2026-09-18');
  assert.equal('doneOn' in out[1], false);
  assert.equal(out[2].doneOn, '2026-01-01');
});

test('crossDate finds the first day the running total hits the target', () => {
  const { series } = incomeStats(entries);
  assert.equal(crossDate(series, 1), '2026-09-18');
  assert.equal(crossDate(series, 150), '2026-09-20');
  assert.equal(crossDate(series, 1e6), null);
});

test('windowSeries fills gaps with the running total', () => {
  const { series } = incomeStats(entries);
  const w = windowSeries(series, 4, new Date(2026, 8, 21));
  assert.deepEqual(w.map((d) => [d.date, d.total]), [
    ['2026-09-18', 110], ['2026-09-19', 110], ['2026-09-20', 184], ['2026-09-21', 184],
  ]);
  assert.equal(windowSeries(series, Infinity, new Date(2026, 8, 19)).length, 2);
  assert.equal(windowSeries(series, 2, new Date(2026, 8, 25))[0].total, 184); // carries total in
});

test('periodDelta compares the last N days to the N before', () => {
  const { series } = incomeStats(entries);
  const d = periodDelta(series, 2, new Date(2026, 8, 20)); // 19–20 vs 17–18
  assert.equal(d.cur, 74);
  assert.equal(d.prev, 110);
  assert.ok(Math.abs(d.pct - (74 - 110) / 110) < 1e-9);
});

test('shippedCount counts 4/4 and skips abandoned', () => {
  assert.equal(shippedCount([
    { ship: '4/4', status: 'finished' }, { ship: '3/4 + vynecháno', status: 'finished-upgradeable' },
    { ship: '4/4', status: 'abandoned' }, { ship: null, status: 'building' },
  ]), 1);
});

test('missionProgress: done, live, late, pending', () => {
  const income = incomeStats(entries);
  const now = new Date(2026, 10, 27, 12).getTime();
  const done = missionProgress({ id: '01', source: 'income', target: 1, deadline: '2026-12-01' }, { income, now });
  assert.equal(done.status, 'done');
  assert.equal(done.doneOn, '2026-09-18');
  assert.equal(done.pct, 1);

  const live = missionProgress({ id: '02', source: 'income', target: 368, deadline: '2026-12-31' }, { income, now });
  assert.equal(live.status, 'live');
  assert.equal(live.pct, 0.5);
  assert.ok(live.msLeft > 0);

  const late = missionProgress({ id: '03', source: 'projects', target: 5, deadline: '2026-11-01' }, { shipped: 3, now });
  assert.equal(late.status, 'late');

  const pend = missionProgress({ id: '04', source: 'manual', value: null, target: 1, deadline: '2027-01-29' }, { now });
  assert.equal(pend.status, 'pending');
  assert.equal(pend.value, null);

  // Public page: no income data → income goals use the recorded doneOn, amount stays hidden.
  const pubDone = missionProgress({ id: '05', source: 'income', target: 1, deadline: '2026-12-31', doneOn: '2026-11-28' }, { income: null, now });
  assert.equal(pubDone.status, 'done');
  assert.equal(pubDone.doneOn, '2026-11-28');
  const pubOpen = missionProgress({ id: '06', source: 'income', target: 5000, deadline: '2026-12-31' }, { income: null, now });
  assert.equal(pubOpen.status, 'pending');
  assert.equal(pubOpen.value, null);
});

test('nextMission picks the nearest unfinished deadline', () => {
  const ms = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const rs = [{ status: 'done', msLeft: 1 }, { status: 'live', msLeft: 900 }, { status: 'pending', msLeft: 100 }];
  assert.equal(nextMission(ms, rs).m.id, 'c');
  assert.equal(nextMission(ms, [{ status: 'done' }, { status: 'late' }, { status: 'done' }]), null);
});

test('tminus formats both sides of the deadline', () => {
  assert.equal(tminus(((4 * 24 + 11) * 3600 + 32 * 60 + 7) * 1000 + 400), 'T-04d 11:32:07');
  assert.equal(tminus(-(2 * 86400 + 3600) * 1000), 'T+02d 01:00:00');
  assert.equal(tminus(0), 'T-00d 00:00:00');
});

test('niceTicks covers the max with round steps', () => {
  assert.deepEqual(niceTicks(3643, 4), [0, 1000, 2000, 3000, 4000]);
  assert.deepEqual(niceTicks(0), [0, 1]);
  const t = niceTicks(87, 4);
  assert.ok(t[t.length - 1] >= 87);
});

test('linePath is monotone-safe and handles tiny inputs', () => {
  assert.equal(linePath([]), '');
  assert.equal(linePath([[0, 5]]), 'M0,5');
  const d = linePath([[0, 10], [10, 10], [20, 0]]);
  assert.match(d, /^M0,10C/);
  // flat segment stays flat: control points of the first segment keep y = 10
  assert.match(d, /^M0,10C3\.33,10 6\.67,10 10,10/);
});

test('toPublic keeps only whitelisted fields and drops abandoned projects', () => {
  const pub = toPublic({ projects: [
    { id: 'x', name: 'X', kind: 'project', status: 'finished', ship: '4/4', lastActivity: '2026-11-01',
      scores: { ownership: 1 }, verdict: 'bad', why: 'secret', nextStep: 'n', path: 'C:/' },
    { id: 'y', name: 'Y', status: 'abandoned' },
  ] });
  assert.equal(pub.length, 1);
  assert.deepEqual(Object.keys(pub[0]), PUBLIC_FIELDS);
  assert.ok(!JSON.stringify(pub).includes('secret'));
});

test('upsertSnapshot keeps one entry per day', () => {
  let h = upsertSnapshot([], { date: '2026-11-27', shipped: 3 });
  h = upsertSnapshot(h, { date: '2026-11-26', shipped: 2 });
  h = upsertSnapshot(h, { date: '2026-11-27', shipped: 4 });
  assert.deepEqual(h, [{ date: '2026-11-26', shipped: 2 }, { date: '2026-11-27', shipped: 4 }]);
});

/* ---------------- Next move ---------------- */
const PROJ = [{ id: 'sauna-asia', name: 'Sauna Asia' }, { id: 'portfolio', name: 'Portfolio' }, { id: 'sa', name: 'Sa' }];
const plan = (steps) => ({ week: '2026-11-30', steps: steps.map(([text, done], i) => ({ id: 'w' + i, text, goal: '03', done: !!done })) });

test('stepProject: longest name wins, case-insensitive, ignores names under 3 chars', () => {
  assert.deepEqual(stepProject('Sauna asia → 4/4: run /ship', PROJ), { id: 'sauna-asia', name: 'Sauna Asia' });
  assert.deepEqual(stepProject('Portfolio: fill the links', PROJ), { id: 'portfolio', name: 'Portfolio' });
  assert.equal(stepProject('Read a book', PROJ), null);
  assert.equal(stepProject('Sa', PROJ), null);
});

test('nextMove: null without a plan, allDone when everything is ticked', () => {
  assert.equal(nextMove(null, PROJ), null);
  assert.equal(nextMove({ steps: [] }, PROJ), null);
  assert.deepEqual(nextMove(plan([['a', true], ['b', true]]), PROJ), { allDone: true, total: 2 });
});

test('nextMove: first open step in plan order, skip rotates and wraps', () => {
  const p = plan([['Ask Sauna Asia for a testimonial', true], ['Sauna Asia → 4/4: run /ship', false], ['Portfolio: fill the links', false]]);
  const m = nextMove(p, PROJ);
  assert.equal(m.step.id, 'w1');
  assert.equal(m.kind, 'build');
  assert.deepEqual(m.project, { id: 'sauna-asia', name: 'Sauna Asia' });
  assert.equal(m.open, 2);
  assert.equal(m.total, 3);
  assert.match(m.prompt, /plan\.txt/);
  assert.equal(nextMove(p, PROJ, 1).step.id, 'w2');
  assert.equal(nextMove(p, PROJ, 2).step.id, 'w1');
  assert.equal(nextMove(p, PROJ, -1).step.id, 'w2');
});

test('nextMove: message steps get a drafting prompt instead of a build prompt', () => {
  const m = nextMove(plan([['Ask Sauna Asia for a testimonial', false]]), PROJ);
  assert.equal(m.kind, 'message');
  assert.match(m.prompt, /ready to send/);
  assert.equal(nextMove(plan([['Post 1× on X', false]]), PROJ).kind, 'message');
  assert.equal(nextMove(plan([['Postgres migration for Portfolio', false]]), PROJ).kind, 'build');
});

test('projectPath: known id only, rejects shell-breaking paths', () => {
  const cfg = { projects: [{ id: 'a', path: 'C:\\Users\\Dell\\Projects\\a b' }, { id: 'bad', path: 'C:\\x" & calc' }, { id: 'pct', path: 'C:\\%PATH%' }] };
  assert.equal(projectPath(cfg, 'a'), 'C:\\Users\\Dell\\Projects\\a b');
  assert.equal(projectPath(cfg, 'bad'), null);
  assert.equal(projectPath(cfg, 'pct'), null);
  assert.equal(projectPath(cfg, 'nope'), null);
  assert.equal(projectPath(null, 'a'), null);
});
