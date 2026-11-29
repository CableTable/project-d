// web/printsize.js: the Print layout "Sheet size" box, with the numbers of his Excel sheet (TODO 364b2):
// part 215 x 24.76 mm, holding 15, gap 8, ups 2 / 8, extra gap 7, jumbo 123 x 42 cm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needCm, fitDivision, roundUpHalf, sheetPlans, rollPlans } from './web/printsize.js';

const close = (got, want, what) => assert.ok(Math.abs(got - want) < 1e-6, `${what || ''} ${got} != ${want}`);
const AREA = 21.5 * 2.476;       // the part, cm²

test('need: both grippers + ups x part + (ups - 1) x gap + extra gaps, in cm', () => {
  close(needCm(2, 215, 8, [15, 15]), 46.8);
  close(needCm(8, 24.76, 8, [15, 15], [{ after: 4, mm: 7 }]), 29.108);
  close(needCm(8, 24.76, 8, [15, 15], [{ after: 8, mm: 7 }, { after: 9, mm: 7 }]), 28.408, 'no gap after the last up');
  close(needCm(1, 215, 8, [15, 0]), 23, 'one up has no gap');
});

test('division: the smallest of /1../16 that holds the need, never rounded up past the jumbo', () => {
  assert.deepEqual(fitDivision(123, 46.8), { n: 2, cm: 61.5 });
  assert.deepEqual(fitDivision(123, 29.108), { n: 4, cm: 30.75 });
  assert.deepEqual(fitDivision(42, 29.108), { n: 1, cm: 42 }, 'fits only once: the whole side');
  assert.deepEqual(fitDivision(42, 42), { n: 1, cm: 42 });
  assert.equal(fitDivision(42, 46.8), null);
  assert.deepEqual(fitDivision(123, 1), { n: 16, cm: 7.68 });
  assert.deepEqual(fitDivision(100, 11), { n: 9, cm: 11.11 });        // 9 x 11.11 = 99.99
  assert.deepEqual(fitDivision(100, 100 / 3), { n: 3, cm: 100 / 3 }, 'an exact third is not lost to the 0.01 cut');
});

test('roll length rounds up to 0.5 cm', () => {
  assert.deepEqual([40.1, 40.5, 29.108, 46.8].map(roundUpHalf), [40.5, 40.5, 29.5, 47]);
});

test('his Excel job: 2 x 1 print sheets from 123 x 42 (the 42 side is used once); turned does not fit', () => {
  const plans = sheetPlans({ jumboL: 123, jumboW: 42, needW: 46.8, needH: 29.108, perSheet: 16, partArea: AREA });
  assert.deepEqual(plans.map((p) => [p.turned, p.w, p.h, p.nL, p.nW, p.sheets, p.parts]), [[false, 61.5, 42, 2, 1, 2, 32]]);
  assert.deepEqual(sheetPlans({ jumboL: 40, jumboW: 40, needW: 46.8, needH: 29.108, perSheet: 16, partArea: AREA }), []);
});

test('sheet: sheets and parts per jumbo, cutting waste, Cut use and Part use', () => {
  const needH = needCm(4, 24.76, 8, [15, 15]);                         // 15.304 cm: fits 42 / 2
  const [p, ...rest] = sheetPlans({ jumboL: 123, jumboW: 42, needW: 46.8, needH, perSheet: 8, partArea: AREA });
  assert.equal(rest.length, 0, 'turned, 46.8 does not fit 42');
  assert.deepEqual([p.turned, p.best, p.w, p.h, p.nL, p.nW, p.sheets, p.parts], [false, true, 61.5, 21, 2, 2, 4, 32]);
  close(p.waste, 123 * 42 - 4 * 61.5 * 21);
  close(p.cutPct, 100);
  close(p.partPct, 32 * AREA / (123 * 42) * 100);
  const [c] = sheetPlans({ jumboL: 100, jumboW: 100, needW: 11, needH: 11, perSheet: 1, partArea: 1 });
  close(c.waste, 10000 - 81 * 11.11 * 11.11);
  close(c.cutPct, 81 * 11.11 * 11.11 / 100);
});

test('sheet: both turns; the best has most parts per jumbo, then least waste', () => {
  const plans = sheetPlans({ jumboL: 100, jumboW: 60, needW: 25, needH: 15, perSheet: 2, partArea: 100 });
  assert.deepEqual(plans.map((p) => [p.turned, p.w, p.h, p.sheets, p.parts, p.best]), [[false, 25, 15, 16, 32, true], [true, 30, 16.66, 12, 24, false]]);
  assert.equal(sheetPlans({ jumboL: 50, jumboW: 50, needW: 20, needH: 20, perSheet: 1, partArea: 1 }).length, 1, 'a square: one suggestion');
});

test('roll: division across, length up to 0.5 cm, unused width %, parts per sheet length', () => {
  const plans = rollPlans({ rollW: 74, needW: 46.8, needH: 29.108, perSheet: 16, partArea: AREA });
  assert.deepEqual(plans.map((x) => [x.turned, x.n, x.best]), [[false, 1, false], [true, 2, true]], '46.8 across takes the whole width');
  const [, p] = plans;
  assert.deepEqual([p.turned, p.best, p.w, p.h, p.n, p.along, p.parts], [true, true, 47, 37, 2, 47, 32]);
  close(p.unused, 0);
  close(p.unusedPct, 0);
  close(p.cutPct, 100);
  close(p.partPct, 32 * AREA / (74 * 47) * 100);
  const [q] = rollPlans({ rollW: 100, needW: 11, needH: 60, perSheet: 1, partArea: 1 });
  assert.deepEqual([q.w, q.h, q.n], [11.11, 60, 9]);
  close(q.unused, 100 - 9 * 11.11);
  close(q.unusedPct, 100 - 9 * 11.11);
  assert.deepEqual(rollPlans({ rollW: 20, needW: 46.8, needH: 29.108, perSheet: 16, partArea: AREA }), []);
});
