import assert from 'node:assert/strict';
import test from 'node:test';
import { makePart } from './web/layoutdoc.js';
import { addEntities, newDoc, roundRect } from './web/dxf-write.js';
import { outlineOf } from './web/nestshape.js';
import { polyAt } from './web/nest.js';
import { CAP } from './web/autoplanmany.js';
import { freeRollLength, gridRollForSparrow, nearRoll, nearSparrowJob, nearSparrowRow, sparrowJob, sparrowPlacements, sparrowRow } from './web/autoplansparrow.js';

const outer = [[0, 0], [20, 0], [20, 10], [0, 10]];
const hole = [[3, 3], [8, 3], [8, 7], [3, 7]];
const roll = { w: 10, h: 8, grip: 3, gap: 2, counts: [2, 1], sets: 1 };
const parts = [{ id: 'a', outer, holes: [hole] }, { id: 'b', outer, holes: [] }];

test('TODO 424b: Sparrow job uses the roll width less both grippers, counts, holes, angles and D’s cap', () => {
  assert.deepEqual(sparrowJob(roll, parts, { rotations: [0, 90] }), {
    width_mm: 94, gap_mm: 2, time_ms: CAP,
    parts: parts.map((p, i) => ({ ...p, count: roll.counts[i], angles: [0, 90] })),
  });
  const free = sparrowJob(roll, parts, { rotations: 'free', noLimit: true });
  assert.equal(free.time_ms, 0);
  assert.deepEqual(free.parts.map((p) => p.angles), [null, null]);
  assert.deepEqual([undefined, { max: 0 }, { max: 8.1 }, { max: 8 }, { max: 7 }].map((l) => freeRollLength(roll, l)), [true, true, true, false, false]);

  const strip = { w: 8, h: 10, along: 8, turned: true, gapX: 1, gapY: 2, grip: 3, cols: 3, rows: 3 };
  assert.deepEqual(gridRollForSparrow({ side: null, strips: [strip] }, 2), { ...roll, counts: [8], sets: 4 });
  assert.equal(gridRollForSparrow({ side: 'W', strips: [strip] }), null);
});

test('TODO 424b: the part outline supplies empty holes and keeps nested islands solid', () => {
  const doc = newDoc(4);
  addEntities(doc, roundRect(40, 30, 20, 10, 0));
  addEntities(doc, roundRect(43, 33, 5, 4, 0));
  addEntities(doc, roundRect(51, 33, 7, 4, 0));
  addEntities(doc, roundRect(52, 34, 3, 2, 0));
  const part = makePart('a', 'A', doc, 1);
  const outline = outlineOf(part, true);
  assert.equal(outline.holes, 3);
  assert.deepEqual(outline.holePolys.map((poly) => poly.slice().sort()), [hole.slice().sort()]);
  assert.equal(outlineOf(part).holePolys, undefined);
});

test('TODO 424b: Sparrow placement rotates CCW about the origin and translates into the grippers', () => {
  const job = sparrowJob(roll, parts, { rotations: [0, 90] });
  const result = { length_mm: 21.234, placements: [
    { id: 'a', x_mm: 13, y_mm: 1, angle_deg: 90 }, { id: 'a', x_mm: 20, y_mm: 0, angle_deg: 0 }, { id: 'b', x_mm: 42, y_mm: 0, angle_deg: 0 },
  ] };
  const expected = [{ partId: 'a', x: 16, y: 4, rot: 90 }, { partId: 'a', x: 23, y: 3, rot: 0 }, { partId: 'b', x: 45, y: 3, rot: 0 }];
  assert.deepEqual(sparrowPlacements(job, result, roll.grip), expected);
  const [a] = expected;
  assert.deepEqual(polyAt(outer, a.rot, a.x, a.y).map((p) => p.map(Math.round)), [[16, 4], [16, 24], [6, 24], [6, 4]]);
  const row = sparrowRow(job, roll, result, { rollW: 20 });
  assert.deepEqual([row.h, row.placements, row.unusedPct], [2.724, expected, 0]);
  assert.equal(sparrowRow(job, roll, { ...result, length_mm: 74 }, { rollW: 20 }), null);
  assert.equal(sparrowRow(job, roll, result, { rollW: 20, printL: { min: 5 }, printW: { min: 5 } }), null);
  assert.equal(sparrowPlacements(job, { placements: result.placements.slice(1) }, roll.grip), null);
});

