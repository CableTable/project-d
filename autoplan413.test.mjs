import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlan, scrapPercent } from './web/autoplan.js';
import { mergeManyRows } from './web/autoplanmany.js';

const r = (min, max = min) => ({ min, max, step: 1 });

test('TODO 413: the R2G_RH 44 × 61 cm, 2 × 9 roll row has scrap and zero roll unused', () => {
  const { roll } = autoPlan({ partL: 210, partW: 62.2, rollW: 44,
    upsAcross: r(2), upsAlong: r(9), gapX: r(5), gapY: r(5), grip: r(5) });
  const row = roll.find(({ strips: [s] }) => s.w === 44 && s.h === 61);
  assert.equal(row?.unusedPct, 0);
  assert.ok(row.scrapPct > 0, 'the print sheet still contains scrap');
  assert.ok(Math.abs(row.scrapPct - (1 - 18 * 210 * 62.2 / (44 * 61 * 100)) * 100) < 1e-9);
  assert.equal(row.utilPct.toFixed(1), '87.6');
});

test('TODO 413: the 75 × 75 and 38 × 25 labels rank by use of the whole jumbo', (t) => {
  const stock = { jumboL: 100, jumboW: 70, printL: { max: 50 }, printW: { max: 35 },
    upsAcross: r(1, 12), upsAlong: r(1, 12), gapX: r(3), gapY: r(3), grip: r(10) };
  for (const [partL, partW, parts, utilisation] of [[75, 75, 96, '77.1'], [38, 25, 528, '71.7']]) {
    const { sheet: [first] } = autoPlan({ ...stock, partL, partW });
    assert.equal(first.parts, parts, `${partL} × ${partW} mm labels`);
    assert.equal(first.utilPct.toFixed(1), utilisation);
    t.diagnostic(`${partL} × ${partW} mm: ${first.parts} parts per jumbo, Utilisation ${utilisation}%`);
  }
});

test('TODO 413: grid plans rank by parts per sheet 0.5 points apart and by utilisation 1.5 points apart', () => {
  const input = { partL: 100, partW: 20, jumboL: 40, jumboW: 2,
    upsAcross: r(2, 3), upsAlong: r(1), gapX: r(0), gapY: r(0), grip: r(0) };
  const run = (partArea) => autoPlan({ ...input, partArea }).sheet.map((p) => [p.partsPerSheet, p.utilPct?.toFixed(1)]);
  assert.deepEqual(run(0.4), [[3, '1.5'], [2, '2.0']]);
  assert.deepEqual(run(1.2), [[2, '6.0'], [3, '4.5']]);
  assert.deepEqual(run(0), [[3, '0.0'], [2, '0.0']]);
  assert.equal(scrapPercent(0, 0), 0);
});

test('TODO 413: many-sizes bands start at the highest utilisation and use scrap after the other keys', () => {
  const row = (w, utilPct, total, scrapPct) => ({ kind: 'sheet', w, h: 10, utilPct, scrapPct, total, rate: 3 * total, grip: 10, gap: 5 });
  const high = row(20, 90, 5, 8), middle = row(25, 89.5, 6, 9), low = row(30, 88.5, 7, 5);
  const ranks = (...rows) => mergeManyRows([rows]).map((p) => p.w);
  assert.deepEqual(ranks(low, high, middle), [25, 20, 30]);
  assert.deepEqual(ranks(low, high), [20, 30]);
  assert.deepEqual(ranks(high, row(40, 89.5, 5, 7)), [40, 20]);
});
