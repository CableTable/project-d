import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMaterials, addMaterial, updateMaterial, deleteMaterial, findSizes, cleanMaterial, MAX_NAME } from './web/materials.js';

const MAX = 10000;

test('read: bad entries and repeated names are dropped, good ones kept in order', () => {
  const stored = [
    { name: 'Vinyl', l: 100, w: 50, roll: 0 },
    { name: ' Banner ', l: 0, w: 0, roll: 137 },          // trimmed
    { name: 'vinyl', l: 10, w: 10, roll: 0 },              // repeated name (any case): first wins
    { name: '', l: 1, w: 1, roll: 0 },                     // no name
    { name: 'x'.repeat(MAX_NAME + 1), l: 1, w: 1, roll: 0 },
    { name: 'Half', l: 100, w: 0, roll: 0 },               // L without W
    { name: 'Big', l: MAX + 1, w: 1, roll: 0 },            // over the limit
    { name: 'Neg', l: -1, w: 1, roll: 0 },
    { name: 'Empty', l: 0, w: 0, roll: 0 },                // no size at all
    { name: 'Text', l: '100', w: 50, roll: 0 },            // a string size reads as 0, so L has no W
    { name: 7, l: 1, w: 1 }, null, 'x', 5, [],
  ];
  assert.deepEqual(readMaterials(stored, MAX), [{ name: 'Vinyl', l: 100, w: 50, roll: 0 }, { name: 'Banner', l: 0, w: 0, roll: 137 }]);
  for (const bad of [null, undefined, 'text', 4, {}]) assert.deepEqual(readMaterials(bad, MAX), []);
});

test('add: refuses a repeated name and bad sizes, keeps the old list', () => {
  const list = readMaterials([{ name: 'Vinyl', l: 100, w: 50, roll: 0 }], MAX);
  const ok = addMaterial(list, { name: ' Film ', l: 0, w: 0, roll: 60 }, MAX);
  assert.deepEqual(ok.list.map((m) => m.name), ['Vinyl', 'Film']);
  assert.equal(list.length, 1);
  assert.match(addMaterial(list, { name: 'VINYL', l: 1, w: 1, roll: 0 }, MAX).error, /already a material called VINYL/);
  assert.match(addMaterial(list, { name: '  ', l: 1, w: 1, roll: 0 }, MAX).error, /name is 1 to 40/);
  assert.match(addMaterial(list, { name: 'A', l: 1, w: 0, roll: 0 }, MAX).error, /cannot be saved/);
});

test('update and delete change only the named material', () => {
  const list = readMaterials([{ name: 'A', l: 1, w: 2, roll: 0 }, { name: 'B', l: 0, w: 0, roll: 5 }], MAX);
  const up = updateMaterial(list, 'A', { l: 3, w: 4, roll: 9 }, MAX);
  assert.deepEqual(up.list, [{ name: 'A', l: 3, w: 4, roll: 9 }, list[1]]);
  assert.ok(updateMaterial(list, 'Gone', { l: 3, w: 4, roll: 0 }, MAX).error);
  assert.ok(updateMaterial(list, 'A', { l: 3, w: 0, roll: 0 }, MAX).error);
  assert.deepEqual(deleteMaterial(list, 'A'), [list[1]]);
  assert.deepEqual(deleteMaterial(list, 'Gone'), list);
});

test('findSizes: all three sizes must match, the picked material first', () => {
  const list = readMaterials([{ name: 'A', l: 1, w: 2, roll: 0 }, { name: 'B', l: 1, w: 2, roll: 0 }, { name: 'C', l: 1, w: 2, roll: 7 }], MAX);
  assert.equal(findSizes(list, { l: 1, w: 2, roll: 0 })?.name, 'A');
  assert.equal(findSizes(list, { l: 1, w: 2, roll: 0 }, 'B')?.name, 'B');
  assert.equal(findSizes(list, { l: 1, w: 2, roll: 7 })?.name, 'C');
  assert.equal(findSizes(list, { l: 1, w: 3, roll: 0 }), undefined);
  assert.equal(cleanMaterial(null, MAX), null);
});
