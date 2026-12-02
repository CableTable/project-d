// web/numstep.js and the Auto plan dialog's step rule (TODO 371): the value one - / + press leads to, never past a limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStep, stepValue } from './web/numstep.js';
import { autoPlanRule, autoPlanInput, autoPlanDefaults } from './web/autoplandlg.js';

test('TODO 371: a press steps by 1 or the given step, and stops at the cap and the floor', () => {
  assert.equal(stepValue('3', 1), 4);
  assert.equal(stepValue('3', -1), 2);
  assert.equal(stepValue('5', 1, { step: 10, hi: 12 }), 12, 'Shift x10 stops at the cap');
  assert.equal(stepValue('12', 1, { hi: 12 }), null, 'at the cap: greyed');
  assert.equal(stepValue('0.5', -1), 0, 'not below the floor');
  assert.equal(stepValue('0', -1), null);
  assert.equal(stepValue('1', -1, { lo: 1 }), null);
  assert.equal(stepValue('8.1', 1), 9.1, 'no float tail');
  assert.equal(stepValue('0.2', 1, { hi: 0.7, step: 0.5 }), 0.7);
  assert.equal(stepValue('', 1), 1, 'an empty box counts as 0');
  assert.equal(stepValue('', -1), null);
  assert.equal(stepValue('abc', 1), null);
  assert.equal(stepValue('500', -1, { hi: 200 }), 200, 'a value over the cap comes back inside it');
  assert.equal(stepValue('-3', 1, { lo: 1 }), 1, 'a value under the floor comes up to it');
});

test('TODO 371: the Auto plan boxes: Min / Max by the row Step, Step boxes by 0.5, strips 2 to 4', () => {
  assert.deepEqual(autoPlanRule('gapX', 'min', '2.5'), { step: 2.5, lo: 0 });
  assert.deepEqual(autoPlanRule('upsAcross', 'max', '2'), { step: 2, lo: 1 });
  assert.deepEqual(autoPlanRule('gapX', 'max', ''), { step: 1, lo: 0 }, 'no usable Step: 1');
  assert.deepEqual(autoPlanRule('gapX', 'step', '1'), { step: 0.5, lo: 0.5 });
  for (const key of ['upsAcross', 'upsAlong']) {
    assert.deepEqual(autoPlanRule(key, 'step', '1'), { step: 1, lo: 1 }, 'the search takes whole Ups only');
    assert.equal(stepValue('1', -1, autoPlanRule(key, 'step', '1')), null);
  }
  assert.deepEqual(autoPlanRule('stripStep'), { step: 0.5, lo: 1 });
  assert.deepEqual(autoPlanRule('strips'), { lo: 2, hi: 4 });
  assert.deepEqual(autoPlanRule('printL', 'max'), { step: 0.5, lo: 0 });
  // what the lowest values - can reach are still accepted by the search
  const base = { partL: 100, partW: 60, partArea: 60, jumboL: 123, jumboW: 42, rollW: 0 }, typed = { ...autoPlanDefaults({ gapX: 0, gapY: 0, grip: 0 }), split: true, stripStep: '1' };
  typed.gapX = { min: '0', max: '0', step: '0.5' };
  assert.ok(autoPlanInput(base, typed).total > 0);
});

test('TODO 387: a step choice must be finite and positive, without a cap', () => {
  for (const [typed, step] of [['1', 1], ['0.5', 0.5], ['0.1', 0.1], [' 0.25 ', 0.25], ['1e300', 1e300]]) {
    assert.equal(parseStep(typed), step);
  }
  for (const bad of [null, '', ' ', '0', '-0.5', 'text', 'Infinity', '1e999']) assert.equal(parseStep(bad), undefined);
});
