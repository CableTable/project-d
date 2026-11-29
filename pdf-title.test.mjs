import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitleBlock, titleBlockTexts, checkFit, planPdf, readTitleBlock, withTitleBlock, cleanPrintData, printDataTexts, printDataLines, readPrintData, withPrintData } from './web/pdf-export.js';
import { jumboView } from './web/printsize.js';
import { partBlocks } from './web/layoutdoc.js';
import { winAnsi } from './web/pdf-write.js';
import { newDoc, addEntities, line, writeDxf } from './web/dxf-write.js';
import { readDxf, flatten } from './web/drawing.js';
import { newLayout, layoutRaw, layoutFromRaw } from './web/layoutdoc.js';

const src = { name: 'Bracket', part: true, sheetW: 100, sheetH: 200, date: '23-10-2026' };
const page = { scale: 0.5, layer: null, n: 1, of: 1 };

test('title block: defaults, overrides, empty fields, automatic and typed dates', () => {
  assert.deepEqual(cleanTitleBlock(), { enabled: true });
  assert.deepEqual(titleBlockTexts(src, page), {
    file: 'Bracket', scale: 'NOT 1:1 · scale 1 : 2', size: 'Part 100 × 200 mm · ALL · page 1/1',
    date: '23-10-2026', footnote: 'Fitted to one page: not 1:1, not to be used as film',
  });
  const changed = cleanTitleBlock({ footnote: '<shop & film>', file: '', date: 'Approved yesterday', scale: 4, extra: 'ignored' });
  const texts = titleBlockTexts({ ...src, date: '24-10-2026' }, page, changed);
  assert.equal(texts.footnote, '<shop & film>');
  assert.equal(texts.file, '');
  assert.equal(texts.date, 'Approved yesterday');
  assert.equal(texts.scale, 'NOT 1:1 · scale 1 : 2');
  assert.equal(titleBlockTexts({ ...src, date: '24-10-2026' }, page, { footnote: '' }).date, '24-10-2026');
  assert.equal(titleBlockTexts(src, { ...page, layer: 'cut', n: 2, of: 3 }).size, 'Part 100 × 200 mm · CUT · page 2/3');
});

test('title block off releases exactly 22 mm; output has no labels, properties retain actual scale', () => {
  const on = checkFit(100, 200, 210, 297), off = checkFit(100, 200, 210, 297, false);
  assert.ok(Math.abs((off.s - on.s) * 200 - 22) < 1e-9);
  assert.equal(off.oy, 10);
  const raw = addEntities(newDoc(), line(0, 0, 100, 200));
  const source = { ...src, fl: flatten(raw), factor: 1, off: new Set() };
  const options = { page: 'check', separate: false, titleBlock: { file: '', footnote: 'Shop proof' } };
  const plan = planPdf(source, options);
  const texts = plan.build(0).cmds.filter((c) => c[0] === 'T').map((c) => c[2]);
  assert.ok(texts.includes('Shop proof'));
  assert.ok(!texts.includes('Bracket'));
  const hidden = planPdf(source, { ...options, titleBlock: { enabled: false, footnote: 'Shop proof' } });
  assert.equal(hidden.build(0).cmds.some((c) => c[0] === 'T'), false);
  assert.match(Buffer.from(hidden.bytes()).toString('latin1'), /\/Subject \(Scale [\d.]+ : [\d.]+\)/);
  assert.ok(hidden.pages[0].scale > plan.pages[0].scale);
});

test('TODO 9c: a sheet with its own title block gets no strip and no room kept for one', () => {
  const raw = addEntities(newDoc(), line(0, 0, 100, 200)), source = { ...src, part: false, fl: flatten(raw), factor: 1, off: new Set() };
  const options = { page: 'check', separate: false, titleBlock: { footnote: 'Shop proof' } };
  const strip = planPdf(source, options), own = planPdf({ ...source, hasTitle: true }, options);
  assert.ok(strip.build(0).cmds.some((c) => c[0] === 'T' && c[2] === 'Shop proof'), 'a sheet without the block keeps the strip');
  assert.equal(own.build(0).cmds.some((c) => c[0] === 'T'), false, 'with the block: no strip text');
  assert.ok(own.pages[0].scale > strip.pages[0].scale, 'the strip\'s room goes to the sheet');
});

