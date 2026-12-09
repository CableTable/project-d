// web/autoplan.js: the Auto plan engine (TODO 364d), on the numbers of his Excel sheet:
// part 215 x 24.76 mm, holding 15, gap 8, ups 2 / 8, extra gap 7, jumbo 123 x 42 cm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlan, countCombos, printSizeFits } from './web/autoplan.js';
import { planCells } from './web/autoplandlg.js';
import { needCm, sheetPlans, rollPlans, roundUpHalf } from './web/printsize.js';

const close = (got, want, what) => assert.ok(Math.abs(got - want) < 1e-6, `${what || ''} ${got} != ${want}`);
const r = (min, max = min, step = 1) => ({ min, max, step });
const EXCEL = { partL: 215, partW: 24.76, upsAcross: r(2), upsAlong: r(8), gapX: r(8), gapY: r(8), grip: r(15), extraY: r(7), jumboL: 123, jumboW: 42, rollW: 74 };
const MANY = { ...EXCEL, upsAcross: r(1, 3), upsAlong: r(1, 12), gapY: r(5, 8, 3), extraY: undefined };
const sizeOf = (s) => [s.w, s.h].sort((a, b) => a - b).map((v) => v.toFixed(3)).join('x');
const keyOf = (plan) => [...new Set(plan.strips.map(sizeOf))].sort().join(' ');

test('TODO 405: one-part Auto plan can find a grid by reducing the larger gap minimum', () => {
  const input = { partL: 95.035, partW: 50, jumboL: 19.5, jumboW: 5, printL: { min: 10 },
    upsAcross: r(1, 2), upsAlong: r(1), gapX: r(5, 6), gapY: r(4), grip: r(0) };
  assert.deepEqual(autoPlan({ ...input, tolerance: 0.05 }).sheet, []);
  const [near] = autoPlan({ ...input, tolerance: 0.07 }).sheet;
  assert.ok(near?.near);
  assert.deepEqual([near.parts, near.strips[0].gapX, near.strips[0].gapY], [2, 4.93, 4.93]);
});

test('TODO 427a: a near row on a lower 0.5 step is kept without a better utilisation; Tolerance 0 gives none', () => {
  // 3 x 3 ups on the 67 cm roll: legal 23.0 along; at gap 3.5 / grip 9.5 it needs 22.5 but its utilisation is below the best legal row's
  const input = { partL: 67, partW: 65, upsAcross: r(1, 3), upsAlong: r(1, 4), gapX: r(4), gapY: r(3), grip: r(10), rollW: 67, tolerance: 0.5 };
  const { roll } = autoPlan(input), [first] = roll, rule = roll.find((p) => p.near && p.strips[0].along < first.strips[0].along);
  assert.ok(rule, 'a near row on the lower step');
  assert.deepEqual([first.near, first.strips[0].along, rule.strips[0].along, rule.partsPerSheet === first.partsPerSheet], [undefined, 23, 22.5, true]);
  assert.ok(rule.utilPct < first.utilPct, 'it does not beat the best legal row');
  assert.ok(autoPlan({ ...input, tolerance: 0 }).roll.every((p) => !p.near), 'Tolerance 0: no near pass');
});

test('TODO 427a: no near row when a legal row of the same ups already reaches that 0.5 step', () => {
  const input = { partL: 20, partW: 29, upsAcross: r(1, 6), upsAlong: r(1, 6), gapX: r(4), gapY: r(3), grip: r(10), rollW: 50, tolerance: 0.5 };
  const { roll } = autoPlan(input);
  const key = (p) => `${p.partsPerSheet} ${roundUpHalf(p.strips[0].along)}`;
  const legalKeys = new Set(roll.filter((p) => !p.near && p.strips.length === 1).map(key));
  assert.ok(roll.filter((p) => p.near && p.strips.length === 1).every((p) => !legalKeys.has(key(p))), 'near rows only on steps no legal row reaches');
});

