import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  profit, crossDate, windowSeries, periodDelta, shippedCount, missionProgress,
  nextMission, tminus, niceTicks, linePath, toPublic, upsertSnapshot, PUBLIC_FIELDS,
} from './stats.js';

const ledger = {
  lots: [
    { cost: 37, qty: 4, sales: [{ date: '2026-09-20', price: 48, qty: 4, fee: 0 }] },
    { cost: 65, qty: 2, sales: [{ date: '2026-09-18', price: 120, qty: 2, fee: 5 }] },
    { cost: 50, qty: 2, sales: [] },
  ],
  pulls: [{ date: '2026-09-20', profit: 30 }, { date: null, profit: 10 }],
};

test('profit matches ticket-tracker: qty × (price − cost) + pulling, fees ignored', () => {
  const p = profit(ledger);
  assert.equal(p.tickets, 4 * (48 - 37) + 2 * (120 - 65)); // 44 + 110
  assert.equal(p.pulls, 40);
  assert.equal(p.total, 194);
  assert.equal(p.firstDate, '2026-09-18');
  assert.deepEqual(p.series, [
    { date: '2026-09-18', value: 110, total: 110 },
    { date: '2026-09-20', value: 74, total: 184 }, // undated pull counts in total, not in series
  ]);
});

test('profit survives an empty or missing ledger', () => {
  assert.deepEqual(profit(null), { total: 0, tickets: 0, pulls: 0, firstDate: null, series: [] });
});

test('crossDate finds the first day the running total hits the target', () => {
  const { series } = profit(ledger);
  assert.equal(crossDate(series, 1), '2026-09-18');
  assert.equal(crossDate(series, 150), '2026-09-20');
  assert.equal(crossDate(series, 1e6), null);
});

test('windowSeries fills gaps with the running total', () => {
  const { series } = profit(ledger);
  const w = windowSeries(series, 4, new Date(2026, 8, 21));
  assert.deepEqual(w.map((d) => [d.date, d.total]), [
    ['2026-09-18', 110], ['2026-09-19', 110], ['2026-09-20', 184], ['2026-09-21', 184],
  ]);
  assert.equal(windowSeries(series, Infinity, new Date(2026, 8, 19)).length, 2);
  assert.equal(windowSeries(series, 2, new Date(2026, 8, 25))[0].total, 184); // carries total in
});

test('periodDelta compares the last N days to the N before', () => {
  const { series } = profit(ledger);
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
  const money = profit(ledger);
  const now = new Date(2026, 10, 27, 12).getTime();
  const done = missionProgress({ id: '01', source: 'ledger', target: 1, deadline: '2026-12-01' }, { money, now });
  assert.equal(done.status, 'done');
  assert.equal(done.doneOn, '2026-09-18');
  assert.equal(done.pct, 1);

  const live = missionProgress({ id: '02', source: 'ledger', target: 388, deadline: '2026-12-31' }, { money, now });
  assert.equal(live.status, 'live');
  assert.equal(live.pct, 0.5);
  assert.ok(live.msLeft > 0);

  const late = missionProgress({ id: '03', source: 'projects', target: 5, deadline: '2026-11-01' }, { shipped: 3, now });
  assert.equal(late.status, 'late');

  const pend = missionProgress({ id: '04', source: 'manual', value: null, target: 1, deadline: '2027-01-29' }, { now });
  assert.equal(pend.status, 'pending');
  assert.equal(pend.value, null);

  const noData = missionProgress({ id: '05', source: 'ledger', target: 1, deadline: '2026-12-31' }, { money: null, now });
  assert.equal(noData.status, 'pending'); // ledger offline → unknown, not failed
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
