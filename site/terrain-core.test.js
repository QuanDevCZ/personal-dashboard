import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelsFor, buildCells, rubber, project, visibleFaces, insidePoly, terrainSeries, parseDay } from './terrain-core.js';

test('levelsFor: 0 stays 0, the rest split by quartiles of non-zero days', () => {
  assert.deepEqual(levelsFor([0, 0]), [0, 0]);
  assert.deepEqual(levelsFor([0, 1, 2, 3, 4]), [0, 1, 2, 3, 4]);
  // One huge day doesn't flatten the others to level 1.
  const l = levelsFor([10, 20, 30, 1000]);
  assert.deepEqual(l, [1, 2, 3, 4]);
  assert.deepEqual(levelsFor([5, 5, 5]), [4, 4, 4]);
});

test('buildCells: Monday is row 0, weeks are columns, busiest day is tallest', () => {
  // 2026-11-30 is a Monday; 3 days ending Wed 2 Dec.
  const c = buildCells([0, 4, 2], '2026-12-02');
  assert.deepEqual(c.map((x) => [x.col, x.row]), [[0, 0], [0, 1], [0, 2]]);
  assert.equal(c[0].date.toISOString().slice(0, 10), '2026-11-30');
  assert.ok(c[1].height > c[2].height && c[2].height > c[0].height);
  // Starting on a Sunday puts it in row 6, and Monday wraps to the next column.
  const s = buildCells([1, 1], '2026-11-30');
  assert.deepEqual(s.map((x) => [x.col, x.row]), [[0, 6], [1, 0]]);
});

test('rubber: free inside the range, resists outside it', () => {
  assert.equal(rubber(0.5, 0, 1), 0.5);
  assert.ok(rubber(5, 0, 1) < 1.18 && rubber(5, 0, 1) > 1);
  assert.ok(rubber(-5, 0, 1) > -0.18 && rubber(-5, 0, 1) < 0);
});

test('project + visibleFaces: flat view shows only tops, hit test finds them', () => {
  const flat = { yaw: 0, pitch: 0, scale: 10, cx: 0, cy: 0 };
  assert.deepEqual(project(flat, 1, 5, 2), [10, 20]); // height is invisible from above
  const faces = visibleFaces(flat, 0, 0, 2);
  assert.equal(faces.length, 1);
  assert.ok(insidePoly(faces[0].points, 4, 4));
  assert.ok(!insidePoly(faces[0].points, 9.5, 4)); // in the gap between columns
  const tilted = visibleFaces({ yaw: 0.3, pitch: 1, scale: 10, cx: 0, cy: 0 }, 0, 0, 2);
  assert.equal(tilted.length, 3);
  assert.equal(tilted.at(-1).tone, 0); // top drawn last
});

test('terrainSeries: whole weeks from a Monday up to today, missing days are 0', () => {
  const activity = { days: [
    { date: '2026-12-01', projects: { a: { minutes: 30, commits: 2 }, b: { minutes: 15, commits: 0 } } },
    { date: '2026-11-24', projects: { a: { minutes: 60, commits: 1 } } },
  ] };
  const s = terrainSeries(activity, 2, '2026-12-01'); // Tue → this Mon+Tue plus last full week
  assert.equal(s.dates.length, 9);
  assert.equal(s.dates[0], '2026-11-23');
  assert.equal(parseDay(s.dates[0]).getUTCDay(), 1); // starts on a Monday
  assert.equal(s.dates.at(-1), '2026-12-01');
  assert.deepEqual([s.minutes.at(-1), s.commits.at(-1)], [45, 2]);
  assert.equal(s.minutes[s.dates.indexOf('2026-11-24')], 60);
  assert.equal(s.minutes[0], 0);
});