test('TODO 427a: the contour offset shrinks by the Tolerance, never below 0.5 mm', () => {
  const outline = [[0, 0], [67, 0], [67, 65], [0, 65]];
  const input = { partL: 67, partW: 65, outline, offset: 5, upsAcross: r(1, 4), upsAlong: r(1, 4), grip: r(10), rollW: 67, tolerance: 0.5 };
  const near = (i) => autoPlan(i).roll.filter((p) => p.near).map((p) => [p.strips[0].offset, p.strips[0].gapX, p.strips[0].grip]);
  const rows = near(input);
  assert.ok(rows.length, 'a near row');
  assert.ok(rows.every(([o, g, grip]) => o === 4.5 && g === 4.5 && grip === 9.5), JSON.stringify(rows));
  assert.ok(near({ ...input, offset: 0.5, grip: r(0) }).length === 0, 'offset at the floor, no grip: nothing to lower');
  assert.ok(near({ ...input, offset: 0.7 }).every(([o, g, grip]) => o === 0.5 && g === 0.5 && grip === 9.5), 'floor 0.5');
  assert.ok(near({ ...input, tolerance: 0 }).length === 0, 'Tolerance 0: no near pass');
});

test('his Excel job: needs 46.8 x 29.108 cm; 2 sheets of 61.5 x 42 from 123 x 42, no wastage', () => {
  const { sheet, roll } = autoPlan(EXCEL);
  assert.equal(sheet.length, 1);
  const [p] = sheet, [s] = p.strips;
  assert.deepEqual([p.parts, p.sizes, p.side, p.strips.length], [32, 1, null, 1]);
  assert.deepEqual([s.cols, s.rows, s.gapX, s.gapY, s.grip, s.extraCols, s.extraRows], [2, 8, 8, 8, 15, [], [{ after: 4, mm: 7 }]]);
  assert.deepEqual([s.w, s.h, s.turned, s.nL, s.nW, s.sheets], [61.5, 42, false, 2, 1, 2]);
  close(needCm(s.cols, 215, s.gapX, [s.grip, s.grip], s.extraCols), 46.8);
  close(needCm(s.rows, 24.76, s.gapY, [s.grip, s.grip], s.extraRows), 29.108);
  close(p.waste, 0);                                                    // 123 x 42 - 2 x 61.5 x 42
  assert.deepEqual(roll.map((x) => [x.strips[0].w, x.strips[0].h, x.strips[0].turned]), [[47, 37, true], [74, 29.5, false]]);
  close(roll[0].perMetre, 32 / 47 * 100);
  close(roll[0].unusedPct, 0);
});

test('TODO 372 (376 Low): a size a hair over the Print size Max still fits: 65.0004 x 40 on a 195.01 x 40 jumbo, max 65 x 40', () => {
  const max = (L, W) => ({ printL: { min: 0, max: L }, printW: { min: 0, max: W } });
  const o = { partL: 307.502, partW: 120, upsAcross: r(2), upsAlong: r(3), gapX: r(5), gapY: r(5), grip: r(15), jumboL: 195.01, jumboW: 40, rollW: 0 };
  const sizes = (more) => autoPlan({ ...o, ...more }).sheet.map((p) => [p.strips[0].w, p.strips[0].h]);
  assert.deepEqual(sizes({}), [[65.0004, 40]]);
  assert.deepEqual(sizes(max(65, 40)), [[65.0004, 40]]);
  assert.deepEqual(sizes(max(64.99, 40)), []);
});

// TODO 374: one print size, cut both ways. 600 x 400 mm part, 1 up, no gaps: the print sheet is 60 x 40 cm
const ONE = { partL: 600, partW: 400, upsAcross: r(1), upsAlong: r(1), gapX: r(0), gapY: r(0), grip: r(0) };

