// node --test autoplan398.test.mjs — TODO 398: Auto plan "No time limit" (rounds, angle descent, the 403 packer)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanMany, CAP } from './web/autoplanmany.js';
import { thinOutline } from './web/nest.js';
import { roninParts } from './autoplan396.test.mjs';

const box = (id, w, h) => ({ id, poly: [[0, 0], [w, 0], [w, h], [0, h]] });
// a fake clock that moves one tick a read; a Run that stops once `rounds` rounds are done. Returns the best row after each round.
function rounds(input, count, { budget, tick = 1 } = {}) {
  let t = 0, stopNow = false;
  const afterRound = [], posts = [];
  const rows = autoPlanMany({ ...input, noLimit: true }, {
    now: () => (t += tick), budget, stop: () => stopNow,
    progress: (done, total, got, info) => {
      posts.push({ done, total, got, info });
      if (info.round > count) stopNow = true;
      else afterRound[info.round] = got[0];
    },
  });
  return { rows, afterRound, posts, ticks: t };
}

test('TODO 398 F6: on the four Ronin parts the best after 3 rounds is better than after round 1 (Angle step 90, fixed seeds, fake clock)', (t) => {
  // Thin the fixture's arcs to keep the beam packs cheap. Starting at 90° puts the improvement in round 2.
  const parts = roninParts().map((part) => ({ ...part, poly: thinOutline(part.poly, 0.5) }));
  const input = { parts, mode: 'sets', maxSets: 1, rotations: [90, 180, 270, 0], rollW: 54.5, gap: 5, grip: 15, printL: { min: 30, max: 98 }, printW: { min: 30, max: 54.5 } };
  const { rows, afterRound, posts } = rounds(input, 3, { budget: 6500 });
  const [one, three] = [afterRound[1], afterRound[3]];
  assert.ok(three.scrapPct < one.scrapPct - 1e-6, `round 1 ${one.h} cm ${one.scrapPct}%, round 3 ${three.h} cm ${three.scrapPct}%`);
  assert.ok(rows[0].scrapPct <= three.scrapPct + 1e-9, 'Stop keeps the rows');
  assert.ok(rows[0].placements.every((p) => [0, 90, 180, 270].includes(p.rot)), 'Angle step: only its own angles');
  assert.deepEqual([...new Set(posts.map((p) => p.info.round))].slice(0, 3), [1, 2, 3]);
  t.diagnostic(`Ronin: round 1 ${one.h} cm ${one.scrapPct.toFixed(2)} %, round 3 ${three.h} cm ${three.scrapPct.toFixed(2)} %`);
});

test('TODO 398: no time limit goes past the 2 min cap in Fill and Sets, one row a size that only gets better, round and foundAt in each post', () => {
  const base = { jumboL: 20, jumboW: 15, printL: { min: 10, max: 0 }, printW: { min: 10, max: 0 }, gap: 0, grip: 0, rotations: [0, 90, 180, 270], parts: [box('a', 80, 80), box('b', 30, 30)] };
  for (const mode of ['fill', 'sets']) {
    const { rows, posts } = rounds({ ...base, mode }, 3, { budget: CAP, tick: CAP / 4 });      // each clock read is 30 s: a Run with a cap would be over in a few
    assert.ok(posts.some((p) => p.info.round === 4), mode + ': ran past the cap');
    assert.ok(rows.length > 1 && new Set(rows.map((r) => `${r.kind} ${r.w} ${r.h}`)).size === rows.length, mode);
    for (const { got, info } of posts) {
      assert.ok(Number.isInteger(info.round) && info.round >= 1 && Number.isFinite(info.foundAt), mode);
      assert.equal(new Set(got.map((r) => `${r.kind} ${r.w} ${r.h}`)).size, got.length, mode + ': a size once');
    }
    const top = posts.filter((p) => p.got.length).map((p) => p.got[0]);
    assert.ok(top.every((r, i) => !i || r.total > top[i - 1].total || (r.total === top[i - 1].total && r.scrapPct <= top[i - 1].scrapPct + 1e-9)), mode + ': the top row never gets worse');
  }
});

test('TODO 398: Best fit rounds turn parts to whole degrees; Angle step 45 only to its own angles; Stop keeps the rows', () => {
  const parts = [box('a', 100, 30), box('b', 60, 20)], input = { parts, mode: 'fill', jumboL: 20, jumboW: 15, printL: { min: 20, max: 0 }, printW: { min: 15, max: 0 }, gap: 2, grip: 3 };
  const free = rounds({ ...input, rotations: 'free' }, 2, { budget: 3000, tick: 3 });
  assert.ok(free.rows.length && free.rows[0].placements.every((p) => Number.isInteger(p.rot)));
  const step = rounds({ ...input, rotations: [0, 45, 90, 135, 180, 225, 270, 315] }, 2, { budget: 3000, tick: 3 });
  assert.ok(step.rows.length && step.rows[0].placements.every((p) => p.rot % 45 === 0));
});

test('TODO 398 F2: tick off, an Angle step Run that tries every combination says allTried; a cut Run and Best fit do not', () => {
  const input = { jumboL: 20, jumboW: 10, printL: { min: 20, max: 0 }, printW: { min: 10, max: 0 }, gap: 0, grip: 0, rotations: [0, 90, 180, 270], mode: 'fill', parts: [box('a', 80, 80), box('b', 30, 30)] };
  const tried = (inp, opts) => { let v; autoPlanMany(inp, { ...opts, allTried: (x) => { v = x; } }); return v; };
  assert.equal(tried(input), true);
  let t = 0;
  assert.equal(tried(input, { now: () => (t += CAP) }), false, 'cut by the cap');
  assert.equal(tried({ ...input, rotations: 'free' }, { budget: 20 }), false, 'Best fit runs its time');
});

test('TODO 398: without the tick the Run is the old one: same rows, no round info, the 2 min cap', () => {
  const input = { jumboL: 20, jumboW: 10, printL: { min: 20, max: 0 }, printW: { min: 10, max: 0 }, gap: 0, grip: 0, rotations: [0, 90, 180, 270], mode: 'fill', parts: [box('a', 80, 80), box('b', 30, 30)] };
  const posts = [];
  const off = autoPlanMany({ ...input, noLimit: false }, { progress: (...a) => posts.push(a) }), plain = autoPlanMany(input);
  assert.deepEqual(off, plain);
  assert.ok(posts.length && posts.every((a) => a.length === 3));
  let t = 0;
  autoPlanMany(input, { now: () => (t += CAP), progress: (...a) => posts.push(a) });
  assert.ok(t < 10 * CAP, 'the cap ends it');
});
