// web/autoplandlg.js (TODO 364e1, 364e2): the typed fields → the engine's input and count, a plan → its table cells and the
// layout settings it sets, and the saved fields read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanDefaults, autoPlanInput, planCells, autoPlanTyped, planSettings, stripsDiffer, autoPlanRun, autoPlanStale, autoPlanRule, manyInput, manyCells, thisSheetInput, manySettings, autoPlanManyRun, sameParts, sheetBase } from './web/autoplandlg.js';
import { autoPlan } from './web/autoplan.js';
import { stepRepeat } from './web/layout.js';
import { newLayout, layoutRaw, layoutFromRaw } from './web/layoutdoc.js';
import { writeDxf } from './web/dxf-write.js';
import { readDxf } from './web/drawing.js';

const BASE = { partL: 215, partW: 24.76, partArea: 53.2, jumboL: 123, jumboW: 42, rollW: 74 };
const typed = (over = {}) => ({ ...autoPlanDefaults({ gapX: 8, gapY: 8, grip: 15 }), ...over });
const r = (min, max = min) => ({ min: String(min), max: String(max), step: '1' });

test('defaults: ups 1-10, the layout gaps and grippers, no extra gap, no machine max, split off, strip step 5', () => {
  const t = typed();
  assert.deepEqual([t.upsAcross, t.upsAlong, t.gapX, t.grip, t.extraY], [r(1, 10), r(1, 10), r(8), r(15), r(0)]);
  assert.deepEqual([t.machineL, t.machineW, t.split, t.strips, t.stripStep], ['', '', false, '2', '5']);
  const { input, total } = autoPlanInput(BASE, t);
  assert.equal(total, 200);                                      // 100 combinations on the sheet and on the roll
  assert.deepEqual([input.machineL, input.machineW, input.gapX], [0, 0, { min: 8, max: 8, step: 1 }]);
});

test('an empty or refused field gives the reason', () => {
  const bad = (over, message) => assert.throws(() => autoPlanInput(BASE, typed(over)), { name: 'RangeError', message });
  bad({ gapX: { min: '', max: '8', step: '1' } }, 'Gap X: give min, max and step');
  bad({ upsAcross: r(3, 2) }, 'Ups across: min is more than max');
  bad({ machineL: 'abc', machineW: '40' }, 'Machine max: a size in cm, or leave both empty');
  bad({ machineL: '50' }, 'Machine max needs both a length and a width');
  bad({ split: true, strips: '5' }, 'Strips per side: 2, 3 or 4');
  bad({ split: true, stripStep: '0.5' }, 'Strip step: 1 cm or more');
});

test('split: more combinations; a cut list too long to count is refused before it is built', () => {
  const on = typed({ split: true });
  assert.ok(autoPlanInput(BASE, on).total > autoPlanInput(BASE, typed()).total);
  assert.throws(() => autoPlanInput({ ...BASE, jumboL: 10000 }, { ...on, strips: '4', stripStep: '1' }), { message: /Too many cuts/ });
});

test("planCells: the engine's own sheet and roll plans, split strips a line each", () => {
  const { input } = autoPlanInput(BASE, typed({ upsAcross: r(2), upsAlong: r(8), extraY: r(7) }));
  const { sheet, roll } = autoPlan(input);
  const s = planCells('sheet', sheet[0]), ro = planCells('roll', roll[0]);
  assert.equal(s.length, 7);
  assert.deepEqual([s[0], s[2], s[3], s[4]], [['Sheet'], ['2 × 8'], ['8 × 8 + 7'], ['15']]);
  assert.deepEqual(s[5], [`${sheet[0].parts} per jumbo`]);
  assert.match(s[6][0], /^\d+ cm²$/);
  assert.deepEqual(ro[0], ['Roll']);
  assert.match(ro[5][0], /^\d+\.\d per m$/);
  assert.match(ro[6][0], /^\d+\.\d %$/);

  const cut = autoPlan({ ...input, split: true, strips: 2, stripStep: 5 }).sheet.find((p) => p.strips.length === 2);
  const c = planCells('sheet', cut);
  assert.equal(c[1].length, 2);
  assert.match(c[1][0], /^[LW] strip [\d.]+ cm: \d+\.\d × \d+\.\d$/);
});

test('planSettings: a row sets sheet, grippers, gaps, ups, extra gaps and Rotate 0, and its grid fits that sheet', () => {
  const { input } = autoPlanInput(BASE, typed({ upsAcross: r(2), upsAlong: r(8), extraY: r(7) }));
  const s = planSettings(autoPlan(input).sheet[0]);
  assert.deepEqual([s.gapX, s.gapY, s.gripTop, s.gripRight, s.gripBottom, s.gripLeft, s.cols, s.rows], [8, 8, 15, 15, 15, 15, 2, 8]);
  assert.deepEqual([s.fit, s.rotate, s.extraCols, s.extraRows], [false, '0', [], [{ after: 4, mm: 7 }]]);
  assert.equal(stepRepeat({ ...s, partW: BASE.partL, partH: BASE.partW }).fits, true);
});