test('TODO 386: a 123 cm roll prefers three 41 cm lanes; 82.5 + 40.5 gains 1.3% below the equal rows', () => {
  const { roll } = autoPlan({ ...ONE, partL: 405, partW: 275, rollW: 123 });
  assert.deepEqual(roll.map((p) => p.strips.map((s) => s.size)), [[undefined], [undefined], [82.5, 40.5]]);
  const [equal, , unequal] = roll;
  assert.deepEqual(equal.strips.map((s) => [s.n, s.w, s.h]), [[3, 41, 27.5]]);
  close(equal.perMetre, 300 / 27.5);
  close(unequal.perMetre, 300 / 40.5 + 100 / 27.5);
  assert.deepEqual(planCells('roll', unequal, equal)[6], ['11.05 per m', '11.05 = 7.41 + 3.64 sheets per m', '+1.3 %']);
});

test('TODO 386 fix 3: with ups 1-3 and 1-10 the 82.5 + 40.5 row still shows below the 10 equal rows', () => {
  for (const max of [3, 10]) {
    const { roll } = autoPlan({ ...ONE, partL: 405, partW: 275, rollW: 123, upsAcross: r(1, max), upsAlong: r(1, max) });
    const at = roll.findIndex((p) => p.strips.map((s) => s.size).join() === '82.5,40.5');
    assert.ok(at >= 0, `ups 1-${max}: no 82.5 + 40.5 row`);
    assert.ok(roll.slice(0, at).every((p) => !p.side) && roll.slice(at).every((p) => p.side), `ups 1-${max}: unequal rows not below the equal ones`);
    assert.equal(roll.filter((p) => !p.side).length, 10);
    close(roll[at].perMetre, 300 / 40.5 + 100 / 27.5);
    assert.equal(planCells('roll', roll[at], roll[0])[6][2], '+1.3 %');
  }
});

test('TODO 386: an unequal multi cut keeps its own row when an equal cut has the same print size', () => {
  const { roll } = autoPlan({ ...ONE, partL: 100, partW: 100, rollW: 50, multi: true });
  assert.deepEqual(roll.map((p) => p.strips.map((s) => s.size)), [[undefined], [25, 25], [10, 40], [15, 35]]);
  assert.equal(keyOf(roll[0]), keyOf(roll[2]));
  assert.ok(roll[1].perMetre < roll[2].perMetre);
  const cells = planCells('roll', roll[2], roll[0]);
  assert.deepEqual(cells[2], ['10.00 × 10.00 (10.0 × 10.0)', 'Lanes 10 + 40 cm']);
  assert.ok(!cells[6].some((line) => line.startsWith('+')));
});

test('TODO 374: 100 x 200 at 60 x 40 cuts into 60 and 40 cm strips of the same size, 5 + 3 = 8 sheets (plain: 6)', () => {
  const [p] = autoPlan({ ...ONE, jumboL: 100, jumboW: 200 }).sheet;
  assert.deepEqual([p.parts, p.sizes, p.side], [8, 1, 'L']);
  assert.deepEqual(p.strips.map((s) => [s.size, s.w, s.h, s.turned, s.nL, s.nW, s.sheets]), [[60, 60, 40, false, 1, 5, 5], [40, 60, 40, true, 1, 3, 3]]);
  close(p.waste, 100 * 200 - 8 * 60 * 40);                              // 40 x 20 cm
});

test('TODO 374: a roll of 100 at 40 x 60 slits into 40 and 60 cm, per metre', () => {
  const p = autoPlan({ ...ONE, partL: 400, partW: 600, rollW: 100 }).roll.find((p) => p.side);
  assert.deepEqual(p.strips.map((s) => [s.size, s.w, s.h, s.n, s.along]).sort((a, b) => a[0] - b[0]), [[40, 40, 60, 1, 60], [60, 40, 60, 1, 40]]);
  close(p.perMetre, 100 / 60 + 100 / 40);                                // plain: 2 across, 3.33 per metre
});

test('TODO 374: a cut that only ties the plain cut is not used', () => {
  const { sheet } = autoPlan({ ...ONE, jumboL: 120, jumboW: 80 });         // 2 x 2 plain; no cut holds more than 4
  assert.ok(sheet.length > 0 && sheet.every((p) => p.strips.length === 1 && p.side === null));
});

