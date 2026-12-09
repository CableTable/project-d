// web/autoplandlg.js (TODO 364e1, 364e2): the typed fields → the engine's input and count, a plan → its table cells and the
// layout settings it sets, and the saved fields read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanDefaults, autoPlanInput, planCells, autoPlanTyped, planSettings, stripsDiffer, autoPlanRun, autoPlanStale, autoPlanRule, manyInput, manyCells, thisSheetInput, manySettings, autoPlanManyRun, sameParts, sheetBase, stripCutOf, stripLayouts, partMatches, partsHeading, canMinimise, planClock, planChipText, minimisedPlan, autoPlanFull, saveAutoPlanFull } from './web/autoplandlg.js';
import { autoPlan } from './web/autoplan.js';
import { stepRepeat } from './web/layout.js';
import { jumboView } from './web/printsize.js';
import { newLayout, layoutRaw, layoutFromRaw, cleanSettings, gridOf } from './web/layoutdoc.js';
import { writeDxf } from './web/dxf-write.js';
import { readDxf } from './web/drawing.js';

const BASE = { partL: 215, partW: 24.76, partArea: 53.2, jumboL: 123, jumboW: 42, rollW: 74 };
const typed = (over = {}) => ({ ...autoPlanDefaults({ gapX: 8, gapY: 8, grip: 15 }), ...over });
const r = (min, max = min) => ({ min: String(min), max: String(max), step: '1' });

test('defaults: ups 1-10, the layout gaps and grippers, no extra gap, no print size limit, multiple print sizes off, strip step 5', () => {
  const t = typed();
  assert.deepEqual([t.upsAcross, t.upsAlong, t.gapX, t.grip, t.extraY], [r(1, 10), r(1, 10), r(8), r(15), r(0)]);
  assert.deepEqual([t.printL, t.printW, t.multi, t.strips, t.stripStep], [{ min: '0', max: '' }, { min: '0', max: '' }, false, '2', '5']);
  assert.equal('machineL' in t || 'machineW' in t, false);
  const { input, total } = autoPlanInput(BASE, t);
  assert.equal(total, 200);                                      // 100 combinations on the sheet and on the roll
  assert.deepEqual([input.printL, input.printW, input.gapX], [{ min: 0, max: 0 }, { min: 0, max: 0 }, { min: 8, max: 8, step: 1 }]);
  assert.equal('machineL' in input || 'machineW' in input, false);
});

test('an empty or refused field gives the reason', () => {
  const bad = (over, message) => assert.throws(() => autoPlanInput(BASE, typed(over)), { name: 'RangeError', message });
  bad({ gapX: { min: '', max: '8', step: '1' } }, 'Gap X: give min, max and step');
  bad({ upsAcross: r(3, 2) }, 'Ups across: min is more than max');
  bad({ printL: { min: '0', max: 'abc' } }, 'Print size L: a size in cm, or leave it empty');
  bad({ printW: { min: '5', max: '4' } }, 'Print size W: min is more than max');
  bad({ multi: true, strips: '5' }, 'Strips per side: 2, 3 or 4');
  bad({ multi: true, stripStep: '0.5' }, 'Strip step: 1 cm or more');
});

test('multi: more combinations; a cut list too long to count is refused before it is built', () => {
  const on = typed({ multi: true });
  assert.ok(autoPlanInput(BASE, on).total > autoPlanInput(BASE, typed()).total);
  assert.throws(() => autoPlanInput({ ...BASE, jumboL: 10000 }, { ...on, strips: '4', stripStep: '1' }), { message: /Too many cuts/ });
});

