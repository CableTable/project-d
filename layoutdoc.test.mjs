// layoutdoc.js — the layout model, its parts, and the settings kept inside the .dxf.   node layoutdoc.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readDxf, decodeDxf, flatten, unionBox, mapply } from './web/drawing.js';
import { writeDxf, newDoc, addEntities, addLayer, rect, line, circle, insert, addBlock, arc, text, entity } from './web/dxf-write.js';
import { placedMat, placedBox, placement1, buildLayoutDoc } from './web/apply.js';
import * as LD from './web/layoutdoc.js';
import * as P from './web/place.js';
import { markGeometry } from './web/layout.js';
import * as GR from './web/grips.js';
import * as TX from './web/text.js';
import { planPdf, readTitleBlock, withTitleBlock } from './web/pdf-export.js';
import { isDimPart } from './web/layoutdim.js';
import { layerDeleteProblem } from './web/edit.js';

const near = (a, b, t = 1e-6) => assert.ok(Math.abs(a - b) <= t, a + ' != ' + b);
let n = 0;
function test(name, fn) { fn(); n++; console.log('ok', name); }
const load = (f) => readDxf(decodeDxf(readFileSync('fixtures/' + f)));
const R = (x) => Math.round(x * 1e6) / 1e6;

test('TODO 392a: loose objects and placed parts keep their place in the draw order on reopen', () => {
  const lay = LD.newLayout('Order'), plate = LD.makePart('plate', 'Plate', addEntities(newDoc(4), rect(0, 0, 40, 30)));
  const a = LD.objectPart('a', 'A', line(2, 2, 25, 2), {}, {}, {});
  const b = LD.objectPart('b', 'B', line(4, 4, 25, 4), {}, {}, {});
  lay.parts = { plate, a, b };
  lay.placed = [{ ...LD.objectPlacement(a), g: 'group' }, placement1('plate', 0, 0), { ...LD.objectPlacement(b), g: 'group', lock: true }];
  const raw = readDxf(writeDxf(LD.layoutRaw(lay)));
  assert.deepEqual(raw.entities.slice(1).map((e) => e.type), ['LINE', 'INSERT', 'LINE']);
  const reopened = LD.layoutFromRaw(raw);
  assert.deepEqual(reopened.placed.map((p) => [!!reopened.parts[p.partId].obj, p.y, p.g, p.lock]), [[true, 2, 'group', undefined], [false, 0, undefined, undefined], [true, 4, 'group', true]]);
});

test('TODO 284: a new layout has no gripper', () => {
  const lay = LD.newLayout('No gripper');
  assert.deepEqual(['gripTop', 'gripRight', 'gripBottom', 'gripLeft'].map((key) => lay.s[key]), [0, 0, 0, 0]);
  lay.s.gripBottom = 30;
  const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));
  assert.equal(back.s.gripBottom, 30, 'a saved bottom gripper is kept');
});

test('TODO 155i2b: layout ATTMODE refresh keeps placement, source and undo snapshot; header survives reopen', () => {
  const raw = newDoc(4), ins = insert('Attributes', 0, 0);
  addBlock(raw, 'Attributes', [line(0, 0, 100, 0)]);
  ins.kids = [0, 1].map((hidden) => entity('ATTRIB', [[10, 10], [20, 10 + hidden * 20], [40, 3], [1, hidden ? 'Hidden' : 'Shown'], [70, hidden]]).r);
  raw.entities = [ins];
  const lay = LD.newLayout('Attributes'), part = LD.makePart('p', 'Attributes', raw, 1);
  lay.parts.p = part; lay.placed = [placement1('p', 100, 100)];
  const placement = structuredClone(lay.placed), source = structuredClone(raw);
  for (const mode of [2, 0, 1]) {
    lay.s.attmode = mode; LD.refreshAttributes(lay);
    assert.equal(lay.parts.p.fl.items.filter((it) => it.k === 't').length, mode === 2 ? 2 : mode);
    assert.deepEqual(lay.parts.p.box, part.box);
    assert.deepEqual(lay.placed, placement);
    const saved = readDxf(writeDxf(LD.layoutRaw(lay)));
    assert.equal(saved.header.$ATTMODE, String(mode));
    const reopened = LD.layoutFromRaw(saved);
    assert.equal(reopened.s.attmode, mode);
    assert.equal(reopened.parts.p.fl.items.filter((it) => it.k === 't').length, mode === 2 ? 2 : mode);
  }
  assert.deepEqual(raw, source);
  assert.equal(part.fl.items.filter((it) => it.k === 't').length, 1);
});

test('TODO 155i2b: an invisible attribute outside the block never widens the part box, in any ATTDISP mode', () => {
  const ins = insert('Box', 0, 0), raw = newDoc(4);
  addBlock(raw, 'Box', [rect(0, 0, 100, 50)]);
  ins.kids = [entity('ATTRIB', [[10, -40], [20, -30], [40, 3], [1, 'Hidden'], [70, 1]]).r];
  raw.entities = [ins];
  for (const mode of ['0', '1', '2']) {
    raw.header.$ATTMODE = mode;
    assert.deepEqual(LD.makePart('p', 'Box', raw, 1).box.map(Math.round), [0, 0, 100, 50]);
  }
});

test('TODO 155i2b: an object part (a pasted block) has the same box in ATTDISP Normal, ON and OFF', () => {
  const ins = insert('Box', 0, 0), raw = newDoc(4);
  addBlock(raw, 'Box', [rect(0, 0, 100, 50)]);
  ins.kids = [entity('ATTRIB', [[10, -40], [20, -30], [40, 3], [1, 'Hidden'], [70, 1]]).r];
  for (const mode of ['0', '1', '2']) {
    const o = LD.objectPart('o', 'Box', ins, LD.layersOf(LD.newLayout('L')), { $ATTMODE: mode }, raw.blocks);
    assert.deepEqual(o.box.map(Math.round), [0, 0, 100, 50]);
  }
});

test('swatch strip recolours a private part including nested blocks, keeps geometry, source and saved colour', () => {
  const raw = newDoc(4);
  addBlock(raw, 'inner', [line(0, 0, 10, 10, { aci: 5 })]);
  addEntities(raw, insert('inner', 0, 0), line(0, 10, 10, 0));
  const part = LD.makePart('source', 'Bracket', raw, 1), before = structuredClone(raw);
  const coloured = LD.withPartColour(part, 'tc:16746496', 'private');
  assert.deepEqual(raw, before);
  assert.equal(coloured.id, 'private');
  assert.deepEqual(coloured.box, part.box);
  assert.ok(coloured.raw.entities.every((e) => e.tc === 16746496));
  assert.equal(coloured.raw.blocks.inner.entities[0].tc, 16746496);
  assert.equal(LD.withPartColour(coloured, 'tc:16746496', 'again'), null);
  const lay = LD.newLayout('Colours');
  lay.parts = { source: part, private: coloured };
  lay.placed = [placement1('source', 0, 0), placement1('private', 20, 0)];
  const reopened = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))), 'Colours');
  const saved = reopened.parts[reopened.placed[1].partId];
  assert.ok(saved.raw.entities.every((e) => e.tc === 16746496));
  assert.equal(Object.values(saved.raw.blocks)[0].entities[0].tc, 16746496);
});

/** A rectangle drawing w x h on layer OUT with one far-away dimension-layer line, as a document. */
function plate(w, h, o = {}) {
  const d = newDoc(4);
  addEntities(d, rect(0, 0, w, h, { layer: 'OUT' }), circle(w / 2, h / 2, Math.min(w, h) / 4, { layer: 'OUT' }));
  if (o.dim) addEntities(d, line(-500, -500, 900, -500, { layer: 'Dimensions' }));
  return d;
}

test('parts for placement exclude linked contours and keep unplaced parts', () => {
  const lay = LD.newLayout('contoured');
  lay.parts = Object.fromEntries(['a', 'b', 'ca'].map((id) => [id, { id }]));
  lay.placed = [{ partId: 'a', cid: 'source' }, { partId: 'ca', ct: 'source' }];
  assert.deepEqual(LD.partsForPlacement(lay).map((p) => p.id), ['a', 'b']);
  assert.equal(Object.keys(lay.parts).length, 3, 'filtering leaves the contour in the layout');
});

test('extractRaw: a selection, without the kept dimensions, sized without them', () => {
  const raw = plate(100, 60, { dim: true });
  assert.equal(raw.entities.length, 3);
  const all = LD.extractRaw(raw, null);
  assert.equal(all.entities.length, 2);
  const p = LD.makePart('a', 'plate', all);
  near(p.w, 100); near(p.h, 60);
  const one = LD.extractRaw(raw, new Set([0, 2]));              // the dimension (2) is in the selection and still left out
  assert.equal(one.entities.length, 1);
  assert.equal(LD.extractRaw(raw, new Set([2])), null);          // only a dimension: nothing to extract
  assert.equal(raw.entities.length, 3, 'the drawing is untouched');
});

test('extractRaw leaves the source PDF title block out of the part', () => {
  const title = { enabled: true, file: 'OTHER JOB' };
  const raw = withTitleBlock(plate(100, 60), title);
  addBlock(raw, 'OUTLINE', [line(0, 0, 3, 3)]);
  addEntities(raw, insert('OUTLINE', 10, 20));
  for (const sel of [null, new Set([2])]) {
    const extracted = LD.extractRaw(raw, sel);
    assert.deepEqual(Object.keys(extracted.blocks), ['OUTLINE']);
    assert.equal(readTitleBlock(readDxf(writeDxf(extracted))), undefined);
  }
  assert.deepEqual(readTitleBlock(raw), title, 'the source keeps its title block');
});

test('names: "<file> 1", "<file> 2" — the first free', () => {
  assert.equal(LD.nextName('cluster', []), 'cluster 1');
  assert.equal(LD.nextName('cluster', ['cluster 1', 'Cluster 2', 'other 3']), 'cluster 3');
  assert.equal(LD.nextName('a', ['A 1']), 'a 2');
});

test('a part is a DXF text and comes back with the same size, units and layers', () => {
  const raw = load('inch.dxf');
  const p = LD.makePart('i', 'inch', LD.extractRaw(raw, null));
  assert.equal(p.factor, 25.4);
  const text = LD.partToDxf(p);
  assert.ok(/^[\x00-\x7f]*$/.test(text));
  const back = LD.partFromDxf('j', 'inch', text);
  near(back.w, p.w, 1e-4); near(back.h, p.h, 1e-4); assert.equal(back.factor, 25.4);
  assert.equal(LD.partFromDxf('x', 'x', 'garbage'), null);
  assert.equal(LD.partFromDxf('x', 'x', writeDxf(newDoc())), null, 'no extents: not a part');
});

test('placed parts: matrix, box and INSERT agree for every turn and mirror', () => {
  const part = LD.makePart('a', 'plate', plate(100, 60), 1);
  const sheetH = 700;
  for (const rot of [0, 90, 180, 270, 30]) for (const mx of [false, true]) for (const my of [false, true]) {
    const pl = placement1('a', 200, 150, rot, mx, my);
    const bx = placedBox(part, pl);
    // the matrix maps the part's own box corners to the same box (y down)
    const M = placedMat(part, pl, sheetH), pts = [[0, 0], [100, 0], [100, 60], [0, 60]].map(([u, v]) => mapply(M, u, v));
    near(Math.min(...pts.map((p) => p[0])), bx[0], 1e-6); near(Math.max(...pts.map((p) => p[0])), bx[2], 1e-6);
    near(sheetH - Math.max(...pts.map((p) => p[1])), bx[1], 1e-6); near(sheetH - Math.min(...pts.map((p) => p[1])), bx[3], 1e-6);
    // and the INSERT in the file draws the same box
    const { doc } = buildLayoutDoc({ parts: { a: part }, placed: [pl], sheetW: 1000, sheetH });
    const fl = flatten(doc), items = fl.items.filter((it) => fl.layers[it.L[0]].name === 'Parts' || fl.layers[it.L[0]].name === 'OUT');
    const b = items.reduce((a, it) => unionBox(a, it.b), null);
    near(b[0], bx[0], 1e-4); near(b[1], bx[1], 1e-4); near(b[2], bx[2], 1e-4); near(b[3], bx[3], 1e-4);
  }
});

