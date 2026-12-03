import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawOrder } from './web/draw-order.js';

test('TODO 392a: both ends of the draw order keep the selection and other objects stable', () => {
  const picked = new Set([3, 0, 2]);
  assert.deepEqual(drawOrder(5, picked, true), [1, 4, 0, 2, 3]);
  assert.deepEqual(drawOrder(5, picked, false), [0, 2, 3, 1, 4]);
});

test('TODO 392a: an unchanged draw order needs no Undo step', () => {
  assert.equal(drawOrder(4, new Set([2, 3]), true), null);
  assert.equal(drawOrder(4, new Set([0, 1]), false), null);
  assert.equal(drawOrder(1, new Set([0]), true), null);
});
