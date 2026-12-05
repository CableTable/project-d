import assert from 'node:assert/strict';
import { test } from 'node:test';
import { roninParts } from './autoplan396.test.mjs';
import { autoPlanMany } from './web/autoplanmany.js';
import { clear, edgeDistance, mulberry32, overlaps, polyAt, polyBox } from './web/nest.js';

const EPS = 1e-6;
const box = (id, w, h) => ({ id, poly: [[0, 0], [w, 0], [w, h], [0, h]] });
const fixtures = [
  {
    name: '405', tick: 1, budget: 70,
    input: { parts: [box('a', 90.07, 70), box('b', 80, 70)], jumboL: 41, jumboW: 10,
      printL: { min: 20.5 }, printW: { min: 10 }, gap: 5, grip: 15, tolerance: 0.1, rotations: 'free' },
    expected: [[41, 10, 70.96365853658537, [['a', 15, 15, 0], ['b', 111, 15, 0]]]],
  },
  {
    name: '406', tick: 1, budget: 200,
    input: { parts: [box('a', 80, 30), box('b', 60, 20), box('c', 40, 40)], rollW: 20, gap: 2, grip: 3,
      printL: { min: 0, max: 30 }, printW: { min: 0, max: 20 }, rotations: 'free', noLimit: true },
    expected: [
      [6.66, 13, 39.93993993993994, [['a', 33, 3, 90], ['c', 3, 85, 0], ['b', 55, 3, 90]]],
      [5, 19, 45.263157894736835, [['a', 33, 3, 90], ['c', 3, 85, 0], ['b', 23, 127, 90]]],
      [20, 5, 48, [['a', 3, 3, 0], ['c', 85, 3, 0], ['b', 127, 3, 0]]],
      [10, 10, 48, [['a', 3, 3, 0], ['c', 3, 35, 0], ['b', 65, 35, 90]]],
    ],
  },
  {
    name: 'Ronin', tick: 0.25, budget: 2000,
    input: { parts: roninParts(), rollW: 54.5, gap: 5, grip: 15, tolerance: 0.1, rotations: 'free',
      printL: { min: 30, max: 98 }, printW: { min: 30, max: 54.5 } },
    expected: [[54.5, 42.5, 51.92598621028093, [
      ['Ronin 4', 489.580414, 74.052871, 165], ['Ronin RH', 538.69103, 207.029113, 169],
      ['Ronin LH', 349.927468, 382.153005, 182], ['Ronin 3', 527.7577, 371.747498, 160],
    ]]],
  },
];

// Reference scan from the base, including its treatment of touching and proper crossings.
function exactScan(A, B) {
  const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const straddles = (o1, o2) => (o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS);
  const dist = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  };
  let best = Infinity;
  for (const [i, a] of A.entries()) for (const [j, c] of B.entries()) {
    const b = A[(i + 1) % A.length], d = B[(j + 1) % B.length];
    if (straddles(orient(a, b, c), orient(a, b, d)) && straddles(orient(c, d, a), orient(c, d, b))) return 0;
    const distance = Math.min(dist(a, c, d), dist(b, c, d), dist(c, a, b), dist(d, a, b));
    if (distance < best) best = distance;
  }
  return best;
}

function checkPair(a, b, gap) {
  const distance = exactScan(a, b);
  assert.equal(edgeDistance(a, b), distance);
  const [x0, y0, x1, y1] = polyBox(a), [u0, v0, u1, v1] = polyBox(b);
  const boxDistance = Math.max(0, x0 - u1, u0 - x1, y0 - v1, v0 - y1);
  for (const g of [0, EPS / 2, gap, distance, distance + EPS, distance + 2 * EPS]) {
    const expected = (boxDistance > 0 && boxDistance >= g - EPS) || ((g === 0 || distance >= g - EPS) && !overlaps(a, b));
    assert.equal(clear(a, b, g), expected, `gap ${g}, distance ${distance}`);
  }
}