test('mirror is a negative scale on the INSERT, turn is its rotation, a mm part from inches is scaled 25.4', () => {
  const inch = LD.makePart('i', 'inch', LD.extractRaw(load('inch.dxf'), null));
  const { doc } = buildLayoutDoc({ parts: { i: inch }, placed: [placement1('i', 10, 20, 90, true, false), placement1('i', 0, 0, 0, false, true)], sheetW: 500, sheetH: 400 });
  const ins = doc.entities.filter((e) => e.type === 'INSERT'), v = (e, c) => +e.r.v[e.r.c.indexOf(c)];
  near(v(ins[0], 41), -25.4); near(v(ins[0], 42), 25.4); near(v(ins[0], 50), 90);
  near(v(ins[1], 41), 25.4); near(v(ins[1], 42), -25.4);
});

/** A layout of two different parts: a grid of the plate (typed 2 rows x 3 columns) and one turned, mirrored panel. */
function sample() {
  const lay = LD.newLayout('Test layout');
  lay.parts.a = LD.makePart('a', 'Plate Ünï', plate(100, 60), 1, 'plate.dxf');
  lay.parts.b = LD.makePart('b', 'panel', LD.extractRaw(load('sample.dxf'), null));
  Object.assign(lay.s, { sheetW: 900, sheetH: 600, gripBottom: 25, gripTop: 30, gripLeft: 30, crop: true, reg: false, gapX: 7, gapY: 3, rotate: '0', align: 'topleft',
    fit: false, rows: 2, cols: 3, extraRows: [{ after: 1, mm: 10 }], extraCols: [{ after: 2, mm: 4 }], gridPart: 'a' });
  lay.placed.push(placement1('b', 600, 300, 90, true, false));
  return lay;
}

test('layoutRaw: sheet, marks, a block per part, one INSERT per placed part (grid and loose), hidden settings block', () => {
  const lay = sample(), raw = LD.layoutRaw(lay);
  const ins = raw.entities.filter((e) => e.type === 'INSERT');
  assert.equal(ins.length, 6 + 1);
  assert.ok(ins.every((e) => e.layer === 'Parts'));
  assert.ok(raw.blocks['panel'] && raw.blocks[LD.LAYOUT_BLOCK]);
  assert.equal(raw.entities.filter((e) => e.layer === 'Sheet').length, 1);
  assert.ok(raw.entities.some((e) => e.layer === 'Marks'));
  assert.ok(!raw.entities.some((e) => e.type === 'INSERT' && String(e.r.v[e.r.c.indexOf(2)]).trim() === LD.LAYOUT_BLOCK), 'nothing inserts the settings block');
  // other CAD apps see the sheet and parts only: the settings block draws nothing
  const fl = flatten(raw), [x0, y0, x1, y1] = fl.boxes.model;
  assert.ok(x0 >= -1e-6 && y0 >= -1e-6 && x1 <= 900 + 1e-6 && y1 <= 600 + 1e-6, [x0, y0, x1, y1].join());
});

test('round trip: write, read, and the layout is back — settings, parts and every placed part', () => {
  const lay = sample(), text = writeDxf(LD.layoutRaw(lay), { escapeUnicode: true });
  assert.ok(/^[\x00-\x7f]*$/.test(text), 'ASCII only');
  const back = LD.layoutFromRaw(readDxf(text), 'Test layout.dxf');
  assert.equal(back.name, 'Test layout.dxf');
  assert.deepEqual(back.s, lay.s);
  assert.deepEqual(back.placed, lay.placed);
  assert.deepEqual(Object.keys(back.parts).sort(), ['a', 'b']);
  assert.equal(back.parts.a.name, 'Plate Ünï'); assert.equal(back.parts.a.src, 'plate.dxf', 'the file the part came from');
  for (const id of ['a', 'b']) { near(back.parts[id].w, lay.parts[id].w, 1e-4); near(back.parts[id].h, lay.parts[id].h, 1e-4); }
  // the placed parts are the same: the grid regenerates, and the file written again is the same file
  const a = LD.placedAll(lay), b = LD.placedAll(back);
  assert.equal(a.length, b.length);
  a.forEach((p, i) => { near(p.x, b[i].x); near(p.y, b[i].y); near(p.rot, b[i].rot); assert.equal(p.src, b[i].src); });
  const again = writeDxf(LD.layoutRaw(back), { escapeUnicode: true });
  assert.deepEqual({ ...LD.readMeta(readDxf(again)), name: 0 }, { ...LD.readMeta(readDxf(text)), name: 0 }, 'written again: the same settings');
  assert.equal(readDxf(again).entities.filter((e) => e.type === 'INSERT').length, 7);
});

test('TODO 156b1: a scaled placement is the INSERT scale, and the scale comes back from the file', () => {
  const lay = sample();
  lay.placed.push({ ...placement1('a', 300, 200, 30, false, true), sc: 2.5 });
  const raw = LD.layoutRaw(lay), ins = raw.entities.filter((e) => e.type === 'INSERT');
  const text = writeDxf(raw, { escapeUnicode: true }), back = LD.layoutFromRaw(readDxf(text), 'Scaled');
  const sc = back.placed.at(-1);
  near(sc.sc, 2.5); assert.equal(sc.mirrorY, true); near(sc.rot, 30);
  assert.equal(back.placed[0].sc, undefined, 'an unscaled part has no sc');
  assert.deepEqual(back.placed, lay.placed);
  const e = readDxf(text).entities.filter((x) => x.type === 'INSERT').at(-1);
  assert.equal(ins.length, 8);
  near(Number(e.r.v[e.r.c.indexOf(42)]), -2.5, 1e-6);       // Y scale = mirror x sc
  near(Number(e.r.v[e.r.c.indexOf(41)]), 2.5, 1e-6);
  const againRaw = readDxf(writeDxf(LD.layoutRaw(back))), again = LD.layoutFromRaw(againRaw);
  assert.deepEqual(again.placed, lay.placed, 'reopening and saving keeps the placement scale');
  near(again.parts.a.w, lay.parts.a.w); near(again.parts.a.h, lay.parts.a.h);
  const againInsert = againRaw.entities.filter((x) => x.type === 'INSERT').at(-1);
  near(Number(againInsert.r.v[againInsert.r.c.indexOf(41)]), 2.5);
  near(Number(againInsert.r.v[againInsert.r.c.indexOf(42)]), -2.5);
});

test('the settings need several TEXT chunks when long, and still round-trip (many extra gaps, a long name)', () => {
  const lay = sample();
  lay.s.extraRows = Array.from({ length: 60 }, (_, i) => ({ after: i + 1, mm: i + 0.5 }));
  lay.parts.a.name = 'x'.repeat(150) + '%%c ⌀ "quoted" \\ backslash';
  const raw = LD.layoutRaw(lay);
  assert.ok(raw.blocks[LD.LAYOUT_BLOCK].entities.length > 3);
  assert.ok(raw.blocks[LD.LAYOUT_BLOCK].entities.every((e) => e.r.v[e.r.c.indexOf(1)].length <= 200));
  const back = LD.layoutFromRaw(readDxf(writeDxf(raw, { escapeUnicode: true })));
  assert.equal(back.s.extraRows.length, 60); assert.equal(back.parts.a.name, lay.parts.a.name);
});

test('TODO 364a: the jumbo (cm) is saved and reopened; a file without one has none; odd values fall back to none', () => {
  const lay = sample();
  Object.assign(lay.s, { jumboL: 123, jumboW: 42, rollW: 74.5 });
  const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));
  assert.deepEqual([back.s.jumboL, back.s.jumboW, back.s.rollW], [123, 42, 74.5]);
  const old = LD.cleanSettings({ sheetW: 800, sheetH: 500 });
  assert.deepEqual([old.jumboL, old.jumboW, old.rollW], [0, 0, 0]);
  const odd = LD.cleanSettings({ jumboL: -3, jumboW: 'x', rollW: null });
  assert.deepEqual([odd.jumboL, odd.jumboW, odd.rollW], [0, 0, 0]);
});

test('TODO 364b2: the typed roll length (cm) is saved and reopened; none in an older file', () => {
  const lay = sample();
  lay.s.rollLen = 1000;
  assert.equal(LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay)))).s.rollLen, 1000);
  assert.deepEqual([LD.cleanSettings({}).rollLen, LD.cleanSettings({ rollLen: -1 }).rollLen], [0, 0]);
});

test("TODO 364e2: the Auto plan dialog's fields are saved and reopened; none in an older file", () => {
  const lay = sample(), open = () => LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));
  assert.equal('autoPlan' in open(), false);
  lay.autoPlan = { split: true, strips: '3', upsAcross: { min: '2', max: '4', step: '1' } };
  assert.deepEqual(open().autoPlan, lay.autoPlan);
});

test('a drawing that is not one of ours is not a layout; odd settings fall back to the defaults', () => {
  assert.equal(LD.layoutFromRaw(load('sample.dxf')), null);
  assert.equal(LD.layoutFromRaw(readDxf(writeDxf(plate(10, 10)))), null);
  const s = LD.cleanSettings({ sheetW: -5, sheetH: 'abc', rotate: '45', align: 'x', rows: 0, cols: 2.7, crop: false, extraCols: [{ after: 0, mm: 5 }, { after: 2, mm: 3 }, null], gridPart: 5 });
  assert.equal(s.sheetW, LD.DEFAULTS.sheetW); assert.equal(s.sheetH, LD.DEFAULTS.sheetH); assert.equal(s.rotate, '0'); assert.equal(s.align, 'centre');
  const bare = LD.cleanSettings({});
  assert.equal(bare.crop, false); assert.equal(bare.reg, false, 'marks missing from a file are off, as the defaults say');
  assert.equal(LD.cleanSettings({ crop: true, reg: true }).crop, true);
  assert.equal(s.rows, 1); assert.equal(s.cols, 2); assert.equal(s.crop, false); assert.deepEqual(s.extraCols, [{ after: 2, mm: 3 }]); assert.equal(s.gridPart, null);
  // a block that was deleted by another app: the part is gone, its placements and the grid with it
  const lay = sample(), raw = LD.layoutRaw(lay);
  delete raw.blocks['panel'];
  const back = LD.layoutFromRaw(raw);
  assert.deepEqual(Object.keys(back.parts), ['a']); assert.equal(back.placed.length, 0);
});

test('two parts whose inner blocks share a name keep their own', () => {
  const mk = (r) => { const d = newDoc(4); addBlock(d, 'DIAL', [circle(0, 0, r, { layer: 'OUT' })]); addEntities(d, rect(0, 0, 50, 50, { layer: 'OUT' }), insert('DIAL', 25, 25)); return d; };
  const lay = LD.newLayout('x');
  lay.parts.a = LD.makePart('a', 'one', mk(5), 1); lay.parts.b = LD.makePart('b', 'two', mk(9), 1);
  lay.placed.push(placement1('a', 0, 0), placement1('b', 100, 0));
  const raw = LD.layoutRaw(lay);
  assert.ok(raw.blocks.DIAL && raw.blocks.DIAL_2);
  const back = LD.layoutFromRaw(readDxf(writeDxf(raw)));
  const radius = (id) => { const e = Object.values(back.parts[id].raw.blocks)[0].entities[0]; return +e.r.v[e.r.c.indexOf(40)]; };
  near(radius('a'), 5); near(radius('b'), 9);
});

test('usage, grid and marks follow what is placed', () => {
  const lay = sample(), L = LD.gridOf(lay);
  assert.equal(L.count, 6); assert.equal(L.manual, true);
  const all = LD.placedAll(lay, L);
  assert.deepEqual(LD.usesOf(all), { a: 6, b: 1 });
  assert.deepEqual(LD.usedIds(lay).sort(), ['a', 'b']);
  assert.equal(LD.marksOf(lay, all).crop.length, 8);
  lay.s.gridPart = null;
  assert.equal(LD.gridOf(lay), null); assert.equal(LD.placedAll(lay).length, 1); assert.deepEqual(LD.usedIds(lay), ['b']);
  assert.equal(LD.marksOf(lay, []).crop.length, 0);
});

