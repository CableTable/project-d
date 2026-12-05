import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanDefaults, autoPlanInput, autoPlanRule, autoPlanTyped, planSettings, thisSheetInput } from './web/autoplandlg.js';
import { autoPlan } from './web/autoplan.js';
import { autoPlanMany, searchClearances } from './web/autoplanmany.js';
import { edgeDistance, polyAt, polyBox } from './web/nest.js';
import { stepRepeat } from './web/layout.js';
import { gridOf, layoutFromRaw, layoutRaw, makePart, newLayout } from './web/layoutdoc.js';
import { readDxf } from './web/drawing.js';
import { addEntities, lwpoly, newDoc, writeDxf } from './web/dxf-write.js';

const defaults = autoPlanDefaults({ gapX: 5, gapY: 5, grip: 0 });
const range = (n) => ({ min: String(n), max: String(n), step: '1' });
const L = [[0, 0], [50, 0], [50, 10], [10, 10], [10, 50], [0, 50]];
const slant = [[0, 0], [10, 0], [50, 40], [40, 40]];
const base = { partL: 50, partW: 40, outline: slant, jumboL: 30, jumboW: 30 };
const contour = { ...defaults, spacing: 'contour', offset: '5', tolerance: '0' };

test('TODO 409: two L shapes pack inside overlapping boxes with at least 5 mm contour clearance', () => {
  const sheet = { w: 65, h: 55, area: { x: 0, y: 0, w: 65, h: 55 }, fixed: [] };
  const typed = { ...contour, gapX: range(20), gapY: range(30), mode: 'sets', maxSets: '1', turnStep: '180' };
  const input = thisSheetInput(sheet, typed);
  assert.deepEqual(searchClearances(input).gaps, [5]);
  const parts = [{ id: 'a', poly: L }, { id: 'b', poly: polyAt(L, 180, 50, 50) }];
  const [row] = autoPlanMany({ ...input, parts, rotations: [0] });
  assert.equal(row.total, 2);
  const outlines = row.placements.map((p) => polyAt(parts.find(({ id }) => id === p.partId).poly, p.rot, p.x, p.y));
  const boxes = outlines.map(polyBox);
  assert.ok(Math.abs(boxes[1][0] - boxes[0][0]) < 55, 'closer than 50 mm boxes with a 5 mm gap');
  assert.ok(edgeDistance(...outlines) >= 5);
});

test('TODO 409: grid rows use smaller pitches and clear both diagonals', () => {
  const typed = { ...contour, upsAcross: range(3), upsAlong: range(3) };
  const result = (settings) => autoPlan(autoPlanInput(base, settings).input).sheet[0];
  const plan = result(typed), normal = result({ ...typed, spacing: 'gap' });
  const set = planSettings(plan), grid = stepRepeat({ ...set, partW: base.partL, partH: base.partW, outline: slant });
  assert.deepEqual([grid.cols, grid.rows, grid.count], [3, 3, 9]);
  assert.ok(set.sheetW * set.sheetH < normal.strips[0].w * normal.strips[0].h * 100);
  const outlines = grid.positions.map(({ x, y }) => polyAt(slant, 0, x, set.sheetH - y - base.partW));
  for (const [i, p] of outlines.entries()) {
    for (const q of outlines.slice(i + 1)) assert.ok(edgeDistance(p, q) >= 5 - 1e-8);
  }
});

test('TODO 409: the applied grid clears fixed parts and recalculates after the source outline changes', () => {
  const part = (id, outline) => {
    const doc = newDoc(4);
    addEntities(doc, [lwpoly(outline, { closed: true })]);
    return makePart(id, id, doc, 1);
  };
  const lay = newLayout('Live contour grid');
  lay.parts.a = part('a', slant);
  lay.parts.fixed = part('fixed', [[0, 0], [20, 0], [20, 20], [0, 20]]);
  Object.assign(lay.s, { sheetW: 200, sheetH: 100, align: 'topleft', gridPart: 'a', gridOffset: 5, cols: 3, rows: 1, fit: false });
  const initial = gridOf(lay);
  const fixedX = initial.positions.at(-1).x + 52;
  lay.placed.push({ partId: 'fixed', x: fixedX, y: 80, rot: 0 });
  const blocked = gridOf(lay);
  assert.ok(blocked.count < initial.count, 'a fixed part inside the offset skips its cell');
  const outline = [[0, 0], [50, 0], [50, 40], [0, 40]];
  lay.parts.a = part('a', outline);
  const edited = gridOf(lay);
  assert.ok(initial.gapX < 0 && edited.gapX >= 5, 'a rectangle with the same bounds needs a greater pitch');
  const fixed = polyAt([[0, 0], [20, 0], [20, 20], [0, 20]], 0, fixedX, 80);
  for (const { x, y } of edited.positions) assert.ok(edgeDistance(fixed, polyAt(outline, 0, x, lay.s.sheetH - y - 40)) >= 5);
});

test('TODO 409: spacing and offset round-trip with the layout, old layouts use Gap X / Gap Y', () => {
  assert.deepEqual([defaults.spacing, defaults.offset], ['gap', '5']);
  assert.deepEqual(autoPlanRule('offset'), { step: 0.5, lo: 0.5, hi: 50 });
  for (const offset of ['0.49', '50.01', '']) assert.throws(() => autoPlanInput(base, { ...contour, offset }), /0.5 to 50 mm/);
  const lay = newLayout('Contour settings');
  lay.autoPlan = { ...contour, offset: '7.5' };
  const reopened = layoutFromRaw(readDxf(writeDxf(layoutRaw(lay))));
  assert.deepEqual(autoPlanTyped(defaults, reopened.autoPlan), lay.autoPlan);
});