test('TODO 374: the 16 sheets a side limit is no reason to cut', () => {
  const { sheet } = autoPlan({ ...ONE, partL: 100, partW: 100, jumboL: 400, jumboW: 40 });     // 10 x 10 cm: 16 x 4 plain
  assert.ok(sheet.every((p) => p.strips.length === 1));
});

test('TODO 372: a strip a hair under the narrowest print sheet is still cut (5 cm + 7 cm of 12 cm, narrowest 5.0005)', () => {
  const o = (part) => ({ partL: part, partW: part, upsAcross: r(1), upsAlong: r(1), gapX: r(0), gapY: r(0), grip: r(0), jumboL: 12, jumboW: 3, multi: true, strips: 2, stripStep: 5 });
  assert.equal(countCombos(o(50.005)), countCombos(o(50)));
});

test('the extra gap goes after the middle column / row; one up has none', () => {
  const at = (cols, rows) => autoPlan({ ...EXCEL, upsAcross: r(cols), upsAlong: r(rows), extraX: r(4), rollW: 0, jumboL: 500, jumboW: 500 }).sheet[0].strips[0];
  assert.deepEqual([at(3, 5).extraCols, at(3, 5).extraRows], [[{ after: 1, mm: 4 }], [{ after: 2, mm: 7 }]]);
  assert.deepEqual([at(1, 1).extraCols, at(1, 1).extraRows], [[], []]);
});

test('sheet ranking: within a utilisation band more parts per print sheet come first', () => {
  const { sheet, roll } = autoPlan({ partL: 110, partW: 200, upsAcross: r(1, 9, 8), upsAlong: r(1), gapX: r(0), gapY: r(0), grip: r(0), jumboL: 100, jumboW: 20 });
  assert.deepEqual(roll, []);
  assert.deepEqual(sheet.map((p) => [p.parts, p.strips[0].w, p.strips[0].h]), [[9, 100, 20], [9, 11.11, 20], [5, 20, 20]]);
  close(sheet[0].waste, 0);
  close(sheet[1].waste, 0.2);
});

test('both lists: the 10 best print sizes of every combination, one plan per size', () => {
  const { sheet, roll } = autoPlan(MANY);
  const all = { sheet: new Map(), roll: new Map() };
  for (const cols of [1, 2, 3]) for (let rows = 1; rows <= 12; rows++) for (const gapY of [5, 8]) {
    const o = { needW: needCm(cols, 215, 8, [15, 15]), needH: needCm(rows, 24.76, gapY, [15, 15]), perSheet: cols * rows, partArea: 1 };
    for (const [kind, plans] of [['sheet', sheetPlans({ ...o, jumboL: 123, jumboW: 42 })], ['roll', rollPlans({ ...o, rollW: 74 })]]) {
      for (const p of plans) {
        const rate = kind === 'sheet' ? p.parts : p.parts / p.along * 100;
        const x = [o.perSheet, rate, kind === 'sheet' ? p.waste : p.unused / 74 * 100];
        const old = all[kind].get(sizeOf(p));
        if (!old || x[0] > old[0] || (x[0] === old[0] && x[1] - old[1] > 1e-6)) all[kind].set(sizeOf(p), x);
      }
    }
  }
  const round = (list) => list.map((x) => x.map((v) => v.toFixed(4)));
  for (const [kind, list] of [['sheet', sheet], ['roll', roll]]) {
    assert.ok(list.length >= 10 && list.length <= (kind === 'roll' ? 13 : 10), kind);
    const keys = list.map((p) => keyOf(p) + (kind === 'roll' && p.strips.some((s) => s.size !== p.strips[0].size) ? ' lanes' : ''));
    assert.equal(new Set(keys).size, list.length, `${kind}: a print size twice in the same lane group`);
    // plain plans are exactly the brute force's; the cuts into strips (TODO 374) sit among them
    for (const p of list.filter((p) => p.strips.length === 1)) {
      const got = [p.partsPerSheet, p.parts ?? p.perMetre, p.waste ?? p.unusedPct];
      assert.deepEqual(round([got]), round([all[kind].get(keyOf(p))]), kind);
    }
    const area = 215 * 24.76 / 100;
    const eligible = kind === 'roll' ? list.filter((p) => !p.strips.some((s) => s.size !== p.strips[0].size)) : list;
    const stockArea = kind === 'sheet' ? 123 * 42 : 74 * 100;
    const highestPlain = Math.max(...Array.from(all[kind].values(), ([, rate]) => rate * area / stockArea * 100));
    assert.ok(eligible[0].utilPct >= highestPlain - 1 - 1e-6, `${kind}: the first row is in the highest utilisation band`);
  }
});