test('TODO 429: crop marks box a turned copy by its outline, not its turned w x h rectangle', () => {
  const tri = addEntities(newDoc(4), line(0, 0, 100, 0), line(100, 0, 0, 60), line(0, 60, 0, 0));      // box 100 x 60, its box corner (100, 60) is empty
  const marks = (rot) => {
    const lay = LD.newLayout('E'); lay.s.crop = true;
    lay.parts.t = LD.makePart('t', 'Tri', tri, 1);
    const pl = { ...placement1('t', 300, 600), rot };
    lay.placed.push(pl);
    const o = P.outlinePoints(lay.parts.t, pl, 0), xs = o.map((q) => q[0]), ys = o.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), yUp0 = Math.min(...ys), yUp1 = Math.max(...ys), H = lay.s.sheetH;
    const want = markGeometry({ count: 1, x0, y0: H - yUp1, gridW: x1 - x0, gridH: yUp1 - yUp0 }, { crop: true, reg: false });
    return { got: LD.marksOf(lay, [pl]).crop, want: want.crop, lay, pl };
  };
  const t = marks(30);
  assert.deepEqual(t.got.map((m) => m.map((v) => +v.toFixed(6))), t.want.map((m) => m.map((v) => +v.toFixed(6))), '30 deg: marks at the outline\'s box');
  assert.ok(t.got.flat().every((v, i) => v >= 0 && v <= (i % 2 ? 700 : 1000)), '30 deg: every mark is on the sheet (the rectangle put one at y -27)');
  for (const rot of [0, 90]) {                                         // a turn by a quarter: the outline's box is the rectangle's
    const m = marks(rot), b = placedBox(m.lay.parts.t, m.pl);
    near(Math.min(...m.got.map((c) => c[1])), 700 - b[3] - 25); near(Math.max(...m.got.map((c) => c[1])), 700 - b[1] + 25);
    assert.deepEqual(m.got, m.want);
  }
});

test('upsOf counts every copy of the grid part, or of the part with most copies once a move loosened the grid (TODO 384)', () => {
  const lay = sample(), L = LD.gridOf(lay), all = LD.placedAll(lay, L);
  const u = LD.upsOf(lay, all);
  assert.equal(u.part.id, 'a'); assert.equal(u.n, 6, 'the live grid: its six copies; the second part is not counted');
  lay.placed.push({ partId: 'a', x: 5, y: 5, rot: 0 });                // a loose copy of the grid part adds to the live grid's
  const both = LD.placedAll(lay), copies = both.filter((p) => p.partId === 'a').length;
  assert.equal(LD.upsOf(lay, both).n, copies); assert.ok(copies >= 2);
  lay.s.gridPart = null;                                                // a move ran gLooseMany: the grid is placed parts, no grid part
  lay.placed.push(...both.filter((p) => p.src === 'grid').map(({ partId, x, y, rot }) => ({ partId, x, y, rot })));
  const moved = LD.upsOf(lay, LD.placedAll(lay));
  assert.equal(moved.part.id, 'a'); assert.equal(moved.n, lay.placed.filter((p) => p.partId === 'a').length);
  const one = LD.upsOf(lay, LD.placedAll(lay).filter((p) => p.partId === 'b'));
  assert.equal(one.part.id, 'b'); assert.equal(one.n, 1);
  assert.equal(LD.upsOf(lay, []), null, 'no copies, no part: Ups stays empty');
  lay.s.gridPart = 'a';
  assert.equal(LD.upsOf(lay, []).n, 0, 'a grid part with no copies counts 0');
});

test('upsOf skips an off-sheet copy of the grid part (TODO 385)', () => {
  const lay = sample(), placed = LD.placedAll(lay);
  placed.find((p) => p.partId === lay.s.gridPart).off = true;
  assert.equal(LD.upsOf(lay, placed).n, 5);
});

test('any angle and a mirror: saved, reopened, drawn in the file and in the PDF where the app drew them', () => {
  const lay = LD.newLayout('turned');
  lay.parts.a = LD.makePart('a', 'plate', plate(100, 60), 1);
  const a = lay.parts.a;
  const placed = [
    P.rotateAbout(a, placement1('a', 300, 200), [350, 230], 33.3333),
    P.mirrorAbout(a, P.rotateAbout(a, placement1('a', 600, 100), [650, 130], 17.5), 'x'),
    P.mirrorAbout(a, P.mirrorAbout(a, placement1('a', 100, 400, 200), 'y'), 'x'),
    placement1('a', 800, 500, 359.5, false, true),
  ];
  lay.placed.push(...placed);
  const raw = readDxf(writeDxf(LD.layoutRaw(lay), { escapeUnicode: true }));
  // the INSERTs carry the angle and the sign of the scale
  const v = (e, c) => +e.r.v[e.r.c.indexOf(c)];
  const ins = raw.entities.filter((e) => e.type === 'INSERT');
  assert.equal(ins.length, 4);
  const sc = (e, c) => (e.r.c.includes(c) ? v(e, c) : 1);
  near(v(ins[0], 50), placed[0].rot, 1e-5); near(sc(ins[0], 41), 1); near(sc(ins[1], 41), -1); near(v(ins[1], 50), placed[1].rot, 1e-5);
  near(sc(ins[3], 42), -1); near(v(ins[3], 50), 359.5, 1e-5);
  // reopened: the same placements
  const back = LD.layoutFromRaw(raw);
  assert.equal(back.placed.length, 4);
  back.placed.forEach((p, i) => assert.ok(P.samePlacement({ ...p, x: R(p.x), y: R(p.y) }, { ...placed[i], x: R(placed[i].x), y: R(placed[i].y) }), 'placement ' + i + ': ' + JSON.stringify([p, placed[i]])));
  // what the file draws is the box the app uses, part by part and all together
  const fl = flatten(raw), shown = fl.items.filter((it) => fl.layers[it.L[0]].name === 'OUT');
  const want = placed.map((p) => placedBox(a, p)).reduce((u, b) => [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])]);
  const got = shown.reduce((u, it) => unionBox(u, it.b), null);
  for (let i = 0; i < 4; i++) near(got[i], want[i], 1e-3);
  // and so does the PDF: the box of everything it draws
  const plan = planPdf({ name: 'turned', fl, factor: 1, off: new Set(), sheetW: 1000, sheetH: 700, hide: ['Sheet', 'Marks'] }, {});
  for (let i = 0; i < 4; i++) near(plan.box[i], want[i], 1e-3);
  assert.ok(plan.bytes().length > 500);
});

test('groups and locks are kept in the settings block and come back; an old file (none) opens as before', () => {
  const lay = sample();
  lay.placed.push(placement1('b', 100, 100), placement1('a', 300, 200, 30));
  lay.placed[0] = { ...lay.placed[0], g: 'grp1', lock: true };
  lay.placed[1] = { ...lay.placed[1], g: 'grp1' };
  const text = writeDxf(LD.layoutRaw(lay), { escapeUnicode: true });
  const back = LD.layoutFromRaw(readDxf(text), 'g.dxf');
  assert.deepEqual(back.placed, lay.placed);
  assert.equal(back.placed[0].g, 'grp1'); assert.equal(back.placed[0].lock, true);
  assert.equal(back.placed[1].g, 'grp1'); assert.equal(back.placed[1].lock, undefined, 'an unlocked part carries no lock');
  assert.equal(back.placed[2].g, undefined);
  // odd values fall away
  const raw = readDxf(text), m = LD.readMeta(raw);
  m.placed[2].g = 5; m.placed[2].lock = 'yes';
  const old = sample(); // the same layout with no groups: placements are exactly the plain ones
  const plain = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(old), { escapeUnicode: true })), 'o.dxf');
  assert.deepEqual(plain.placed, old.placed);
  assert.ok(plain.placed.every((p) => !('g' in p) && !('lock' in p)));
});

test('Fit clears rotated mirrored placed boxes in sheet coordinates, including saved layouts', () => {
  const lay = LD.newLayout('Occupied');
  Object.assign(lay.s, { sheetW: 400, sheetH: 300, gripBottom: 0, gapX: 0, gapY: 0, align: 'topleft', gridPart: 'a' });
  lay.parts.a = LD.makePart('a', 'Plate', plate(100, 100));
  lay.placed.push(placement1('a', 100, 300, 90, true, false));
  const grid = LD.gridOf(lay);
  assert.equal(grid.skipped, 1); assert.equal(grid.count, 11);
  assert.deepEqual(grid.positions[0], { x: 100, y: 0 });
  assert.equal(LD.placedAll(lay).length, 12);
  const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))), 'Occupied.dxf');
  assert.deepEqual(LD.gridOf(back), grid);
  assert.equal(LD.layoutRaw(lay).entities.filter((e) => e.type === 'INSERT').length, 12);
});

test('TODO 127: anchored grids derive identically after save and reopen, without storing copies', () => {
  for (const fit of [true, false]) for (const rotate of ['0', '90']) {
    const lay = LD.newLayout('Anchored');
    lay.parts.a = LD.makePart('a', 'Plate', plate(100, 60));
    lay.parts.b = LD.makePart('b', 'Other', plate(100, 60));
    Object.assign(lay.s, { sheetW: 360, sheetH: 240, gripBottom: 0, gapX: 10, gapY: 10, gridPart: 'a', fit, rotate, cols: 3, rows: 2 });
    lay.placed.push(placement1('a', 130, rotate === '90' ? 150 : 90, rotate === '90' ? -90 : 0), placement1('b', 240, 90));
    const grid = LD.gridOf(lay), all = LD.placedAll(lay);
    assert.equal(grid.taken, 1);
    assert.equal(all.length, grid.count + 2);
    assert.equal(new Set(all.map((p) => `${p.x},${p.y}`)).size, all.length);
    const raw = LD.layoutRaw(lay);
    assert.equal(LD.readMeta(raw).placed.length, 2, 'only loose parts are stored');
    assert.equal(raw.entities.filter((e) => e.type === 'INSERT').length, all.length);
    const back = LD.layoutFromRaw(readDxf(writeDxf(raw)));
    assert.deepEqual(LD.gridOf(back), grid);
    assert.deepEqual(LD.placedAll(back), all);
  }
});

test('layout objects as a drawing (TODO 156b3a): parts left out, the same entities each time, a result becomes objects, a copy keeps its part', () => {
  const lay = LD.newLayout('Objs'), layers = LD.layersOf(lay);
  lay.parts.p1 = LD.makePart('p1', 'Plate', (() => { const r = newDoc(4); addEntities(r, rect(0, 0, 40, 20)); return r; })(), 1);
  lay.placed.push(placement1('p1', 100, 50));
  const o = LD.objectPart('o1', 'Line 1', line(0, 0, 100, 0), layers);
  lay.parts.o1 = o; lay.placed.push(LD.objectPlacement(o), { ...LD.objectPlacement(o), y: 50 });      // the line, and a copy of it 50 up
  const v = LD.objectDoc(lay), [a, b] = v.raw.entities;
  assert.equal(v.raw.entities.length, 2, 'the plate is not in it');
  assert.deepEqual(v.fl.boxes.model, [0, 0, 100, 50]);
  assert.equal(LD.objectSig(lay, () => false), LD.objectSig(lay, () => false));
  assert.notEqual(LD.objectSig(lay, () => false), LD.objectSig(lay, (id) => id === 'o1'));
  assert.deepEqual(LD.objectDoc(lay).raw.entities, [a, b]);
  assert.ok(LD.objectDoc(lay).raw.entities.every((e, i) => e === v.raw.entities[i]), 'the same entity objects');
  const cut = line(0, 50, 40, 50);                                     // the copy trimmed to 40 mm: its entity is replaced
  LD.objectCommit(lay, v, [a, cut], () => 'n1');
  assert.equal(lay.placed.length, 3); assert.ok(lay.parts.o1, 'the first object still uses o1'); assert.equal(lay.parts.n1.name, 'Line 2');
  const v2 = LD.objectDoc(lay);
  assert.ok(v2.raw.entities.includes(a) && v2.raw.entities.includes(cut), 'both are still the same entity objects');
  LD.objectCommit(lay, v2, [cut], () => 'n2');                         // Erased
  assert.equal(lay.placed.length, 2); assert.equal(lay.parts.o1, undefined, 'a part nothing is placed from goes'); assert.ok(lay.parts.p1, 'a real part is never removed');
});