test('TODO 410a: 405, 406 and Ronin legal rows and placements match the base', (t) => {
  for (const { name, input, budget, tick, expected } of fixtures) {
    let time = 0, stop = false, first;
    const rows = autoPlanMany({ ...input, mode: 'sets', maxSets: 1 }, { budget, now: () => (time += tick), stop: () => stop,
      progress: (done, total, current, info) => { if (info?.round > 1) stop = true; else first = current; } });
    const legal = (input.noLimit ? first : rows).filter((row) => !row.near);
    assert.deepEqual(legal.map(({ w, h, scrapPct, placements }) =>
      [w, h, scrapPct, placements.map(({ partId, x, y, rot }) => [partId, x, y, rot])]), expected, name);
    for (const row of legal) {
      const placed = row.placements.map(({ partId, x, y, rot }) => polyAt(input.parts.find((p) => p.id === partId).poly, rot, x, y));
      for (const [i, a] of placed.entries()) for (const b of placed.slice(i + 1)) checkPair(a, b, input.gap);
    }
    t.diagnostic(`${name}: ${legal.length} legal row(s) match the base`);
  }
});

test('TODO 410b: the 405 and 406 fixtures keep a legal first row as short as the base after three rounds', (t) => {
  for (const { name, input, budget, tick, expected } of fixtures.slice(0, 2)) {
    let time = 0, stop = false;
    const [row] = autoPlanMany({ ...input, noLimit: true, mode: 'sets', maxSets: 1 }, {
      budget, now: () => (time += tick), stop: () => stop,
      progress: (done, total, rows, { round }) => { if (round > 3) stop = true; },
    });
    const baseLength = expected[0][1];
    assert.ok(row && !row.near && row.sets === 1 && row.h <= baseLength, name);
    const outlines = row.placements.map(({ partId, rot, x, y }) => polyAt(input.parts.find((p) => p.id === partId).poly, rot, x, y));
    for (const [i, outline] of outlines.entries()) {
      const [x0, y0, x1, y1] = polyBox(outline);
      assert.ok(Math.min(x0, y0, row.w * 10 - x1, row.h * 10 - y1) >= input.grip - EPS, name);
      assert.ok(outlines.slice(i + 1).every((other) => clear(outline, other, input.gap)), name);
    }
    t.diagnostic(`${name}: legal print length ${row.h} cm (base ${baseLength} cm)`);
  }
});

test('TODO 410a: exact distance and clearance match the unfiltered scan on 400 seeded pairs and gap boundaries', () => {
  const random = mulberry32(410);
  const poly = () => {
    const count = 3 + Math.floor(21 * random());
    return Array.from({ length: count }, (_, i) => {
      const angle = i * 2 * Math.PI / count, r = 2 + 25 * random();
      return [r * Math.cos(angle), r * Math.sin(angle)];
    });
  };
  for (let i = 0; i < 400; i++) checkPair(poly(), polyAt(poly(), random() * 360, random() * 80 - 40, random() * 80 - 40), 12 * random());
  const a = box('a', 90.07, 70).poly, b = box('b', 80, 70).poly;
  for (const x of [90.07, 95, 95.07 - 2 * EPS, 95.07 - EPS, 95.07]) checkPair(a, polyAt(b, 0, x, 0), 5);
  const concave = [[0, 0], [20, 0], [20, 7], [7, 7], [7, 20], [0, 20]];
  checkPair(concave, polyAt(box('inside', 2, 2).poly, 0, 2, 2), 1);
  checkPair(concave, polyAt(box('outside', 2, 2).poly, 0, 9, 9), 1);
  checkPair([[1e17, 0], [1, 0], [1, -10]], [[0, 1], [0, 2], [-1, 1]], 1);
});

test('TODO 410a: the edge-box prefilter avoids segment projections', (t) => {
  const a = box('a', 10, 10).poly, b = polyAt(a, 0, 30, 30);
  let calls = 0;
  const hypot = Math.hypot;
  t.mock.method(Math, 'hypot', (...args) => { calls++; return hypot(...args); });
  const expected = exactScan(a, b), exhaustive = calls;
  calls = 0;
  assert.equal(edgeDistance(a, b), expected);
  assert.ok(calls < exhaustive, `expected fewer than ${exhaustive} segment projections, got ${calls}`);
  t.diagnostic(`edgeDistance segment projections: ${exhaustive} exhaustive, ${calls} with prefilter`);

  const diamond = polyAt(a, 45), shifted = polyAt(diamond, 0, 8, 8);
  calls = 0;
  assert.ok(exactScan(diamond, shifted) < 5 - EPS);
  const full = calls;
  calls = 0;
  assert.equal(clear(diamond, shifted, 5), false);
  assert.ok(calls < full, `expected clearance to stop before ${full} segment projections, got ${calls}`);
  t.diagnostic(`clear segment projections: ${full} exhaustive, ${calls} with prefilter and early exit`);
});
