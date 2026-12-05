// The four block-local outlines from runs64/dump-395x/Dump/Layout 2.dxf, with arcs sampled every 4°.
// Keep the fixture here so tools/base-check.mjs can replay this test file by itself.
import { test as registerTest } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { autoPlanMany } from './web/autoplanmany.js';
import { edgeDistance, polyAt, polyBox, polyArea, thinOutline, pack } from './web/nest.js';

// nest.test.mjs imports the outlines without registering these tests a second time.
const test = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url ? registerTest : () => {};

test('TODO 396: Best fit packs the four Ronin parts on the 54.5 cm roll below 45 cm', (t) => {
  const parts = roninParts();
  const grip = 15, gap = 5;
  // Give the 90° and greedy passes 8,000 clock reads, ending the Run before random angles.
  let ticks = 0;
  const rows = autoPlanMany({
    parts, mode: 'sets', maxSets: 1, rotations: 'free', rollW: 54.5, gap, grip,
    printL: { min: 30, max: 98 }, printW: { min: 30, max: 54.5 },
  }, { now: () => ticks++ / 4, cap: 2000 });
  const row = rows.find((r) => r.w === 54.5);
  assert.ok(row && row.h < 45, 'expected a 54.5 cm row below 45.0 cm, got ' + (row?.h ?? 'no row'));
  assert.deepEqual([row.sets, row.counts], [1, [1, 1, 1, 1]]);
  const placed = row.placements.map((p) => polyAt(parts.find((q) => q.id === p.partId).poly, p.rot, p.x, p.y));
  for (const [i, poly] of placed.entries()) {
    const [x0, y0, x1, y1] = polyBox(poly);
    assert.ok(x0 >= grip - 1e-6 && y0 >= grip - 1e-6 && x1 <= row.w * 10 - grip + 1e-6 && y1 <= row.h * 10 - grip + 1e-6);
    for (const other of placed.slice(i + 1)) assert.ok(edgeDistance(poly, other) >= gap);
  }
  t.diagnostic(`Ronin row ${row.w} × ${row.h.toFixed(1)} cm with at least 5 mm gap and 15 mm grippers`);
});

test('TODO 396: Angle step 90 keeps the same placements as a6a6050 with the new scrap and unused measures', () => {
  const parts = [
    { id: 'bar', poly: [[0, 0], [100, 0], [100, 30], [0, 30]] },
    { id: 'curve', poly: [[0, 0], [30, 0], [30, 30], [24, 36.02], [18, 42], [0, 42]] },
  ];
  const rows = autoPlanMany({
    parts, mode: 'sets', maxSets: 1, rotations: [0, 90, 180, 270], gap: 5, grip: 5,
    jumboL: 16, jumboW: 9, rollW: 9, printL: { min: 9, max: 16 }, printW: { min: 8, max: 9 },
  }, { now: () => 0 });
  assert.deepEqual(rows, [
    {
      kind: 'roll', w: 9, h: 11, gap: 5, grip: 5, counts: [1, 1], total: 2, sets: 1, utilPct: 42.304242424242425, scrapPct: 57.695757575757575, rate: 200 / 11, unusedPct: 0,
      placements: [{ partId: 'bar', x: 35, y: 5, rot: 90 }, { partId: 'curve', x: 40, y: 5, rot: 0 }],
    },
    {
      kind: 'sheet', w: 16, h: 9, gap: 5, grip: 5, counts: [1, 1], total: 2, sets: 1, utilPct: 29.08416666666667, scrapPct: 70.91583333333332, rate: 2, waste: 0,
      placements: [{ partId: 'bar', x: 5, y: 5, rot: 0 }, { partId: 'curve', x: 110, y: 5, rot: 0 }],
    },
  ]);
});

test('TODO 403: drops 4 and beam 8 pack the four Ronin parts at the c4 angles to a 36.0 cm roll', (t) => {
  const parts = roninParts(), grip = 15, gap = 5, THIN = 0.05, angleOf = { 'Ronin 4': 358, 'Ronin RH': 195, 'Ronin LH': 0, 'Ronin 3': 100 };
  const job = {
    area: { x: grip, y: grip, w: 545 - 2 * grip, h: 600 - 2 * grip }, gap, clearGap: gap + 2 * THIN + 0.000003, rotations: 'all', drops: 4, beam: 8,
    angles: [...parts].sort((a, b) => polyArea(b.poly) - polyArea(a.poly)).map((p) => angleOf[p.id]),     // the packer's largest-first numbering
    items: parts.map((p) => ({ id: p.id, count: 1, poly: thinOutline(p.poly, THIN), outline: p.poly })),
  };
  const full = (placements) => placements.map((p) => polyAt(parts.find((q) => q.id === p.partId).poly, p.rot, p.x, p.y));
  const top = (polys) => Math.max(...polys.map((q) => polyBox(q)[3])) - grip;
  const legal = (polys) => {
    for (const [i, poly] of polys.entries()) {
      const [x0, y0, x1] = polyBox(poly);
      assert.ok(x0 >= grip - 1e-6 && y0 >= grip - 1e-6 && x1 <= 545 - grip + 1e-6, `part ${i} within 15 mm of an edge`);
      for (const other of polys.slice(i + 1)) assert.ok(edgeDistance(poly, other) >= gap - 1e-6, `parts ${i} closer than 5 mm`);
    }
  };
  const t0 = Date.now(), res = pack(job), ms = Date.now() - t0, polys = full(res.placements);
  assert.equal(res.placed, 4);
  assert.ok(top(polys) <= 329.95, 'top above the grip line ' + top(polys));
  legal(polys);
  t.diagnostic(`drops 4 + beam 8: top ${top(polys).toFixed(2)} mm above the grip line in ${ms} ms`);
});

export function roninParts() {
  return Object.entries(outlines).map(([id, data]) => ({ id, poly: decodeOutline(data) }));
}

// Brotli-compressed changes in successive x/y steps, in units of 0.00001 mm.
function decodeOutline(data) {
  const bytes = brotliDecompressSync(Buffer.from(data, 'base64')), poly = [];
  let x = 0, y = 0, dx = 0, dy = 0;
  for (let i = 0; i < bytes.length; i += 8) {
    dx += bytes.readInt32LE(i);
    dy += bytes.readInt32LE(i + 4);
    x += dx;
    y += dy;
    poly.push([x / 1e5, y / 1e5]);
  }
  return poly;
}

const outlines = {
  'Ronin RH':
    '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',
  'Ronin LH':
    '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',
  'Ronin 4':
    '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',
  'Ronin 3':
    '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',
};
