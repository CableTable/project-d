import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beamCache, mulberry32, packSteps } from './web/nest.js';

const box = (id, w, h) => ({ id, poly: [[0, 0], [w, 0], [w, h], [0, h]] });
const ell = (id) => ({ id, poly: [[0, 0], [40, 0], [40, 12], [12, 12], [12, 30], [0, 30]] });
const run = (job) => { const g = packSteps(job), steps = []; let r; for (r = g.next(); !r.done; r = g.next()) steps.push(r.value.placements.map((p) => ({ ...p }))); return { steps, result: r.value }; };
// the 405 and 406 parts, and an L, on their usable areas (mm), one beam each
const sets = [
  { name: '405', area: { x: 15, y: 15, w: 380, h: 70 }, gap: 5, parts: [box('a', 90.07, 70), box('b', 80, 70)] },
  { name: '406', area: { x: 3, y: 3, w: 194, h: 294 }, gap: 2, parts: [box('a', 80, 30), box('b', 60, 20), box('c', 40, 40)] },
  { name: 'L', area: { x: 0, y: 0, w: 160, h: 120 }, gap: 3, parts: [ell('l'), box('b', 50, 20), box('c', 22, 18)] },
];

// seeded tries of one set: counts, a shuffled leading part of the order and angles that change one part at a time, so most tries share leading pieces
function tries(set, n, seed) {
  const rnd = mulberry32(seed), out = [];
  const angles = set.parts.map(() => 0);
  for (let t = 0; t < n; t++) {
    const counts = set.parts.map((_, i) => 1 + Math.floor(rnd() * (i === 0 ? 2 : 3)));
    if (rnd() < 0.5) angles[Math.floor(rnd() * angles.length)] = [0, 90, 15][Math.floor(rnd() * 3)];
    const total = counts.reduce((s, c) => s + c, 0), order = Array.from({ length: total }, (_, i) => i);
    if (rnd() < 0.4) for (let i = total - 1; i > total - 3 && i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    out.push({ area: set.area, gap: set.gap, rotations: [0, 90], drops: 4, beam: 3, items: set.parts.map((p, i) => ({ ...p, count: counts[i] })),
      angles: angles.flatMap((deg, i) => Array(counts[i]).fill(deg)), ...(rnd() < 0.6 && { order }) });
  }
  return out;
}

test('TODO 410c: with the beam-state cache the packer gives the same steps and results as without, on the 405 / 406 parts and an L', (t) => {
  let hits = 0, jobs = 0;
  for (const [s, set] of sets.entries()) {
    const cache = beamCache();
    for (const job of tries(set, 12, 410 + s)) {
      assert.deepEqual(run({ ...job, beamCache: cache }), run(job), set.name);
      jobs++;
    }
    hits += cache.hits;
    assert.ok(cache.bytes > 0 && cache.bytes <= cache.limit);
  }
  assert.ok(hits > 0, 'the tries share leading pieces, so the cache is used');
  t.diagnostic(`${jobs} beam jobs: same steps and results with the cache; ${hits} cached prefixes used`);
});

test('TODO 410c: a small byte limit keeps the cache under it and the results the same', (t) => {
  const limit = 60 << 10, cache = beamCache(limit);
  let top = 0, jobs = 0;
  for (const [s, set] of sets.entries()) for (const job of tries(set, 12, 7 + s)) {
    assert.deepEqual(run({ ...job, beamCache: cache }), run(job), set.name);
    assert.ok(cache.bytes <= limit, `${cache.bytes} bytes`);
    top = Math.max(top, cache.bytes);
    jobs++;
  }
  assert.ok(top > 0);
  assert.equal(beamCache(10).get('x'), undefined);
  t.diagnostic(`${jobs} beam jobs with a ${limit} byte limit: the cache peaked at ${top} bytes`);
});

test('TODO 410c: sizes, gaps, cells and beams never meet: one cache across them gives the uncached results', () => {
  const cache = beamCache(), [set] = sets, base = tries(set, 1, 3)[0];
  for (const change of [{}, { gap: 7 }, { cell: 2 }, { beam: 5 }, { drops: 8 }, { area: { x: 15, y: 15, w: 300, h: 70 } }, { rotations: [0, 90, 180] }, { fixed: [[[100, 20], [120, 20], [120, 40], [100, 40]]] }, {}]) {
    const job = { ...base, ...change };
    assert.deepEqual(run({ ...job, beamCache: cache }), run(job), JSON.stringify(change));
  }
  assert.ok(cache.hits > 0);
});

test('TODO 410c: two parts with the same id but different polys never share a cache entry', () => {
  const cache = beamCache(), base = tries(sets[1], 1, 3)[0];
  const other = { ...base, items: base.items.map((it, i) => (i ? it : { ...it, ...box(it.id, 70, 25) })) };
  assert.notDeepEqual(run(base), run(other));
  assert.deepEqual(run({ ...base, beamCache: cache }), run(base));
  assert.deepEqual(run({ ...other, beamCache: cache }), run(other));
  assert.equal(cache.hits, 0);
});

test('TODO 410c: a try cut by the clock returns nothing, stores no unfinished piece and the next try is as without the cache', () => {
  const cache = beamCache(), [job] = tries(sets[1], 1, 5), items = job.items.map((it) => ({ ...it, count: 3 }));
  const full = { ...job, items, angles: undefined, order: undefined };
  let polls = 0;
  run({ ...full, cut: () => ++polls > Infinity });
  let calls = 0;
  const cut = packSteps({ ...full, beamCache: cache, cut: () => ++calls > polls / 2 });
  assert.equal(cut.next().done, true);
  assert.equal(cut.next().value, undefined);
  const stored = cache.bytes;
  assert.ok(stored > 0, 'the pieces it finished are kept');
  assert.deepEqual(run({ ...full, beamCache: cache }), run(full));
  assert.ok(cache.hits > 0 && cache.bytes >= stored);
});

test('TODO 410c: stored states cannot be changed', () => {
  const cache = beamCache(), kept = [], [job] = tries(sets[2], 1, 9);
  run({ ...job, beamCache: { scope: cache.scope, get: cache.get, set: (k, states) => { kept.push(states); cache.set(k, states); } } });
  assert.ok(kept.length > 1);
  for (const states of kept) assert.ok(Object.isFrozen(states) && states.every(Object.isFrozen));
});
