import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanMany, manyJobs, manySeeds, mergeManyRows, shuffleCombo } from './web/autoplanmany.js';

const row = (id, w, total, scrapPct, more) => ({ id, kind: 'sheet', w, h: 10, total, sets: total, utilPct: 100 - scrapPct, scrapPct, rate: total, gap: 5, grip: 15, ...more });
const near = { gap: 4.9, grips: [15, 15, 15, 15] };

test('TODO 402: merge ranks worker rows, keeps only qualifying near rows and breaks ties by worker', () => {
  const cases = [
    ['fill', [
      [row('tie from worker 0', 20, 8, 25), row('better near', 15, 8, 20, { near })],
      [row('tie from worker 1', 20, 8, 25.0000001), row('equal near', 30, 8, 25, { near }), row('second legal', 25, 7, 26.5)],
    ], ['tie from worker 0', 'better near', 'second legal']],
    ['sets', [
      [row('longer roll', 30, 12, 25, { kind: 'roll', h: 20, sets: 5 }), row('near tie from worker 0', 15, 12, 1.5, { sets: 6, near })],
      [row('more parts, fewer sets', 40, 14, 3, { sets: 4 }), row('near tie from worker 1', 15, 12, 1.5, { sets: 6, near })],
      [row('shorter roll', 30, 12, 20, { kind: 'roll', h: 18, sets: 5 }), row('looser sheet', 20, 10, 20, { sets: 5, gap: 4 })],
    ], ['more parts, fewer sets', 'near tie from worker 0', 'shorter roll', 'looser sheet']],
    ['fill', [
      [row('looser', 20, 8, 25), row('weaker near', 25, 9, 25.5, { near })],
      [row('tighter', 20, 8, 25, { grip: 16 }), row('best legal', 30, 10, 25)],
    ], ['best legal', 'tighter']],
    ['fill', [[], Array.from({ length: 11 }, (_, i) => row(i, 20 + i, 15 - i, 5, { near }))], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
  ];
  for (const [mode, lists, expected] of cases) assert.deepEqual(mergeManyRows(lists).map((r) => r.id), expected, mode);
});

test('TODO 402: worker batches arriving in either order merge to the same ranked rows', () => {
  const a = [row('a1', 20, 8, 25), row('a near', 15, 9, 20, { near })], b = [row('b1', 25, 7, 5), row('b2', 30, 6, 5)];
  const ids = (lists) => mergeManyRows(lists).map((r) => r.id);
  assert.deepEqual(ids([a, b]), ['b1', 'b2', 'a1']);
  assert.deepEqual(ids([b, a]), ids([a, b]));
});

test('TODO 402: shuffles differ across three workers and three rounds', () => {
  const streams = Array.from({ length: 3 }, (_, worker) => manySeeds(worker, 3));
  const orders = new Set();
  for (let round = 1; round <= 3; round++) {
    for (const stream of streams) {
      const seed = stream.next().value;
      for (const q of [0, 1, 2]) {
        const order = shuffleCombo(Array.from({ length: 12 }, (_, i) => i), seed, q).join(',');
        assert.ok(!orders.has(order), `round ${round}, seed ${seed}, combo ${q} repeated an order`);
        orders.add(order);
      }
    }
  }
});

test('TODO 402: timed jobs cover every size and pass once for one through four workers', () => {
  const sizes = ['A', 'B', 'C'], passes = ['Min', 'Max'];
  for (const nearPass of [null, 'Near']) {
    const expected = ['A Min', 'A Max', 'B Min', 'B Max', 'C Min', 'C Max'];
    if (nearPass) expected.push('A Near', 'B Near', 'C Near');
    for (const workers of [1, 2, 3, 4]) {
      for (let worker = 0; worker < workers; worker++) {
        const keys = (noLimit) => manyJobs(sizes, passes, nearPass, { noLimit, worker, workers }).map(({ size, pass }) => `${size} ${pass}`);
        assert.deepEqual(keys(false), expected.filter((_, i) => i % workers === worker), `worker ${worker} of ${workers}`);
        assert.deepEqual(keys(true), expected);
      }
    }
  }
});

test('TODO 402: one worker gives the single-worker rows for timed and No time limit Runs', () => {
  const box = (id, w, h) => ({ id, poly: [[0, 0], [w, 0], [w, h], [0, h]] });
  const input = { jumboL: 41, jumboW: 10, printL: { min: 20.5 }, printW: { min: 10 }, gap: 5, grip: 15, tolerance: 0.1,
    rotations: [0], mode: 'sets', maxSets: 1, parts: [box('a', 90.07, 70), box('b', 80, 70)] };
  for (const noLimit of [false, true]) {
    const run = (share, candidates) => {
      let tick = 0, stop = false, posted;
      const rows = autoPlanMany({ ...input, noLimit, ...share }, { candidates, now: () => tick++, budget: 50,
        stop: () => stop, progress: (_, __, list, info) => { posted = list; if (info?.round === 4) stop = true; } });
      if (candidates) assert.deepEqual(mergeManyRows([posted]), rows);
      return rows;
    };
    const plain = run({});
    assert.ok(plain[0] && plain[1]?.near);
    assert.deepEqual(run({ worker: 0, workers: 1 }, true), plain);
  }
});
