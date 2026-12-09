// web/printsize.js: the Print layout "Sheet size" box, with the numbers of his Excel sheet (TODO 364b2):
// part 215 x 24.76 mm, holding 15, gap 8, ups 2 / 8, extra gap 7, jumbo 123 x 42 cm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needCm, fitDivision, roundUpHalf, roundedSide, sheetPlans, rollPlans, jumboView, jumboOver, rollOver, planJumbo, sizeReading, cutOf, sideReading, splitReading } from './web/printsize.js';
import { planPdf } from './web/pdf-export.js';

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
  assert.deepEqual([65.0004, 65.001, 65.0011].map(roundUpHalf), [65, 65, 65.5]);   // TOL 0.001 cm (376)
});

test('TODO 426: readings show the actual size, then the rounded-up 0.5 cm; the split adds up', () => {
  assert.equal(sizeReading(54.5, 44.613), '54.50 × 44.61 (54.5 × 45.0)');
  assert.equal(sizeReading(54.5, 44.613, ' cm'), '54.50 × 44.61 cm (54.5 × 45.0)');
  // TODO 426 Q12: a side cut from the jumbo never reads above the cut; 123 cm roll, 4 across = 30.75
  assert.equal(sizeReading(40.5, 30.75, '', [null, 30.75]), '40.50 × 30.75 (40.5 × 30.75)');
  assert.equal(sizeReading(40.5, 30.75, '', [null, null]), '40.50 × 30.75 (40.5 × 31.0)', 'not cut: unchanged');
  assert.equal(sizeReading(40.5, 29.9, '', [null, 30.75]), '40.50 × 29.90 (40.5 × 30.0)', 'rounded up is already under the cut');
  const roll = { turned: false, n: 4, w: 30.75, h: 40.5 }, sheet = { turned: false, nL: 1, nW: 3, w: 41, h: 14 };
  assert.deepEqual(cutOf('roll', {}, roll), [30.75, null]);
  assert.deepEqual(cutOf('roll', {}, { ...roll, turned: true, w: 40.5, h: 30.75 }), [null, 30.75]);
  assert.deepEqual(cutOf('sheet', {}, sheet), [null, 14], 'the whole side (nL 1) is not a cut');
  assert.deepEqual(cutOf('sheet', {}, { ...sheet, turned: true, w: 14, h: 41 }), [14, null]);
  assert.deepEqual(cutOf('sheet', { side: 'W' }, sheet), [41, 14], 'a strip cut is cut both ways');
  assert.deepEqual([446.13, 450, 449.96, 450.04, 300].map(sideReading), ['446.1 (450)', '450', '450', '450.0 (455)', '300']);
  assert.equal(splitReading('Width', 54.5, 51.5, [15, 15]), 'Width 54.50 = parts 51.50 + gaps 0.00 + grippers 1.50 + 1.50');
  assert.equal(splitReading('Height', 20, 9.5, [15, 15], null), 'Height 20.00 = parts 9.50 + gaps - + grippers 1.50 + 1.50');
  assert.equal(splitReading('Width', 30, 28.0000001, [10, 10]), 'Width 30.00 = parts 28.00 + gaps 0.00 + grippers 1.00 + 1.00');   // no "-0.00"
});

