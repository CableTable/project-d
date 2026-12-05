// node --test autoplanmany.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanMany, divisions, descentStarts, CAP } from './web/autoplanmany.js';
import { clear, edgeDistance, largerFirst, packSteps, polyArea, polyAt, polyBox, thinOutline } from './web/nest.js';

const box = (id, w, h) => ({ id, poly: [[0, 0], [w, 0], [w, h], [0, h]] });
// a 20 × 10 cm jumbo, only the whole of it (print size L at least 20 cm)
const base = { jumboL: 20, jumboW: 10, printL: { min: 20, max: 0 }, printW: { min: 10, max: 0 }, gap: 0, grip: 0, rotations: [0, 90, 180, 270], mode: 'fill', parts: [box('a', 80, 80), box('b', 30, 30)] };
const run = (more, opts) => autoPlanMany({ ...base, ...more }, opts);

test('TODO 405: a 0.07 mm gap shortfall can reduce scrap in both Turns modes; the best legal row stays first', () => {
  const parts = [box('a', 90.07, 70), box('b', 80, 70)];
  const input = { jumboL: 41, jumboW: 10, printL: { min: 20.5 }, printW: { min: 10 }, gap: 5, grip: 15, mode: 'sets', maxSets: 1, parts };
  for (const rotations of [[0, 90, 180, 270], 'free']) {
    const search = (tolerance) => {
      let ticks = 0;
      return run({ ...input, rotations, tolerance }, { now: () => ticks++, budget: 70 });
    };
    const legal = search(0);
    assert.equal(legal.length, 1);
    assert.deepEqual(search(0.05), legal);
    const [first, near] = search(0.1);
    assert.deepEqual(first, legal[0]);
    assert.ok(near?.scrapPct < first.scrapPct, 'near row reduces scrap at the same set count');
    assert.deepEqual([near.w, near.sets, near.near.gap, near.near.grips], [20.5, 1, 4.93, [14.9, 14.9, 14.9, 14.9]]);
  }
});

test('TODO 405: allTried is false when Fill hits the combination cap without timing out', () => {
  const parts = Array.from({ length: 8 }, (_, i) => box(String(i), 5, 5));
  const input = { jumboL: 2, jumboW: 2, printL: { min: 2 }, printW: { min: 2 }, rotations: [0], parts };
  let allTried;
  const opts = { now: () => 0, allTried: (v) => { allTried = v; } };
  assert.equal(run(input, opts)[0].total, 16);
  assert.equal(allTried, false);
  run({ ...input, parts: parts.slice(0, 2) }, opts);
  assert.equal(allTried, true);
});

test('TODO 405: a tolerance leaves the legal pass the whole cap', () => {
  const input = { jumboL: 100, jumboW: 60, printL: { min: 15 }, printW: { min: 15 }, gap: 1, grip: 1, rotations: [0, 90], mode: 'fill', parts: [box('a', 8, 8)] };
  const legal = (tolerance) => { let t = 0; return run({ ...input, tolerance }, { now: () => (t += 1), budget: 50, cap: 3000 }).filter((r) => !r.near).map((r) => `${r.w}x${r.h}`); };
  assert.deepEqual(legal(0.1), legal(0));
});

test('TODO 405: No time limit runs the legal and near passes in each round', () => {
  const parts = [box('a', 90.07, 70), box('b', 80, 70)];
  const input = { jumboL: 41, jumboW: 10, printL: { min: 20.5 }, printW: { min: 10 }, gap: 5, grip: 15,
    mode: 'sets', maxSets: 1, parts, noLimit: true, tolerance: 0.1 };
  let ticks = 0, stop = false;
  const posts = [];
  run(input, { now: () => ticks++, budget: 50, stop: () => stop, progress: (done, total, rows, { round }) => {
    posts.push([round, done, total, rows]);
    if (round > 2) stop = true;
  } });
  for (const round of [1, 2]) {
    const inRound = posts.filter(([n]) => n === round);
    assert.deepEqual([...new Set(inRound.map((p) => p[1]))], [1, 2, 3, 4]);
    assert.ok(inRound.at(-1)[3][1]?.near);
  }
});