test('planSettings: a need with decimals is rounded up, never under; a step-built gap is tidied', () => {
  const strip = { w: 31.00039, h: 6, grip: 0, gapX: 8.299999999999999, gapY: 5, cols: 3, rows: 1, extraCols: [], extraRows: [] };
  const s = planSettings({ strips: [strip] });
  assert.deepEqual([s.sheetW, s.sheetH, s.gapX], [310.01, 60, 8.3]);
});

test('planSettings: strips alike give one set; strips that differ give each its own; too many ups says why not', () => {
  const one = r(1);
  const { input } = autoPlanInput({ partL: 100, partW: 60, jumboL: 400, jumboW: 42, rollW: 0 }, typed({ upsAcross: one, upsAlong: one, gapX: r(5), gapY: r(5), grip: r(0), split: true }));
  const { sheet } = autoPlan(input);
  const alike = sheet.find((p) => p.strips.length === 2 && p.sizes === 1), uneven = sheet.find((p) => p.sizes === 2);
  assert.deepEqual([planSettings(alike).sheetW, planSettings(alike).sheetH], [125, 60]);
  assert.deepEqual([stripsDiffer(alike), stripsDiffer(uneven)], [false, true]);
  assert.notDeepEqual(planSettings(uneven, 0), planSettings(uneven, 1));
  assert.equal(planSettings(uneven, 1).sheetW, Math.ceil(uneven.strips[1].w * 1000 - 1e-6) / 100);
  assert.throws(() => planSettings({ strips: [{ ...alike.strips[0], cols: 200, rows: 200 }] }), { name: 'RangeError', message: /Too many ups/ });
});

test('TODO 372: the run is saved with the layout and read back; an old file or a damaged run gives none', () => {
  const { input } = autoPlanInput(BASE, typed({ split: true }));
  const { sheet, roll } = autoPlan(input);
  const run = { base: BASE, sheet, roll, pct: 100, status: 'Done', on: { kind: 'sheet', i: 1 } };
  const lay = newLayout('L');
  const open = () => layoutFromRaw(readDxf(writeDxf(layoutRaw(lay))), 'L').autoPlan;
  lay.autoPlan = { ...typed(), run };
  const back = autoPlanRun(open().run);
  assert.ok(back.sheet.length > 1 && back.roll.length > 0);
  assert.deepEqual(back, JSON.parse(JSON.stringify(run)));
  assert.deepEqual(planCells('sheet', back.sheet[1]), planCells('sheet', sheet[1]));

  assert.equal(autoPlanRun(undefined), null);                    // a layout from before
  const broken = (change) => { const copy = JSON.parse(JSON.stringify(run)); change(copy); return autoPlanRun(copy); };
  assert.equal(broken((c) => { delete c.roll; }), null);
  assert.equal(broken((c) => { c.sheet[0] = null; }), null);
  assert.equal(broken((c) => { c.sheet[0].strips = []; }), null);
  assert.equal(broken((c) => { c.sheet[0].strips[0].w = 'wide'; }), null);
  assert.equal(broken((c) => { c.sheet[0].strips[0].cols = 1.5; }), null);
  assert.equal(broken((c) => { c.roll[0].strips[0].extraRows = [null]; }), null);
  assert.equal(broken((c) => { c.sheet[0].side = '<b>'; }), null);
});

test('TODO 372: stale only when the part or the jumbo changed, not on float noise', () => {
  const run = { base: BASE };
  assert.equal(autoPlanStale(run, { ...BASE }), false);
  assert.equal(autoPlanStale(run, { ...BASE, partL: BASE.partL + 1e-6 }), false);
  for (const key of Object.keys(BASE)) assert.equal(autoPlanStale(run, { ...BASE, [key]: BASE[key] + 1 }), true, key);
  assert.equal(autoPlanStale({}, BASE), true);
});