test('rounded print size keeps exact half steps and clamps edits to the parts (TODO 385)', () => {
  assert.deepEqual(roundedSide(30.8, 8), { min: 30, cm: 31 });
  assert.equal(roundedSide(30.00000001, 0).cm, 30);
  assert.equal(roundedSide(30.50000001, 0).cm, 30.5);
  assert.equal(roundedSide(30.8, 8, 30.5).cm, 30.5);
  assert.equal(roundedSide(30.8, 8, 29).cm, 30);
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

test('jumbo view: counts from the current sheet, the better turn, parts turned with it', () => {
  const part = [[[0, 0], [100, 0], [100, 60], [0, 60]]];              // sheet mm, y up, at the sheet's bottom left
  const v = jumboView({ kind: 'sheet', jumboL: 123, jumboW: 42, sheetW: 410, sheetH: 140, perSheet: 6, partArea: 60, parts: part });
  assert.deepEqual([v.L, v.W, v.nL, v.nW, v.count, v.step, v.size], [123, 42, 3, 3, 9, [41, 14], [41, 14]]);
  assert.deepEqual(v.text, ['9 sheets (3 × 3) · Part use 62.7 % · wastage 0 cm²']);
  assert.equal(v.at.length, 9); assert.deepEqual(v.at[4], [41, 14]);
  assert.deepEqual(v.parts[0], [[0, 14], [10, 14], [10, 8], [0, 8]], 'y goes down');
  const t = jumboView({ kind: 'sheet', jumboL: 42, jumboW: 123, sheetW: 410, sheetH: 140, perSheet: 6, partArea: 60, parts: part });
  assert.deepEqual([t.nL, t.nW, t.step, t.size], [3, 3, [14, 41], [14, 41]]);
  assert.deepEqual(t.parts[0], [[0, 0], [0, 10], [6, 10], [6, 0]], 'a quarter turn, not a mirror');
});

test('jumbo view: a roll shows one sheet repeat until Roll length is typed; too big says so', () => {
  const o = { kind: 'roll', rollW: 100, sheetW: 315, sheetH: 125, perSheet: 6, partArea: 60 };
  const one = jumboView(o);
  assert.deepEqual([one.L, one.W, one.nL, one.nW, one.step, one.size], [31.5, 100, 1, 8, [31.5, 12.5], [31.5, 12.5]]);
  assert.equal(one.text[1], 'Type a roll length for the whole roll');
  const long = jumboView({ ...o, rollLen: 70 });
  assert.deepEqual([long.L, long.nL, long.nW, long.count, long.text.length], [70, 2, 8, 16, 1]);
  assert.equal(long.text[0], '16 sheets (2 × 8) · Part use 82.3 % · wastage 700 cm²', '70 cm at 31.5 a sheet: the leftover end is wastage');
  for (const big of [jumboView({ ...o, rollW: 10 }), jumboView({ ...o, rollLen: 5 }), jumboView({ kind: 'sheet', jumboL: 20, jumboW: 20, sheetW: 315, sheetH: 125, perSheet: 6, partArea: 60 })]) {
    assert.deepEqual([big.count, big.at, big.text], [0, [], ['Print sheet does not fit the jumbo']]);
  }
  const many = jumboView({ ...o, rollLen: 100000 });
  assert.deepEqual([many.count > 400, many.at.length], [true, 400], 'a long roll: counted whole, 400 sheets drawn');
});

test('jumbo view: a typed roll length ranks both turns over that length', () => {
  const o = { kind: 'roll', rollW: 100, sheetW: 315, sheetH: 125, perSheet: 6, partArea: 60 };
  const short = jumboView({ ...o, rollLen: 20 });
  assert.deepEqual([short.step, short.size, short.nL, short.nW], [[12.5, 33.33], [12.5, 31.5], 1, 3], 'only the 12.5 along turn fits 20 cm');
  assert.equal(jumboView({ ...o, rollLen: 40 }).count, 9, 'most parts: 9 turned against 8');
  const tie = jumboView({ ...o, rollLen: 100 });
  assert.deepEqual([tie.count, tie.step], [24, [12.5, 33.33]], '24 either way: the turn with less waste');
  // the same 20 x 25 cm cut both ways round: only one turn fits 20 cm
  assert.equal(jumboView({ ...o, sheetW: 200, sheetH: 250, rollLen: 20 }).count, 4);
});

test('TODO 386: roll lanes repeat over one metre and show width waste and the end of each lane', () => {
  const cut = { kind: 'roll', side: 'W', rollW: 123.5, strips: [
    { size: 82.5, w: 40.5, h: 27.5, turned: false, ups: 1, nW: 3 },
    { size: 41, w: 40.5, h: 27.5, turned: true, ups: 1, nW: 1 },
  ] };
  const v = jumboView({ kind: 'roll', rollW: 123.5, sheetW: 405, sheetH: 275, perSheet: 1, partArea: 40.5 * 27.5, cut });
  assert.deepEqual([v.L, v.count, v.cuts], [100, 9, [[0, 0, 81, 82.5], [0, 82.5, 82.5, 40.5]]]);
  assert.deepEqual(v.at.filter((p) => p[2] === 1), [[0, 82.5, 1], [27.5, 82.5, 1], [55, 82.5, 1]]);
  assert.equal(v.text[0], '11.05 sheets per m (7.41 + 3.64) · Part use 99.6 % · wastage 50 cm²');   // only the 0.5 cm of lane width; the end leftover is not waste
});

test('TODO 386: a lane sheet longer than 100 cm still draws one sheet per lane', () => {
  const cut = { kind: 'roll', side: 'W', rollW: 100, strips: [{ size: 60, w: 120, h: 60, turned: false, ups: 1, nW: 1 }] };
  const v = jumboView({ kind: 'roll', rollW: 100, sheetW: 1200, sheetH: 600, perSheet: 1, partArea: 100, cut });
  assert.deepEqual([v.L, v.count, v.cuts], [120, 1, [[0, 0, 120, 60]]]);
});

test('jumbo view page: one page after the print sheet page, on the chosen paper (A4 for a sheet-size print)', () => {
  const jumbo = jumboView({ kind: 'sheet', jumboL: 123, jumboW: 42, sheetW: 410, sheetH: 140, perSheet: 6, partArea: 60 });
  const fl = { items: [], layers: [], mats: [] }, src = { fl, factor: 1, sheetW: 410, sheetH: 140, name: 'x' };
  assert.equal(planPdf(src, { page: 'sheet' }).count, 1);
  const plan = planPdf({ ...src, jumbo }, { page: 'sheet' });
  assert.deepEqual(plan.pages.map((p) => [p.n, p.of, p.w, p.h, !!p.jumbo]), [[1, 2, 410, 140, false], [2, 2, 297, 210, true]]);
  const drawn = plan.build(1).cmds.filter((c) => c[0] === 'T').map((c) => c[2]);
  assert.equal(drawn.length, 3, 'the counts line and the two cm labels');
  assert.match(drawn[0], /^9 sheets/); assert.deepEqual(drawn.slice(1), ['123 cm', '42 cm']);
  assert.deepEqual(planPdf({ ...src, jumbo }, { page: 'check', checkPaper: 'A3' }).pages.map((p) => [p.w, p.h, !!p.jumbo]).at(-1), [420, 297, true]);
  assert.ok(plan.bytes().length > 500);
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

test('TODO 376: a need 0.004 mm over the jumbo still fits, never as a sheet bigger than the division', () => {
  // his case: 2 x 306.502 + 5 + 2 extra + 30 grippers = 650.004 mm on a 65 x 40 cm jumbo
  const needW = needCm(2, 306.502, 5, [15, 15], [{ after: 1, mm: 2 }]), needH = needCm(3, 119.85, 5, [15, 15]);
  assert.ok(needW > 65 && needW - 65 < 0.001, String(needW));
  assert.deepEqual(fitDivision(65, needW), { n: 1, cm: 65 });
  assert.deepEqual(sheetPlans({ jumboL: 65, jumboW: 40, needW, needH, perSheet: 6, partArea: 1 }).map((p) => [p.w, +p.h.toFixed(2), p.sheets]), [[65, 40, 1]]);
  assert.equal(fitDivision(65, 65.002), null, '0.02 mm over is a real overflow');
});

test('TODO 376: a real overflow says by how much, for the closer turn; rolls too', () => {
  assert.deepEqual(jumboOver({ jumboL: 65, jumboW: 40, needW: 65.03, needH: 39 }), { mm: 0.3, side: 'width' });
  assert.deepEqual(jumboOver({ jumboL: 65, jumboW: 40, needW: 39, needH: 65.5 }), { mm: 5, side: 'height' }, 'turned is closer');
  assert.deepEqual(jumboOver({ jumboL: 20, jumboW: 20, needW: 31, needH: 12.5 }), { mm: 110, side: 'width' });
  assert.equal(rollOver({ rollW: 10, needW: 31, needH: 12.5 }), 25);
});

test('TODO 395: the Jumbo preview keeps a packed roll row’s width across the roll', () => {
  const v = planJumbo({ kind: 'roll', base: { rollW: 42 }, w: 14, h: 10, ups: 3 });
  assert.deepEqual([v.L, v.W, v.count], [10, 42, 3]);
  assert.deepEqual(v.shapes[0].size, [10, 14]);
});

test('TODO 395: the Jumbo preview keeps both strips and their own print sizes', () => {
  const base = { jumboL: 30, jumboW: 10 };
  const cut = { ...base, kind: 'sheet', side: 'L', strips: [
    { size: 20, w: 10, h: 5, nL: 2, nW: 2, ups: 4 },
    { size: 10, w: 5, h: 10, nL: 2, nW: 1, ups: 2 },
  ] };
  const v = planJumbo({ kind: 'sheet', base, w: 10, h: 5, ups: 4, cut });
  assert.deepEqual(v.strips, [[0, 0, 20, 10], [20, 0, 10, 10]]);
  assert.deepEqual(v.shapes.map((s) => s.size), [[10, 5], [5, 10]]);
  assert.equal(v.count, 6);
});