test('TODO 373b: divisions are the sides / 1..16 inside the limits, biggest first; a roll takes the longest length allowed', () => {
  const sizes = divisions({ jumboL: 100, jumboW: 60, rollW: 90, printL: { min: 20, max: 50 }, printW: { min: 20, max: 30 } });
  assert.deepEqual(sizes[0], { kind: 'sheet', w: 50, h: 30 });
  assert.ok(sizes.some((s) => s.kind === 'roll' && s.w === 45 && s.h === 30), JSON.stringify(sizes));
  assert.ok(sizes.every((s) => Math.min(s.w, s.h) >= 20 && Math.max(s.w, s.h) <= 50));
  assert.deepEqual(divisions({ rollW: 40 })[0], { kind: 'roll', w: 40, h: 40 });
});

test('TODO 413: many-sizes utilisation includes the unused jumbo or roll', () => {
  const input = { parts: [box('a', 10, 10), box('b', 10, 10)], mode: 'sets', maxSets: 1, rotations: [0] };
  const [sheet] = run({ ...input, jumboL: 20.23, jumboW: 5.2, printL: { min: 4, max: 6 }, printW: { min: 4, max: 6 } }, { now: () => 0 });
  const [roll] = run({ ...input, jumboL: 0, rollW: 15.2, printL: { max: 5 }, printW: { max: 5 } }, { now: () => 0 });
  assert.ok(sheet.waste > 0);
  assert.ok(roll.unusedPct > 0);
  assert.ok(Math.abs(sheet.utilPct - sheet.rate / (20.23 * 5.2) * 100) < 1e-9);
  assert.ok(Math.abs(roll.utilPct - roll.rate / (15.2 * 100) * 100) < 1e-9);
});

test('TODO 373b: Fill searches the count combinations: at least one of each, the most parts; limits on all parts only drop the row', () => {
  const [row] = run({});
  // a second 80 mm square would cost more 30 mm squares than it adds, so one: no set is repeated
  assert.deepEqual([row.w, row.h, row.counts[0]], [20, 10, 1]);
  assert.ok(row.counts[1] > 8, 'the rest is the small part: ' + row.counts);
  assert.equal(row.total, row.counts[0] + row.counts[1]);
  assert.ok(Math.abs(row.scrapPct - (100 - (row.counts[0] * 6400 + row.counts[1] * 900) / 200)) < 1e-6);
  assert.deepEqual(run({ maxParts: row.total - 1 }), []);
  assert.deepEqual(run({ minParts: row.total + 1 }), []);
  assert.equal(run({ minParts: row.total, maxParts: row.total }).length, 1);
});

test('TODO 373c: fixed outlines (the title block) are kept clear of on a print size, in Fill and Sets', () => {
  const fixed = [[[100, 0], [200, 0], [200, 50], [100, 50]]], parts = [box('a', 50, 50), box('b', 30, 30)];
  for (const mode of ['fill', 'sets']) {
    const [row] = run({ parts, mode, fixed });
    assert.ok(row.total > 0, mode);
    const side = { a: 50, b: 30 };      // squares, turned by quarters: the box is the outline
    for (const p of row.placements) {
      const turned = p.rot * Math.PI / 180, s = side[p.partId];
      const xs = [0, s * Math.cos(turned), -s * Math.sin(turned), s * Math.cos(turned) - s * Math.sin(turned)].map((v) => p.x + v);
      const ys = [0, s * Math.sin(turned), s * Math.cos(turned), s * Math.sin(turned) + s * Math.cos(turned)].map((v) => p.y + v);
      assert.ok(!(Math.max(...xs) > 100.01 && Math.min(...ys) < 49.99), `${mode}: ${JSON.stringify(p)} is on the fixed box`);
    }
  }
});