test('TODO 253d: typed title-block text is converted to WinAnsi once: – “ ” € print as their own bytes, not ?', () => {
  const raw = addEntities(newDoc(), line(0, 0, 100, 200)), source = { ...src, fl: flatten(raw), factor: 1, off: new Set() };
  for (const field of ['date', 'footnote', 'file']) for (const typed of ['11–12 Nov “x” €5', 'Ref ‘A’ … •']) {
    const texts = planPdf(source, { page: 'check', separate: false, titleBlock: { [field]: typed } }).build(0).cmds.filter((c) => c[0] === 'T').map((c) => c[2]);
    assert.ok(texts.includes(winAnsi(typed)), `${field}: ${typed}`);
    assert.ok(!texts.some((t) => t.includes('?')), `${field}: no ? in ${JSON.stringify(texts)}`);
  }
});

test('title settings round-trip in drawings and layouts without changing their artwork', () => {
  const value = { enabled: false, date: '', footnote: 'Approved (rev 2) \\ <b>日本語</b> ' + 'x'.repeat(500) };
  const drawing = addEntities(newDoc(), line(0, 0, 100, 200));
  for (const raw of [drawing, layoutRaw(newLayout('Test'))]) {
    const stored = withTitleBlock(raw, value);
    assert.equal(readTitleBlock(raw), undefined, 'source was not mutated');
    const reopened = readDxf(writeDxf(stored, { escapeUnicode: true }));
    assert.deepEqual(readTitleBlock(reopened), value);
    assert.equal(flatten(reopened).items.length, flatten(raw).items.length);
    if (layoutFromRaw(raw)) assert.ok(layoutFromRaw(reopened));
    const reset = readDxf(writeDxf(withTitleBlock(reopened, { enabled: true })));
    assert.deepEqual(readTitleBlock(reset), { enabled: true });
  }
  assert.deepEqual(cleanTitleBlock({ enabled: 0, date: null, file: {}, size: '' }), { enabled: true, size: '' });
  assert.equal(readTitleBlock({ blocks: { PD_PDF_TITLE: { entities: [] } } }), undefined);
});

const info = { jumboL: 123, jumboW: 42, rollW: 74, kind: 'sheet', partW: 100, partH: 60, sheetW: 410, sheetH: 140, grips: [10, 0, 5, 2.5], gapX: 3, gapY: 4, ups: 8 };

test('TODO 364c2: Print data texts (jumbo in cm, the rest mm), ticks and empty fields', () => {
  assert.deepEqual(cleanPrintData(), { layout: false, jumbo: false, hide: [] });
  assert.deepEqual(cleanPrintData({ layout: 1, jumbo: true, hide: ['ups', 'nonsense'], customer: 'Acme', project: 5, extra: 'x' }), { layout: false, jumbo: true, hide: ['ups'], customer: 'Acme' });
  assert.deepEqual(printDataLines(info, { customer: 'Acme', thickness: '', hide: ['gap'] }), ['Customer: Acme', 'Jumbo size: 123 x 42 cm', 'Part L x W: 100 x 60 mm',
    'Print sheet L x W: 410 x 140 mm', 'Ups: 8', 'Grippers T / R / B / L: 10 / 0 / 5 / 2.5 mm']);
  assert.equal(printDataTexts({ ...info, kind: 'roll' }).jumbo, '74 cm roll');
  assert.equal(printDataTexts({ ...info, jumboL: 0 }).jumbo, '74 cm roll', 'a roll alone, whatever the pick');
  const bare = printDataTexts({ ...info, jumboL: 0, rollW: 0, partW: undefined, partH: undefined, ups: 0 });
  assert.deepEqual([bare.jumbo, bare.part, bare.ups, bare.gap], ['', '', '', '3 / 4 mm']);
});

