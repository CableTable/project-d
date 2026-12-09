// node --test autoplan421.test.mjs — TODO 421 (free roll length) and 422 (a width too small for the set's area).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanMany } from './web/autoplanmany.js';

const box = (id, w, h) => ({ id, poly: [[0, 0], [w, 0], [w, h], [0, h]] });
// a 10 cm roll, no jumbo sheet; two 80 mm squares can only go end to end: 16 cm, longer than the roll is wide
const base = { rollW: 10, gap: 0, grip: 0, rotations: [0, 90, 180, 270], mode: 'sets', maxSets: 0, parts: [box('a', 80, 80), box('b', 80, 80)] };
const run = (more, opts) => autoPlanMany({ ...base, ...more }, { now: () => 0, ...opts });

test('TODO 421: an empty Print size max leaves a roll length free; a typed L max caps it', () => {
  for (const more of [{}, { mode: 'fill' }, { rotations: 'free' }, { printW: { min: 0, max: 10 } }]) {
    let ticks = 0;
    const [row] = run(more, { now: () => ticks++, budget: 40 });
    assert.deepEqual(row && [row.w, row.h, row.total], [10, 16, 2], JSON.stringify(more));
  }
  assert.deepEqual(run({ printL: { min: 0, max: 15 } }), []);
  assert.equal(run({ printL: { min: 0, max: 16 } })[0].h, 16);
});

test('TODO 421: past the roll width only the first set goes; more sets are added only up to it, as before', () => {
  // 100 × 100 mm window: a set of two 60 × 40 mm is 80 mm long, a second set would be 160 mm
  for (const rotations of [[0], 'free']) {
    let ticks = 0;
    const rows = run({ rotations, parts: [box('a', 60, 40), box('b', 60, 40)] }, { now: () => ticks++, budget: 40 });
    const full = rows.find((r) => r.w === 10);
    assert.ok(full.h <= 10, JSON.stringify(full));
  }
  const [fill] = run({ mode: 'fill', parts: [box('a', 80, 80), box('b', 20, 20)] });
  assert.ok(fill.h <= 10 && fill.total > 2, JSON.stringify(fill));
});

test('TODO 422: a width whose capped length cannot hold the set area is not searched', () => {
  // L max 10 cm: each square fits alone, both (128 cm²) do not fit 100 cm². Searched, No time limit would go round for ever.
  let last = 0;
  const rows = run({ printL: { min: 0, max: 10 }, noLimit: true }, { now: (() => { let t = 0; return () => (t += 100); })(), stop: () => last > 3, progress: (done, total, r, { round }) => { last = round; } });
  assert.deepEqual([rows, last], [[], 1]);
});