test("planCells: the engine's own sheet and roll plans; strips of different sizes say how many of each", () => {
  const { input } = autoPlanInput(BASE, typed({ upsAcross: r(2), upsAlong: r(8), extraY: r(7) }));
  const { sheet, roll } = autoPlan(input);
  const s = planCells('sheet', sheet[0]), ro = planCells('roll', roll[0]);
  assert.equal(s.length, 9);
  assert.deepEqual([s[1], s[3], s[4], s[5]], [['Sheet'], ['2 × 8 (16)'], ['8 × 8 + 7'], ['15']]);
  const ups = (cols, rows) => planCells('sheet', { ...sheet[0], strips: [{ ...sheet[0].strips[0], cols, rows }] })[3];
  assert.deepEqual([ups(3, 4), ups(1, 1)], [['3 × 4 (12)'], ['1 × 1 (1)']]);
  assert.deepEqual(s[6], [`${sheet[0].parts} per jumbo`]);
  assert.match(s[7][0], /^\d+ cm²$/);
  assert.deepEqual(ro[1], ['Roll']);
  assert.match(ro[6][0], /^\d+(?:\.\d{1,2})? per m$/);
  assert.match(ro[7][0], /^\d+\.\d %$/);
  for (const cells of [s, ro]) {
    assert.match(cells[0][0], /^\d+\.\d %$/);
    assert.match(cells[8][0], /^\d+\.\d %$/);
  }

  const cut = autoPlan({ ...input, multi: true, strips: 2, stripStep: 5 }).sheet.find((p) => p.sizes === 2);
  const c = planCells('sheet', cut);
  assert.equal(c[2].length, 1);
  assert.match(c[2][0], /^[\d.]+x[\d.]+ x\d+ \+ [\d.]+x[\d.]+ x\d+$/);
  assert.equal(c[3].length, 2);
});

// TODO 374: 600 x 400 mm part, 1 up, no gaps: the print sheet is 60 x 40 cm
const oneSize = (jumbo, w = 600, h = 400) => {
  const one = r(1), base = { partL: w, partW: h, jumboL: 0, jumboW: 0, rollW: 0, ...jumbo };
  return { base, ...autoPlan(autoPlanInput(base, typed({ upsAcross: one, upsAlong: one, gapX: r(0), gapY: r(0), grip: r(0) })).input) };
};

test('TODO 374: a one-size cut row says the print size once and the sheets per jumbo with the split; no strip buttons', () => {
  const { sheet } = oneSize({ jumboL: 100, jumboW: 200 });
  const c = planCells('sheet', sheet[0]);
  assert.deepEqual([c[2], c[6]], [['60.00 × 40.00 (60.0 × 40.0)'], ['8 per jumbo', '8 = 5 + 3 sheets']]);
  assert.equal(stripsDiffer(sheet[0]), false);
  const p = oneSize({ rollW: 100 }, 400, 600).roll.find((p) => p.side);
  assert.deepEqual(planCells('roll', p)[6], ['4.17 per m', '4.17 = 2.5 + 1.67 sheets per m']);
});

test('TODO 374: a turned print sheet is the same print size; another grid is not', () => {
  const s = { w: 60, h: 40, grip: 0, gapX: 0, gapY: 0, cols: 1, rows: 1, extraCols: [], extraRows: [] };
  assert.equal(stripsDiffer({ strips: [s, { ...s, w: 40, h: 60 }] }), false);
  assert.equal(stripsDiffer({ strips: [s, { ...s, w: 40, h: 60, cols: 2 }] }), true);
  assert.deepEqual(stripLayouts({ strips: [s, { ...s, w: 50 }, { ...s, w: 40, h: 60 }, { ...s, w: 50 }] }).map((x) => [x.k, x.set.sheetW]), [[0, 600], [1, 500]]);
});