test('TODO 373b: Fill ties on parts go to the least wastage, with three parts too', () => {
  // 200 × 100 mm: a (100 × 100) once, then two of b or c (50 × 100). Every part is there, no area is left
  const [row] = run({ parts: [box('a', 100, 100), box('b', 50, 100), box('c', 50, 100)] });
  assert.deepEqual([row.counts, row.scrapPct], [[1, 1, 1], 0]);
  // two sizes of strip: three parts hold one or two of the wide one; two wide ones waste less
  const [two] = run({ parts: [box('wide', 80, 100), box('thin', 40, 100)] });
  assert.deepEqual([two.counts, two.total], [[1, 3], 4]);
});

test('TODO 373b: Sets are whole sets only, at most Max sets; a size without one of each part is skipped in both modes', () => {
  assert.deepEqual(run({ mode: 'sets' })[0].counts, [2, 2]);
  assert.deepEqual(run({ mode: 'sets', maxSets: 1 })[0].counts, [1, 1]);
  const big = [box('a', 300, 300), box('b', 30, 30)];
  assert.deepEqual(run({ mode: 'sets', parts: big }), []);
  assert.deepEqual(run({ parts: big }), []);
});

test('TODO 394: Sets pack five parts with the third twice and stop at Max sets', () => {
  const parts = [20, 25, 30, 35, 40].map((w, i) => ({ ...box(String(i), w, 20), ...(i === 2 && { perSet: 2 }) }));
  const input = { parts, mode: 'sets', rotations: [0] };
  const [row] = run({ ...input, maxSets: 2 });
  assert.deepEqual([row.sets, row.total, row.counts], [2, 12, [2, 2, 4, 2, 2]]);
  const set = ['4', '3', '2', '2', '1', '0'];
  assert.deepEqual(row.placements.map((p) => p.partId), [...set, ...set]);
  const sheet = { w: 22, h: 2, area: { x: 0, y: 0, w: 220, h: 20 }, fixed: [] };
  const [one] = run({ ...input, sheet });
  assert.deepEqual([one.sets, one.total, one.counts], [1, 6, [1, 1, 2, 1, 1]], 'discard the start of the next set');
  assert.deepEqual(run({ ...input, parts: [{ ...parts[0], perSet: 1000 }, ...parts.slice(1)] }), []);
});

test('TODO 373b: the first plan is in the highest utilisation band; progress per size; stop keeps what was found', () => {
  const seen = [], input = { printL: undefined, printW: undefined, parts: [box('a', 40, 40), box('b', 30, 30)] };
  const rows = run(input, { progress: (done, total) => seen.push([done, total]) });
  assert.ok(rows.length > 1 && rows.length <= 10);
  assert.ok(rows.every((r) => r.counts.every((c) => c > 0)));
  assert.ok(rows[0].utilPct >= Math.max(...rows.map((r) => r.utilPct)) - 1);
  assert.deepEqual(seen.at(-1), [seen.length, seen.length]);
  let n = 0;
  assert.equal(run(input, { stop: () => n++ >= 1 }).length, 1);
});

test('TODO 373b: an angle step 90 Run over 30 sizes stops at 2 min', () => {
  // 100 × 90 cm, L and W from 18 cm: 5 × 5 sheet divisions, and 5 roll widths of a 90 cm roll
  const input = { jumboL: 100, jumboW: 90, rollW: 90, printL: { min: 18, max: 0 }, printW: { min: 18, max: 0 }, parts: [box('a', 80, 80), box('b', 60, 60)], mode: 'sets', maxSets: 1 };
  assert.ok(divisions(input).length >= 30, String(divisions(input).length));
  let t = 0, last;
  // each look at the clock is 3 s on, so a size costs several seconds and the 2 min run out first
  const rows = run(input, { now: () => (t += 3000), progress: (done, total) => { last = [done, total]; } });
  assert.ok(rows.length > 0 && last[0] < last[1], 'stopped with sizes left: ' + last);
  assert.ok(t >= CAP && t < CAP + 30000, 'at the cap: ' + t);
});

