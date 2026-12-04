import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoPlanMany } from './web/autoplanmany.js';

const parts = ['a', 'b'].map((id) => ({ id, poly: [[0, 0], [10, 0], [10, 60], [0, 60]] }));
const input = { parts, noLimit: true, mode: 'sets', maxSets: 1, rotations: [0], rollW: 12,
  printL: { min: 6, max: 10 }, printW: { min: 3, max: 6 } };

function runRounds(minParts) {
  let time = 0, stopped = false, previous = 0;
  const rounds = [];
  const rows = autoPlanMany({ ...input, minParts }, {
    candidates: true, budget: 1000, now: () => ++time, stop: () => stopped,
    progress: (done, total, rows, { round }) => {
      if (round > 3) { stopped = true; return; }
      (rounds[round - 1] ??= []).push({ done, time });
    },
  });
  const elapsed = rounds.map((posts) => {
    // A job may post improvements during its slice. Its last post marks the end of its turn.
    const ends = new Map(posts.filter(({ done }) => done).map(({ done, time }) => [done, time]));
    assert.deepEqual([...ends.keys()], [1, 2, 3]);
    return [...ends.values()].map((end) => { const ticks = end - previous; previous = end; return ticks; });
  });
  return { rows, elapsed };
}

test('TODO 410b: the best legal width gets a larger slice from round 2 and all other jobs keep theirs', () => {
  const legal = runRounds(2), none = runRounds(3);
  assert.equal(legal.rows[0].w, 3, 'the third job holds the best legal row');
  assert.deepEqual(none.rows, []);
  assert.deepEqual(legal.elapsed[0], none.elapsed[0], 'round 1 has the same scheduling');
  for (const round of [1, 2]) {
    // The clock keeps ticking until the packer next checks the slice deadline.
    assert.ok(none.elapsed[round].every((ticks) => ticks >= 1000 && ticks <= 1150),
      `round ${round + 1}: equal 1000-tick slices with no legal row, got ${none.elapsed[round]}`);
    assert.deepEqual(legal.elapsed[round].slice(0, 2), none.elapsed[round].slice(0, 2));
    assert.ok(legal.elapsed[round][2] >= 2000 && legal.elapsed[round][2] <= 2150,
      `round ${round + 1}: the third job gets 2000 ticks instead of 1000, got ${legal.elapsed[round][2]} elapsed ticks`);
  }
});
