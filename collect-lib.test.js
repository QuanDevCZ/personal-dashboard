import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normPath, attribute, activeMinutes, minutesByDay, commitsByDay, mergeDays, mergeHistory } from './collect-lib.js';

const P = [
  { id: 'forge', abs: 'C:\\Users\\Dell\\Desktop\\Projects\\forge' },
  { id: 'recovery', abs: 'C:\\Users\\Dell\\Desktop\\Projects\\forge-recovery' },
  { id: 'home', abs: 'C:\\Users\\Dell' },
];

test('normPath unifies slashes and case', () => {
  assert.equal(normPath('C:\\Users\\Dell\\'), 'c:/users/dell');
});

test('attribute picks the longest matching project path', () => {
  assert.equal(attribute('c:\\Users\\Dell\\Desktop\\Projects\\forge\\src', P), 'forge');
  assert.equal(attribute('C:\\Users\\Dell\\Desktop\\Projects\\forge-recovery', P), 'recovery');
  assert.equal(attribute('C:\\Users\\Dell\\Documents', P), 'home');
  assert.equal(attribute('D:\\elsewhere', P), null);
});

test('activeMinutes counts short gaps, splits on idle', () => {
  const m = 60e3;
  assert.equal(activeMinutes([]), 0);
  assert.equal(activeMinutes([0]), 1);
  assert.equal(activeMinutes([0, 5 * m, 9 * m]), 9);
  assert.equal(activeMinutes([0, 5 * m, 60 * m, 62 * m]), 7); // 5 + 2, idle hour ignored
  assert.equal(activeMinutes([0, 30 * m, 90 * m]), 3); // three lone events → 1 min each
});

test('minutesByDay and commitsByDay group per local day and project', () => {
  const t = (h, min = 0) => new Date(2026, 10, 27, h, min).getTime();
  const mins = minutesByDay([{ id: 'a', t: t(10) }, { id: 'a', t: t(10, 8) }, { id: 'b', t: t(11) }]);
  assert.deepEqual(mins, { '2026-11-27': { a: 8, b: 1 } });
  const com = commitsByDay([{ id: 'a', t: t(9) }, { id: 'a', t: t(23) }, { id: 'b', t: new Date(2026, 10, 28, 1).getTime() }]);
  assert.deepEqual(com, { '2026-11-27': { a: 2 }, '2026-11-28': { b: 1 } });
});

test('mergeHistory keeps minutes from deleted logs, trusts git for commits', () => {
  const prev = [
    { date: '2026-10-01', projects: { a: { minutes: 40, commits: 1 } } },
    { date: '2026-11-01', projects: { a: { minutes: 50, commits: 2 } } },
  ];
  const now = [
    { date: '2026-11-01', projects: { a: { minutes: 0, commits: 2 }, b: { minutes: 5, commits: 0 } } },
    { date: '2026-11-02', projects: {} },
  ];
  const h = mergeHistory(prev, now);
  assert.deepEqual(h.map((d) => d.date), ['2026-10-01', '2026-11-01', '2026-11-02']);
  assert.deepEqual(h[0].projects, { a: { minutes: 40, commits: 1 } }); // outside window: untouched
  assert.deepEqual(h[1].projects, { a: { minutes: 50, commits: 2 }, b: { minutes: 5, commits: 0 } });
});

test('mergeDays fills every day and combines both sources', () => {
  const days = mergeDays({ '2026-11-27': { a: 30 } }, { '2026-11-27': { a: 2, b: 1 } }, '2026-11-26', '2026-11-28');
  assert.equal(days.length, 3);
  assert.deepEqual(days[0], { date: '2026-11-26', projects: {} });
  assert.deepEqual(days[1].projects, { a: { minutes: 30, commits: 2 }, b: { minutes: 0, commits: 1 } });
});
