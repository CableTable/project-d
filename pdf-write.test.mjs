// pdf-write.js and pdf-export.js — the file's structure, page sizes, mirror, separations, tiles, text, no NaN.   node pdf-write.test.mjs
const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const fs = await import('node:fs');
const D = await import('./web/drawing.js');
const P = await import('./web/pdf-write.js');
const X = await import('./web/pdf-export.js');
const { unitFactor, startHidden, shownItems, itemVisible } = await import('./web/doc.js');

const near = (a, b, tol = 1e-3, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} ${a} !~ ${b}`);
const load = (f) => { const raw = D.readDxf(D.decodeDxf(fs.readFileSync('fixtures/' + f))); const fl = D.flatten(raw); return { raw, fl }; };
const srcOf = (f, extra = {}) => {
  const { fl } = load(f);
  return { fl, factor: unitFactor(fl.units), off: startHidden(fl), sheetW: 1000, sheetH: 700, name: f.replace(/\.dxf$/, ''), date: '17-10-2026', ...extra };
};
const text = (bytes) => Buffer.from(bytes).toString('latin1');
const mediaBoxes = (t) => [...t.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
const content = (t, i) => [...t.matchAll(/stream\n([\s\S]*?)endstream/g)].map((m) => m[1])[i];
const pagesOf = (plan) => plan.pages.map((_, i) => plan.build(i));

test('contour colour and linetypes print before and after DXF save', async () => {
  const W = await import('./web/dxf-write.js');
  for (const defined of [false, true]) {
    const raw = W.newDoc(); W.addLayer(raw, 'Contour', { aci: 3 });
    if (defined) raw.ltypes = { DASHED: { pattern: [7, -4] }, DOT: { pattern: [0, -4] } };
    raw.entities = [W.line(10, 10, 50, 10, { layer: 'Contour', aci: 1, lt: 'DASHED' }),
      W.line(10, 20, 50, 20, { layer: 'Contour', aci: 1, lt: 'DOT' })];
    for (const doc of [raw, D.readDxf(W.writeDxf(raw))]) {
      const fl = D.flatten(doc);
      const plan = X.planPdf({ fl, factor: 1, off: new Set(), sheetW: 100, sheetH: 100 }, { page: 'sheet', separate: false, black: false });
      const cmds = plan.build(0).cmds;
      assert.ok(cmds.some((c) => c[0] === 'd' && c[1].length === 2 && c[1][0] > c[1][1]), 'dashes');
      assert.equal(cmds.some((c) => c[0] === 'd' && c[1].length === 2 && c[1][0] < c[1][1]), defined || doc === raw, 'a tiny DOT read from a file prints solid');
      assert.ok(text(plan.bytes()).includes('1 0 0 RG'), 'red ink');
    }
  }
});

test('contour Red and ByLayer colours print before and after DXF save', async () => {
  const W = await import('./web/dxf-write.js');
  for (const [aci, operator] of [[1, '1 0 0 RG'], [256, '0 1 0 RG']]) {
    const raw = W.newDoc(); W.addLayer(raw, 'Contour', { aci: 3 });
    W.addEntities(raw, W.line(10, 10, 50, 10, { layer: 'Contour', aci }));
    for (const doc of [raw, D.readDxf(W.writeDxf(raw))]) {
      const plan = X.planPdf({ fl: D.flatten(doc), factor: 1, off: new Set(), sheetW: 100, sheetH: 100 },
        { page: 'sheet', separate: false, black: false, strip: false });
      assert.ok(content(text(plan.bytes()), 0).includes(operator), `ACI ${aci}: ${operator}, ${doc === raw ? 'before' : 'after'} DXF save`);
    }
  }
});

test('structure: header, objects, xref offsets, trailer, page count', () => {
  const plan = X.planPdf(srcOf('sample.dxf'), { page: 'sheet', separate: true });
  const t = text(plan.bytes());
  assert.ok(t.startsWith('%PDF-1.4\n'));
  assert.ok(t.endsWith('%%EOF\n'));
  const xrefAt = Number(t.match(/startxref\n(\d+)\n%%EOF/)[1]);
  assert.equal(t.slice(xrefAt, xrefAt + 4), 'xref');
  const size = Number(t.match(/\/Size (\d+)/)[1]);
  const lines = t.slice(xrefAt).split('\n').slice(2, 2 + size);           // "0000000000 65535 f " then the objects
  assert.equal(lines.length, size);
  assert.equal(lines[0], '0000000000 65535 f ');
  lines.slice(1).forEach((l, i) => {
    assert.equal(l.length, 19);
    const at = Number(l.slice(0, 10));
    assert.ok(t.startsWith(`${i + 1} 0 obj\n`, at), `object ${i + 1} is at ${at}`);
  });
  assert.equal(Number(t.match(/\/Count (\d+)/)[1]), plan.count);
  assert.equal((t.match(/\/Type \/Page /g) || []).length, plan.count);
  // each stream's /Length is its real length
  for (const m of t.matchAll(/\/Length (\d+)>>\nstream\n([\s\S]*?)endstream/g)) assert.equal(Number(m[1]), m[2].length);
  for (const m of t.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)endstream/g)) assert.equal(Number(m[1]), m[2].length);
  assert.ok(/^[\x00-\x7f]*$/.test(t.slice(t.indexOf('2 0 obj'))), 'ASCII after the header');
});

test('1:1: the MediaBox is the sheet in points, exactly', () => {
  for (const [w, h] of [[1000, 700], [297, 210], [1189, 841], [123.456, 78.9]]) {
    const plan = X.planPdf(srcOf('sample.dxf', { sheetW: w, sheetH: h }), { page: 'sheet', separate: false });
    const [bw, bh] = mediaBoxes(text(plan.bytes()))[0];
    near(bw / P.MM, w, 0.001, 'width'); near(bh / P.MM, h, 0.001, 'height');
  }
  near(P.MM * 25.4, 72, 1e-9);
});

test('the same input gives the same bytes', () => {
  const a = X.planPdf(srcOf('sample.dxf'), {}).bytes(), b = X.planPdf(srcOf('sample.dxf'), {}).bytes();
  assert.deepEqual(a, b);
});

test('no NaN or Infinity in any mode, on any fixture', () => {
  for (const f of ['sample.dxf', 'inch.dxf', 'many-layers.dxf']) {
    for (const page of ['sheet', 'tile', 'check']) for (const mirror of [false, true]) for (const negative of [false, true]) for (const separate of [false, true]) {
      const t = text(X.planPdf(srcOf(f), { page, mirror, negative, separate }).bytes());
      assert.ok(!/NaN|Infinity|undefined|e\+|e-\d/.test(t), `${f} ${page} ${mirror} ${negative} ${separate}`);
    }
  }
});

test('mirror flips x across the sheet width', () => {
  const src = srcOf('sample.dxf', { sheetW: 400 });
  const o = { page: 'sheet', separate: false, strip: false, crop: false, reg: false, black: true };
  const plain = X.planPdf(src, { ...o, mirror: false }).build(0), flipped = X.planPdf(src, { ...o, mirror: true }).build(0);
  const pts = (pg) => pg.cmds.filter((c) => c[0] === 'm' || c[0] === 'l').map((c) => [c[1], c[2]]);
  const a = pts(plain), b = pts(flipped);
  assert.equal(a.length, b.length); assert.ok(a.length > 20);
  a.forEach((p, i) => { near(b[i][0], 400 - p[0], 1e-9); near(b[i][1], p[1], 1e-9); });
  assert.notEqual(text(X.planPdf(src, { ...o, mirror: false }).bytes()), text(X.planPdf(src, { ...o, mirror: true }).bytes()));
});

test('mirror also mirrors the text matrix (the page is one mirrored film)', () => {
  const src = srcOf('sample.dxf');
  const a = X.planPdf(src, { page: 'sheet', separate: false, mirror: false, strip: true }).build(0).cmds.filter((c) => c[0] === 'T');
  const b = X.planPdf(src, { page: 'sheet', separate: false, mirror: true, strip: true }).build(0).cmds.filter((c) => c[0] === 'T');
  assert.equal(a.length, b.length); assert.ok(a.length > 0);
  assert.ok(a.every((c) => c[1][0] > 0)); assert.ok(b.every((c) => c[1][0] < 0));
});

test('separations: one page per layer with something on it, each named, in black', () => {
  const src = srcOf('sample.dxf');
  const plan = X.planPdf(src, { page: 'sheet', separate: true, black: false, crop: true, reg: true });
  const shown = shownItems(src.fl).filter((it) => itemVisible(it, src.off));
  const names = src.fl.layers.filter((l, i) => shown.some((it) => it.L[0] === i)).map((l) => l.name);
  assert.deepEqual(plan.pages.map((p) => p.layer), names);
  assert.equal(plan.count, names.length);
  const one = X.planPdf(src, { page: 'sheet', separate: false });
  assert.equal(one.count, 1);
  const black = X.planPdf(src, { page: 'sheet', separate: true, black: true, crop: true, reg: true });
  for (const pg of pagesOf(black)) for (const c of pg.cmds) if (c[0] === 'RG' || c[0] === 'rg') assert.deepEqual(c.slice(1), [0, 0, 0]);
  // with colours on, some layer prints in colour
  assert.ok(pagesOf(plan).some((pg) => pg.cmds.some((c) => c[0] === 'RG' && (c[1] !== c[2] || c[2] !== c[3]))));
  // every page carries the marks and its own layer name in the strip
  const t = text(black.bytes());
  names.forEach((n, i) => assert.ok(content(t, i).includes(`(sample \\267 17-10-2026 \\267 ${n.toUpperCase()} \\267 ${i + 1}/${names.length})`), n));
  const mk = (pg) => pg.cmds.filter((c) => c[0] === 'c').length;
  assert.ok(pagesOf(black).every((pg) => mk(pg) >= 16), 'registration circles on every page');
  // hidden layers are left out
  const hid = new Set([...src.off, 0]);
  assert.equal(X.planPdf({ ...src, off: hid }, { separate: true }).count, names.length - (names.includes(src.fl.layers[0].name) ? 1 : 0));
});

test('layers named in hide are not artwork', () => {
  const src = srcOf('sample.dxf');
  const all = X.planPdf(src, { separate: true }).pages.map((p) => p.layer);
  const some = X.planPdf({ ...src, hide: [all[0].toLowerCase()] }, { separate: true }).pages.map((p) => p.layer);
  assert.deepEqual(some, all.slice(1));
});

test('negative: a black page, white art, white marks', () => {
  const pg = X.planPdf(srcOf('sample.dxf'), { page: 'sheet', separate: false, negative: true, black: true }).build(0);
  assert.deepEqual(pg.cmds.slice(0, 5).map((c) => c[0]), ['rg', 'm', 'l', 'l', 'l']);
  assert.deepEqual(pg.cmds[0].slice(1), [0, 0, 0]);
  const strokes = pg.cmds.filter((c) => c[0] === 'RG');
  assert.ok(strokes.length > 0 && strokes.every((c) => c[1] === 1 && c[2] === 1 && c[3] === 1));
});

test('tiling: the page count follows the sheet and the paper; every tile has a label and an overlap', () => {
  const g = X.tileGrid(1000, 700, 420, 297), gp = X.tileGrid(1000, 700, 297, 420);
  assert.deepEqual([g.cols, g.rows], [3, 3]);                              // 404 × 281 tiles, 10 mm overlap: ceil(990 / 394) = 3, ceil(690 / 271) = 3
  assert.deepEqual([gp.cols, gp.rows], [4, 2]);                            // portrait: 8 tiles, fewer, so it is chosen
  assert.deepEqual(X.tileGrid(400, 280, 420, 297), { tw: 404, th: 281, cols: 1, rows: 1 });
  const src = srcOf('sample.dxf');
  const plan = X.planPdf(src, { page: 'tile', tilePaper: 'A3', separate: false });
  assert.equal(plan.count, 8);
  const [bw, bh] = mediaBoxes(text(plan.bytes()))[0];
  near(bw / P.MM, 297); near(bh / P.MM, 420);
  assert.deepEqual([plan.pages[4].tile.col, plan.pages[4].tile.row], [1, 2]);
  assert.ok(content(text(plan.bytes()), 4).includes('Tile 5/8'));
  // A4 landscape: 4 across and 4 down (portrait would be 6 × 3 = 18)
  assert.equal(X.planPdf(src, { page: 'tile', tilePaper: 'A4', separate: false }).count, 16);
  // separations multiply the tiles
  assert.equal(X.planPdf(src, { page: 'tile', separate: true }).count, 8 * X.planPdf(src, { page: 'sheet', separate: true }).count);
  // adjacent tiles overlap by 10 mm: tile 2 starts 10 mm before tile 1 ends
  const a = plan.pages[0]._geo.tile, b = plan.pages[1]._geo.tile;
  near(a.x0 + a.tw - b.x0, X.TILE.overlap);
  // the first row is the sheet's top, the last tile reaches the bottom
  near(plan.pages[0]._geo.tile.y0 + a.th, 700);
  assert.ok(plan.pages[7]._geo.tile.y0 <= 0);
  // a sheet that fits is one tile
  assert.equal(X.planPdf(srcOf('sample.dxf', { sheetW: 300, sheetH: 200 }), { page: 'tile', separate: false }).count, 1);
});

test('check print: fitted to the paper at a stated scale, with a title block', () => {
  const f = X.checkFit(1000, 700, 297, 210);
  near(f.s, Math.min((297 - 20) / 1000, (210 - 20 - 22) / 700));
  assert.equal(X.scaleText(0.25), '1 : 4'); assert.equal(X.scaleText(1 / 3), '1 : 3'); assert.equal(X.scaleText(0.2976), '1 : 3.36'); assert.equal(X.scaleText(2), '2 : 1');
  const plan = X.planPdf(srcOf('sample.dxf'), { page: 'check', checkPaper: 'A4', separate: false, mirror: true, negative: true });
  assert.equal(plan.count, 1);
  const [bw, bh] = mediaBoxes(text(plan.bytes()))[0];
  near(bw / P.MM, 297); near(bh / P.MM, 210);
  const c = content(text(plan.bytes()), 0);
  assert.ok(c.includes('(Scale 1 : ') && c.includes('Check print'));
  assert.equal(plan.pages[0].scale, X.checkFit(1000, 700, 297, 210).s);
  // film options do not apply to a check print: no black page
  assert.notEqual(plan.build(0).cmds[0][0], 'rg');
  // a tall sheet goes on a portrait page
  const tall = X.planPdf(srcOf('sample.dxf', { sheetW: 300, sheetH: 900 }), { page: 'check', separate: false }).pages[0];
  assert.ok(tall.h > tall.w);
});

test('margins per side (TODO 217): Standard is today\'s 8 / 10 mm, Office printer 5 mm grows the printable area by 3 mm / 5 mm a side', () => {
  const office = X.OFFICE_MARGINS;
  assert.deepEqual(X.marginsOf({ page: 'tile' }), { top: 8, right: 8, bottom: 8, left: 8 });
  assert.deepEqual(X.marginsOf({ page: 'check' }), { top: 10, right: 10, bottom: 10, left: 10 });
  assert.deepEqual(X.marginsOf({ page: 'check', margins: { top: 'x', left: -4, right: 99 } }), { top: 10, right: 99, bottom: 10, left: 0 });   // junk → Standard's side; large margins reach printable-area validation
  // Standard gives today's tile count and check scale
  assert.deepEqual(X.tileGrid(1000, 700, 420, 297, X.marginsOf({ page: 'tile' })), X.tileGrid(1000, 700, 420, 297));
  const src = srcOf('sample.dxf');
  assert.equal(X.planPdf(src, { page: 'tile', tilePaper: 'A3', separate: false, margins: undefined }).count, 8);
  near(X.planPdf(src, { page: 'check', separate: false }).pages[0].scale, X.checkFit(1000, 700, 297, 210).s);
  // Office printer: the tile is 3 mm bigger a side, the check print is bigger
  const t = X.tileGrid(1000, 700, 420, 297, office);
  assert.deepEqual([t.tw, t.th], [410, 287]);
  const plan = X.planPdf(src, { page: 'tile', tilePaper: 'A3', separate: false, margins: office });
  assert.equal(plan.pages[0]._geo.tile.tw, 287);                           // the portrait page (fewer tiles) is picked: 297 − 10
  assert.ok(plan.pages[0]._geo.tile.th > 400);
  const std = X.checkFit(1000, 700, 297, 210), off = X.checkFit(1000, 700, 297, 210, true, office);
  assert.ok(off.s > std.s);
  near(off.s, Math.min((297 - 10) / 1000, (210 - 10 - 22) / 700));
  assert.ok(X.planPdf(src, { page: 'check', separate: false, margins: office }).pages[0].scale > std.s);
  // each side on its own: a 20 mm left margin moves the art 20 − 8 = 12 mm right and narrows the tile by 12
  const lop = X.planPdf(src, { page: 'tile', tilePaper: 'A3', separate: false, margins: { top: 8, right: 8, bottom: 8, left: 20 } });
  assert.equal(lop.pages[0]._geo.tile.tw, X.planPdf(src, { page: 'tile', tilePaper: 'A3', separate: false }).pages[0]._geo.tile.tw - 12);
  assert.ok(text(lop.bytes()).length > 0);
  // the 1:1 sheet page has no margin
  assert.deepEqual(X.planPdf(src, { page: 'sheet', separate: false, margins: { top: 40, right: 40, bottom: 40, left: 40 } }).pages.map((p) => [p.w, p.h]), X.planPdf(src, { page: 'sheet', separate: false }).pages.map((p) => [p.w, p.h]));
});

test('TODO 217: custom tile labels follow the bottom margin; Standard and sheet output stay unchanged', () => {
  const src = srcOf('sample.dxf');
  for (const bottom of [0, 2, 5, 20]) {
    const plan = X.planPdf(src, { page: 'tile', margins: { ...X.OFFICE_MARGINS, bottom } });
    for (let i = 0; i < plan.count; i++) {
      const label = plan.build(i).cmds.find((c) => c[0] === 'T' && c[2].startsWith('Tile '));
      assert.equal(label[1][5], Math.max(1.5, bottom / 2));
    }
  }
  const std = X.planPdf(src, { page: 'tile' }).build(0).cmds.find((c) => c[0] === 'T' && c[2].startsWith('Tile '));
  assert.equal(std[1][5], 2.6);
  assert.deepEqual(X.planPdf(src, { page: 'sheet', margins: X.OFFICE_MARGINS }).bytes(), X.planPdf(src, { page: 'sheet' }).bytes());
});

test('TODO 217: no printable area or room for tile overlap is refused; a valid orientation still works', () => {
  const src = srcOf('sample.dxf');
  for (const page of ['tile', 'check']) {
    const paper = page === 'tile' ? { tilePaper: 'A4' } : { checkPaper: 'A4' };
    assert.throws(() => X.planPdf(src, { page, ...paper, margins: { top: 150, right: 150, bottom: 150, left: 150 } }), /no printable area/);
  }
  assert.throws(() => X.planPdf(src, { page: 'tile', tilePaper: 'A4', margins: { top: 0, bottom: 0, left: 145, right: 145 } }), /no printable area/);
  assert.ok(X.planPdf(src, { page: 'check', margins: { top: 100, bottom: 100, left: 0, right: 0 } }).pages[0].scale > 0);
});

test('text: escaping, WinAnsi, widths', () => {
  assert.equal(P.pdfString(P.winAnsi('a (b) c\\d')), '(a \\(b\\) c\\\\d)');
  assert.equal(P.pdfString(P.winAnsi('Ø12 ± 0.1° é')), '(\\330' + '12 \\261 0.1\\260 \\351)');
  assert.equal(P.winAnsi('⌀6'), 'Ø6');
  assert.equal(P.winAnsi('ā'), 'a');
  assert.equal(P.winAnsi('日本'), '??');
  assert.equal(P.winAnsi('€'), '\x80');
  assert.equal(P.winAnsi('a\tb\nc'), 'a b c');
  near(P.textWidthEm('Hello'), (722 + 556 + 222 + 222 + 556) / 1000, 1e-9);
  // a drawing's text with parentheses stays a valid string
  const pg = new P.Page(100, 100);
  pg.text([3, 0, 0, 3, 5, 5], P.winAnsi('R(5) \\ end'));
  const t = text(P.writePdf([pg]));
  assert.ok(t.includes('(R\\(5\\) \\\\ end) Tj'));
  assert.equal(P.num(NaN), '0'); assert.equal(P.num(-0.00001), '0'); assert.equal(P.num(1.23456789, 3), '1.235');
});

test('arcs and circles are Béziers that stay on the circle', () => {
  // a DXF circle of radius 50 at 100,100, no marks: 4 curves, every end point 50 from the centre
  const doc = D.readDxf('0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n8\n0\n10\n100\n20\n100\n40\n50\n0\nENDSEC\n0\nEOF\n');
  const fl = D.flatten(doc);
  const plan = X.planPdf({ fl, factor: 1, off: new Set(), sheetW: 300, sheetH: 300, name: 'c', date: '' }, { page: 'sheet', separate: false, strip: false, crop: false, reg: false, mirror: false });
  const cs = plan.build(0).cmds.filter((c) => c[0] === 'c');
  assert.equal(cs.length, 4);
  for (const c of cs) near(Math.hypot(c[5] - 100, c[6] - 100), 50, 1e-9);
});

test('independent check with pdfjs-dist: page count and size', async () => {
  let pdfjs;
  try { pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); } catch { return; }
  const plan = X.planPdf(srcOf('sample.dxf'), { page: 'tile', tilePaper: 'A3', separate: true });
  const doc = await pdfjs.getDocument({ data: plan.bytes(), verbosity: 0 }).promise;
  assert.equal(doc.numPages, plan.count);
  const pg = await doc.getPage(1);
  const [x0, y0, x1, y1] = pg.view;
  near((x1 - x0) / P.MM, 297, 0.01); near((y1 - y0) / P.MM, 420, 0.01);
  const tc = await (await doc.getPage(1)).getTextContent();
  assert.ok(tc.items.some((it) => /Tile 1\/8 /.test(it.str)), 'label text is readable');
  const one = await pdfjs.getDocument({ data: X.planPdf(srcOf('sample.dxf'), { page: 'sheet', separate: false }).bytes(), verbosity: 0 }).promise;
  const v = (await one.getPage(1)).view;
  near((v[2] - v[0]) / P.MM, 1000, 0.01); near((v[3] - v[1]) / P.MM, 700, 0.01);
});

// ---- the Part screen's PDF: the drawing and its dimensions on a page of their own
const E = await import('./web/edit.js');
const withDim = () => {
  const { raw } = load('outline.dxf');
  const dim = E.makeDimension([50, 20], [80, 40], 1, raw.blocks), next = E.addDimension(raw, dim);
  const doc = { ...raw, entities: next.entities, blocks: next.blocks };
  return { fl: D.flatten(doc), doc };
};
const partSrc = (extra = {}) => { const { fl } = withDim(); return X.partSource({ fl, factor: 1, off: new Set(), name: 'part', date: '17-10-2026', ...extra }); };
const PTS = 72 / 25.4;

test('part: the source is the drawing\'s box plus a 10 mm border, its corner at the border', () => {
  const s = partSrc();
  near(s.sheetW, 156, 1e-6); near(s.sheetH, 80, 0.5);                       // -20 … 116 by 0 … 60 (the dimension text is inside that)
  near(s.origin[0], -30, 1e-6);
  assert.equal(s.part, true);
  assert.equal(X.partSource({ fl: { items: [], layers: [] }, factor: 1 }), null);
  // hidden layers are not in it
  const { fl } = withDim(), dimLayer = fl.layers.findIndex((l) => l.name === 'Dimensions');
  const without = X.partSource({ fl, factor: 1, off: new Set([dimLayer]) }), full = X.partSource({ fl, factor: 1, off: new Set() });
  assert.ok(without.sheetH <= full.sheetH);
});

test('TODO 214d: part source pads a single horizontal or vertical line, but rejects a point', async () => {
  const W = await import('./web/dxf-write.js');
  for (const [x, y] of [[80, 0], [0, 80], [0, 0]]) {
    const raw = W.newDoc(4); W.addEntities(raw, W.line(20, 20, 20 + x, 20 + y));
    const src = X.partSource({ fl: D.flatten(raw), factor: 1 });
    if (!x && !y) { assert.equal(src, null); continue; }
    assert.ok(src, 'a single line exports');
    assert.ok(src.sheetH > 0);
    assert.deepEqual([src.sheetW, src.sheetH, src.origin], [x + 20, y + 20, [10, 10]]);
  }
});

test('part, page cut to the part at 1:1: the MediaBox is the part plus the border, one page, no film options needed', () => {
  const s = partSrc(), plan = X.planPdf(s, { page: 'sheet', separate: false, mirror: false, crop: false, reg: false, strip: false, black: true });
  assert.equal(plan.count, 1);
  const [mb] = mediaBoxes(text(plan.bytes()));
  near(mb[0], s.sheetW * PTS, 0.01); near(mb[1], s.sheetH * PTS, 0.01);
  near(plan.box[0], 10, 1e-6); near(plan.box[1], 10, 0.5);                  // the art starts at the border
});

test('part: the dimension (its number too) is on the page; the page has no sheet outline and nothing of a layout', () => {
  const plan = X.planPdf(partSrc(), { page: 'sheet', separate: false, mirror: false, crop: false, reg: false, strip: false, black: true });
  const c = content(text(plan.bytes()), 0);
  assert.match(c, /\(36\.06\) Tj/);
  const layoutPlan = X.planPdf(srcOf('outline.dxf'), { page: 'sheet', separate: false, mirror: false, crop: false, reg: false, strip: false });
  assert.ok(!/\(36\.06\)/.test(content(text(layoutPlan.bytes()), 0)));
});

test('part, tiled 1:1: a small part is one tile; a big one is many, each labelled, on A4 or A3', () => {
  assert.equal(X.planPdf(partSrc(), { page: 'tile', tilePaper: 'A4', separate: false }).count, 1);
  const big = { ...partSrc(), sheetW: 1189, sheetH: 841 };
  const a4 = X.planPdf(big, { page: 'tile', tilePaper: 'A4', separate: false }), a3 = X.planPdf(big, { page: 'tile', tilePaper: 'A3', separate: false });
  assert.ok(a4.count > a3.count && a3.count > 1, `${a4.count} A4 pages, ${a3.count} A3 pages`);
  assert.ok(a4.pages.every((p) => p.tile && p.w >= 210));
  const t = text(a3.bytes());
  assert.match(t, /Tile 1\/\d+/);
  assert.equal(mediaBoxes(t).length, a3.count);
});

test('part, scaled to fit one page: A4 / A3 / A0, labelled not 1:1 with its scale', () => {
  const big = { ...partSrc(), sheetW: 1189, sheetH: 841, name: 'big' };
  for (const [paper, wide] of [['A4', 297], ['A3', 420], ['A0', 1189]]) {
    const plan = X.planPdf(big, { page: 'check', checkPaper: paper, separate: false });
    assert.equal(plan.count, 1);
    const [mb] = mediaBoxes(text(plan.bytes()));
    near(mb[0], wide * PTS, 0.01, paper);
    const t = content(text(plan.bytes()), 0);
    assert.match(t, /NOT 1:1/, paper + ' labelled');
    assert.match(t, /\(Fitted to one page: not 1:1/);
  }
  // A4 fits the 1189 × 841 mm part at about 1 : 4, and A0 at 1 : 1 less the margins
  assert.ok(X.planPdf(big, { page: 'check', checkPaper: 'A4', separate: false }).pages[0].scale < 0.3);
  assert.ok(X.planPdf(big, { page: 'check', checkPaper: 'A0', separate: false }).pages[0].scale > 0.9);
});

test('a sheet over 200 in gets /UserUnit and a PDF 1.6 header with the same physical size; normal sheets stay PDF 1.4', () => {
  const big = new P.Page(6000, 1000), small = new P.Page(420, 297);
  big.moveTo(0, 0); big.lineTo(6000, 0); big.stroke();
  const t = text(P.writePdf([big, small]));
  assert.ok(t.startsWith('%PDF-1.6\n'));
  assert.ok(/\/UserUnit 2 /.test(t) && (t.match(/UserUnit/g) || []).length === 1);
  const [b, s] = mediaBoxes(t);
  near(b[0] * 2 / P.MM, 6000, 0.01, 'physical width'); near(s[0] / P.MM, 420, 0.01);
  assert.ok(b[0] <= 14400 && b[1] <= 14400);
  assert.ok(text(P.writePdf([small])).startsWith('%PDF-1.4\n'));
});

test('freeName: never a name that is taken (in this run or on disk); PDF unless an extension is given', async () => {
  const onDisk = new Set(['bracket.pdf', 'bracket (2).pdf']);
  assert.equal(await X.freeName('bracket', async (n) => onDisk.has(n)), 'bracket (3).pdf');
  assert.equal(await X.freeName('other', async (n) => onDisk.has(n)), 'other.pdf');
  assert.equal(await X.freeName('bracket', async (n) => onDisk.has(n), 'svg'), 'bracket.svg');
});

test('TODO 215a: scale text parses as 1:50 or 2%, nothing else; A2 and A1 exist', () => {
  assert.deepEqual(Object.keys(X.PAPERS), ['A4', 'A3', 'A2', 'A1', 'A0']);
  assert.deepEqual(X.PAPERS.A2, [594, 420]); assert.deepEqual(X.PAPERS.A1, [841, 594]);
  for (const [t, s] of [['1:50', 0.02], [' 1 : 50 ', 0.02], ['2:1', 2], ['2%', 0.02], ['50 %', 0.5], ['0.5%', 0.005], ['1:1000', 0.001], ['1000:1', 1000], ['100000%', 1000], ['.5:1', 0.5]]) near(X.parseScale(t), s, 1e-12, t);
  for (const t of ['', 'abc', '0', '0%', '0:1', '1:0', '-1:5', '1:-5', '-5%', '1:1001', '1001:1', '0.09%', '100001%', '50', '1:2:3', '1/50', null, undefined, '1e2%']) assert.equal(X.parseScale(t), null, String(t));
  assert.equal(X.percentText(0.02), '2%'); assert.equal(X.scaleText(0.02), '1 : 50'); assert.equal(X.percentText(1 / 3), '33.33%');
});

test('TODO 215a: custom scale is one check-style page when the sheet fits, with "scale 1 : n" and Subject; Standard check print is untouched', () => {
  const src = srcOf('sample.dxf'), s = X.checkFit(1000, 700, 297, 210).s;
  const plan = X.planPdf(src, { page: 'custom', customPaper: 'A3', scale: 0.25, separate: false });
  assert.equal(plan.count, 1); assert.equal(plan.pages[0].tile, null); near(plan.pages[0].scale, 0.25);
  const t = text(plan.bytes());
  near(mediaBoxes(t)[0][0] / P.MM, 420); near(mediaBoxes(t)[0][1] / P.MM, 297);
  assert.ok(t.includes('/Subject (Scale 1 : 4)'));
  assert.ok(content(t, 0).includes('Scale 1 : 4') && content(t, 0).includes('Check print: not to be used as film'));
  // at the scale a check print would pick, A4 custom is that check print, byte for byte (Mirror / Negative do not apply)
  const check = X.planPdf(src, { page: 'check', checkPaper: 'A4', separate: false }).bytes();
  assert.deepEqual(X.planPdf(src, { page: 'custom', customPaper: 'A4', scale: s, separate: false, mirror: true, negative: true }).bytes(), check);
  assert.notDeepEqual(X.planPdf(src, { page: 'custom', customPaper: 'A4', scale: s * 1.01, separate: false }).bytes(), check);
  // title block off: the page's free area grows by the block
  assert.equal(X.planPdf(src, { page: 'custom', customPaper: 'A4', scale: 0.26, separate: false, titleBlock: { enabled: false } }).pages[0].tile, null);
  assert.ok(X.planPdf(src, { page: 'custom', customPaper: 'A4', scale: 0.26, separate: false }).pages[0].tile);
  // a part's page takes it too
  assert.equal(X.planPdf(partSrc(), { page: 'custom', customPaper: 'A4', scale: 1, separate: false }).count, 1);
});

test('TODO 215a: custom scale too big for the paper tiles it at that scale; every tile says "scale 1 : n"; 217 margins apply', () => {
  const src = srcOf('sample.dxf');
  const plan = X.planPdf(src, { page: 'custom', customPaper: 'A3', scale: 0.5, separate: false });
  const a = X.tileGrid(500, 350, 420, 297), b = X.tileGrid(500, 350, 297, 420), n = Math.min(a.cols * a.rows, b.cols * b.rows);
  assert.equal(plan.count, n); assert.ok(n > 1);
  plan.pages.forEach((p, i) => { assert.ok(p.tile); near(p.scale, 0.5); assert.ok(content(text(plan.bytes()), i).includes(`Tile ${i + 1}/${n}`) && content(text(plan.bytes()), i).includes('scale 1 : 2')); });
  const g = plan.pages[0]._geo.tile, h = plan.pages[1]._geo.tile;
  near(g.cols > 1 ? g.x0 + g.tw - h.x0 : h.y0 + h.th - g.y0, X.TILE.overlap);    // adjacent tiles overlap by 10 mm (page mm, at the scale)
  near(g.y0 + g.th, 350);                                                       // the first row is the scaled sheet's top
  // margins: 20 mm all round shrinks the printable area of a tile by 40 mm
  const big = X.planPdf(src, { page: 'custom', customPaper: 'A3', scale: 0.5, separate: false, margins: { top: 20, right: 20, bottom: 20, left: 20 } });
  assert.equal(big.pages[0]._geo.tile.tw, big.pages[0].w - 40); assert.equal(big.pages[0]._geo.tile.th, big.pages[0].h - 40);
  assert.equal(X.planPdf(src, { page: 'custom', customPaper: 'A3', scale: 0.5, separate: false, mirror: true, negative: true }).bytes().length, plan.bytes().length);
  // enlarging works too, on every paper, and no NaN anywhere
  for (const paper of Object.keys(X.PAPERS)) for (const sc of [0.001, 0.02, 1, 2, 10]) {
    let pl;
    try { pl = X.planPdf(src, { page: 'custom', customPaper: paper, scale: sc, separate: false, crop: true, reg: true }); } catch (e) { assert.ok(e instanceof X.PageCapError); continue; }
    if (pl.count > 1) assert.ok(pl.pages.every((p) => p.tile));
    assert.ok(!/NaN|Infinity/.test(text(pl.bytes())), `${paper} ${sc}`);
  }
});

test('TODO 215a (F7): custom scale never plans more than 60 pages, or an invalid scale', () => {
  const src = srcOf('sample.dxf');
  const big = () => X.planPdf(src, { page: 'custom', customPaper: 'A4', scale: 5, separate: false });
  assert.throws(big, (e) => e instanceof X.PageCapError && e instanceof RangeError && e.pages > 60 && e.message === `Too many pages (${e.pages}): select a bigger paper or a smaller scale`);
  assert.throws(() => X.planPdf(src, { page: 'custom', customPaper: 'A4', scale: 1000, separate: false }), X.PageCapError);   // millions of tiles: counted, not generated
  for (const scale of [0, -1, NaN, Infinity, 2000, 0.0005, undefined, '1:50']) assert.throws(() => X.planPdf(src, { page: 'custom', scale }), /Scale must be/);
  // the invariant over a sweep: a plan is either refused with the cap error or has at most 60 pages (separations included)
  let ok = 0, refused = 0;
  for (const separate of [false, true]) for (const customPaper of Object.keys(X.PAPERS)) for (let sc = 0.05; sc < 6; sc += 0.1) {
    try { const pl = X.planPdf(src, { page: 'custom', customPaper, scale: sc, separate }); assert.ok(pl.count <= X.PAGE_CAP); ok++; }
    catch (e) { assert.ok(e instanceof X.PageCapError && e.pages > X.PAGE_CAP, `${customPaper} ${sc}: ${e.message}`); refused++; }
  }
  assert.ok(ok > 20 && refused > 20, `${ok} ok, ${refused} refused`);
});
