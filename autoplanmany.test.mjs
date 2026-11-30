// node --test autoplanmany.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanMany, divisions } from './web/autoplanmany.js';

const box = (id, w, h) => ({ id, poly: [[0, 0], [w, 0], [w, h], [0, h]] });
// a 20 × 10 cm jumbo, only the whole of it (print size L at least 20 cm)
const base = { jumboL: 20, jumboW: 10, printL: { min: 20, max: 0 }, printW: { min: 10, max: 0 }, gap: 0, grip: 0, rotations: 'all', mode: 'fill', parts: [box('a', 80, 80), box('b', 30, 30)] };
const run = (more, opts) => autoPlanMany({ ...base, ...more }, opts);

test('TODO 373b: divisions are the sides / 1..16 inside the limits, biggest first; a roll takes the longest length allowed', () => {
  const sizes = divisions({ jumboL: 100, jumboW: 60, rollW: 90, printL: { min: 20, max: 50 }, printW: { min: 20, max: 30 } });
  assert.deepEqual(sizes[0], { kind: 'sheet', w: 50, h: 30 });
  assert.ok(sizes.some((s) => s.kind === 'roll' && s.w === 45 && s.h === 30), JSON.stringify(sizes));
  assert.ok(sizes.every((s) => Math.min(s.w, s.h) >= 20 && Math.max(s.w, s.h) <= 50));
  assert.deepEqual(divisions({ rollW: 40 })[0], { kind: 'roll', w: 40, h: 40 });
});

test('TODO 373b: Fill is one of each, the set again while it fits, then the part that fits most; limits on all parts only drop the row', () => {
  const [row] = run({});
  assert.deepEqual([row.w, row.h, row.counts[0], row.all], [20, 10, 2, true]);
  assert.ok(row.counts[1] > 2, 'the leftover is filled with the small part: ' + row.counts);
  assert.equal(row.total, row.counts[0] + row.counts[1]);
  assert.ok(Math.abs(row.waste - (100 - (row.counts[0] * 6400 + row.counts[1] * 900) / 200)) < 1e-6);
  assert.deepEqual(run({ maxParts: row.total - 1 }), []);
  assert.deepEqual(run({ minParts: row.total + 1 }), []);
  assert.equal(run({ minParts: row.total, maxParts: row.total }).length, 1);
});

test('TODO 373b: Sets are whole sets only, at most Max sets; a size without a whole set is skipped, in Fill it is kept below', () => {
  assert.deepEqual(run({ mode: 'sets' })[0].counts, [2, 2]);
  assert.deepEqual(run({ mode: 'sets', maxSets: 1 })[0].counts, [1, 1]);
  const big = [box('a', 300, 300), box('b', 30, 30)];
  assert.deepEqual(run({ mode: 'sets', parts: big }), []);
  assert.equal(run({ parts: big })[0].all, false);
  assert.deepEqual(run({ parts: [box('a', 300, 300), box('b', 400, 30)] }), []);
});

test('TODO 373b: rows with every part come first, then more parts; progress per size; stop keeps what was found', () => {
  const seen = [], input = { printL: undefined, printW: undefined };
  const rows = run(input, { progress: (done, total) => seen.push([done, total]) });
  assert.ok(rows.length > 1 && rows.length <= 10);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].all > rows[i].all || (rows[i - 1].all === rows[i].all && rows[i - 1].total >= rows[i].total), JSON.stringify(rows));
  assert.deepEqual(seen.at(-1), [seen.length, seen.length]);
  let n = 0;
  assert.equal(run(input, { stop: () => n++ >= 1 }).length, 1);
});

test('TODO 373b: Best fit turns a part to any angle (a bar that only goes on the diagonal); 90° steps skips it', () => {
  const bar = { jumboL: 11, jumboW: 11, printL: { min: 11, max: 0 }, printW: { min: 11, max: 0 }, parts: [box('bar', 120, 10)] };
  assert.deepEqual(run(bar), []);
  let t = 0;
  const [row] = run({ ...bar, rotations: 'free' }, { now: () => t++, budget: 3000 });
  assert.ok(row && row.total >= 1, 'no diagonal fit');
});

test('TODO 373b: a roll row is cut to the length the parts use, to 0.5 cm', () => {
  const [row] = autoPlanMany({ ...base, jumboL: 0, jumboW: 0, rollW: 20, printL: undefined, printW: undefined, mode: 'sets', maxSets: 1 }).filter((r) => r.w === 20);
  assert.deepEqual([row.w, row.h], [20, 8]);
});
