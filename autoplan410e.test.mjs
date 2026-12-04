import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roninParts } from './autoplan396.test.mjs';
import { autoPlanMany, fullOutlinesHold, manySeeds, rankedCounts } from './web/autoplanmany.js';
import { rankedOutlines, rankedSearch } from './web/autoplanranked.js';
import { newDoc, addBlock, addEntities, insert, lwpoly } from './web/dxf-write.js';
import * as LD from './web/layoutdoc.js';
import { outlineOf } from './web/nestshape.js';
import { thinOutline } from './web/nest.js';

const parts = roninParts(), width = 545, wall = 15, gap = 5;
const area = { x: wall, y: wall, w: width - 2 * wall, h: 390 - 2 * wall };

test('TODO 410e: the ranked job works on the outline the packer sees, a rotated and mirrored insert included', () => {
  const L = [[0, 0], [60, 0], [60, 20], [20, 20], [20, 50], [0, 50]];
  const viaBlock = newDoc(4);
  addBlock(viaBlock, 'L', [lwpoly(L, { closed: true })]);
  addEntities(viaBlock, insert('L', 100, 40, { sx: -1, sy: 1, rot: 90 }));
  // the same drawing written out by hand: scale, then turn, then move (a DXF insert's order). 90°: a part's box is exact there (see the report: a 30° insert's box is loose)
  const hand = newDoc(4);
  addEntities(hand, lwpoly(L.map(([x, y]) => [-y + 100, -x + 40]), { closed: true }));
  const a = outlineOf(LD.makePart('p', 'p', viaBlock, 1)).poly, b = outlineOf(LD.makePart('p', 'p', hand, 1)).poly;
  const key = (poly) => poly.map(([x, y]) => [x.toFixed(4), y.toFixed(4)].join()).sort();
  assert.deepEqual(key(a), key(b), 'the insert is flattened with its matrix');
  assert.notDeepEqual(key(a), key(L), 'not the block-local outline');
  // the job takes the packer's full outline, whether or not the packer thins its copy
  const given = [{ id: 'p', poly: a, packed: thinOutline(a, 0.05) }, { id: 'q', poly: b }];
  assert.deepEqual(rankedOutlines(given), [a, b]);
});

test('TODO 410e: --seed is added to every worker\'s seed, none leaves them as before', () => {
  const first = (...args) => manySeeds(...args).next().value;
  assert.deepEqual([first(0, 8), first(3, 8), first(0, 1)], [1, 4, 1]);
  assert.deepEqual([first(0, 8, 0), first(3, 8, 5), first(0, 1, 2)], [1, 9, 3]);
});

test('TODO 410e: only worker 0, Best fit, a fixed count of 2 to 4 pieces and a plain roll get the ranked job', () => {
  const base = { parts, noLimit: true, rotations: 'free', mode: 'sets', maxSets: 1, rollW: 54.5 };
  assert.deepEqual(rankedCounts(base), [1, 1, 1, 1]);
  assert.deepEqual(rankedCounts({ ...base, worker: 0, workers: 8 }), [1, 1, 1, 1]);
  assert.equal(rankedCounts({ ...base, worker: 1, workers: 8 }), null, 'other workers keep today\'s jobs');
  assert.equal(rankedCounts({ ...base, noLimit: false }), null);
  assert.equal(rankedCounts({ ...base, rotations: [0, 90] }), null, 'Angle step');
  assert.equal(rankedCounts({ ...base, maxSets: 0 }), null, 'as many sets as fit');
  assert.equal(rankedCounts({ ...base, mode: 'fill' }), null, 'Fill without min = max');
  assert.deepEqual(rankedCounts({ ...base, mode: 'fill', minParts: 4, maxParts: 4 }), [1, 1, 1, 1]);
  assert.equal(rankedCounts({ ...base, mode: 'fill', minParts: 3, maxParts: 4 }), null);
  assert.equal(rankedCounts({ ...base, parts: [...parts, { ...parts[0], id: 'x' }] }), null, 'five pieces');
  assert.equal(rankedCounts({ ...base, sheet: { w: 50, h: 50 } }), null);
});

test('TODO 410e: a ranked fit passes the exact outline check; one the check rejects is not accepted', () => {
  let goal = 390, got = 0;
  const gen = rankedSearch(parts.map((p) => p.poly), parts.map(() => 1), { width, wall, gap, seeds: manySeeds(0, 1, 0), target: () => goal, cut: () => got >= 2 });
  const rows = [];
  for (let r = gen.next(); !r.done; r = gen.next(true)) {
    if (!r.value) continue;
    const placements = r.value.map(({ part, x, y, rot }) => ({ partId: parts[part].id, x, y, rot }));
    assert.ok(fullOutlinesHold(parts, placements, { ...area, h: goal - 2 * wall }, gap), 'a returned fit is legal on the full outlines');
    rows.push(placements);
    goal -= 5;
    got++;
  }
  assert.equal(rows.length, 2);
  const last = rows.at(-1), box = { ...area, h: goal + 5 - 2 * wall };
  assert.ok(fullOutlinesHold(parts, last, box, gap));
  assert.ok(!fullOutlinesHold(parts, last, { ...box, h: box.h - 1 }, gap), 'over the print length');
  assert.ok(!fullOutlinesHold(parts, last.map((pl, i) => i ? pl : { ...pl, x: pl.x - 400 }), box, gap), 'through the wall');
  assert.ok(!fullOutlinesHold(parts, last.map((pl) => ({ ...pl, x: last[0].x, y: last[0].y })), box, gap), 'all pieces on one spot');
});

test('TODO 410e: Auto plan No time limit on worker 0 returns only rows legal on the full outlines, and is no longer than 39.5', { timeout: 60000 }, () => {
  const t0 = Date.now();
  const rows = autoPlanMany({ parts, noLimit: true, worker: 0, workers: 8, mode: 'sets', maxSets: 1, rotations: 'free', rollW: 54.5, gap, grip: wall,
    printL: { min: 0, max: 98 }, printW: { min: 40, max: 54.5 }, tolerance: 0 }, { candidates: true, budget: 300, stop: () => Date.now() - t0 > 12000 });
  const full = rows.filter((r) => r.w === 54.5);
  assert.ok(full.length > 0);
  for (const r of full) assert.ok(fullOutlinesHold(parts, r.placements, { x: wall, y: wall, w: r.w * 10 - 2 * wall, h: r.h * 10 - 2 * wall }, gap), `row ${r.h} is legal`);
  assert.ok(Math.min(...full.map((r) => r.h)) <= 39.5, 'best ' + Math.min(...full.map((r) => r.h)));
});
