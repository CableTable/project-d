import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlan } from './web/autoplan.js';
import { autoPlanDefaults, autoPlanInput, planSettings } from './web/autoplandlg.js';
import { placements } from './web/apply.js';
import { stepRepeat } from './web/layout.js';
import { clear, polyArea, polyAt } from './web/nest.js';
import { gridOf, makePart, newLayout } from './web/layoutdoc.js';
import { addEntities, lwpoly, newDoc } from './web/dxf-write.js';

const outline = [[0, 34], [8, 58.18], [45, 58.18], [48, 40], [62, 28], [81, 23],
  [100, 28], [112, 41], [114, 58.18], [204.2, 57], [140, 5], [38, 0], [31, 14]];
const base = { partL: 204.2, partW: 58.18, outline, jumboL: 38, jumboW: 30.5, rollW: 61 };
const range = (n, max = n) => ({ min: String(n), max: String(max), step: '1' });
const typed = { ...autoPlanDefaults({ gapX: 5, gapY: 5, grip: 15 }), spacing: 'contour', turns: 'free',
  upsAcross: range(1, 5), upsAlong: range(1, 5), printL: { min: '', max: '40' }, printW: { min: '', max: '30.5' }, tolerance: '0' };
const plan = (settings = {}, stock = {}) => autoPlan(autoPlanInput({ ...base, ...stock }, { ...typed, ...settings }).input);

const grid = (row, stock = base) => {
  const set = planSettings(row);
  const laid = stepRepeat({ ...set, partW: stock.partL, partH: stock.partW, outline: stock.outline });
  assert.ok(laid.fits);
  const copies = placements(laid, set.sheetH);
  const polys = copies.map(({ x, y, rot }) => polyAt(stock.outline, rot, x, y));
  for (const [i, poly] of polys.entries()) {
    for (const other of polys.slice(i + 1)) assert.ok(clear(poly, other, set.gridOffset), 'every pair clears the contour offset');   // 427a: a near row has the lowered offset
  }
  return { set, laid, copies };
};

test('TODO 414: turned pairs put eight ups on 38 × 30.5 and beat the plain roll rate', () => {
  const { sheet, roll } = plan();
  const on38 = ({ strips: [s] }) => s.w === 38 && s.h === 30.5;
  const jumbo = sheet.find(on38);
  assert.ok(jumbo?.parts >= 8, `jumbo parts on 38 × 30.5: ${jumbo?.parts ?? 0}`);
  assert.equal(sheet[0], jumbo, 'TODO 413: the turned-pair 8-up still ranks first on the jumbo');
  assert.ok(Math.abs(jumbo.scrapPct - (100 - 8 * polyArea(outline) / (38 * 30.5))) < 1e-9, 'scrap uses the area inside the outline');
  assert.equal(jumbo.utilPct.toFixed(1), '46.8', 'utilisation uses the area inside the outline');
  const row = roll.find(on38), old = roll.findIndex(({ strips: [s] }) => s.w === 23.5 && s.h === 15.25 && s.cols * s.rows === 2);
  assert.ok(row?.perMetre >= 42.1 && old > roll.indexOf(row));
  const plain = plan({ turns: 'all', turnStep: '70' });
  assert.ok(row.perMetre > plain.roll[0].perMetre);
  assert.equal(grid(jumbo).copies.filter((p) => p.rot === 180).length, 4);
  assert.equal(grid(plain.sheet[0]).copies.filter((p) => p.rot === 180).length, 0);
  assert.ok(plan({ turns: 'all', turnStep: '60' }).sheet[0].parts >= 8);
  assert.deepEqual(plan({ mode: 'sets' }), plain);
  assert.deepEqual(plan({ spacing: 'gap' }), plan({ spacing: 'gap', turns: 'all', turnStep: '70' }));
});

test('TODO 414: turned rows, pair-to-pair clearance, and the unturned odd last part', () => {
  const tall = { partL: base.partW, partW: base.partL, outline: polyAt(outline, 270, 0, base.partL), jumboL: 30.5, jumboW: 38 };
  const row = plan({}, tall).sheet.find(({ strips: [s] }) => s.w === 30.5 && s.h === 38);
  assert.equal(grid(row, tall).set.gridPair, 'rows');

  const stock = { ...base, jumboL: 94 };
  const [wide] = plan({ upsAcross: range(5), upsAlong: range(2), extraX: range(20), printL: { min: '', max: '110' } }, stock).sheet;
  const { set, copies } = grid(wide);
  assert.deepEqual(set.extraCols, [{ after: 2, mm: 20 }]);
  assert.deepEqual(copies.map((p) => p.rot), [0, 180, 0, 180, 0, 0, 180, 0, 180, 0]);
});

test('TODO 414: the near pass and two-way cut keep the turned pairs', () => {
  const { sheet } = plan({ tolerance: '0.5' }, { jumboL: 37.7 });
  const near = sheet.find((p) => p.near && p.parts >= 8);
  assert.ok(near);
  assert.equal(grid(near).set.gripLeft, 14.5);
  assert.equal(grid(near).set.gridOffset, 4.5);
  assert.equal(grid(near).set.gridPair, 'cols');
  const cut = plan().roll.find((p) => p.side && p.strips.length === 2);
  assert.ok(cut);
  assert.deepEqual(cut.strips.map((s) => s.gridPair), ['cols', 'cols']);
  assert.notEqual(cut.strips[0].turned, cut.strips[1].turned);
});

test('TODO 414: editing the source outline resizes the live turned-pair grid', () => {
  const lay = newLayout('Turned pairs');
  const part = (poly) => {
    const doc = newDoc(4);
    addEntities(doc, [lwpoly(poly, { closed: true })]);
    return makePart('a', 'Notched wedge', doc, 1);
  };
  const row = plan().sheet.find(({ strips: [s] }) => s.w === 38 && s.h === 30.5);
  Object.assign(lay.s, planSettings(row), { gridPart: 'a' });
  lay.parts.a = part(outline);
  assert.ok(gridOf(lay).fits);
  lay.parts.a = part([[0, 0], [base.partL, 0], [base.partL, base.partW], [0, base.partW]]);
  assert.equal(gridOf(lay).fits, false);
});