test('layout objects (TODO 156b3b): a grip edit keeps the object (slot, name, group, lock); a part shared with a copy is not changed', () => {
  const lay = LD.newLayout('Objs'), layers = LD.layersOf(lay);
  const o = LD.objectPart('o1', 'Line 1', line(0, 0, 100, 0), layers);
  lay.parts.o1 = o; lay.placed.push({ ...LD.objectPlacement(o), g: 'g1', lock: true, sc: 2 });
  let v = LD.objectDoc(lay);
  assert.ok(LD.objectReplace(lay, v, v.raw.entities[0], line(0, 0, 100, 50), () => 'n1'));
  assert.equal(lay.placed.length, 1); assert.equal(lay.parts.n1.name, 'Line 1'); assert.deepEqual(Object.keys(lay.parts), ['n1'], 'the old part is gone');
  assert.match(LD.objectSig(lay, () => false), /^n1\|/, 'a new part id, so the objects\' drawing is made again even at the same placement');
  assert.equal(lay.placed[0].g, 'g1'); assert.equal(lay.placed[0].lock, true); assert.equal(lay.placed[0].sc, undefined);
  assert.deepEqual(LD.objectDoc(lay).fl.boxes.model, [0, 0, 100, 50], 'the object is the new line');
  lay.placed.push({ ...lay.placed[0], y: 70 });                          // a copy of it: the same part
  v = LD.objectDoc(lay);
  assert.ok(LD.objectReplace(lay, v, v.raw.entities[1], line(0, 70, 30, 70), () => 'n2'));
  assert.deepEqual(lay.parts.n1.box, [0, 0, 100, 50], 'the first one is untouched'); assert.equal(lay.parts.n2.name, 'Line 2'); assert.equal(lay.placed[1].partId, 'n2');
});

test('TODO 8a: changeLayer renames / recolours a layout layer: new table, its objects made again (new ids, same slots, group and lock), the others untouched, saved under the new name', () => {
  const lay = LD.newLayout('Objs'), layers = LD.layersOf(lay);
  addLayer(lay, 'A', { aci: 1 }); addLayer(lay, 'B', { aci: 5 });
  const mk = (id, ent, extra) => { const o = LD.objectPart(id, id, ent, layers); lay.parts[id] = o; lay.placed.push({ ...LD.objectPlacement(o), ...extra }); };
  mk('a', line(0, 0, 100, 0, { layer: 'A' }), { g: 'g1', lock: true }); mk('b', line(0, 20, 100, 20, { layer: 'B' }));
  lay.placed.push({ ...lay.placed[0], y: 50 });                           // a copy of a: the same part
  const old = LD.layersOf(lay), before = lay.parts.b, redTc = 0xff8000;
  const ids = LD.changeLayer(lay, 'A', { to: 'Renamed', def: { ...layers.A, aci: 7, tc: redTc } }, (() => { let k = 0; return () => 'n' + ++k; })());
  assert.deepEqual([...ids], [['a', 'n1']]);
  assert.notEqual(lay.layers, old, 'a new table, so an undo snapshot keeps the old one'); assert.ok(old.A && !old.Renamed);
  assert.deepEqual(Object.keys(lay.layers), ['0', 'Renamed', 'B'], 'the order is kept');
  assert.equal(lay.layers.Renamed.tc, redTc);
  assert.deepEqual(lay.placed.map((p) => p.partId), ['n1', 'b', 'n1'], 'both places of the shared part follow');
  assert.equal(lay.placed[0].g, 'g1'); assert.equal(lay.placed[0].lock, true);
  assert.equal(lay.parts.b, before, 'an object on another layer is not made again'); assert.equal(lay.parts.a, undefined);
  assert.equal(lay.parts.n1.raw.entities[0].layer, 'Renamed'); assert.equal(lay.parts.n1.name, 'a'); assert.deepEqual(lay.parts.n1.box, [0, 0, 100, 0]);
  assert.equal(lay.parts.n1.fl.layers.find((l) => l.name === 'Renamed').css.toLowerCase(), '#ff8000', 'its drawn colour follows');
  const back = readDxf(writeDxf(LD.layoutRaw(lay)));
  assert.equal(back.layers.Renamed.tc & 0xffffff, redTc); assert.ok(!back.layers.A);
  assert.equal(back.entities.filter((e) => e.layer === 'Renamed').length, 2); assert.equal(back.entities.filter((e) => e.layer === 'A').length, 0);
});

test('TODO 8b: layerUseMapOf counts each placed layout object on its layer (a copy counts again); an object taken off the sheet or a layer with none is free', () => {
  const lay = LD.newLayout('Objs'), layers = LD.layersOf(lay);
  addLayer(lay, 'A', { aci: 1 }); addLayer(lay, 'B', { aci: 5 }); addLayer(lay, 'Spare', { aci: 3 });
  const mk = (id, ent) => { const o = LD.objectPart(id, id, ent, layers); lay.parts[id] = o; lay.placed.push(LD.objectPlacement(o)); };
  mk('a', line(0, 0, 100, 0, { layer: 'A' })); mk('b', line(0, 20, 100, 20, { layer: 'B' }));
  lay.placed.push({ ...lay.placed[0], y: 50 });                           // a copy of a: the same part
  lay.parts.gone = LD.objectPart('gone', 'gone', line(0, 40, 100, 40, { layer: 'Spare' }), layers);       // not placed: nothing on the sheet uses Spare
  const uses = LD.layerUseMapOf(lay);
  assert.deepEqual(uses.get('a'), { count: 2, nested: false }); assert.deepEqual(uses.get('b'), { count: 1, nested: false });
  assert.equal(uses.get('spare'), undefined);
  assert.equal(layerDeleteProblem('Spare', '0', uses.get('spare')), ''); assert.equal(layerDeleteProblem('A', '0', uses.get('a')), 'Layer has 2 objects');
});

test('layout objects (TODO 156b fixes): group and lock survive save and reopen; a trim to one piece keeps group, lock and name; an old layout without them opens', () => {
  const lay = LD.newLayout('Objs'), layers = LD.layersOf(lay);
  const mk = (id, ent, extra) => { const o = LD.objectPart(id, id, ent, layers); lay.parts[id] = o; lay.placed.push({ ...LD.objectPlacement(o), ...extra }); };
  mk('a', line(0, 0, 100, 0), { g: 'g1', lock: true }); mk('b', line(0, 20, 100, 20)); mk('c', circle(200, 100, 15), { g: 'g1' });
  const raw = readDxf(writeDxf(LD.layoutRaw(lay))), back = LD.layoutFromRaw(raw);
  assert.deepEqual(back.placed.map((p) => [p.g || null, !!p.lock]), [['g1', true], [null, false], ['g1', false]]);
  const none = LD.newLayout('Plain'), o = LD.objectPart('o', 'o', line(0, 0, 5, 5), LD.layersOf(none));
  none.parts.o = o; none.placed.push(LD.objectPlacement(o));
  assert.equal(LD.readMeta(LD.layoutRaw(none)).ob, undefined, 'nothing to store: no ob in the file');
  assert.equal(LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(none)))).placed.length, 1);
  const v = LD.objectDoc(lay), cut = line(0, 0, 40, 0);                    // a trimmed to 40 mm: one piece
  LD.objectCommit(lay, v, [cut, v.raw.entities[1], v.raw.entities[2]], () => 'n1');
  const piece = lay.placed.find((p) => p.partId === 'n1');
  assert.equal(piece.g, 'g1'); assert.equal(piece.lock, true); assert.equal(lay.parts.n1.name, 'a');
});

test('layout objects (TODO 97d fix): a join result (heir = the source object) keeps the source group, lock and place, not the top of the order', () => {
  const lay = LD.newLayout('Join'), layers = LD.layersOf(lay);
  const mk = (id, ent, extra) => { const o = LD.objectPart(id, id, ent, layers); lay.parts[id] = o; lay.placed.push({ ...LD.objectPlacement(o), ...extra }); };
  mk('x', circle(200, 100, 15), {}); mk('a', line(0, 0, 10, 0), { g: 'g1', lock: true }); mk('b', line(10, 0, 20, 0)); mk('z', circle(300, 100, 15), {});
  const v = LD.objectDoc(lay), [, a] = v.raw.entities;
  LD.objectCommit(lay, v, [v.raw.entities[0], line(0, 0, 20, 0), v.raw.entities[3]], () => 'n1', a);
  assert.equal(lay.placed.length, 3);
  assert.deepEqual(lay.placed.map((p) => p.partId), ['x', 'n1', 'z'], 'the result sits where the source was');
  assert.equal(lay.placed[1].g, 'g1'); assert.equal(lay.placed[1].lock, true);
});

test('layout objects (TODO 156b review): an outside entity count change drops positional group and lock metadata', () => {
  const lay = LD.newLayout('Outside edit'), layers = LD.layersOf(lay);
  const a = LD.objectPart('a', 'Note', TX.encode({ type: 'TEXT', x: 10, y: 10, h: 5, lines: ['NOTE'], angle: 0, ha: 0, font: 'Standard' }, { layer: '0' }), layers);
  const b = LD.objectPart('b', 'Line', line(0, 20, 100, 20), layers);
  lay.parts = { a, b }; lay.placed = [{ ...LD.objectPlacement(a), g: 'notes', lock: true }, LD.objectPlacement(b)];
  const raw = readDxf(writeDxf(LD.layoutRaw(lay)));
  assert.equal(LD.readMeta(raw).obCount, 2);
  assert.equal(LD.layoutFromRaw(raw).placed[0].lock, true, 'unchanged count keeps metadata');
  for (const entities of [raw.entities.filter((e) => e.type !== 'TEXT'), [...raw.entities, circle(50, 50, 10)]]) {
    const back = LD.layoutFromRaw({ ...raw, entities });
    assert.ok(back.placed.every((p) => !p.g && !p.lock), 'a deletion or addition drops all positional metadata');
    assert.equal(back.placed.length, entities.filter((e) => !LD.isReserved(e.layer)).length, 'the artwork still opens');
  }
});

test('layout objects (TODO 156b2): plain entities beside the INSERTs, back as objects, moved / turned ones baked in, not in the grid', () => {
  const lay = LD.newLayout('Objs'), layers = LD.layersOf(lay);
  const part = LD.makePart('p1', 'Plate', (() => { const r = newDoc(4); addEntities(r, rect(0, 0, 40, 20)); return r; })(), 1);
  lay.parts.p1 = part; lay.placed.push(placement1('p1', 100, 50));
  const mk = (id, ent) => { const o = LD.objectPart(id, id, ent, layers); lay.parts[id] = o; lay.placed.push(LD.objectPlacement(o)); return lay.placed.at(-1); };
  mk('o1', line(10, 10, 60, 40));
  const c = mk('o2', circle(200, 100, 15));
  c.x += 30; c.y -= 10;                                              // moved by 30, -10
  const raw = LD.layoutRaw(lay);
  assert.equal(raw.entities.filter((e) => e.type === 'INSERT').length, 1, 'objects are not INSERTs');
  const plain = raw.entities.filter((e) => e.type !== 'INSERT' && !LD.isReserved(e.layer));
  assert.deepEqual(plain.map((e) => e.type), ['LINE', 'CIRCLE']);
  assert.equal(LD.readMeta(raw).placed.length, 1, 'the JSON holds no copy of the objects');
  const back = LD.layoutFromRaw(readDxf(writeDxf(raw)));
  const objs = back.placed.filter((p) => back.parts[p.partId].obj);
  assert.equal(objs.length, 2);
  assert.equal(back.placed.length, 3);
  assert.equal(LD.partsForPlacement(back).length, 1, 'objects are not parts of the library');
  assert.deepEqual(LD.placedAll(back).map((p) => p.partId).sort(), ['ob1', 'ob2', 'p1']);
  const circ = back.parts[objs[1].partId];
  near(placedBox(circ, objs[1])[0], 215); near(placedBox(circ, objs[1])[1], 75);       // the circle's box: 215..245 x 75..105 after the move
  // turned and scaled objects are baked: a line from (0,0) to (10,0) turned 90° about its corner, scaled ×2
  const l2 = LD.newLayout('Turned'), t = LD.objectPart('t', 't', line(0, 0, 10, 0), LD.layersOf(l2));
  l2.parts.t = t; l2.placed.push({ ...LD.objectPlacement(t), x: 50, y: 50, rot: 90, sc: 2 });
  const e = LD.layoutRaw(l2).entities.find((x) => x.type === 'LINE' && !LD.isReserved(x.layer));
  const f = flatten({ ...LD.layoutRaw(l2), entities: [e] }).boxes.model;
  near(f[0], 50); near(f[1], 50); near(f[2], 50); near(f[3], 70);
  // the grid ignores objects; an old layout (no layers table, no objects) still opens and saves
  const g = LD.newLayout('Grid'); g.parts.p1 = part; g.s.gridPart = 'p1'; g.s.sheetW = 300; g.s.sheetH = 200;
  const count = LD.gridOf(g).count, big = LD.objectPart('big', 'big', rect(0, 0, 290, 190), LD.layersOf(g));
  g.parts.big = big; g.placed.push(LD.objectPlacement(big));
  assert.equal(LD.gridOf(g).count, count);
  const old = LD.newLayout('Old'); delete old.layers; old.parts.p1 = part; old.placed.push(placement1('p1', 5, 5));
  const oldBack = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(old))));
  assert.equal(oldBack.placed.length, 1);
  assert.equal(Object.keys(oldBack.parts).length, 1);
});