test('dedup: the same print size keeps only its best plan', () => {
  const { sheet } = autoPlan({ partL: 100, partW: 100, upsAcross: r(2, 3), upsAlong: r(1), gapX: r(0), gapY: r(0, 2), grip: r(0), jumboL: 30, jumboW: 10 });
  assert.deepEqual(sheet.map((p) => [p.parts, p.strips[0].cols, p.strips[0].w, p.strips[0].h]), [[3, 3, 30, 10]]);
});

test('multi off: one print size a plan; multi on: up to `strips` strips, each its own print size', () => {
  const off = autoPlan(MANY), on = autoPlan({ ...MANY, multi: true });
  for (const p of [...off.sheet, ...off.roll]) assert.equal(p.sizes, 1);
  assert.ok(on.sheet[0].parts >= off.sheet[0].parts && on.roll[0].perMetre >= off.roll[0].perMetre - 1e-9);
  assert.ok(on.sheet.some((p) => p.sizes === 2) && on.roll.some((p) => p.sizes === 2));
  for (const [kind, list] of [['sheet', on.sheet], ['roll', on.roll]]) {
    assert.equal(new Set(list.map(keyOf)).size, list.length, `${kind}: a set of print sizes twice`);
    for (const p of list) {
      assert.equal(p.sizes, new Set(p.strips.map(sizeOf)).size);
      const printed = p.strips.reduce((a, s) => a + s.w * s.h * (kind === 'sheet' ? s.sheets : s.n * 100 / s.along), 0);
      close(p.scrapPct, 100 * (1 - (p.parts ?? p.perMetre) * 215 * 24.76 / 100 / printed), 'scrap is weighted by printed area');
      close(p.utilPct, (p.parts ?? p.perMetre) * 215 * 24.76 / (kind === 'sheet' ? 123 * 42 : 74 * 100), 'utilisation uses the whole jumbo or roll');
      if (!p.side) continue;
      assert.equal(p.strips.length, 2, 'strips per side is 2 by default');
      const side = kind === 'roll' ? 74 : p.side === 'L' ? 123 : 42;
      close(p.strips.reduce((a, s) => a + s.size, 0), side, 'the strips add up to the side');
      const [a, b] = p.strips.map((s) => s.size);
      assert.ok(p.sizes === 1 || a === b || a % 5 === 0 || b % 5 === 0, `cut off the 5 cm step: ${a} + ${b}`);
      if (p.sizes === 2) close(p.partsPerSheet, p.strips.reduce((sum, s) => sum + s.cols * s.rows, 0) / 2);
      // each strip of a plan with different sizes is printsize.js on that strip alone
      for (const s of p.sizes === 1 ? [] : p.strips) {
        const o = { needW: needCm(s.cols, 215, s.gapX, [s.grip, s.grip], s.extraCols), needH: needCm(s.rows, 24.76, s.gapY, [s.grip, s.grip], s.extraRows), perSheet: s.cols * s.rows, partArea: 1 };
        const plans = kind === 'roll' ? rollPlans({ ...o, rollW: s.size }) : sheetPlans({ ...o, jumboL: p.side === 'L' ? s.size : 123, jumboW: p.side === 'W' ? s.size : 42 });
        assert.ok(plans.some((q) => q.turned === s.turned && q.w === s.w && q.h === s.h && q.parts === s.parts));
      }
      if (kind === 'sheet') {
        assert.equal(p.parts, p.strips.reduce((a, s) => a + s.parts, 0));
        close(p.waste, 123 * 42 - p.strips.reduce((a, s) => a + s.sheets * s.w * s.h, 0));
      } else {
        close(p.perMetre, p.strips.reduce((a, s) => a + s.parts / s.along * 100, 0));
      }
    }
  }
  // Ties within a band prefer fewer print sizes after the ups and rate tie.
  on.sheet.forEach((p, i) => {
    const q = on.sheet[i + 1];
    if (q && q.parts === p.parts && q.partsPerSheet === p.partsPerSheet && q.scrapPct === p.scrapPct) assert.ok(p.sizes <= q.sizes);
  });
  // 41 cm per part: only 41 + 41 + 41 holds all three (MANY's top 10 now fills up with 2-strip ties)
  assert.ok(autoPlan({ ...CUT, partL: 410, strips: 3 }).sheet.some((p) => p.strips.length === 3));
  assert.deepEqual(autoPlan({ ...MANY, multi: true, strips: 1 }), off);
});

