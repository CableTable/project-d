import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resizeAbout } from './web/edit.js';
import { newDoc, addEntities, lwpoly, circle, arc, ellipse, line, entity, insert, text, writeDxf } from './web/dxf-write.js';
import { flatten, readDxf } from './web/drawing.js';
test('non-uniform selection resizing preserves its bottom-left, other objects, source, and DXF round trip', () => {
  const raw = newDoc(4);
  addEntities(raw, [lwpoly([[5, 7], [25, 7], [25, 27], [5, 27]], {closed: true}), line([100, 100], [110, 110])]);
  const before = JSON.stringify(raw), selection = new Set([0]);
  const next = resizeAbout(raw, 26.5 / 20, 10 / 20, 5, 7, 0, selection);
  assert.deepEqual(flatten({...raw, ...next, entities: [next.entities[0]]}).boxes.model, [5, 7, 31.5, 17]);
  assert.deepEqual(flatten(readDxf(writeDxf({...raw, ...next, entities: [next.entities[0]]}))).boxes.model, [5, 7, 31.5, 17]);
  assert.equal(next.entities[1], raw.entities[1]);
  assert.equal(JSON.stringify(raw), before);
  const uniform = resizeAbout(raw, 2, 2, 5, 7, 0, selection);
  assert.deepEqual(flatten({...raw, ...uniform, entities: [uniform.entities[0]]}).boxes.model, [5, 7, 45, 47]);
});

test('SPLINE control / fit points and tangent vectors resize independently about the anchor', () => {
  const raw = newDoc(4);
  raw.entities = [entity('SPLINE', [[70, 0], [71, 2], [72, 6], [73, 3],
    ...[0, 0, 0, 1, 1, 1].map((v) => [40, v]),
    [10, 5], [20, 7], [10, 15], [20, 27], [10, 25], [20, 7],
    [11, 5], [21, 7], [11, 25], [21, 7], [12, 2], [22, 4], [13, 6], [23, -8]])];
  const before = structuredClone(raw);
  const next = resizeAbout(raw, 2, .5, 5, 7);
  const values = (code) => next.entities[0].r.v.filter((_, i) => next.entities[0].r.c[i] === code).map(Number);
  assert.deepEqual(values(10), [5, 25, 45]); assert.deepEqual(values(20), [7, 17, 7]);
  assert.deepEqual(values(11), [5, 45]); assert.deepEqual(values(21), [7, 7]);
  for (const [code, expected] of [[12, 4], [22, 2], [13, 12], [23, -4]]) assert.deepEqual(values(code), [expected]);
  assert.deepEqual(flatten(readDxf(writeDxf({ ...raw, ...next }))).boxes.model, [5, 7, 45, 12]);
  assert.deepEqual(raw, before);
});

test('flipped OCS LWPOLYLINE and POLYLINE resize in drawing coordinates and round trip', () => {
  const poly = entity('POLYLINE', [[66, 1], [70, 1], [210, 0], [220, 0], [230, -1]]);
  poly.kids = [[-5, 7], [-25, 7], [-25, 27], [-5, 27]].map(([x, y]) => entity('VERTEX', [[10, x], [20, y]]).r);
  const lw = lwpoly([[-5, 7], [-25, 7], [-25, 27], [-5, 27]], { closed: true });
  lw.r.c.push(210, 220, 230); lw.r.v.push('0', '0', '-1');
  for (const e of [lw, poly]) {
    const doc = newDoc(4); doc.entities = [e];
    const raw = readDxf(writeDxf(doc)), before = structuredClone(raw);
    assert.equal(raw.entities[0].flip, true);
    const next = resizeAbout(raw, 2, .5, 5, 7);
    assert.deepEqual(flatten({ ...raw, ...next }).boxes.model, [5, 7, 45, 17]);
    assert.deepEqual(flatten(readDxf(writeDxf({ ...raw, ...next }))).boxes.model, [5, 7, 45, 17]);
    assert.deepEqual(structuredClone(raw), before);
  }
});