test('layout objects (TODO 156b2b): a TEXT and an MTEXT among the objects are saved as plain entities, come back as objects with their lines, and a move is baked in', () => {
  const lay = LD.newLayout('Texts'), layers = LD.layersOf(lay);
  const m = { type: 'TEXT', x: 100, y: 50, h: 10, lines: ['HELLO'], angle: 0, ha: 0, font: 'Standard', styleName: 'Standard', bold: false };
  const mk = (id, ent) => { const o = LD.objectPart(id, id, ent, layers); lay.parts[id] = o; lay.placed.push(LD.objectPlacement(o)); return lay.placed.at(-1); };
  const t1 = mk('t1', TX.encode(m, { layer: '0' }));
  mk('t2', TX.encode({ ...m, type: 'MTEXT', y: 200, lines: ['ONE', 'TWO'] }, { layer: '0' }));
  t1.x += 40; t1.y -= 10;                                             // moved by 40, -10
  const raw = LD.layoutRaw(lay), plain = raw.entities.filter((e) => e.type !== 'INSERT' && !LD.isReserved(e.layer));
  assert.deepEqual(plain.map((e) => e.type), ['TEXT', 'MTEXT']);
  const back = LD.layoutFromRaw(readDxf(writeDxf(raw))), objs = back.placed.filter((p) => back.parts[p.partId].obj);
  assert.equal(objs.length, 2); assert.equal(back.placed.length, 2);
  const msgs = objs.map((p) => TX.decode(back.parts[p.partId].raw.entities[0]));
  assert.deepEqual(msgs.map((x) => x.lines), [['HELLO'], ['ONE', 'TWO']]);
  near(msgs[0].x, 140); near(msgs[0].y, 40);
});

test('Explode a placed part (156b4): the placement is baked in, on the part layer, in the part slot', () => {
  const raw = newDoc(4);
  addLayer(raw, 'CUT', { aci: 1 });
  addEntities(raw, line(0, 0, 10, 0, { layer: 'CUT' }), line(0, 0, 0, 5, { layer: 'CUT' }));
  const box = (pl) => {
    const lay = LD.newLayout('E'); lay.parts.p = LD.makePart('p', 'Part', raw, 1);
    lay.placed.push(placement1('x', 0, 0), { ...placement1('p', 100, 50), ...pl }, placement1('x', 0, 0));
    let k = 0; const r = LD.explodePlaced(lay, [1], () => 'o' + (k++));
    assert.equal(r.done, 1); assert.deepEqual(r.pieces, [1, 2]); assert.equal(lay.placed.length, 4);       // the slot between the two others
    const objs = r.pieces.map((i) => lay.parts[lay.placed[i].partId]);
    assert.ok(objs.every((o) => o.obj && o.raw.entities[0].layer === 'CUT' && o.raw.layers.CUT));
    assert.ok(LD.layersOf(lay).CUT);
    const bs = objs.map((o) => { const p = lay.placed.find((q) => q.partId === o.id); return [p.x, p.y, p.x + o.w, p.y + o.h]; });
    return [0, 1, 2, 3].map((k) => Math[k < 2 ? 'min' : 'max'](...bs.map((b) => b[k])));
  };
  assert.deepEqual(box({}).map(R), [100, 50, 110, 55]);
  assert.deepEqual(box({ rot: 90 }).map(R), [95, 50, 100, 60]);
  assert.deepEqual(box({ mirrorX: true }).map(R), [90, 50, 100, 55]);
  assert.deepEqual(box({ mirrorY: true }).map(R), [100, 45, 110, 50]);
  assert.deepEqual(box({ sc: 2 }).map(R), [100, 50, 120, 60]);
});

test('Explode: a locked part, a layout object and a part with a member it cannot carry stay; undo-able (the old table and parts are not touched)', () => {
  const raw = newDoc(4); addEntities(raw, line(0, 0, 10, 0), line(0, 0, 0, 5));
  const lay = LD.newLayout('E'); lay.parts.p = LD.makePart('p', 'Part', raw, 1);
  lay.placed.push({ ...placement1('p', 0, 0), lock: true });
  const before = LD.layersOf(lay), parts = { ...lay.parts }, placed = lay.placed.slice();
  const r = LD.explodePlaced(lay, [0], () => 'o');
  assert.equal(r.done, 0); assert.equal(lay.placed[0], placed[0]);
  delete lay.placed[0].lock;
  assert.equal(LD.explodePlaced(lay, [0], () => 'o').done, 1);
  assert.equal(LD.layersOf(lay) === before, false); assert.deepEqual(Object.keys(parts), ['p']); assert.ok(lay.parts.p);
  const obj = Object.values(lay.parts).find((q) => q.obj), q = lay.placed.findIndex((p) => p.partId === obj.id);
  assert.equal(LD.explodePlaced(lay, [q], () => 'z').done, 0);       // a layout object is not a part
});

test('Explode a block inside a part stays one object; a grid becomes placed parts and one of them explodes', () => {
  const raw = newDoc(4);
  addBlock(raw, 'B', [line(0, 0, 4, 0), line(0, 0, 0, 4)]);
  addEntities(raw, insert('B', 0, 0), line(0, 0, 10, 10));
  const lay = LD.newLayout('G'); lay.parts.p = LD.makePart('p', 'Part', raw, 1);
  lay.placed.push(placement1('p', 20, 20, 90));
  const r = LD.explodePlaced(lay, [0], () => 'o' + Math.random());
  const objs = r.pieces.map((i) => lay.parts[lay.placed[i].partId]);
  assert.deepEqual(objs.map((o) => o.raw.entities[0].type).sort(), ['INSERT', 'LINE']);
  const g = LD.newLayout('Grid'); g.parts.p = LD.makePart('p', 'Part', raw, 1); g.s.gridPart = 'p'; g.s.sheetW = 100; g.s.sheetH = 100; g.s.fit = true;
  const copies = LD.placedAll(g).filter((p) => p.src === 'grid');
  assert.ok(copies.length > 1);
  g.placed.push(...copies.map((p) => placement1(p.partId, p.x, p.y, p.rot))); g.s.gridPart = null;
  assert.equal(LD.placedAll(g).length, copies.length);
  assert.equal(LD.explodePlaced(g, [0], () => 'q' + Math.random()).done, 1);
  assert.ok(g.placed.length > copies.length);
});

// ---- TODO 363: Auto fit sheet ----
function fitSheetLay(s = {}) {
  const lay = LD.newLayout('Fit'), disc = newDoc(4);
  addEntities(disc, circle(50, 50, 50));
  lay.parts.p = LD.makePart('p', 'Plate', plate(100, 60), 1);
  lay.parts.d = LD.makePart('d', 'Disc', disc, 1);
  Object.assign(lay.s, { sheetW: 1000, sheetH: 700, gripLeft: 10, gripRight: 20, gripTop: 5, gripBottom: 15 }, s);
  return lay;
}
const fitted = (lay, picked) => LD.autoFit(lay, picked, 20000);

test('TODO 363 Auto fit: every part, real turned outlines, off-sheet parts too, ending at the left and bottom gripper lines', () => {
  const lay = fitSheetLay();
  lay.placed.push(placement1('p', 100, 200), placement1('p', -50, 400));       // the second is off the sheet
  assert.deepEqual(fitted(lay), { w: 250 + 30, h: 260 + 20, dx: 60, dy: -185 });
  const turned = fitSheetLay();
  turned.placed.push(placement1('d', 300, 300, 45));       // a disc turned 45°: its outline stays 100 × 100, its corner box does not
  const t = fitted(turned);
  assert.deepEqual([t.w, t.h], [130, 120]);
  const bar = fitSheetLay();
  bar.placed.push(placement1('p', 300, 300, 90));
  assert.deepEqual(fitted(bar), { w: 90, h: 120, dx: -230, dy: -285 });
});

test('TODO 363 Auto fit: a selection fits those only; layout objects count when selected, not among "every part"; sizes round up to whole mm', () => {
  const lay = fitSheetLay();
  lay.parts.o = LD.objectPart('o', 'Line 1', line(0, 0, 200, 0), LD.layersOf(lay));
  lay.placed.push(placement1('p', 100, 200), placement1('p', 600, 500), placement1('o', 0, 0));
  const all = LD.placedAll(lay);
  assert.deepEqual(fitted(lay), { w: 630, h: 380, dx: -90, dy: -185 });
  assert.deepEqual(fitted(lay, [all[1]]), { w: 130, h: 80, dx: -590, dy: -485 });
  assert.deepEqual(fitted(lay, [all[2]]), { w: 230, h: 20, dx: 10, dy: 15 });
  lay.parts.t = LD.makePart('t', 'Thin', plate(100.01, 60.5), 1);
  lay.placed = [placement1('t', 0, 0)];
  assert.deepEqual([fitted(lay).w, fitted(lay).h], [131, 81]);
});

test('TODO 363 Auto fit: refusals leave a note and no size', () => {
  const lay = fitSheetLay();
  assert.deepEqual(fitted(lay), { error: 'Auto fit: no parts on the sheet' });
  lay.s.gridPart = 'p';
  lay.placed.push(placement1('p', 500, 500));
  assert.deepEqual(fitted(lay), { error: 'Auto fit: turn Fit to sheet off first' });
  Object.assign(lay.s, { fit: false, rows: 1, cols: 2, align: 'topleft' });       // grid: x 10 to 215, y (up) 635 to 695
  assert.deepEqual(fitted(lay), { error: 'Auto fit: a part lies left of or below the grid' });
  lay.placed = [placement1('p', 500, 650)];       // above and right of the grid's corner: a top-left grid would follow the new top
  assert.deepEqual(fitted(lay), { error: 'Auto fit: the grid would move. Apply it first' });
  const far = fitSheetLay();
  far.placed.push(placement1('p', 0, 0), placement1('p', 19900, 0));
  assert.deepEqual(fitted(far), { error: 'Auto fit: 20030 × 80 mm is past the 20000 mm limit' });
});

test('TODO 363 Auto fit: a live grid with Fit to sheet off stays where it is on screen', () => {
  for (const align of ['topleft', 'centre']) {
    const lay = fitSheetLay({ gridPart: 'q', fit: false, rows: 2, cols: 3, align });
    lay.parts.q = LD.makePart('q', 'Odd', plate(100.4, 60.4), 1);       // not whole mm: the rounded-up sheet leaves room the grid's Align moves into
    const corner = LD.placedAll(lay)[3];       // a loose part right of the grid, level with its bottom row
    if (align === 'topleft') lay.placed.push(placement1('p', corner.x + 400, corner.y));       // (a centred grid would move: refused)
    const before = LD.placedAll(lay), f = fitted(lay);
    assert.equal(f.error, undefined);
    LD.shiftLayout(lay, f.dx, f.dy, f.h - lay.s.sheetH); lay.s.sheetW = f.w; lay.s.sheetH = f.h;
    LD.placedAll(lay).forEach((p, i) => { near(p.x, before[i].x + f.dx, 1e-5); near(p.y, before[i].y + f.dy, 1e-5); });
    const again = fitted(lay);       // a second Auto fit has nothing left to move
    assert.deepEqual([again.w, again.h, Math.abs(again.dx), Math.abs(again.dy)], [f.w, f.h, 0, 0], align);
  }
});