// a 600 x 100 mm part: only strips of 60 cm or more hold it, so 123 cm cuts as 60 + 63 or 61.5 + 61.5
const CUT = { partL: 600, partW: 100, upsAcross: r(1), upsAlong: r(1, 2), gapX: r(0), gapY: r(0), grip: r(0), jumboL: 123, jumboW: 20, multi: true };

test('uneven strips: 123 cm, 2 strips, step 5 has uneven plans and the equal one; stripStep >= the sides: no step-grid plans', () => {
  const cuts = autoPlan(CUT).sheet.filter((p) => p.side === 'L').map((p) => p.strips.map((s) => s.size).join(' + '));
  assert.deepEqual([...new Set(cuts)].sort(), ['60 + 63', '61.5 + 61.5']);
  const off = { ...CUT, multi: false };
  assert.deepEqual(autoPlan({ ...CUT, stripStep: 123 }), autoPlan(off));
  assert.equal(countCombos({ ...CUT, stripStep: 200 }), countCombos(off));
  assert.ok(countCombos({ ...CUT, strips: 3 }) > countCombos(CUT));
  assert.ok(countCombos({ ...CUT, stripStep: 0.5 }) > countCombos(CUT));
});

test('a strip too narrow for one print sheet of one part is not a choice', () => {
  // 10 x 100 mm part, no grippers: 1 cm is the narrowest strip; 6 cm of grippers each side make it 13 cm
  const input = { ...CUT, partL: 100, partW: 10, jumboL: 20, jumboW: 1 };
  assert.ok(countCombos(input) > countCombos({ ...input, multi: false }));
  assert.equal(countCombos({ ...input, grip: r(60) }), countCombos({ ...input, multi: false }));
});

test('Print size Max drops a print size only when neither turn fits', () => {
  const sheet = (L, W) => autoPlan({ ...EXCEL, printL: { min: 0, max: L }, printW: { min: 0, max: W } }).sheet.length;   // 61.5 x 42
  assert.deepEqual([sheet(61.5, 42), sheet(42, 61.5), sheet(61, 61), sheet(100, 41)], [1, 1, 0, 0]);
});

test('bad input is a RangeError with a plain message', () => {
  const bad = (change, message) => {
    for (const f of [countCombos, autoPlan]) assert.throws(() => f({ ...EXCEL, ...change }), { name: 'RangeError', message });
  };
  bad({ gapX: r(0, 5, 0) }, 'Gap X: step must be more than 0');
  bad({ gapY: r(0, 5, -1) }, 'Gap Y: step must be more than 0');
  bad({ grip: r(20, 10) }, 'Grippers: min is more than max');
  bad({ upsAcross: r(0, 3) }, 'Ups across: whole numbers from 1');
  bad({ upsAlong: r(1, 3, 0.5) }, 'Ups along: whole numbers from 1');
  bad({ extraX: r(-1, 0) }, 'Extra gap X: cannot be below 0');
  bad({ gapX: undefined }, 'Gap X: give min, max and step');
  bad({ upsAlong: r(1, Infinity) }, 'Ups along: give min, max and step');
  bad({ partL: 0 }, 'The part needs a length and a width');
  bad({ jumboL: 0, rollW: 0 }, 'Give a jumbo sheet or a roll width');
  bad({ multi: true, strips: 0 }, 'Strips per side: a whole number from 1');
  for (const stripStep of [0, -5, NaN]) bad({ multi: true, stripStep }, 'Strip step: a number above 0');
});

