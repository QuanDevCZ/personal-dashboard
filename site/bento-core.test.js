import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampSpan, moveItem, normalizeLayout, sameLayout, hitIndex, springStep, settled, tiltFor,
  MOVE_SPRING, MAX_TILT,
} from './bento-core.js';

test('clampSpan keeps spans in 4..12 and rounds', () => {
  assert.equal(clampSpan(2), 4);
  assert.equal(clampSpan(7.4), 7);
  assert.equal(clampSpan(30), 12);
  assert.equal(clampSpan('x'), 12);
});

test('moveItem reorders without mutating', () => {
  const l = ['a', 'b', 'c', 'd'];
  assert.deepEqual(moveItem(l, 0, 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveItem(l, 3, 0), ['d', 'a', 'b', 'c']);
  assert.deepEqual(moveItem(l, 1, 1), l);
  assert.deepEqual(l, ['a', 'b', 'c', 'd']);
});

test('normalizeLayout keeps saved order, drops unknown, inserts new cards', () => {
  const defaults = [{ id: 'a', span: 5 }, { id: 'b', span: 7 }, { id: 'c', span: 12 }];
  assert.deepEqual(normalizeLayout(null, defaults), defaults);
  assert.deepEqual(
    normalizeLayout([{ id: 'c', span: 6 }, { id: 'zzz', span: 4 }, { id: 'a', span: 99 }], defaults),
    [{ id: 'c', span: 6 }, { id: 'b', span: 7 }, { id: 'a', span: 12 }],
  );
  assert.deepEqual(normalizeLayout([{ id: 'a', span: 5 }, { id: 'a', span: 8 }], defaults).length, 3);
});

test('sameLayout compares order and spans', () => {
  assert.ok(sameLayout([{ id: 'a', span: 5 }], [{ id: 'a', span: 5 }]));
  assert.ok(!sameLayout([{ id: 'a', span: 5 }], [{ id: 'a', span: 6 }]));
});

test('hitIndex finds the slot under the pointer, skipping the dragged card', () => {
  const rects = [
    { id: 'a', x: 0, y: 0, w: 100, h: 100 },
    { id: 'b', x: 110, y: 0, w: 100, h: 100 },
  ];
  assert.equal(hitIndex(rects, 150, 50, 'a'), 1);
  assert.equal(hitIndex(rects, 50, 50, 'a'), -1);
  assert.equal(hitIndex(rects, 105, 50, 'a'), -1); // in the gap
});

test('springStep settles at the target without blowing up', () => {
  let s = { x: 100, v: 0 };
  for (let i = 0; i < 120; i++) s = springStep(s, 0, MOVE_SPRING, 1 / 60);
  assert.ok(settled(s, 0), `x=${s.x} v=${s.v}`);
  // a huge frame (tab was hidden) is sub-stepped, so it stays stable
  const big = springStep({ x: 100, v: 0 }, 0, MOVE_SPRING, 2);
  assert.ok(Math.abs(big.x) < 1);
});

test('tiltFor clamps to the max tilt', () => {
  assert.equal(tiltFor(10), MAX_TILT);
  assert.equal(tiltFor(-10), -MAX_TILT);
  assert.equal(tiltFor(0), 0);
});