test('TODO 363 shiftLayout: loose parts, layout objects, guides and applied grid slots move by one (dx, dy)', () => {
  const lay = fitSheetLay({ guides: [{ axis: 'x', mm: 100 }, { axis: 'y', mm: 50 }] });
  lay.parts.o = LD.objectPart('o', 'Line 1', line(0, 0, 200, 0), LD.layersOf(lay));
  lay.placed.push({ ...placement1('p', 100, 200), gid: 'g' }, placement1('o', 0, 0));
  lay.grids = { g: { gridPart: 'p', slots: [{ x: 100, y: 200, rot: 0, r: 0, c: 0 }, { r: 0, c: 1 }], at: [100, 440, false] } };
  LD.shiftLayout(lay, 5, -7, -300);
  assert.deepEqual(lay.placed.map((p) => [p.x, p.y]), [[105, 193], [5, -7]]);
  assert.deepEqual(lay.s.guides, [{ axis: 'x', mm: 105 }, { axis: 'y', mm: 43 }]);
  assert.deepEqual(lay.grids.g.slots, [{ x: 105, y: 193, rot: 0, r: 0, c: 0 }, { r: 0, c: 1 }]);
  assert.deepEqual(lay.grids.g.at, [105, 147, false]);       // from the top: 440 - 300 + 7
});

// ---- 156b4 fix round
const PLACES = { 'rot 90': { rot: 90 }, mirrorX: { mirrorX: true }, mirrorY: { mirrorY: true }, 'rot 180': { rot: 180 }, 'mirrorX + sc 2': { mirrorX: true, sc: 2 }, 'rot 180 + mirrorX': { rot: 180, mirrorX: true } };
const placedPart = (raw, pl) => { const lay = LD.newLayout('E'); lay.parts.p = LD.makePart('p', 'Part', raw, 1); lay.placed.push({ ...placement1('p', 100, 50), ...pl }); return lay; };
const unionOf = (bs) => bs.reduce((u, b) => [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])]);
const boxOf = (lay, i) => { const p = lay.placed[i], o = lay.parts[p.partId]; return [p.x, p.y, p.x + o.w, p.y + o.h]; };

test('Explode: a part with a DIMENSION explodes, the dimension stays one object and lands where the part showed it', () => {
  const raw = newDoc(4);
  addBlock(raw, '*D1', [line(0, 0, 20, 0), line(0, 0, 0, 3), line(20, 0, 20, 3), text(8, 4, 2, '20')]);
  addEntities(raw, line(0, 10, 20, 10), entity('DIMENSION', [[2, '*D1'], [70, 0]]));
  for (const [name, pl] of Object.entries(PLACES)) {
    const lay = placedPart(raw, pl), want = placedBox(lay.parts.p, lay.placed[0]);
    const r = LD.explodePlaced(lay, [0], () => 'o' + Math.random());
    assert.equal(r.done, 1, name + ': ' + r.errors);
    assert.deepEqual(r.pieces.map((i) => lay.parts[lay.placed[i].partId].raw.entities[0].type).sort(), ['INSERT', 'LINE'], name);
    unionOf(r.pieces.map((i) => boxOf(lay, i))).forEach((v, i) => near(v, want[i], 1e-6));
  }
});

test('Explode: pieces on a reserved layer name (Sheet, Marks, Parts) go to a renamed layer and survive save and reopen', () => {
  const raw = newDoc(4);
  addLayer(raw, 'Parts', { aci: 3 });
  addEntities(raw, text(0, 0, 2, 'AB', { layer: 'Parts' }), line(0, 5, 10, 5, { layer: 'Sheet' }), line(0, 8, 10, 8, { layer: 'parts' }));
  const lay = placedPart(raw, {});
  const r = LD.explodePlaced(lay, [0], () => 'o' + Math.random());
  assert.equal(r.done, 1); assert.equal(r.pieces.length, 3);
  const layers = r.pieces.map((i) => lay.parts[lay.placed[i].partId].raw.entities[0].layer);
  assert.ok(layers.every((l) => !LD.isReserved(l) && LD.layersOf(lay)[l]), layers.join());
  assert.equal(layers[0], layers[2]);                              // Parts and parts are one layer
  assert.equal(LD.layersOf(lay)[layers[0]].aci, 3);                // it keeps the part's colour
  const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));
  assert.equal(back.placed.filter((p) => back.parts[p.partId].obj).length, 3);
});

test('Explode: text, an arc and a line land where the part showed them, under mirror, rot 90 and rot 180; save and reopen keeps them', () => {
  const raw = newDoc(4);
  addEntities(raw, text(2, 3, 2, 'HELLO'), arc(5, 5, 4, 20, 100), line(0, 0, 12, 1));
  for (const [name, pl] of Object.entries({ none: {}, ...PLACES })) {
    const lay = placedPart(raw, pl), want = placedBox(lay.parts.p, lay.placed[0]);
    const r = LD.explodePlaced(lay, [0], () => 'o' + Math.random());
    assert.equal(r.pieces.length, 3, name);
    unionOf(r.pieces.map((i) => boxOf(lay, i))).forEach((v, i) => near(v, want[i], 1e-6));
    const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));
    assert.equal(back.placed.length, 3, name);
    unionOf(back.placed.map((_, i) => boxOf(back, i))).forEach((v, i) => near(v, want[i], 1e-6));
  }
});

test('Explode: a text alone lands in the same box as the placed part, mirrored and turned', () => {
  for (const [name, pl] of Object.entries({ none: {}, ...PLACES })) {
    const raw = newDoc(4); addEntities(raw, text(2, 3, 2, 'HELLO'));
    const lay = placedPart(raw, pl), want = placedBox(lay.parts.p, lay.placed[0]);
    const r = LD.explodePlaced(lay, [0], () => 'o' + Math.random());
    assert.equal(r.pieces.length, 1, name);
    boxOf(lay, r.pieces[0]).forEach((v, i) => near(v, want[i], 1e-6));
  }
});

test('Explode: a piece on a layer the part had turned off is kept, hidden, and survives save and reopen', () => {
  const raw = newDoc(4);
  addLayer(raw, 'HID', { aci: 1, off: true });
  addEntities(raw, line(0, 0, 10, 0), line(0, 5, 10, 5), line(0, 9, 10, 9, { layer: 'HID' }));
  const lay = placedPart(raw, {});
  const r = LD.explodePlaced(lay, [0], () => 'o' + Math.random());
  assert.equal(LD.layersOf(lay).HID.off, true);                    // the layer stays off in the layout
  assert.equal(r.errors.length, 0); assert.equal(r.pieces.length, 3);
  const hid = lay.placed.map((p) => lay.parts[p.partId]).find((o) => o.raw.entities[0].layer === 'HID');
  assert.ok(hid && hid.off.size === 1);                            // kept, and hidden with its layer
  const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));
  assert.equal(back.placed.length, 3);
});

test('A layout object on an off layer survives save and reopen', () => {
  const layers = { ...newDoc(4).layers, HID: { aci: 1, off: true } };
  const part = LD.objectPart('o1', 'Line', line(0, 0, 10, 0, { layer: 'HID' }), layers);
  assert.ok(part && part.off.size === 1);
  const lay = LD.newLayout('H'); lay.layers = layers; lay.parts.o1 = part; lay.placed.push(LD.objectPlacement(part));
  const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));
  assert.equal(back.placed.length, 1);
});

test('Explode: a dimension in a part becomes a plain block (not a *D block, not a live dimension) in the same place', () => {
  const raw = newDoc(4);
  addBlock(raw, '*D1', [line(0, 0, 20, 0), line(0, 0, 0, 3), line(20, 0, 20, 3), text(8, 4, 2, '20')]);
  addEntities(raw, line(0, 10, 20, 10), entity('DIMENSION', [[2, '*D1'], [70, 0]]));
  const lay = placedPart(raw, { rot: 90 }), want = placedBox(lay.parts.p, lay.placed[0]);
  const r = LD.explodePlaced(lay, [0], () => 'o' + Math.random());
  assert.equal(r.done, 1);
  const ins = r.pieces.map((i) => lay.parts[lay.placed[i].partId]).find((o) => o.raw.entities[0].type === 'INSERT');
  const e = ins.raw.entities[0], name = e.r.v[e.r.c.indexOf(2)];
  assert.ok(!name.startsWith('*') && ins.raw.blocks[name] && !isDimPart(ins), name);
  const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));
  assert.equal(back.placed.length, 2);
  assert.ok(back.placed.every((p) => back.parts[p.partId].obj && !isDimPart(back.parts[p.partId])));
  unionOf(back.placed.map((_, i) => boxOf(back, i))).forEach((v, i) => near(v, want[i], 1e-6));
});

test('Explode: a part whose block is missing is reported and left as it was', () => {
  const raw = newDoc(4); addBlock(raw, 'GONE', [line(0, 0, 4, 4)]); addEntities(raw, line(0, 0, 10, 5), insert('GONE', 0, 0));
  const lay = placedPart(raw, {}), before = lay.placed.slice();
  delete lay.parts.p.raw.blocks.GONE;
  const r = LD.explodePlaced(lay, [0], () => 'o' + Math.random());
  assert.equal(r.done, 0); assert.ok(r.errors.length, 'says why'); assert.deepEqual(lay.placed, before); assert.deepEqual(Object.keys(lay.parts), ['p']);
});

test('Explode twice: nested INSERT objects release their members on the second run; equal block names save without clashes', () => {
  const dimPart = (id) => { const raw = newDoc(4); addBlock(raw, '*D1', [line(0, 0, 20, 0), line(0, 0, 0, 3)]); addEntities(raw, line(0, 10, 20, 10), entity('DIMENSION', [[2, '*D1'], [70, 0]])); return LD.makePart(id, id, raw, 1); };
  const lay = LD.newLayout('E'); lay.parts.a = dimPart('a'); lay.parts.b = dimPart('b');
  lay.placed.push(placement1('a', 0, 0), placement1('b', 100, 0));
  let k = 0; const newId = () => 'o' + k++;
  const first = LD.explodePlaced(lay, [0, 1], newId);
  assert.equal(first.done, 2);
  const back = LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay))));       // both pieces carry a PD_EXPLODE_1 block: saving must keep both, not let one block win
  const boxes = (l) => l.placed.map((p) => [p.x, p.y, R(l.parts[p.partId].w), R(l.parts[p.partId].h)].join()).sort();
  assert.deepEqual(boxes(back), boxes(lay));
  assert.equal(LD.explodePlaced(lay, lay.placed.map((_, i) => i), newId).done, 2);
  assert.ok(lay.placed.every((p) => lay.parts[p.partId].raw.entities[0].type === 'LINE'));
});

// ---- TODO 171: a block object (an INSERT on a layout) is in objectDoc, so it gets the Drawings tab's grips
const attr = (x, y, tag) => ({ type: 'ATTRIB', c: [10, 20, 40, 1, 2], v: [String(x), String(y), '2', 'val ' + tag, tag] });
const blockObject = (nAttr, name = 'B1', blocks = { B1: { base: [0, 0], xref: false, entities: [circle(0, 0, 5)] } }) => {
  const ent = { ...insert(name, 10, 100), kids: [attr(17, 100, 'T0'), attr(17, 90, 'T1')].slice(0, nAttr) };
  return LD.objectPart('b1', 'Block 1', ent, newDoc(4).layers, {}, blocks);
};
const gripPts = (ent, mode = 1) => GR.gripsOf(ent, mode).map((g) => [g.id, R(g.x), R(g.y)]);
const bakedAt = (part, p, x, y) => {       // where the sheet point (x, y) of the object ends up: about the box corner, mirror X, scale, turn, then to p
  const k = p.sc || 1, sx = (p.mirrorX ? -1 : 1) * k, sy = (p.mirrorY ? -1 : 1) * k, lx = (x - part.box[0]) * sx, ly = (y - part.box[1]) * sy, a = (p.rot || 0) * Math.PI / 180;
  return [R(p.x + lx * Math.cos(a) - ly * Math.sin(a)), R(p.y + lx * Math.sin(a) + ly * Math.cos(a))];
};