test('INSERT refuses independent axes atomically; locked proportions resize its placement and block', () => {
  const raw = newDoc(4);
  raw.blocks.Part = { name: 'Part', base: [0, 0, 0], entities: [lwpoly([[0, 0], [20, 0], [20, 20], [0, 20]], { closed: true })] };
  raw.entities = [insert('Part', 5, 7, { rot: 30 })];
  const before = structuredClone(raw);
  assert.throws(() => resizeAbout(raw, 2, .5, 5, 7), { message: 'Cannot stretch: 1 INSERT in the selection' });
  assert.deepEqual(raw, before);
  const next = resizeAbout(raw, 2, 2, 5, 7);
  const at = flatten({ ...raw, ...next }).boxes.model;
  assertNear(at, [5 - 40 * Math.sin(Math.PI / 6), 7, 5 + 40 * Math.cos(Math.PI / 6), 7 + 40 * (Math.cos(Math.PI / 6) + Math.sin(Math.PI / 6))]);
  assert.deepEqual(raw, before);
});
const fields = (r, ...codes) => codes.map((c) => Number(r.v[r.c.indexOf(c)]));
const assertNear = (actual, expected) => assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) <= 1e-9), `${actual} vs ${expected}`);
const ellipseAt = (r, t) => {
  const [x, y, mx, my, ratio] = fields(r, 10, 20, 11, 21, 40);
  return [x + mx * Math.cos(t) - my * ratio * Math.sin(t), y + my * Math.cos(t) + mx * ratio * Math.sin(t)];
};

test('a circle stretches to a full DXF ELLIPSE along the longer axis', () => {
  const raw = newDoc(4);
  raw.entities = [circle(5, 7, 4, { aci: 1 })];
  for (const [sx, sy, axes, bounds] of [[2, .5, [8, 0], [1, 4, 17, 8]], [.5, 2, [0, 8], [1, 1, 5, 17]]]) {
    const next = resizeAbout(raw, sx, sy, 1, 5);
    const saved = readDxf(writeDxf({ ...raw, ...next })), [e] = saved.entities;
    assert.equal(e.type, 'ELLIPSE');
    assert.equal(e.aci, 1);
    assertNear(fields(e.r, 11, 21, 40), [...axes, .25]);
    assertNear(flatten(saved).boxes.model, bounds);
  }
});

test('an ARC and a flipped OCS ARC keep their stretched ends and sweep', () => {
  const start = 325, end = 160, sweep = 195;
  for (const flipped of [false, true]) {
    const doc = newDoc(4), source = arc(flipped ? -8 : 8, 5, 4, start, end);
    if (flipped) { source.r.c.push(210, 220, 230); source.r.v.push('0', '0', '-1'); }
    doc.entities = [source];
    const raw = readDxf(writeDxf(doc)), [sx, sy, ax, ay] = [.75, 2, 3, 2];
    assert.equal(raw.entities[0].flip, flipped);
    const next = resizeAbout(raw, sx, sy, ax, ay), [e] = next.entities;
    assert.equal(e.type, 'ELLIPSE');
    assert.equal(e.flip, false);
    assert.ok([210, 220, 230].every((c) => !e.r.c.includes(c)));
    const [a0, a1] = fields(e.r, 41, 42), span = (a1 - a0 + 2 * Math.PI) % (2 * Math.PI);
    for (const f of [0, .5, 1]) {
      const t = (start + (flipped ? 1 - f : f) * sweep) * Math.PI / 180;
      const x = 8 + (flipped ? -1 : 1) * 4 * Math.cos(t), y = 5 + 4 * Math.sin(t);
      assertNear(ellipseAt(e.r, a0 + f * span), [ax + (x - ax) * sx, ay + (y - ay) * sy]);
    }
  }
});

test('an axis-aligned elliptical arc stays exact when its major axis switches', () => {
  const raw = newDoc(4), start = .2, end = 3.7;
  raw.entities = [ellipse(4, 5, 0, -4, .5, start, end)];
  const [e] = resizeAbout(raw, 3, 1, 1, 2).entities;
  assert.equal(e.type, 'ELLIPSE');
  assertNear(fields(e.r, 11, 21, 40), [6, 0, 2 / 3]);
  const [a0, a1] = fields(e.r, 41, 42);
  for (const [t, u] of [[start, a0], [end, a1]]) {
    const [x, y] = ellipseAt(raw.entities[0].r, t);
    assertNear(ellipseAt(e.r, u), [1 + 3 * (x - 1), y]);
  }
});

