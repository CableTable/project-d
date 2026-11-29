import assert from 'node:assert/strict';
import { panelWidth } from './web/docker.js';

assert.equal(panelWidth(180), 220);
assert.equal(panelWidth(700), 520);
assert.equal(panelWidth(345), 345);
assert.equal(panelWidth(289.99), 290);
assert.equal(panelWidth(290.4), 290);
assert.equal(panelWidth(290.6), 291);
for (const value of [undefined, null, '400', NaN, Infinity]) assert.equal(panelWidth(value), 290);

// TODO 364b1: a Layout tab (window width given) takes 30% by default and allows up to 50%
assert.equal(panelWidth(undefined, 1280), 384);
assert.equal(panelWidth(null, 1024), 307);
assert.equal(panelWidth(900, 1280), 640);
assert.equal(panelWidth(600, 1280), 600);
assert.equal(panelWidth(100, 1280), 220);
assert.equal(panelWidth(undefined, 400), 220);
assert.equal(panelWidth(500, 400), 220);