test('TODO 374: the strip cut kept in the layout is saved, reopened and drawn on the Jumbo view; a changed jumbo or sheet draws as before', () => {
  const { base, sheet } = oneSize({ jumboL: 100, jumboW: 200 });
  const cut = stripCutOf('sheet', sheet[0], base);
  assert.deepEqual(cut.strips, [{ size: 60, w: 60, h: 40, turned: false, ups: 1, nL: 1, nW: 5 }, { size: 40, w: 60, h: 40, turned: true, ups: 1, nL: 1, nW: 3 }]);
  const lay = newLayout('L');
  Object.assign(lay.s, { jumboL: 100, jumboW: 200, sheetW: 600, sheetH: 400, stripCut: cut });
  const back = layoutFromRaw(readDxf(writeDxf(layoutRaw(lay))), 'L').s;
  assert.deepEqual(back.stripCut, cut);
  assert.equal(cleanSettings({ stripCut: { ...cut, strips: [{ ...cut.strips[0], size: '<b>' }, cut.strips[1]] } }).stripCut, null);
  assert.equal(cleanSettings({}).stripCut, null);

  const poly = [[0, 0], [600, 0], [600, 400]];                     // sheet mm, y up
  const opts = { kind: 'sheet', jumboL: 100, jumboW: 200, sheetW: 600, sheetH: 400, perSheet: 1, partArea: 2400, parts: [poly], cut: back.stripCut };
  const v = jumboView(opts);
  assert.deepEqual([v.count, v.strips, v.cuts], [8, [[0, 0, 60, 200], [60, 0, 40, 200]], [[0, 0, 60, 200], [60, 0, 40, 180]]]);
  assert.deepEqual(v.at, [0, 40, 80, 120, 160].map((y) => [0, y, 0]).concat([0, 60, 120].map((y) => [60, y, 1])));
  assert.deepEqual(v.shapes.map((x) => x.size), [[60, 40], [40, 60]]);
  assert.deepEqual(v.shapes.map((x) => x.parts), [[[[0, 40], [60, 40], [60, 0]]], [[[0, 0], [0, 60], [40, 60]]]]);     // the second turned a quarter
  assert.deepEqual(v.text, ['8 sheets (5 + 3) · Part use 96.0 % · wastage 800 cm²']);
  for (const change of [{ jumboW: 210 }, { sheetW: 500 }, { cut: null }]) assert.equal(jumboView({ ...opts, ...change }).strips, undefined);

  const roll = oneSize({ rollW: 100 }, 400, 600), rollCut = stripCutOf('roll', roll.roll.find((p) => p.side), roll.base);
  const o = { kind: 'roll', rollW: 100, sheetW: 400, sheetH: 600, perSheet: 1, partArea: 2400, cut: rollCut };
  const per = jumboView(o);
  assert.deepEqual([per.L, per.strips.map((x) => x[3]), per.text[0]], [100, [60, 40], '4.17 sheets per m (2.5 + 1.67) · Part use 100.0 % · wastage 0 cm²']);
  assert.equal(jumboView({ ...o, rollLen: 120 }).count, 5);        // 3 of the 60 cm strip's, 2 of the 40 cm one's
  assert.equal(stripCutOf('sheet', { side: null, strips: [{}] }, base), null);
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
  const { input } = autoPlanInput({ partL: 100, partW: 60, jumboL: 400, jumboW: 42, rollW: 0 }, typed({ upsAcross: one, upsAlong: one, gapX: r(5), gapY: r(5), grip: r(0), multi: true }));
  const { sheet } = autoPlan(input);
  const alike = sheet.find((p) => p.strips.length === 2 && p.sizes === 1), uneven = sheet.find((p) => p.sizes === 2);
  assert.deepEqual([planSettings(alike).sheetW, planSettings(alike).sheetH], [125, 60]);
  assert.deepEqual([stripsDiffer(alike), stripsDiffer(uneven)], [false, true]);
  assert.notDeepEqual(planSettings(uneven, 0), planSettings(uneven, 1));
  assert.equal(planSettings(uneven, 1).sheetW, Math.ceil(uneven.strips[1].w * 1000 - 1e-6) / 100);
  assert.throws(() => planSettings({ strips: [{ ...alike.strips[0], cols: 200, rows: 200 }] }), { name: 'RangeError', message: /Too many ups/ });
});

test('TODO 372: the run is saved with the layout and read back; an old file or a damaged run gives none', () => {
  const { input } = autoPlanInput(BASE, typed({ multi: true }));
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
  assert.equal(broken((c) => { delete c.sheet[0].scrapPct; }), null);
  assert.equal(broken((c) => { delete c.roll[0].scrapPct; }), null);
  assert.equal(broken((c) => { delete c.sheet[0].utilPct; }), null);
  assert.equal(broken((c) => { delete c.roll[0].utilPct; }), null);
  assert.equal(broken((c) => { c.sheet[0] = null; }), null);
  assert.equal(broken((c) => { c.sheet[0].strips = []; }), null);
  assert.equal(broken((c) => { c.sheet[0].strips[0].w = 'wide'; }), null);
  assert.equal(broken((c) => { c.sheet[0].strips[0].cols = 1.5; }), null);
  assert.equal(broken((c) => { c.roll[0].strips[0].extraRows = [null]; }), null);
  assert.equal(broken((c) => { c.sheet[0].side = '<b>'; }), null);
});

