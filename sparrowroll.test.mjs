// sparrowroll.js and the committed Sparrow .wasm (TODO 424a).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toSparrow, fromSparrow, nestRoll } from './web/sparrowroll.js';
import { polyAt, polyBox, edgeDistance, overlaps } from './web/nest.js';
import { initSync, solve_cb } from './web/vendor/sparrow/sparrow_wasm.js';

const rect = (w, h, x = 0, y = 0) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const part = (id, outer, count = 1, angles = [0, 90, 180, 270], holes = []) => ({ id, outer, holes, count, angles });
// Sparrow's own placement of item i: turned `rotation`, moved to (x, y)
const solved = (...items) => ({ layout: { placed_items: items.map(([item_id, rotation, x, y]) => ({ item_id, transformation: { rotation, translation: [x, y] } })) } });

test('toSparrow: ids by place, counts, angles turned back 90°, free = continuous, jagua\'s own gap, strip two gaps wider than the roll', () => {
  const s = toSparrow({ width_mm: 200, gap_mm: 4, parts: [part('none', rect(10, 10), 0), part('a', rect(30, 20), 3, [0, 90]), part('b', rect(10, 10).reverse(), 1, null)] });
  assert.deepEqual(s.items.map((i) => [i.id, i.demand]), [[0, 3], [1, 1]]);
  assert.deepEqual(s.items[0].orientation.rotation, { mode: 'discrete', angles: [270, 0] });
  assert.deepEqual(s.items[1].orientation.rotation, { mode: 'continuous' });
  assert.equal(s.min_item_separation, 4);
  assert.ok(Math.abs(s.strip_height - 208) < 0.02, `${s.strip_height}`);
  assert.deepEqual(s.items[0].shape.data, rect(30, 20), 'outlines go as they are');
});

test('fromSparrow: the round trip turns Sparrow\'s strip into the roll', () => {
  // one 30 × 20 part on a 100 roll, gap 4: t = 4. Unturned for D = Sparrow turned −90°, its grown box against the strip's x = 0 and top.
  const job = { width_mm: 100, gap_mm: 4, parts: [part('skip', rect(1, 1), 0), part('a', rect(30, 20))] };
  const t = (toSparrow(job).strip_height - 100.01) / 2;
  const r = fromSparrow(solved([0, 270.00001, t, 100 + t + 0.005]), job);
  assert.equal(r.placements.length, 1);
  const [p] = r.placements;
  assert.equal(p.id, 'a');
  assert.equal(p.angle_deg, 0);
  assert.ok(Math.abs(p.x_mm) < 1e-9 && Math.abs(p.y_mm) < 1e-9, `${p.x_mm} ${p.y_mm}`);
  assert.ok(Math.abs(r.length_mm - 20) < 1e-9);
});

test('fromSparrow: refuses a layout off the roll or closer than the gap', () => {
  const job = { width_mm: 100, gap_mm: 4, parts: [part('a', rect(30, 20), 2)] };
  const t = (toSparrow(job).strip_height - 100.01) / 2, at = (x, y) => [0, 270, y + t, 100 + t + 0.005 - x];
  assert.equal(fromSparrow(solved(at(0, 0), at(34, 0)), job).placements.length, 2);
  assert.throws(() => fromSparrow(solved(at(80, 0)), job), /off the roll/);
  assert.throws(() => fromSparrow(solved(at(0, 0), at(33, 0)), job), /closer than the gap/);
});

test('nestRoll: a final layout closer than the gap keeps the last good progress', () => {
  const job = { width_mm: 100, gap_mm: 4, time_ms: 0, parts: [part('a', rect(30, 20), 2)] };
  const t = (toSparrow(job).strip_height - 100.01) / 2, at = (x, y) => [0, 270, y + t, 100 + t + 0.005 - x];
  const good = solved(at(0, 0), at(0, 30)), bad = solved(at(0, 0), at(33, 0)), seen = [];
  const r = nestRoll((_, __, ___, cb) => { cb(JSON.stringify(good)); return JSON.stringify(bad); }, job, (s) => seen.push(s));
  assert.equal(seen.length, 1);
  assert.equal(r, seen[0]);
  assert.equal(r.length_mm, 50);
  assert.throws(() => nestRoll(() => JSON.stringify(bad), job, () => {}), /closer than the gap/, 'no progress: still an error');
});

initSync({ module: readFileSync(new URL('./web/vendor/sparrow/sparrow_wasm_bg.wasm', import.meta.url)) });

test('the real .wasm: a small roll, 5 s', () => {
  const job = {
    width_mm: 200, gap_mm: 3, time_ms: 5000,
    parts: [
      part('frame', rect(80, 60), 2, [0, 90, 180, 270], [rect(40, 30, 20, 15)]),
      part('ell', [[0, 0], [90, 0], [90, 30], [30, 30], [30, 70], [0, 70]], 2),
      part('triangle', [[10, 10], [80, 10], [10, 60]], 1, null),
      part('bar', rect(200, 15), 1, [0]), // as wide as the roll, and only across it
      part('small', rect(25, 25), 2),
    ],
  };
  const seen = [], t0 = Date.now();
  const r = nestRoll(solve_cb, job, (s) => seen.push(s));
  const took = Date.now() - t0;
  assert.ok(took < job.time_ms * 1.5, `took ${took} ms`); // slack for a slow CI runner; D's own cap terminates the worker anyway
  assert.ok(seen.length >= 2, `${seen.length} progress`);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].length_mm < seen[i - 1].length_mm, 'each progress is shorter');
  assert.equal(seen.at(-1), r, 'the last progress is the result');

  const parts = new Map(job.parts.map((p) => [p.id, p]));
  for (const p of job.parts) assert.equal(r.placements.filter((q) => q.id === p.id).length, p.count, p.id);
  const polys = r.placements.map((q) => polyAt(parts.get(q.id).outer, q.angle_deg, q.x_mm, q.y_mm));
  let gap = Infinity, top = 0;
  polys.forEach((a, i) => {
    const [x0, y0, x1, y1] = polyBox(a);
    assert.ok(x0 >= -0.02 && x1 <= job.width_mm + 0.02 && y0 >= -0.02, `inside the roll: ${[x0, y0, x1, y1]}`);
    top = Math.max(top, y1);
    for (const b of polys.slice(i + 1)) {
      assert.ok(!overlaps(a, b), 'no overlap');
      gap = Math.min(gap, edgeDistance(a, b));
    }
  });
  assert.ok(gap >= job.gap_mm, `min gap ${gap}`);
  assert.equal(r.length_mm, top);
  console.log(`length ${r.length_mm.toFixed(1)} mm, min gap ${gap.toFixed(4)} mm, ${seen.length} progress, ${took} ms`);
});

test('the real .wasm: a part too big for the roll is an error, not a hang', () => {
  assert.throws(() => nestRoll(solve_cb, { width_mm: 50, gap_mm: 3, time_ms: 1000, parts: [part('a', rect(80, 90))] }, () => {}), /could not construct/);
});