test('TODO 364c2: the box prints bottom right of the check page, left of the title block, and keeps its own room', () => {
  const raw = addEntities(newDoc(), line(0, 0, 400, 100)), source = { name: 'Job', sheetW: 400, sheetH: 100, fl: flatten(raw), factor: 1, off: new Set(), date: '29-11-2026' };
  const printData = { layout: true, jumbo: false, lines: ['Customer: Acme'] };
  const texts = (page) => page.cmds.filter((c) => c[0] === 'T');
  const at = (page, text) => texts(page).find((c) => c[2] === text)?.[1][4];
  const both = planPdf({ ...source, printData }, { page: 'check', separate: false }).build(0);
  assert.ok(at(both, 'Customer: Acme') < at(both, 'Job'), 'left of the title block');
  const alone = planPdf({ ...source, printData }, { page: 'check', separate: false, titleBlock: { enabled: false } });
  assert.deepEqual(texts(alone.build(0)).map((c) => c[2]), ['Customer: Acme']);
  assert.ok(at(alone.build(0), 'Customer: Acme') > alone.pages[0].w / 2, 'bottom right on its own');
  const none = planPdf(source, { page: 'check', separate: false, titleBlock: { enabled: false } });
  assert.equal(alone.pages[0]._geo.scale.oy - none.pages[0]._geo.scale.oy > 10, true, 'the sheet moves up over the band');
  for (const off of [{ ...printData, layout: false }, { ...printData, lines: [] }]) assert.equal(texts(planPdf({ ...source, printData: off }, { page: 'check', separate: false }).build(0)).some((c) => c[2].startsWith('Customer')), false);
  assert.equal(planPdf({ ...source, printData }, { page: 'sheet', separate: false, strip: false }).build(0).cmds.some((c) => c[0] === 'T'), false, 'the 1:1 sheet page has no band');
});

test('TODO 364c2: the jumbo view page has its own tick and keeps room for the box', () => {
  const raw = addEntities(newDoc(), line(0, 0, 400, 100)), jumbo = jumboView({ kind: 'sheet', jumboL: 50, jumboW: 50, sheetW: 400, sheetH: 100, perSheet: 1, partArea: 10 });
  const source = { name: 'Job', sheetW: 400, sheetH: 100, fl: flatten(raw), factor: 1, off: new Set(), jumbo };
  const make = (on) => planPdf({ ...source, printData: { layout: false, jumbo: on, lines: ['Customer: Acme'] } }, { page: 'sheet', separate: false });
  const on = make(true), off = make(false), has = (plan) => plan.build(1).cmds.some((c) => c[0] === 'T' && c[2] === 'Customer: Acme');
  assert.deepEqual([has(on), has(off)], [true, false]);
  assert.ok(on.pages[1].jumbo.oy >= on.pages[1].jumbo.mg.bottom + 22, 'the picture starts above the box');
});

test('TODO 364c2: Print data round-trips in a layout beside the title block; an old file has none', () => {
  const value = { layout: true, jumbo: false, hide: ['ups'], customer: 'Acme <b>日本語</b>', project: '' };
  const raw = layoutRaw(newLayout('Test'));
  const reopened = readDxf(writeDxf(withPrintData(withTitleBlock(raw, { enabled: false }), value), { escapeUnicode: true }));
  assert.deepEqual(readPrintData(reopened), value);
  assert.deepEqual(readTitleBlock(reopened), { enabled: false });
  assert.ok(layoutFromRaw(reopened));
  assert.equal(readPrintData(raw), undefined);
  assert.equal(withPrintData(raw, undefined), raw);
  assert.equal(partBlocks(reopened.blocks).PD_PDF_DATA, undefined, 'a part cut from the file does not take it along');
});