test('TODO 182: objectDoc renames clashes, repoints nested INSERTs and preserves shared blocks, sources and placed indices', () => {
  const block = (entities) => ({ base: [0, 0], xref: false, entities });
  const plain = (r) => ({ X: block([circle(0, 0, r)]) });
  const nested = (r, outer = 1) => ({ X: block([insert('Y', 0, 0), circle(0, 0, outer)]), Y: block([circle(0, 0, r)]) });
  const occupied = { X: block([insert('x_2', 0, 0)]), x_2: block([circle(0, 0, 5)]) };
  const nameOf = (e) => e.r.v[e.r.c.indexOf(2)];
  for (const [label, first, second, name, inner] of [
    ['plain clash', plain(5), plain(7), 'X_2'],
    ['nested clash', nested(5), nested(7, 2), 'X_2', 'Y_2'],
    ['identical parent with nested clash', nested(5), nested(7), 'X_2', 'Y_2'],
    ['identical shared', nested(5), nested(5), 'X', 'Y'],
    ['first free ignores case', occupied, plain(7), 'X_3'],
    ['incoming suffix reserved', plain(5), { X: block([insert('X_2', 0, 0)]), X_2: block([circle(0, 0, 7)]) }, 'X_3', 'X_2'],
  ]) {
    const lay = LD.newLayout(label), a = blockObject(0, 'X', first), b = blockObject(0, 'X', second);
    lay.parts = { a, b }; lay.placed = [{ partId: 'missing' }, { ...LD.objectPlacement(a), partId: 'a' }, { ...LD.objectPlacement(b), partId: 'b', lock: true }];
    const rawBefore = structuredClone([a.raw, b.raw]);
    const cached = LD.objectDoc({ ...lay, placed: [lay.placed[2]] }).raw.entities[0], cachedBefore = structuredClone(cached);
    const view = LD.objectDoc(lay), [ea, eb] = view.raw.entities;
    assert.equal(view.raw.entities.length, 2, label);
    assert.deepEqual(view.raw.entities.map(nameOf), ['X', name], label);
    assert.deepEqual(view.raw.entities.map((e) => view.at.get(e)), [1, 2], label + ': placed indices');
    assert.ok(view.lockedEnts.has(eb) && !view.lockedEnts.has(ea), label + ': locked entity');
    assert.deepEqual(view.raw.blocks.X, first.X, label + ': first block preserved');
    if (inner) {
      assert.equal(nameOf(view.raw.blocks[name].entities[0]), inner, label + ': nested reference');
      assert.deepEqual(view.raw.blocks[inner], second[inner === 'Y_2' ? 'Y' : inner], label + ': nested definition');
    }
    if (name === 'X') {
      assert.equal(view.raw.blocks.X, first.X, label + ': identical block shared');
      assert.deepEqual(Object.keys(view.raw.blocks).sort(), ['X', 'Y'], label);
    }
    assert.deepEqual([a.raw, b.raw], rawBefore, label + ': parts unchanged');
    assert.deepEqual(cached, cachedBefore, label + ': baked entity unchanged');
    assert.equal(LD.objectDoc({ ...lay, placed: [lay.placed[2]] }).raw.entities[0], cached, label + ': baked cache preserved');
  }
});

test('TODO 182 review: repeat placements reuse one copy, a grip edit on a renamed block keeps the part\'s own names, a dimension block is renamed with its owner', () => {
  const block = (entities) => ({ base: [0, 0], xref: false, entities });
  const nameOf = (e) => e.r.v[e.r.c.indexOf(2)];
  const setup = (first, second, copies = 1) => {
    const lay = LD.newLayout('R'), a = blockObject(0, 'X', first), b = blockObject(0, 'X', second);
    lay.parts = { a, b }; lay.placed = [{ ...LD.objectPlacement(a), partId: 'a' }, ...Array.from({ length: copies }, (_, k) => ({ ...LD.objectPlacement(b), partId: 'b', x: 300 + k * 100 }))];
    return { lay, a, b, view: LD.objectDoc(lay) };
  };
  const plain = (r) => ({ X: block([circle(0, 0, r)]) });
  // three placements of one clashing part: one copy
  const three = setup(plain(5), plain(7), 3);
  assert.deepEqual(three.view.raw.entities.map(nameOf), ['X', 'X_2', 'X_2', 'X_2']);
  assert.deepEqual(Object.keys(three.view.raw.blocks), ['X', 'X_2']);
  // a nested clash: the reused copy also needs the nested copy to match
  const nest = (r) => ({ X: block([insert('Y', 0, 0)]), Y: block([circle(0, 0, r)]) });
  const deep = setup(nest(5), nest(7), 2);
  assert.deepEqual(deep.view.raw.entities.map(nameOf), ['X', 'X_2', 'X_2']);
  assert.deepEqual(Object.keys(deep.view.raw.blocks).sort(), ['X', 'X_2', 'Y', 'Y_2']);
  // a grip edit on the renamed block object
  for (const [label, s, own] of [['plain', setup(plain(5), plain(7)), ['X']], ['nested', setup(nest(5), nest(7)), ['X', 'Y']]]) {
    const { lay, b, view } = s, eb = view.raw.entities[1], widthBefore = b.w, blocksBefore = structuredClone(b.raw.blocks);
    assert.equal(nameOf(eb), 'X_2', label);
    const [, x, y] = gripPts(eb).find((g) => g[0] === 'i');
    assert.ok(LD.objectReplace(lay, view, eb, GR.dragGrip(eb, 'i', [x + 5, y]).ent, () => 'n1'), label);
    const now = lay.parts[lay.placed[1].partId];
    assert.notEqual(now, b, label + ': a new part');
    assert.equal(R(now.w), R(widthBefore), label + ': width kept');
    assert.deepEqual(Object.keys(now.raw.blocks).sort(), own, label + ': the part keeps its own block names');
    assert.equal(nameOf(now.raw.entities[0]), 'X', label);
    assert.deepEqual({ ...now.raw.blocks }, blocksBefore, label + ': block contents unchanged');
    const again = LD.objectDoc(lay);
    assert.deepEqual(again.raw.entities.map(nameOf), ['X', 'X_2'], label + ': renamed again for the view');
    assert.equal(R(LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay)))).placed.length), 2, label + ': saves');
  }
  // a nested DIMENSION block is renamed with its owner
  const dim = (len) => ({ X: block([entity('DIMENSION', [[2, '*D1'], [70, 0]]), circle(0, 0, 3)]), '*D1': block([line(0, 0, len, 0), line(0, 0, 0, 3)]) });
  const d = setup(dim(20), dim(30));
  assert.equal(d.view.raw.entities.length, 2);
  assert.deepEqual(d.view.raw.entities.map(nameOf), ['X', 'X_2']);
  assert.equal(nameOf(d.view.raw.blocks.X_2.entities[0]), '*D1_2');
  assert.deepEqual(d.view.raw.blocks['*D1_2'], dim(30)['*D1']);
  assert.deepEqual(d.view.raw.blocks['*D1'], dim(20)['*D1']);
  assert.equal(nameOf(d.b.raw.blocks.X.entities[0]), '*D1', 'the part is unchanged');
});

test('TODO 171: a block object is one INSERT in objectDoc with the insertion grip + one per attribute, for every placement', () => {
  for (const nAttr of [0, 1, 2]) for (const [label, over] of [['plain', {}], ['rotated 30', { rot: 30 }], ['scaled 2', { sc: 2 }], ['mirrored X', { mirrorX: true }]]) {
    const lay = LD.newLayout('B'), part = blockObject(nAttr), p = { ...LD.objectPlacement(part), x: 300, y: 200, ...over };
    lay.parts.b1 = part; lay.placed.push(p);
    const v = LD.objectDoc(lay), what = `${nAttr} attributes, ${label}`;
    assert.equal(v.raw.entities.length, 1, what); assert.equal(v.raw.entities[0].type, 'INSERT', what); assert.ok(v.raw.blocks.B1, what);
    const g = gripPts(v.raw.entities[0], Number(v.raw.header.$ATTMODE));
    assert.deepEqual(g.map((x) => x[0]), ['i', ...[...Array(nAttr).keys()].map((k) => 'a' + k)], what);
    const want = [[10, 100], [17, 100], [17, 90]].slice(0, nAttr + 1).map(([x, y]) => bakedAt(part, p, x, y));
    assert.deepEqual(g.map((x) => [x[1], x[2]]), want, what);
  }
});

test('TODO 171: the layout\'s attribute display mode follows into the grips; a nested block, and a locked block object', () => {
  const lay = LD.newLayout('B'), part = blockObject(2);
  part.raw.entities[0].kids[1].c.push(70); part.raw.entities[0].kids[1].v.push('1');       // T1 is invisible
  lay.parts.b1 = part; lay.placed.push(LD.objectPlacement(part));
  for (const [mode, ids] of [[0, ['i']], [1, ['i', 'a0']], [2, ['i', 'a0', 'a1']]]) {
    lay.s.attmode = mode;
    const v = LD.objectDoc(lay);
    assert.deepEqual(GR.gripsOf(v.raw.entities[0], Number(v.raw.header.$ATTMODE)).map((g) => g.id), ids, 'attmode ' + mode);
  }
  assert.notEqual(LD.objectSig(lay, () => false), (lay.s.attmode = 1, LD.objectSig(lay, () => false)), 'the mode is in the signature');
  const nest = LD.newLayout('N'), outer = LD.objectPart('n1', 'Nest', { ...insert('B2', 0, 0), kids: [] }, newDoc(4).layers, {},
    { B2: { base: [0, 0], xref: false, entities: [insert('B1', 0, 0)] }, B1: { base: [0, 0], xref: false, entities: [circle(0, 0, 5)] } });
  nest.parts.n1 = outer; nest.placed.push({ ...LD.objectPlacement(outer), rot: 90 });
  const nv = LD.objectDoc(nest);
  assert.equal(nv.raw.entities.length, 1); assert.deepEqual(Object.keys(nv.raw.blocks).sort(), ['B1', 'B2'], 'the nested block comes along');
  lay.placed[0].lock = true;
  const lv = LD.objectDoc(lay);
  assert.ok(lv.lockedEnts.has(lv.raw.entities[0]), 'a locked block object is in lockedEnts (no grips)');
});

test('TODO 171: a part placed twice, one attribute moved: only that placed object changes, and it survives a save and reopen', () => {
  const lay = LD.newLayout('B'), part = blockObject(2);
  lay.parts.b1 = part; lay.placed.push(LD.objectPlacement(part), { ...LD.objectPlacement(part), x: 400, y: 300, rot: 90 });
  const v = LD.objectDoc(lay), before = v.raw.entities.map((e) => gripPts(e)), other = v.raw.entities[0];
  const [, x, y] = gripPts(v.raw.entities[1]).find((g) => g[0] === 'a1');
  const moved = GR.dragGrip(v.raw.entities[1], 'a1', [x + 5, y + 8]).ent;
  assert.ok(LD.objectReplace(lay, v, v.raw.entities[1], moved, () => 'n1'));
  assert.equal(lay.placed[0].partId, 'b1', 'the other copy keeps its part'); assert.notEqual(lay.placed[1].partId, 'b1');
  const check = (l, what) => {
    const w = LD.objectDoc(l), g = w.raw.entities.map((e) => gripPts(e));
    assert.deepEqual(g[0], before[0], what + ': the other copy is unchanged'); assert.equal(w.raw.entities.length, 2, what);
    assert.deepEqual(g[1].map((a) => a[0]), ['i', 'a0', 'a1'], what);
    assert.deepEqual(g[1][0].slice(1), before[1][0].slice(1), what + ': the insertion point stayed'); assert.deepEqual(g[1][1].slice(1), before[1][1].slice(1), what + ': so did the other attribute');
    assert.deepEqual(g[1][2].slice(1), [R(x + 5), R(y + 8)], what + ': the attribute is where it was dropped');
  };
  check(lay, 'in the layout');
  check(LD.layoutFromRaw(readDxf(writeDxf(LD.layoutRaw(lay)))), 'after save and reopen');
  assert.equal(other, LD.objectDoc(lay).raw.entities[0], 'the unchanged copy is the same entity object');
});

