import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlan } from './web/autoplan.js';
import { mergeManyRows } from './web/autoplanmany.js';

test('TODO 413: the R2G_RH 44 × 61 cm, 2 × 9 roll row has scrap and zero roll unused', () => {
  const r = (n) => ({ min: n, max: n, step: 1 });
  const { roll } = autoPlan({ partL: 210, partW: 62.2, rollW: 44,
    upsAcross: r(2), upsAlong: r(9), gapX: r(5), gapY: r(5), grip: r(5) });
  const row = roll.find(({ strips: [s] }) => s.w === 44 && s.h === 61);
  assert.equal(row?.unusedPct, 0);
  assert.ok(row.scrapPct > 0, 'the print sheet still contains scrap');
  assert.ok(Math.abs(row.scrapPct - (1 - 18 * 210 * 62.2 / (44 * 61 * 100)) * 100) < 1e-9);
});

test('TODO 413: scrap bands start at the lowest percentage and use parts per print sheet within the band', () => {
  const row = (w, scrapPct, total) => ({ kind: 'sheet', w, h: 10, scrapPct, waste: scrapPct, total, sets: total, rate: 3 * total, grip: 10, gap: 5 });
  const low = row(20, 10, 5), middle = row(25, 10.5, 6), high = row(30, 11.5, 7);
  const ranks = (...rows) => mergeManyRows([rows], 'fill').map((p) => p.w);
  assert.deepEqual(ranks(high, low, middle), [25, 20, 30]);
  assert.deepEqual(ranks(high, low), [20, 30]);
});