test('TODO 386 fix 4: a saved roll run of 12 rows reopens (10 equal + up to 3 unequal), 14 rows and 11 jumbo rows do not', () => {
  const { sheet, roll } = autoPlan(autoPlanInput(BASE, typed({ multi: true })).input);
  const run = (s, r) => ({ base: BASE, sheet: Array(s).fill(sheet[0]), roll: Array(r).fill(roll[0]), pct: 100, status: 'Done' });
  assert.equal(autoPlanRun(run(10, 12))?.roll.length, 12);
  assert.equal(autoPlanRun(run(10, 14)), null);
  assert.equal(autoPlanRun(run(11, 1)), null);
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

test('TODO 394: Sets rows show the saved count in a set and one-part ups round down', () => {
  const row = { kind: 'sheet', w: 20, h: 10, counts: [2, 2, 4, 2, 2], total: 12, sets: 2, waste: 0, utilPct: 90, scrapPct: 10 };
  const names = ['A', 'B', 'C', 'D', 'E'];
  assert.deepEqual(manyCells('sets', row, names, [1, 1, 2, 1, 1]).slice(2), [['2 sets (12 parts)'], ['10.0 %'], 'A 2, B 2, C 4, D 2, E 2']);
  assert.deepEqual(manyCells('sets', row, names, [1, 1, 1, 1, 1])[2], ['2 sets = 2 of each']);
  const many = { base: {}, parts: names.map((id) => ({ id, w: 20, h: 20 })), mode: 'sets', names, gap: 0, grip: 0, rows: [] };
  assert.deepEqual(autoPlanManyRun({ ...many, perSet: [1, 1, 2, 1, 1] }).perSet, [1, 1, 2, 1, 1]);
  assert.equal(autoPlanManyRun(many).perSet, undefined);
  assert.equal(autoPlanManyRun({ ...many, perSet: [1, 1, 2.5, 1, 1] }).perSet, undefined);

  const base = { partL: 20, partW: 20, jumboL: 6, jumboW: 6 };
  const fields = typed({ mode: 'sets', upsAcross: r(3), upsAlong: r(3), gapX: r(0), gapY: r(0), grip: r(0) });
  const { input } = autoPlanInput(base, { ...fields, maxSets: '4' }, 2);
  assert.equal(input.maxUps, 8);
  const plans = autoPlan(input), [plan] = plans.sheet;
  assert.equal(plan.parts, 8);
  assert.deepEqual(planCells('sheet', plan, undefined, 2)[3], ['3 × 3 (8) = 4 sets']);
  assert.equal(autoPlan(autoPlanInput(base, fields, 2).input).sheet[0].parts, 8);
  assert.deepEqual(autoPlan(autoPlanInput(base, { ...fields, maxSets: '3' }, 2).input).sheet, []);
  assert.equal(autoPlanRun({ ...plans, perSet: 2 }).perSet, 2);

  const lay = newLayout('Whole sets');
  lay.parts.a = { w: 20, h: 20 };
  lay.s = cleanSettings({ ...lay.s, ...planSettings(plan, 0, 2), gridPart: 'a' });
  assert.deepEqual([lay.s.gridPerSet, gridOf(lay).count], [2, 8]);
});

test('autoPlanTyped: saved fields over the defaults; nothing saved, unknown or of the wrong type = the default', () => {
  const d = autoPlanDefaults({ gapX: 8, gapY: 8, grip: 15 });
  assert.deepEqual(autoPlanTyped(d, undefined), d);
  const got = autoPlanTyped(d, { multi: true, split: true, strips: 3, printL: { min: '0', max: '90' }, upsAcross: { min: '2', max: null }, gapX: 'x', odd: '1' });
  assert.deepEqual(got, { ...d, multi: true, printL: { min: '0', max: '90' }, upsAcross: { ...d.upsAcross, min: '2' } });
});

test('TODO 378: a layout file saved with Machine max (machineL / machineW) opens without them and the dialog still reads its fields', () => {
  const lay = newLayout('L');
  lay.autoPlan = { ...typed({ multi: true }), machineL: '65', machineW: '40' };
  const saved = layoutFromRaw(readDxf(writeDxf(layoutRaw(lay))), 'L').autoPlan;
  assert.deepEqual([saved.machineL, saved.machineW], ['65', '40']);          // the file still holds them
  const got = autoPlanTyped(autoPlanDefaults({ gapX: 8, gapY: 8, grip: 15 }), saved);
  assert.equal('machineL' in got || 'machineW' in got, false);
  assert.equal(got.multi, true);
  const { input } = autoPlanInput(BASE, got);
  assert.equal('machineL' in input || 'machineW' in input, false);
});

test('TODO 373b: the typed fields for several parts: gap and gripper ranges, the limits on all parts, Mode and Turns; a row as cells', () => {
  const jumbo = { jumboL: 123, jumboW: 42, rollW: 74 }, input = (over) => manyInput(jumbo, typed({ gapX: r(3, 9), gapY: r(5), ...over }));
  assert.deepEqual(input(), { ...jumbo, printL: { min: 0, max: 0 }, printW: { min: 0, max: 0 },
    gapX: { min: 3, max: 9, step: 1 }, gapY: { min: 5, max: 5, step: 1 }, grippers: { min: 15, max: 15, step: 1 },
    mode: 'fill', maxSets: 0, rotations: [0, 90, 180, 270], minParts: 0, maxParts: 0, tolerance: 0.1 });
  const sets = input({ mode: 'sets', maxSets: '2', turns: 'free', upsAll: { min: '3', max: '12' } });
  assert.deepEqual([sets.maxSets, sets.rotations, sets.minParts, sets.maxParts], [2, 'free', 3, 12]);
  // TODO 398: No time limit is off by default, remembered when saved, and reaches the search only when ticked
  assert.equal(autoPlanDefaults({ gapX: 8, gapY: 8, grip: 15 }).noLimit, false);
  assert.equal(autoPlanTyped(typed(), { noLimit: true }).noLimit, true);
  assert.equal(autoPlanTyped(typed(), { noLimit: 'yes' }).noLimit, false);
  assert.deepEqual([input({ noLimit: true }).noLimit, 'noLimit' in input()], [true, false]);
  assert.equal(thisSheetInput({ w: 100, h: 100, area: { x: 0, y: 0, w: 100, h: 100 }, fixed: [] }, typed({ noLimit: true })).noLimit, true);
  assert.deepEqual(input({ turnStep: '100' }).rotations, [0, 100, 200, 300]);
  assert.deepEqual(input({ turnStep: '180' }).rotations, [0, 180]);
  assert.equal(input({ turnStep: '1' }).rotations.length, 360);
  assert.equal(input({ turns: 'free', turnStep: 'x' }).rotations, 'free');
  assert.deepEqual(autoPlanRule('turnStep'), { step: 1, lo: 1, hi: 180 });
  const bad = (over, message) => assert.throws(() => input(over), { name: 'RangeError', message });
  bad({ upsAll: { min: '5', max: '4' } }, 'Ups (all parts): min is more than max');
  bad({ grip: r(-1) }, 'Grippers: give a min of 0 or more');
  for (const turnStep of ['0', '181', '1.5', '']) bad({ turnStep }, 'Angle step: a whole number of degrees from 1 to 180');
  const row = { kind: 'roll', w: 25, h: 30.5, counts: [7, 4], total: 11, sets: 4, utilPct: 82.75, scrapPct: 13.46 };
  assert.deepEqual(manyCells('fill', row, ['A', 'B']), [['82.8 %'], ['25.00 × 30.50 (25.0 × 30.5)', 'Roll'], ['11 parts', '7 + 4'], ['13.5 %'], 'A 7, B 4']);
  assert.deepEqual(manyCells('sets', row, ['A', 'B'])[2], ['4 sets = 4 of each']);
  assert.deepEqual(manyCells('fill', { ...row, kind: 'this', w: 100, h: 70 }, ['A', 'B'])[1], ['This sheet', '100.0 × 70.0']);
});

const SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10]];
const SHEET = { w: 1000, h: 700, area: { x: 10, y: 20, w: 980, h: 660 }, fixed: [SQUARE] };