test('TODO 424b: a part the worker leaves a hair over the roll edge keeps its row, one further out does not', () => {
  const job = sparrowJob(roll, parts, { rotations: [0, 90] });
  const at = (x_mm) => sparrowRow(job, roll, { length_mm: 21, placements: [
    { id: 'a', x_mm, y_mm: 0, angle_deg: 0 }, { id: 'a', x_mm: 20, y_mm: 0, angle_deg: 0 }, { id: 'b', x_mm: 42, y_mm: 0, angle_deg: 0 },
  ] }, { rollW: 20 });
  assert.ok(at(-0.005));                                        // the real worker's edge slack (sparrowroll.js)
  assert.equal(at(-0.03), null);
});

// TODO 427b: four 20 x 10 parts one behind the other on a 10 cm roll: gap 2, grippers 3
const four = { w: 10, h: 8, grip: 3, gap: 2, counts: [4], sets: 4 };
const stack = (gap, last = 3 * (10 + gap) + 10) => ({ length_mm: last, placements: [0, 1, 2, 3].map((i) => ({ id: 'a', x_mm: 0, y_mm: i * (10 + gap), angle_deg: 0 })) });
const mainJob = sparrowJob(four, [parts[0]], { rotations: [0] });
const mainRow = sparrowRow(mainJob, four, stack(2), { rollW: 10 });      // 46 mm + grippers: 5.2 cm, the 5.5 step; 5.0 is 2 mm lower

test('TODO 427b: the Tolerance lowers gap and gripper by itself, a contour offset keeps its 0.5 floor, 0 or nothing to lower gives no run', () => {
  assert.deepEqual([nearRoll(four, 0.5, false).gap, nearRoll(four, 0.5, false).grip], [1.5, 2.5]);
  assert.equal(nearRoll(four, 0, false), null);
  assert.deepEqual([nearRoll({ ...four, gap: 5, grip: 10 }, 0.1, true).gap, nearRoll({ ...four, gap: 5, grip: 10 }, 0.1, true).grip], [4.9, 9.9]);
  assert.deepEqual([nearRoll({ ...four, gap: 0.5 }, 0.5, true).gap, nearRoll({ ...four, gap: 0.5 }, 0.5, true).grip], [0.5, 2.5]);
  assert.equal(nearRoll({ ...four, gap: 0.5, grip: 0 }, 0.5, true), null);
  assert.equal(nearRoll({ ...four, gap: 0, grip: 0 }, 0.5, false), null);
});

test('TODO 427b: the second run starts only when gaps along the roll and both grippers can reach the lower 0.5 step', () => {
  assert.equal(mainRow.h, 5.2);
  const near = nearRoll(four, 0.5, false), job = nearSparrowJob(mainJob, mainRow, near, 60000);
  assert.deepEqual([job.width_mm, job.gap_mm, job.time_ms, job.parts], [95, 1.5, 60000, mainJob.parts]);     // 3 gaps x 0.5 + 2 x 0.5 = 2.5 mm >= 2 mm
  assert.equal(nearSparrowJob(mainJob, mainRow, nearRoll(four, 0.1, false), 60000), null, '0.5 mm of saving does not reach it');
  assert.equal(nearSparrowJob(mainJob, mainRow, near, 4000), null, 'under 5 s of the cap is left');
  const two = { ...mainRow, placements: mainRow.placements.slice(0, 2) };
  assert.equal(nearSparrowJob(mainJob, two, near, 60000), null, 'two parts along it: 1.5 mm');
  const side = { ...mainRow, placements: mainRow.placements.map((p, i) => ({ ...p, x: 3 + i * 21, y: 3 })) };
  assert.equal(nearSparrowJob(mainJob, side, near, 60000), null, 'side by side: no gap along the roll');
});

test('TODO 427b: the near row shows only on the lower step and carries its settings', () => {
  const near = nearRoll(four, 0.5, false), job = nearSparrowJob(mainJob, mainRow, near, 60000);
  const row = nearSparrowRow(job, mainRow, near, stack(1.5), { rollW: 10 }, false);
  assert.deepEqual([row.h, row.gap, row.grip, row.near], [4.95, 1.5, 2.5, { gap: 1.5, grips: [2.5, 2.5, 2.5, 2.5] }]);
  assert.deepEqual(nearSparrowRow(job, mainRow, near, stack(1.5), { rollW: 10 }, true).near, { gap: 1.5, grips: [2.5, 2.5, 2.5, 2.5], offset: 1.5 });
  assert.equal(nearSparrowRow(job, mainRow, near, stack(1.5, 45.5), { rollW: 10 }, false), null, '5.05 cm is still the 5.5 step');
  assert.equal(nearSparrowRow(job, mainRow, near, stack(1.5, 60), { rollW: 10 }, false), null, 'no shorter than the first run');
});