test('TODO 171 review: a changed INSERT sent through objectCommit stays a placed block object (same blocks, attributes kept); a line gets no blocks', () => {
  const nested = { B2: { base: [0, 0], xref: false, entities: [insert('B1', 0, 0)] }, B1: { base: [0, 0], xref: false, entities: [circle(0, 0, 5)] } };
  for (const [what, name, blocks, nAttr] of [['plain block', 'B1', undefined, 0], ['nested block', 'B2', nested, 0], ['with attributes', 'B1', undefined, 2]]) {
    const lay = LD.newLayout('B'), part = blockObject(nAttr, name, blocks);
    lay.parts.b1 = part; lay.placed.push(LD.objectPlacement(part));
    const v = LD.objectDoc(lay), was = v.raw.entities[0], moved = { ...insert(name, 50, 60), kids: structuredClone(was.kids) };
    LD.objectCommit(lay, v, [moved], () => 'n1');
    assert.equal(lay.placed.length, 1, what); assert.equal(lay.placed[0].partId, 'n1', what);
    assert.deepEqual(Object.keys(lay.parts.n1.raw.blocks).sort(), Object.keys(part.raw.blocks).sort(), what + ': same blocks');
    assert.equal(lay.parts.n1.raw.entities[0].kids.length, nAttr, what + ': attributes kept');
    assert.ok(LD.objectDoc(lay).raw.entities.length === 1 && LD.objectDoc(lay).raw.entities[0].type === 'INSERT', what + ': still placed as a block object');
  }
  const lay = LD.newLayout('L'), o = LD.objectPart('o1', 'Line 1', line(0, 0, 100, 0), LD.layersOf(lay));
  lay.parts.o1 = o; lay.placed.push(LD.objectPlacement(o));
  LD.objectCommit(lay, LD.objectDoc(lay), [line(0, 0, 40, 0)], () => 'n1');
  assert.deepEqual({ ...lay.parts.n1.raw.blocks }, {}, 'a line gets no blocks');
});

test('TODO 248', () => {
  for (const [name, type, shared, occupied] of [
    ['*D1', 'DIMENSION', false],
    ['PD_DIM_1', 'INSERT', false],
    ['PD_DIM_H1', 'INSERT', false],
    ['PD_DIM_H1', 'INSERT', true],
    ['PD_DIM_H1', 'INSERT', true, true],
  ]) {
    const lay = LD.newLayout(name);
    for (const [id, len, y] of [['a', 10, 0], ['b', 25, 40]].slice(0, shared ? 1 : 2)) {
      const raw = newDoc(4);
      addBlock(raw, name, [line(0, y, len, y)]);
      const ent = type === 'DIMENSION' ? entity(type, [[2, name], [70, 0]]) : insert(name, 0, 0);
      lay.parts[id] = LD.objectPart(id, id, ent, raw.layers, raw.header, raw.blocks);
    }
    lay.placed = ['a', shared ? 'a' : 'b'].map((id) => LD.objectPlacement(lay.parts[id]));
    if (occupied) {
      const raw = newDoc(4);
      for (const n of ['pd_dim_h1', 'PD_DIM_H2']) addBlock(raw, n, [line(0, 0, 1, 1)]);
      addEntities(raw, line(0, 100, 1, 101));
      lay.parts.source = LD.makePart('source', 'Reserved', raw, 1);
      lay.placed.push(LD.objectPlacement(lay.parts.source));
    }
    const before = structuredClone(lay.parts), raw = LD.layoutRaw(lay);
    const names = raw.entities.filter((e) => e.type === type && e.layer !== 'Parts').map((e) => e.r.v[e.r.c.indexOf(2)]);
    const count = shared ? 1 : 2;
    assert.equal(Object.keys(raw.blocks).filter((n) => n !== LD.LAYOUT_BLOCK).length, count + (occupied ? 3 : 0), name + ': one block per distinct dimension');
    assert.equal(new Set(names).size, count, name + ': references keep distinct dimensions');
    assert.equal(names.length, 2);
    assert.equal(names[0], occupied ? 'PD_DIM_H3' : name, name + ': first free name ignores case and skips taken numbers');
    assert.equal(names[1], shared ? names[0] : name.replace(/1$/, '2'));
    assert.ok(names.every((n) => raw.blocks[n]), name + ': every reference has a block');
    assert.deepEqual(lay.parts, before, name + ': saving leaves source entities untouched');
    const back = LD.layoutFromRaw(readDxf(writeDxf(raw)));
    assert.equal(back.placed.filter((p) => back.parts[p.partId].obj).length, 2);
    const geometry = (l) => l.placed.filter((p) => l.parts[p.partId].obj).map((p) => l.parts[p.partId].fl.items.map((it) => [it.k, it.b]));
    assert.deepEqual(geometry(back), geometry(lay), name + ': reopened dimensions keep their geometry');
  }
});

test('TODO 235: damaged layout settings open with defaults, never throw', () => {
  const open = (edit) => {
    const raw = LD.layoutRaw(sample()), meta = LD.readMeta(raw), ent = raw.blocks[LD.LAYOUT_BLOCK].entities;
    edit(meta, raw);
    ent[0].r.v[ent[0].r.c.indexOf(1)] = btoa(JSON.stringify(meta)); ent.length = 1;
    return LD.layoutFromRaw(raw, 'Damaged');
  };
  const cases = [
    ['s null', (m) => { m.s = null; }, (l) => { assert.deepEqual(l.s, { ...LD.cleanSettings({}), attmode: l.s.attmode }); assert.deepEqual(Object.keys(l.parts).sort(), ['a', 'b']); }],
    ['s string', (m) => { m.s = 'x'; }, (l) => assert.equal(l.s.sheetW, LD.DEFAULTS.sheetW)],
    ['parts null', (m) => { m.parts = null; }, (l) => { assert.deepEqual(l.parts, {}); assert.equal(l.s.rows, sample().s.rows); }],       // the layout stays, with no parts
    ['parts object', (m) => { m.parts = {}; }, (l) => { assert.deepEqual(l.parts, {}); assert.deepEqual(l.placed, []); }],
    ['block without entities', (m, raw) => { delete raw.blocks[m.parts[0].block].entities; }, (l) => assert.deepEqual(Object.keys(l.parts), ['b'])],
    ['rows 357', (m) => { m.s.rows = 357; }, (l) => assert.equal(l.s.rows, 357)],       // Fit to sheet can give this; it must read back as saved
    ['rows 500', (m) => { m.s.rows = 500; }, (l) => assert.equal(l.s.rows, 500)],
    ['rows 501', (m) => { m.s.rows = 501; }, (l) => assert.equal(l.s.rows, 500)],
    ['rows 1e9', (m) => { m.s.rows = 1e9; }, (l) => assert.equal(l.s.rows, 500)],
    ['cols 1e9', (m) => { m.s.cols = 1e9; }, (l) => assert.equal(l.s.cols, 500)],
    ['null part', (m) => { m.parts.unshift(null); }, (l) => { assert.deepEqual(Object.keys(l.parts).sort(), ['a', 'b']); assert.equal(l.s.rows, sample().s.rows); }],
    ['no raw.header', (m, raw) => { delete raw.header; }, (l) => assert.equal(l, null)],       // good metadata, the outer catch: a plain drawing
    ['cols -5', (m) => { m.s.cols = -5; }, (l) => assert.equal(l.s.cols, 1)],
    ['good file', () => {}, (l) => { assert.deepEqual(l.s, sample().s); assert.deepEqual(Object.keys(l.parts).sort(), ['a', 'b']); }],
  ];
  for (const [what, edit, check] of cases) {
    let lay;
    assert.doesNotThrow(() => { lay = open(edit); }, what);
    check(lay);
  }
  assert.equal(LD.layoutFromRaw({ header: {}, blocks: { [LD.LAYOUT_BLOCK]: {} } }), null, 'anything else that throws: not a layout');
});

test('366: status bar text counts placed parts and those with any outline off the sheet', () => {
  // `off` as app.js update() stores it on each placement
  const stored = (of = lay) => LD.placedAll(of).map((p) => ({ ...p, off: P.offSheet(of.parts[p.partId], p, lay.s.sheetW, lay.s.sheetH) }));
  const lay = LD.newLayout('Count'), text = () => LD.partCountText(lay, stored());
  Object.assign(lay.s, { sheetW: 400, sheetH: 300, gripBottom: 20, gapX: 0, gapY: 0 });
  assert.equal(text(), 'Parts: 0');
  lay.parts.a = LD.makePart('a', 'Plate', plate(100, 100));
  lay.placed.push(placement1('a', 0, 0));                  // fully in (and in the bottom gripper: still on the sheet)
  assert.equal(text(), 'Parts: 1');
  lay.placed.push(placement1('a', 350, 100));              // partly out
  assert.equal(text(), 'Parts: 2 · 1 off sheet');
  lay.placed.push(placement1('a', 900, 100));              // fully out
  assert.equal(text(), 'Parts: 3 · 2 off sheet');
  lay.parts.o = { ...lay.parts.a, id: 'o', obj: true };    // a drawn object is not a part, on or off the sheet
  lay.placed.push(placement1('o', 900, 100));
  assert.equal(text(), 'Parts: 3 · 2 off sheet');
  lay.placed = []; lay.s.gripBottom = 0; lay.s.gridPart = 'a';
  const copies = LD.placedAll(lay).length;
  assert.ok(copies > 1);
  assert.equal(text(), `Parts: ${copies}`);                 // every grid copy counts 1
  lay.s.sheetW = 50;                                        // the same copies against a narrower sheet
  assert.equal(LD.partCountText(lay, stored({ ...lay, s: { ...lay.s, sheetW: 400 } })), `Parts: ${copies} · ${copies} off sheet`);
  assert.equal(LD.partCountText(lay, LD.placedAll({ ...lay, s: { ...lay.s, sheetW: 400 } })), `Parts: ${copies}`, 'only the stored p.off counts: nothing is worked out again');
});

test('TODO 420: the Auto plan stamp changes with the parts, the grid, the sheet size, the grippers and the jumbo', () => {
  const stampAfter = (change) => { const lay = sample(); change(lay); return LD.planStamp(lay, Object.values(lay.parts)); };
  const base = stampAfter(() => {});
  assert.equal(stampAfter(() => {}), base);
  const changes = {
    'grid part': (l) => { l.s.gridPart = 'b'; }, 'grid off': (l) => { l.s.gridPart = null; }, 'grid columns': (l) => { l.s.cols = 2; },
    'placed moved': (l) => { l.placed[0].x += 1; }, 'placed mirrored': (l) => { l.placed[0].mirrorX = false; }, 'placed added': (l) => { l.placed.push(placement1('b', 0, 0, 0)); },
    'sheet width': (l) => { l.s.sheetW += 1; }, 'sheet height': (l) => { l.s.sheetH += 1; },
    ...Object.fromEntries(['gripTop', 'gripRight', 'gripBottom', 'gripLeft', 'jumboL', 'jumboW', 'rollW'].map((k) => [k, (l) => { l.s[k] = (l.s[k] || 0) + 1; }])),
  };
  for (const [what, change] of Object.entries(changes)) assert.notEqual(stampAfter(change), base, what);
  // an empty layout that gets its first part as the grid: the same parts are on offer before and after
  const lay = LD.newLayout('Empty'), offer = [sample().parts.a], before = LD.planStamp(lay, offer);
  lay.parts.a = offer[0]; lay.s.gridPart = 'a';
  assert.notEqual(LD.planStamp(lay, offer), before);
});

console.log(n + ' tests passed');