test('TODO 373b: an angle step gives the turns; every Run stops at its cap with what it found', () => {
  const bar = { jumboL: 11, jumboW: 11, printL: { min: 11, max: 0 }, printW: { min: 11, max: 0 }, parts: [box('bar', 120, 10)] };
  assert.ok(run({ ...bar, rotations: [0, 45, 90, 135, 180, 225, 270, 315] })[0].total >= 1);
  let t = 0;
  const sizes = { printL: undefined, printW: undefined, parts: [box('a', 40, 40), box('b', 30, 30)] }, seen = [];
  const opts = { now: () => (t += 100), budget: 1000, cap: 3000, progress: (done, total) => seen.push([done, total]) };
  assert.ok(run({ ...sizes, rotations: 'free' }, opts).length > 0);
  assert.ok(seen.at(-1)[0] < seen.at(-1)[1], 'sizes left out: ' + seen.at(-1));
  seen.length = 0;
  assert.ok(run(sizes, opts).length > 0);
  assert.ok(seen.at(-1)[0] < seen.at(-1)[1], 'an angle step is capped too: ' + seen.at(-1));
});

test('TODO 373b: Best fit turns a part to any angle (a bar that only goes on the diagonal); 90° steps skips it', () => {
  const bar = { jumboL: 11, jumboW: 11, printL: { min: 11, max: 0 }, printW: { min: 11, max: 0 }, parts: [box('bar', 120, 10)] };
  assert.deepEqual(run(bar), []);
  let t = 0;
  const [row] = run({ ...bar, rotations: 'free' }, { now: () => t++, budget: 3000 });
  assert.ok(row && row.total >= 1, 'no diagonal fit');
});

test('TODO 373c: This sheet is the only size, packed round what is on it; every row carries its placements', () => {
  // 200 × 100 mm, all usable; the left half is taken
  const sheet = { w: 20, h: 10, area: { x: 0, y: 0, w: 200, h: 100 }, fixed: [[[0, 0], [100, 0], [100, 100], [0, 100]]] };
  const parts = [box('a', 50, 50), box('b', 50, 25)];
  // print size ranges and a jumbo that would give other sizes are not looked at
  const rows = autoPlanMany({ sheet, parts, gap: 0, mode: 'sets', maxSets: 0, rotations: [0, 90, 180, 270], jumboL: 100, jumboW: 100, printL: { min: 90, max: 0 } });
  assert.deepEqual(rows.map((r) => [r.kind, r.w, r.h, r.counts, r.sets]), [['this', 20, 10, [2, 2], 2]]);
  assert.equal(rows[0].placements.length, 4);
  assert.ok(rows[0].placements.every((p) => ['a', 'b'].includes(p.partId) && p.x >= 100 && [0, 90, 180, 270].includes(p.rot)), JSON.stringify(rows[0].placements));
  const fill = autoPlanMany({ sheet, parts, gap: 0, mode: 'fill', rotations: [0] });
  assert.equal(fill.length, 1);
  assert.ok(fill[0].placements.every((p) => p.x >= 100) && fill[0].counts.every((c) => c > 0), JSON.stringify(fill[0]));
});

test('TODO 373b: a roll row is cut to the length the parts use, to 0.5 cm', () => {
  const [row] = autoPlanMany({ ...base, jumboL: 0, jumboW: 0, rollW: 20, printL: undefined, printW: undefined, mode: 'sets', maxSets: 1 }).filter((r) => r.w === 20);
  assert.deepEqual([row.w, row.h], [20, 8]);
});

test('TODO 396: a curved outline is thinned and packed parts keep the full 5 mm gap on This sheet', () => {
  const poly = Array.from({ length: 180 }, (_, i) => {
    const a = i * Math.PI / 90;
    return [20 + 20 * Math.cos(a), 20 + 20 * Math.sin(a)];
  });
  assert.ok(thinOutline(poly, 0.05).length < poly.length);
  const parts = [{ id: 'a', poly }, { id: 'b', poly }];
  const fixed = [[[0, 0], [10, 0], [10, 70], [0, 70]]];
  const sheet = { w: 11, h: 7, area: { x: 0, y: 0, w: 110, h: 70 }, fixed };
  const [row] = run({ sheet, parts, rotations: 'free', mode: 'sets', gap: 5, maxSets: 1 }, { now: () => 0, budget: 0 });
  assert.deepEqual([row.kind, row.counts], ['this', [1, 1]]);
  const [a, b] = row.placements.map((p) => polyAt(poly, p.rot, p.x, p.y));
  assert.ok(edgeDistance(a, b) >= 5);
  assert.ok([a, b].every((p) => clear(p, fixed[0], 5)));
});