test('TODO 373c: This sheet takes gap, Mode, Turns and the Ups limits; print size ranges and Grippers are not read', () => {
  const input = thisSheetInput(SHEET, typed({ mode: 'sets', maxSets: '2', gapX: r(4), gapY: r(6), printL: { min: '9', max: '1' }, grip: r(-1) }));
  assert.deepEqual(input, { sheet: { w: 100, h: 70, area: SHEET.area, fixed: SHEET.fixed },
    gapX: { min: 4, max: 4, step: 1 }, gapY: { min: 6, max: 6, step: 1 },
    mode: 'sets', maxSets: 2, rotations: [0, 90, 180, 270], minParts: 0, maxParts: 0, tolerance: 0.1 });
});

test('TODO 373c: a print size row sets the sheet (cm to mm), grippers and gap; This sheet sets nothing', () => {
  assert.deepEqual(manySettings({ gap: 3, grip: 10 }, { kind: 'roll', w: 24.6, h: 30.5 }), { sheetW: 246, sheetH: 305, gripTop: 10, gripRight: 10, gripBottom: 10, gripLeft: 10, gapX: 3, gapY: 3 });
  assert.equal(manySettings({ gap: 3, grip: 0 }, { kind: 'this', w: 100, h: 70 }), null);
});

test('TODO 373c: a many-part run is saved with the layout with every placement and read back; a damaged one gives none', () => {
  const row = { kind: 'sheet', w: 30, h: 21, counts: [1, 1], total: 2, sets: 0, waste: 126, utilPct: 46.8, scrapPct: 41.5, placements: [{ partId: 'a', x: 10, y: 10, rot: 0 }, { partId: 'b', x: 120, y: -3.5, rot: 217 }] };
  const run = { base: { jumboL: 123, jumboW: 42, rollW: 0 }, parts: [{ id: 'a', w: 100, h: 60 }, { id: 'b', w: 50, h: 40 }], mode: 'fill', names: ['Plan A', '<b>'], gap: 3, grip: 10,
    rows: [row], pct: 100, status: 'Done', on: 0, latest: true };
  const lay = newLayout('L');
  lay.autoPlan = { ...typed(), many: run };
  assert.deepEqual(autoPlanManyRun(layoutFromRaw(readDxf(writeDxf(layoutRaw(lay))), 'L').autoPlan.many), run);
  assert.equal(autoPlanManyRun(undefined), null);
  const broken = (change) => { const copy = JSON.parse(JSON.stringify(run)); change(copy); return autoPlanManyRun(copy); };
  assert.equal(broken((c) => { delete c.rows[0].scrapPct; }), null);
  assert.equal(broken((c) => { delete c.rows[0].utilPct; }), null);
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

test('TODO 379: the Parts search is trimmed, any case, contains; the heading counts ticked parts it hides', () => {
  const parts = [{ id: 'a', name: 'Bracket 12' }, { id: 'b', name: 'Flange' }, { id: 'c', name: 'bracket 7' }];
  assert.deepEqual(['bracket', '  BRACKET ', '12', '', '   ', 'x'].map((t) => partMatches('Bracket 12', t)), [true, true, true, true, true, false]);
  assert.equal(partsHeading(parts, new Set(['a', 'b', 'c']), ''), 'Parts');
  assert.equal(partsHeading(parts, new Set(['a', 'b', 'c']), 'bracket'), 'Parts (1 ticked hidden)');
  assert.equal(partsHeading(parts, new Set(['b']), ' bracket '), 'Parts (1 ticked hidden)');
  assert.equal(partsHeading(parts, new Set(['a', 'b', 'c']), 'zzz'), 'Parts (3 ticked hidden)');
  assert.equal(partsHeading(parts, new Set(['a', 'c']), 'bracket'), 'Parts');          // hidden but unticked: plain
  assert.equal(partsHeading(parts, new Set(), 'zzz'), 'Parts');
});

test('TODO 408 / 419: Minimise only for a running No time limit search, New layout too; the clock and the chip text', () => {
  assert.equal(canMinimise(true, true), true);
  assert.equal(canMinimise(true, true, () => {}), true);          // 419: New layout's Skip no longer hides it
  assert.deepEqual([canMinimise(false, true), canMinimise(true, false), canMinimise(true, undefined)], [false, false, false]);
  assert.deepEqual([0, 999, 1000, 59999, 60000, 192500, 3600000, -5].map(planClock), ['0:00', '0:00', '0:01', '0:59', '1:00', '3:12', '60:00', '0:00']);
  assert.equal(planChipText(192500, { w: 54.5, h: 36 }), 'Auto plan 3:12 · best 54.50 x 36.00 (54.5 x 36.0)');
  assert.equal(planChipText(5000, { w: 54.5, h: 44.613 }), 'Auto plan 0:05 · best 54.50 x 44.61 (54.5 x 45.0)');
  assert.equal(planChipText(5000, undefined), 'Auto plan 0:05');
  assert.equal(minimisedPlan(), null);                          // nothing is minimised until a run is
});

test('TODO apfull: Auto plan opens full unless Restore was last pressed; blocked storage opens full', () => {
  const saved = new Map(), store = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  assert.equal(autoPlanFull(store), true);
  saveAutoPlanFull(false, store);
  assert.equal(autoPlanFull(store), false);
  saveAutoPlanFull(true, store);
  assert.equal(autoPlanFull(store), true);
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.doesNotThrow(() => saveAutoPlanFull(false, blocked));
  assert.equal(autoPlanFull(blocked), true);
});