test('count, progress and stop: above 1 million combinations stops at once; stop() is asked every 1000', () => {
  assert.equal(countCombos(EXCEL), 2);                                   // one combination: the sheet and the roll
  assert.equal(countCombos({ ...EXCEL, multi: true }), 128);             // + 45 + 13 + 25 strip widths (L, W, roll) + 23 + 7 + 13 cuts
  const big = { ...EXCEL, upsAcross: r(1, 100), upsAlong: r(1, 100), gapX: r(0, 100), multi: true };
  assert.equal(countCombos(big), 100 * 100 * 101 * 85 + 43);
  let asked = 0;
  assert.deepEqual(autoPlan(big, { stop: () => ++asked > 0 }), { sheet: [], roll: [] });
  assert.equal(asked, 1);

  const input = { ...EXCEL, upsAcross: r(1, 25), upsAlong: r(1, 50) };    // 2500 tries
  const seen = [];
  autoPlan(input, { progress: (done, total) => seen.push([done, total]) });
  assert.deepEqual(seen, [[0, 2500], [1000, 2500], [2000, 2500], [2500, 2500]]);
  seen.length = 0;
  asked = 0;
  const part = autoPlan(input, { stop: () => ++asked > 1, progress: (done) => seen.push(done) });
  assert.deepEqual(seen, [0]);
  assert.ok(part.sheet.length > 0, 'what was found so far');
});

test('TODO 373a: print size L / W ranges drop a size that fits neither turn; min 0 and no max are no limit; the count is the same', () => {
  assert.equal(printSizeFits(60, 40, { min: 0, max: 0 }, undefined), true);
  assert.equal(printSizeFits(60, 40, { min: 50, max: 60 }, { min: 40, max: 40 }), true);
  assert.equal(printSizeFits(40, 60, { min: 50, max: 60 }, { min: 40, max: 40 }), true, 'turned');
  assert.equal(printSizeFits(60.0005, 40, { max: 60 }, { max: 40 }), true, 'the fit tolerance');
  assert.equal(printSizeFits(61, 40, { max: 60 }, { max: 40 }), false);
  assert.equal(printSizeFits(60, 40, { min: 61 }, undefined), false);
  assert.equal(printSizeFits(60, 40, { min: 50 }, { min: 50 }), false, 'both ends cannot be the same side');

  const all = autoPlan(MANY), L = { min: 40, max: 70 }, W = { min: 0, max: 45 };
  const some = autoPlan({ ...MANY, printL: L, printW: W });
  const sizes = (list) => list.flatMap((p) => p.strips);
  assert.ok(some.sheet.length > 0 && some.roll.length > 0);
  assert.ok(sizes([...some.sheet, ...some.roll]).every((s) => printSizeFits(s.w, s.h, L, W)));
  assert.ok(sizes([...all.sheet, ...all.roll]).some((s) => !printSizeFits(s.w, s.h, L, W)), 'without the ranges some are outside');
  assert.deepEqual(autoPlan({ ...MANY, printL: { min: 999, max: 0 } }), { sheet: [], roll: [] });
  assert.equal(countCombos({ ...MANY, printL: L, printW: W }), countCombos(MANY));
});

test('TODO 373a: maxUps (Sets of one part) caps the ups on one print sheet', () => {
  const { sheet, roll } = autoPlan({ ...MANY, maxUps: 6 });
  assert.ok(sheet.length > 0 && roll.length > 0);
  assert.ok([...sheet, ...roll].every((p) => p.strips.every((s) => s.cols * s.rows <= 6)));
  assert.ok(autoPlan(MANY).sheet.some((p) => p.strips[0].cols * p.strips[0].rows > 6));
});