test('TODO 406: No time limit starts from the 5 s Run: its first round is never worse than the 5 s Run best', () => {
  const parts = [box('a', 80, 30), box('b', 60, 20), box('c', 40, 40)];
  const input = { parts, mode: 'sets', maxSets: 1, rotations: 'free', rollW: 20, gap: 2, grip: 3, printL: { min: 0, max: 30 }, printW: { min: 0, max: 20 } };
  // a clock that moves a tick a read: No time limit reads it more often, so the 5 s Run gets the bigger tick (never more work than the first round)
  let t = 0;
  const [five] = autoPlanMany(input, { now: () => (t += 2), budget: 200 });
  t = 0;
  let first = null, stopNow = false;
  autoPlanMany({ ...input, noLimit: true }, { now: () => (t += 1), budget: 200, stop: () => stopNow, progress: (done, total, rows, info) => {
    if (info.round > 1) stopNow = true; else first = rows[0];
  } });
  assert.ok(five && first, 'both Runs have a best row');
  assert.ok(first.sets > five.sets || (first.sets === five.sets && first.scrapPct <= five.scrapPct + 1e-9), `5 s ${five.h} cm ${five.scrapPct}%, round 1 ${first.h} cm ${first.scrapPct}%`);
});

test('TODO 406: with several workers No time limit gives each a different start: the angles as drawn or least box, and the part order', () => {
  const bar = (id, deg) => ({ id, poly: polyAt([[0, 0], [90, 0], [90, 10], [0, 10]], deg, 0, 0) });
  const parts = [bar('a', 30), bar('b', 60), bar('c', 100), bar('d', 20)], degs = Array.from({ length: 180 }, (_, i) => i);
  const key = (w, ps = parts) => { const { start, order } = descentStarts(ps, degs, w); return JSON.stringify([start, order]); };
  assert.equal(new Set([0, 1, 2, 3].map((w) => key(w))).size, 4);
  // drawn angles already least-box (level bars): the two starts are equal, the workers still differ
  assert.equal(new Set([0, 1].map((w) => key(w, [bar('a', 0), bar('b', 0)]))).size, 2);
  const area = (p, d) => { const [x0, y0, x1, y1] = polyBox(polyAt(p.poly, d)); return (x1 - x0) * (y1 - y0); };
  assert.deepEqual(descentStarts(parts, degs, 0).start, [0, 0, 0, 0], 'worker 0 starts from the drawn angles');
  const { start } = descentStarts(parts, degs, 1);
  assert.ok(start.every((d, i) => area(parts[i], d) < 901 && area(parts[i], 0) > 1000), 'the other start lays each bar level (box 900): ' + start);
  // each worker really runs: worker 1 of 2 returns rows from its own start
  const input = { parts: parts.slice(0, 2), mode: 'sets', maxSets: 1, rotations: 'free', rollW: 20, gap: 2, grip: 3, printL: { min: 0, max: 30 }, printW: { min: 0, max: 20 }, noLimit: true };
  let t = 0, stopNow = false, rows = [];
  autoPlanMany({ ...input, worker: 1, workers: 2 }, { now: () => (t += 1), budget: 100, stop: () => stopNow, progress: (d, n, r, info) => { rows = r; if (info.round > 2) stopNow = true; } });
  assert.ok(rows.length);
});

test('TODO 406: parts of equal area (a part and its mirror image differ by rounding noise) are packed in the order given', () => {
  const rect = (h) => [[0, 0], [100, 0], [100, h], [0, h]];
  const [first, second] = [rect(10), rect(10 + 1e-12)];      // the second is larger by 1e-10 mm²
  assert.ok(polyArea(second) > polyArea(first));
  assert.equal(largerFirst(polyArea(first), polyArea(second)), 0);
  const placed = packSteps({ area: { x: 0, y: 0, w: 300, h: 300 }, gap: 0, rotations: [0], items: [{ id: 'rh', count: 1, poly: first }, { id: 'lh', count: 1, poly: second }] }).next().value.placements;
  assert.equal(placed[0].partId, 'rh');
  assert.ok(largerFirst(polyArea(rect(10)), polyArea(rect(20))) > 0, 'a smaller part still comes later');
});

