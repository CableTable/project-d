import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlanMany } from './web/autoplanmany.js';
import { autoPlanDefaults, autoPlanInput, manyInput, manyCells, manySettings, thisSheetInput } from './web/autoplandlg.js';

const range = (min, max = min, step = 1) => ({ min: String(min), max: String(max), step: String(step) });
const fields = (over) => ({ ...autoPlanDefaults({ gapX: 5, gapY: 5, grip: 12.5 }), mode: 'sets', maxSets: '1', tolerance: '0', ...over });
const box = (id, w, h) => ({ id, poly: [[0, 0], [w, 0], [w, h], [0, h]] });
const jumbo = { jumboL: 20.5, jumboW: 10 };
const sizes = { printL: { min: '20.5', max: '' }, printW: { min: '10', max: '' } };
const parts = [box('a', 89.9, 70), box('b', 80, 70)];
const clearances = (row) => row && [row.gap, row.grip];
const search = (typed, { stock = jumbo, outlines = parts, ...options } = {}) => {
  const input = manyInput(stock, fields({ ...sizes, ...typed }));
  return autoPlanMany({ ...input, parts: outlines }, options);
};

test('TODO 404: equal wastage favours gripper first, then gap; both gripper steps are tried and named', () => {
  const cases = [
    { name: 'gripper beats a bigger gap', gapX: range(5, 10, 5), grip: range(12.5, 15, 2.5), jobs: 4, want: [5, 15] },
    { name: 'gap breaks a gripper tie', gapX: range(5, 10, 5), grip: range(12.5), jobs: 2, want: [10, 12.5] },
    { name: 'both gripper steps fit', gapX: range(5), grip: range(12.5, 15, 2.5), jobs: 2, want: [5, 15] },
  ];
  for (const { name, gapX, grip, jobs, want } of cases) {
    const tried = [];
    const [row] = search({ gapX, grip }, { now: () => 0, progress: (done, total, [best]) => tried.push([done, total, clearances(best)]) });
    assert.equal(tried.length, jobs, name);
    assert.deepEqual(clearances(row), want, name);
    assert.deepEqual(tried[0], [1, jobs, [5, 12.5]], name);
    assert.equal(manyCells('sets', row, ['A', 'B'])[0][2], `gap ${want[0]}, gripper ${want[1]} mm`, name);
    const set = manySettings({ gap: 5, grip: 12.5 }, row);
    assert.deepEqual([set.gapX, set.gapY, set.gripTop, set.gripRight, set.gripBottom, set.gripLeft], [want[0], want[0], ...Array(4).fill(want[1])], name);
  }
});

test('TODO 404: distinct max(X, Y) gaps and the 64-pair cutoff use real steps', () => {
  const stepped = (count) => Array.from({ length: count }, (_, i) => i);
  const cases = [
    { gapX: range(1, 10, 3), gapY: range(5, 10, 2), want: [5, 7, 9, 10] },
    { gapX: range(0, 63), gapY: range(0), want: stepped(64) },
    { gapX: range(0, 64), gapY: range(0), want: [0, 32, 64] },
    { gapX: range(1, 99, 2), gapY: range(80), want: [80, 81, 83, 85, 87, 89, 91, 93, 95, 97, 99] },
    { gapX: range(0, 100, 1e-100), gapY: range(0), want: [0, 50, 100] },
  ];
  const stock = { jumboL: 40, jumboW: 30 }, outlines = [box('a', 40, 40), box('b', 30, 30)];
  const small = { stock, outlines, now: () => 0 };
  for (const { gapX, gapY, want } of cases) {
    const tried = [];
    search({ printL: range(40, ''), printW: range(30, ''), gapX, gapY }, { ...small, progress: (_, total, [best]) => {
      assert.equal(total, want.length);
      tried.push(best?.gap);
    } });
    assert.deepEqual(tried, want);
  }
  const tried = [];
  search({ printL: range(40, ''), printW: range(30, ''), gapX: range(0, 8), gapY: range(0), grip: range(10, 18) },
    { ...small, progress: (_, total, [best]) => { assert.equal(total, 9); tried.push(clearances(best)); } });
  assert.deepEqual(tried, [[0, 10], [0, 14], [0, 18], [0, 18], [0, 18], [4, 18], [4, 18], [4, 18], [8, 18]]);
});

test('TODO 404: the tolerance lowers only the Min, in either Turns mode and in rounds', () => {
  const stock = { jumboL: 41, jumboW: 10 }, outlines = [box('a', 90.07, 70), box('b', 80, 70)];
  for (const { turns, noLimit } of [{ turns: 'all' }, { turns: 'free' }, { turns: 'all', noLimit: true }, { turns: 'free', noLimit: true }]) {
    let ticks = 0, stop = false;
    const tried = new Set();
    const rows = search({ gapY: range(5, 10, 5), grip: range(15, 16), tolerance: '0.1', turns, noLimit }, {
      stock, outlines, now: () => ticks++, budget: 400, stop: () => stop,
      progress: (done, total, _rows, info) => {
        assert.equal(total, 10, 'four legal pairs and one near pair on each of two sizes');
        if (info?.round > 1) stop = true;
        else tried.add(done);
      },
    });
    assert.deepEqual([...tried], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const [best, near] = rows;
    assert.deepEqual(clearances(best), [10, 15]);
    assert.deepEqual([near.w, ...clearances(near), near.near.grips], [20.5, 4.93, 14.9, Array(4).fill(14.9)]);
  }
});

test('TODO 404: This sheet uses its grippers and a gap range; blank Max means Min for many parts', () => {
  const grippers = [5, 8, 3, 7];
  const sheet = { w: 205, h: 100, area: { x: 7, y: 3, w: 190, h: 92 }, fixed: [], grippers };
  const typed = fields({ gapX: range(5, 9, 2), gapY: range(6, '', ''), grip: range(12.5, 15, 2.5) });
  const input = thisSheetInput(sheet, typed);
  const tried = [];
  const [row] = autoPlanMany({ ...input, parts }, { now: () => 0, progress: (_, total, [best]) => {
    assert.equal(total, 3);
    tried.push(clearances(best));
  } });
  assert.deepEqual(tried, [[6, 8], [7, 8], [9, 8]]);
  assert.deepEqual(input.sheet.grippers, grippers);
  assert.deepEqual(manySettings({}, row), { gapX: 9, gapY: 9 });
  assert.deepEqual(manyInput(jumbo, fields({ grip: range(12.5, '', '') })).grippers, { min: 12.5, max: 12.5, step: 1 });
  assert.throws(() => autoPlanInput({ ...jumbo, partL: 90, partW: 70 }, typed), /Gap Y: give min, max and step/);
});
