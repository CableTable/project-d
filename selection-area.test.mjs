import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionGesture } from './web/selection-area.js';
import { flatten } from './web/drawing.js';
import { addEntities, circle, line, newDoc } from './web/dxf-write.js';
import { inLasso, makeIndex } from './web/edit.js';

const pointer = (clientX, clientY, keys = {}) => ({ clientX, clientY, ...keys });

test('391a: a press within 4 px opens a rectangle and its second release fixes direction and modifiers', () => {
  const selection = selectionGesture();
  selection.down(pointer(10, 10, { metaKey: true }));
  assert.equal(selection.up(pointer(14, 10)), null);
  assert.equal(selection.open, true);
  assert.equal(selection.move(pointer(20, 12)).crossing, false);
  selection.down(pointer(20, 12));
  assert.deepEqual(selection.up(pointer(2, 26)), { start: [10, 10], end: [2, 26], polygon: null, crossing: true, add: true });
  assert.equal(selection.open, false);
});

test('391a: a lasso remains a lasso when it loops back and can be cancelled while pressed', () => {
  const selection = selectionGesture();
  selection.down(pointer(10, 10));
  assert.equal(selection.move(pointer(15, 10)).crossing, false);
  assert.equal(selection.move(pointer(9, 16)).crossing, true);
  assert.deepEqual(selection.up(pointer(10, 12)).polygon, [[10, 10], [15, 10], [9, 16], [10, 12]]);
  selection.down(pointer(10, 10));
  assert.equal(selection.cancel(), true);
  assert.equal(selection.up(pointer(20, 30)), null);
});

test('391a: lasso uses real geometry at concave edges, tangent contact and enclosed empty space', () => {
  const raw = newDoc(4);
  addEntities(raw, line(1, 7, 2, 7), line(1, 6, 9, 6), line(-1, 1, 11, 1),
    circle(5, 8, 2), circle(5, 5, 20), line(4, 6, 6, 6), circle(2, 2, 0.5));
  const ed = makeIndex(raw, flatten(raw));
  const lasso = [[0, 0], [10, 0], [10, 10], [7, 10], [7, 4], [3, 4], [3, 10], [0, 10]];
  assert.deepEqual(inLasso(ed, lasso, false), [0, 6]);
  assert.deepEqual(inLasso(ed, lasso, true), [0, 1, 2, 3, 6]);
  assert.deepEqual(inLasso(ed, [[0, 0], [5, 5], [8, 8]], true), []);
});