// TODO 410d: a bar drawn 0.25° off level; level it (359.75) and the roll is a mm shorter. Only a fine job turns a part by a quarter degree.
const tilted = (id, l, tilt) => ({ id, poly: polyAt([[0, 0], [l, 0], [l, 10], [0, 10]], tilt, 0, 0) });
const fineRun = (more, rounds, onRound = () => {}) => {
  const input = { parts: [tilted('a', 180, 0.25), tilted('b', 120, 0)], mode: 'sets', maxSets: 1, rotations: 'free', rollW: 20, gap: 2, grip: 3, printL: { min: 0, max: 30 }, printW: { min: 0, max: 20 }, noLimit: true, ...more };
  let t = 0, stopNow = false;
  const rows = autoPlanMany(input, { now: () => (t += 1), budget: 100, stop: () => stopNow, progress: (done, total, list, info) => {
    if (info.round > rounds) stopNow = true; else onRound(list, info.round);
  } });
  return { input, rows };
};
const topOf = (row, parts) => Math.max(...row.placements.map((pl) => polyBox(polyAt(parts.find((p) => p.id === pl.partId).poly, pl.rot, pl.x, pl.y))[3]));

test('TODO 410d: round 1 turns parts by whole degrees; from round 2 a fine job levels the tilted bar to 359.75, and the row stays exactly clear', () => {
  const early = [], fractional = [];
  const { input, rows } = fineRun({}, 20, (list, round) => { if (round === 1) early.push(...list); fractional.push(...list.filter((r) => r.placements.some((pl) => pl.rot % 1))); });
  assert.ok(early.length && early.every((r) => r.placements.every((pl) => Number.isInteger(pl.rot))), 'a normal job rounds (R5)');
  const [row] = rows, rots = row.placements.map((pl) => pl.rot).sort((a, b) => a - b);
  assert.deepEqual(rots, [0, 359.75]);
  // the exact full-outline check, on every fine row shown: each pair a gap apart, each part inside the roll's usable area
  assert.ok(fractional.length);
  for (const r of fractional) {
    const polys = r.placements.map((pl) => polyAt(input.parts.find((p) => p.id === pl.partId).poly, pl.rot, pl.x, pl.y));
    assert.ok(edgeDistance(polys[0], polys[1]) >= input.gap - 1e-6, 'gap ' + edgeDistance(polys[0], polys[1]));
    for (const poly of polys) { const [x0, y0, x1, y1] = polyBox(poly); assert.ok(x0 >= input.grip - 1e-6 && y0 >= input.grip - 1e-6 && x1 <= r.w * 10 - input.grip + 1e-6 && y1 <= r.h * 10 - input.grip + 1e-6); }
  }
  // never worse than round 1's best (405 / 406: the best row only improves)
  const first = early.sort((a, b) => b.total - a.total || a.scrapPct - b.scrapPct)[0];
  assert.ok(row.total > first.total || (row.total === first.total && row.scrapPct <= first.scrapPct + 1e-9));
  assert.ok(topOf(row, input.parts) <= topOf(first, input.parts) + 1e-6);
});

test('TODO 410d: Angle step (its own angles) and the 5 s Run never get a quarter degree; no legal row, no fine job', () => {
  const step = fineRun({ rotations: [0, 90] }, 12).rows;
  assert.ok(step.length && step.every((r) => r.placements.every((pl) => Number.isInteger(pl.rot))));
  let t = 0;
  const five = autoPlanMany({ ...fineRun({}, 0).input, noLimit: false }, { now: () => (t += 2), budget: 200 });
  assert.ok(five.length && five.every((r) => r.placements.every((pl) => Number.isInteger(pl.rot))));
  const none = fineRun({ parts: [tilted('a', 900, 0), tilted('b', 900, 0)] }, 6).rows;
  assert.deepEqual(none, []);
});