test('cardinal INSERT scales its local axes and attributes without changing the block', () => {
  const raw = newDoc(4);
  raw.blocks.Part = { name: 'Part', base: [0, 0, 0], entities: [line(0, 0, 4, 2)] };
  const unturned = insert('Part', 6, 9), turned = insert('Part', 6, 9, { rot: 90, sx: -2, sy: 3, cols: 2, dx: 5 });
  turned.kids = [entity('ATTRIB', [[10, 7], [20, 8], [40, 2], [41, 1.5], [50, 270], [1, 'Value'], [2, 'TAG']]).r];
  raw.entities = [unturned, turned];
  const next = resizeAbout(raw, 2, .5, 2, 1), [a, b] = next.entities;
  assert.equal(next.blocks, raw.blocks);
  assert.deepEqual(fields(a.r, 10, 20, 41, 42), [10, 5, 2, .5]);
  assert.deepEqual(fields(b.r, 10, 20, 41, 42, 44, 50), [10, 5, -1, 6, 2.5, 90]);
  assert.deepEqual(fields(b.kids[0], 10, 20, 40, 41, 50), [12, 4.5, 4, .375, 270]);
});

test('cardinal TEXT scales both alignment points, height and width factor', () => {
  const raw = newDoc(4), flat = text(6, 9, 4, 'Note'), up = text(6, 9, 4, 'Turned', { rot: 90 });
  flat.r.c.push(11, 21, 72); flat.r.v.push('7', '10', '1');
  up.r.c.push(41); up.r.v.push('2');
  raw.entities = [flat, up];
  const [a, b] = resizeAbout(raw, 2, .5, 2, 1).entities;
  assert.deepEqual(fields(a.r, 10, 20, 11, 21, 40, 41), [10, 5, 12, 5.5, 2, 4]);
  assert.deepEqual(fields(b.r, 10, 20, 40, 41, 50), [10, 5, 8, .5, 90]);
});

test('the first refused type is counted in the selected space and the whole stretch is refused', () => {
  const raw = newDoc(4), hatch = entity('HATCH', []);
  raw.entities = [line(0, 0, 10, 10), hatch, entity('MTEXT', []), hatch, hatch, { ...hatch, ps: true }];
  const before = structuredClone(raw);
  assert.throws(() => resizeAbout(raw, 2, 1, 0, 0, 0, new Set([0, 1, 2, 3, 5])), { message: 'Cannot stretch: 2 HATCH in the selection' });
  assert.deepEqual(raw, before);
});

test('curved or wide polylines, rotated or flipped ellipses, and circular thickness refuse', () => {
  const thick = arc(5, 5, 2, 0, 90), flipped = ellipse(5, 5, 2, 0, .5);
  thick.r.c.push(39); thick.r.v.push('2');
  flipped.r.c.push(230); flipped.r.v.push('-1');
  for (const curve of [lwpoly([[0, 0, 1], [10, 0]]), lwpoly([[0, 0], [10, 0]], { width: 2 }), ellipse(5, 5, 2, 1, .5), flipped, thick]) {
    const raw = newDoc(4); addEntities(raw, [line(0, 0, 10, 10), curve]);
    const before = JSON.stringify(raw);
    assert.throws(() => resizeAbout(raw, 2, 1, 0, 0), { message: `Cannot stretch: 1 ${curve.type} in the selection` });
    assert.equal(JSON.stringify(raw), before);
    assert.doesNotThrow(() => resizeAbout(raw, 2, 2, 0, 0));
  }
});

test('dimension and leader inserts, non-cardinal text and rotated attributes refuse', () => {
  const raw = newDoc(4), withAttr = insert('Part', 5, 7);
  withAttr.kids = [entity('ATTRIB', [[50, 30]]).r];
  for (const e of [insert('PD_DIM_1', 5, 7), insert('PD_LDR_1', 5, 7), withAttr, text(5, 7, 2, 'Note', { rot: 30 })]) {
    raw.entities = [e];
    assert.throws(() => resizeAbout(raw, 2, 1, 0, 0), { message: `Cannot stretch: 1 ${e.type} in the selection` });
  }
});