test('TODO 373a: print size ranges and Max sets go to the search; blank = no limit; Max sets only in Sets mode', () => {
  const d = typed();
  assert.deepEqual([d.mode, d.maxSets, d.turns, d.turnStep, d.printL, d.upsAll], ['fill', '', 'all', '90', { min: '0', max: '' }, { min: '', max: '' }]);
  const input = (over) => autoPlanInput(BASE, typed(over)).input;
  assert.deepEqual([input().printL, input().printW, input().maxUps], [{ min: 0, max: 0 }, { min: 0, max: 0 }, undefined]);
  assert.deepEqual(input({ printW: { min: '', max: '45.5' } }).printW, { min: 0, max: 45.5 });
  assert.equal(input({ mode: 'sets', maxSets: '3' }).maxUps, 3);
  assert.equal(input({ mode: 'sets' }).maxUps, undefined);
  assert.equal(input({ mode: 'fill', maxSets: '3' }).maxUps, undefined);
  const bad = (over, message) => assert.throws(() => input(over), { name: 'RangeError', message });
  bad({ printL: { min: '50', max: '40' } }, 'Print size L: min is more than max');
  bad({ printW: { min: 'x', max: '' } }, 'Print size W: a size in cm, or leave it empty');
  bad({ mode: 'sets', maxSets: '0' }, 'Max sets: a whole number from 1, or leave it empty');
  const { sheet } = autoPlan(input({ mode: 'sets', maxSets: '4' }));
  assert.ok(sheet.length > 0 && sheet.every((p) => p.strips[0].cols * p.strips[0].rows <= 4));
  assert.deepEqual(autoPlanRule('printL', 'max'), { step: 0.5, lo: 0 });
  assert.deepEqual(autoPlanRule('maxSets'), { step: 1, lo: 1 });
  const run = { base: BASE, partId: 'p1', sheet: [], roll: [], pct: 100, status: 'Done' };
  assert.equal(autoPlanRun(run).partId, 'p1');
  assert.equal('partId' in autoPlanRun({ ...run, partId: 7 }), false);
});

test('autoPlanTyped: saved fields over the defaults; nothing saved, unknown or of the wrong type = the default', () => {
  const d = autoPlanDefaults({ gapX: 8, gapY: 8, grip: 15 });
  assert.deepEqual(autoPlanTyped(d, undefined), d);
  const got = autoPlanTyped(d, { split: true, strips: 3, machineL: '90', upsAcross: { min: '2', max: null }, gapX: 'x', odd: '1' });
  assert.deepEqual(got, { ...d, split: true, machineL: '90', upsAcross: { ...d.upsAcross, min: '2' } });
});

test('TODO 373b: the typed fields for several parts: the tightest gap and gripper, the limits on all parts, Mode and Turns; a row as cells', () => {
  const jumbo = { jumboL: 123, jumboW: 42, rollW: 74 }, input = (over) => manyInput(jumbo, typed({ gapX: r(3, 9), gapY: r(5), ...over }));
  assert.deepEqual(input(), { ...jumbo, machineL: 0, machineW: 0, printL: { min: 0, max: 0 }, printW: { min: 0, max: 0 }, gap: 5, grip: 15,
    mode: 'fill', maxSets: 0, rotations: [0, 90, 180, 270], minParts: 0, maxParts: 0 });
  const sets = input({ mode: 'sets', maxSets: '2', turns: 'free', upsAll: { min: '3', max: '12' } });
  assert.deepEqual([sets.maxSets, sets.rotations, sets.minParts, sets.maxParts], [2, 'free', 3, 12]);
  assert.deepEqual(input({ turnStep: '100' }).rotations, [0, 100, 200, 300]);
  assert.deepEqual(input({ turnStep: '180' }).rotations, [0, 180]);
  assert.equal(input({ turnStep: '1' }).rotations.length, 360);
  assert.equal(input({ turns: 'free', turnStep: 'x' }).rotations, 'free');
  assert.deepEqual(autoPlanRule('turnStep'), { step: 1, lo: 1, hi: 180 });
  const bad = (over, message) => assert.throws(() => input(over), { name: 'RangeError', message });
  bad({ upsAll: { min: '5', max: '4' } }, 'Ups (all parts): min is more than max');
  bad({ grip: r(-1) }, 'Grippers: give a min of 0 or more');
  bad({ machineL: '50' }, 'Machine max needs both a length and a width');
  for (const turnStep of ['0', '181', '1.5', '']) bad({ turnStep }, 'Angle step: a whole number of degrees from 1 to 180');
  const row = { kind: 'roll', w: 25, h: 30.5, counts: [7, 4], total: 11, sets: 4, waste: 13.46 };
  assert.deepEqual(manyCells('fill', row, ['A', 'B']), [['25.0 × 30.5', 'Roll'], ['11 parts', '7 + 4'], ['13.5 %'], 'A 7, B 4']);
  assert.deepEqual(manyCells('sets', row, ['A', 'B'])[1], ['4 sets = 4 of each']);
  assert.deepEqual(manyCells('fill', { ...row, kind: 'this', w: 100, h: 70 }, ['A', 'B'])[0], ['This sheet', '100.0 × 70.0']);
});

const SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10]];
const SHEET = { w: 1000, h: 700, area: { x: 10, y: 20, w: 980, h: 660 }, fixed: [SQUARE] };

test('TODO 373c: This sheet takes gap, Mode, Turns and the Ups limits; print size ranges, Machine max and Grippers are not read', () => {
  const input = thisSheetInput(SHEET, typed({ mode: 'sets', maxSets: '2', gapX: r(4), gapY: r(6), printL: { min: '9', max: '1' }, machineL: 'x', grip: r(-1) }));
  assert.deepEqual(input, { sheet: { w: 100, h: 70, area: SHEET.area, fixed: SHEET.fixed }, gap: 6, mode: 'sets', maxSets: 2, rotations: [0, 90, 180, 270], minParts: 0, maxParts: 0 });
});

test('TODO 373c: a print size row sets the sheet (cm to mm), grippers and gap; This sheet sets nothing', () => {
  assert.deepEqual(manySettings({ gap: 3, grip: 10 }, { kind: 'roll', w: 24.6, h: 30.5 }), { sheetW: 246, sheetH: 305, gripTop: 10, gripRight: 10, gripBottom: 10, gripLeft: 10, gapX: 3, gapY: 3 });
  assert.equal(manySettings({ gap: 3, grip: 0 }, { kind: 'this', w: 100, h: 70 }), null);
});

test('TODO 373c: a many-part run is saved with the layout with every placement and read back; a damaged one gives none', () => {
  const row = { kind: 'sheet', w: 30, h: 21, counts: [1, 1], total: 2, sets: 0, waste: 41.5, placements: [{ partId: 'a', x: 10, y: 10, rot: 0 }, { partId: 'b', x: 120, y: -3.5, rot: 217 }] };
  const run = { base: { jumboL: 123, jumboW: 42, rollW: 0 }, parts: [{ id: 'a', w: 100, h: 60 }, { id: 'b', w: 50, h: 40 }], mode: 'fill', names: ['Plan A', '<b>'], gap: 3, grip: 10,
    rows: [row], pct: 100, status: 'Done', on: 0, latest: true };
  const lay = newLayout('L');
  lay.autoPlan = { ...typed(), many: run };
  assert.deepEqual(autoPlanManyRun(layoutFromRaw(readDxf(writeDxf(layoutRaw(lay))), 'L').autoPlan.many), run);
  assert.equal(autoPlanManyRun(undefined), null);
  const broken = (change) => { const copy = JSON.parse(JSON.stringify(run)); change(copy); return autoPlanManyRun(copy); };
  for (const change of [(c) => { delete c.rows; }, (c) => { c.rows = Array(11).fill(row); }, (c) => { c.rows[0] = null; }, (c) => { c.rows[0].kind = '<b>'; }, (c) => { c.rows[0].w = 0; },
    (c) => { c.rows[0].counts = [1]; }, (c) => { c.rows[0].placements[0].partId = 'z'; }, (c) => { c.rows[0].placements[1].x = 'left'; }, (c) => { c.rows[0].placements[1] = null; },
    (c) => { c.parts[0].w = -1; }, (c) => { c.names = ['a']; }, (c) => { c.mode = 'x'; }, (c) => { delete c.base; }, (c) => { c.gap = -1; }]) assert.equal(broken(change), null, String(change));
  assert.equal('on' in broken((c) => { c.on = 'x'; }), false);
});

test('TODO 373c: another part set or size is not the same parts; This sheet is stale once what is on it changes', () => {
  const saved = [{ id: 'a', w: 100, h: 60 }, { id: 'b', w: 50, h: 40 }];
  assert.equal(sameParts(saved, [{ id: 'b', w: 50.000001, h: 40 }, { id: 'a', w: 100, h: 60 }]), true);
  for (const chosen of [saved.slice(0, 1), [saved[0], { id: 'c', w: 50, h: 40 }], [saved[0], { id: 'b', w: 50, h: 41 }], [...saved, { id: 'c', w: 1, h: 1 }]]) assert.equal(sameParts(saved, chosen), false, JSON.stringify(chosen));
  const run = { base: sheetBase(SHEET) }, moved = (fixed) => autoPlanStale(run, sheetBase({ ...SHEET, fixed }));
  assert.equal(moved([SQUARE.map(([x, y]) => [x + 1e-7, y])]), false);
  assert.equal(moved([SQUARE.map(([x, y]) => [x + 5, y])]), true);
  assert.equal(moved([SQUARE, SQUARE]), true);
  assert.equal(moved([]), true);
  assert.equal(autoPlanStale(run, sheetBase({ ...SHEET, area: { ...SHEET.area, w: 900 } })), true);
});
