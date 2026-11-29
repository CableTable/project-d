// web/autoplandlg.js (TODO 364e1): the typed fields → the engine's input and count, and a plan → its table cells.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanDefaults, autoPlanInput, planCells } from './web/autoplandlg.js';
import { autoPlan } from './web/autoplan.js';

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
