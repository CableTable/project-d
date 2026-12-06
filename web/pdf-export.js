// pdf-export.js — pure: plans the pages of a PDF from a flattened drawing and draws them (pdf-write.js's Page) — pdf-write.test.mjs.
//
// It works from the same flattened items the canvas draws (drawing.js flatten → render.js), honouring the tab's hidden
// layers, so what the preview shows is what is printed. Units are mm, y up, 0,0 at the sheet's bottom-left.
//   page 'sheet'  the page is the sheet, 1:1             'tile'   1:1 on A3 / A4 pages with an overlap and a label on each
//   page 'check'  the sheet fitted to A4 / A3 with a title block (a paper check, not film)
//   page 'custom' the sheet at a typed scale on A4-A0 (not film): one page with the check title block when it fits, else tiles labelled with the scale
//   mirror (x flipped, emulsion down), negative (black page, white art), black (every colour prints black),
//   separate (one page per layer / print colour), crop / reg marks on every page, strip (file, date, colour).
import { Page, writePdf, winAnsi, textWidthEm } from './pdf-write.js';
import { mmul, mapply, mscale, arcSweep, opsBox, strokeWidth, dotDash } from './drawing.js';
import { shownItems, itemVisible } from './doc.js';
import { markGeometry, EDGES, gripOf } from './layout.js';
import { addBlock, text as dxfText } from './dxf-write.js';
import { SHEET_KEYS } from './titleblock.js';
import { PAGES_LAYER } from './pdf-read.js';

export const PAPERS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841] };   // landscape, mm
export const PAGE_CAP = 60;                                          // a custom-scale PDF may not run to more pages than this (the dialog's page-button limit)
export const SCALE_RANGE = [1 / 1000, 1000];                         // page mm per sheet mm: 1 : 1000 to 1000 : 1

/** "1:50", "1 : 50", "2:1" (page : sheet) or "2%" → the scale as page mm per sheet mm; null for anything else, zero, or beyond 1 : 1000 / 1000 : 1. */
export function parseScale(text) {
  const num = '(\\d+(?:\\.\\d+)?|\\.\\d+)', t = String(text ?? '').trim();
  let m = t.match(new RegExp(`^${num}\\s*%$`)), s;
  if (m) s = Number(m[1]) / 100;
  else if ((m = t.match(new RegExp(`^${num}\\s*:\\s*${num}$`)))) s = Number(m[1]) / Number(m[2]);
  return s >= SCALE_RANGE[0] && s <= SCALE_RANGE[1] ? s : null;
}

/** More pages than PAGE_CAP: `pages` is how many it would have been. */
export class PageCapError extends RangeError {
  constructor(pages) { super(`Too many pages (${pages}): select a bigger paper or a smaller scale`); this.pages = pages; }
}
export const PART_BORDER = 10;                                       // round a part on its own page, mm
export const TILE = { overlap: 10 };                                // tile overlap, mm
export const CHECK = { block: 22 };                                  // the check print's title block height, mm
const sides = (v) => ({ top: v, right: v, bottom: v, left: v });
/** Page margins (mm, per side): the unprinted edge of a tile (its label goes there) and the check print's page edge. Standard is the old fixed 8 / 10 mm. */
export const STANDARD_MARGINS = { tile: sides(8), check: sides(10) };
export const OFFICE_MARGINS = sides(5);                              // an office printer's usual unprintable edge
export const MARGIN_MAX = 100000;

/** The margins a plan uses: finite nonnegative mm (up to the sheet-size limit), else Standard's side. */
export function marginsOf(o) {
  const std = STANDARD_MARGINS[o.page === 'check' ? 'check' : 'tile'];
  if (!o.margins) return std;
  return Object.fromEntries(Object.keys(std).map((k) => { const v = Number(o.margins[k]); return [k, Number.isFinite(v) ? Math.min(MARGIN_MAX, Math.max(0, v)) : std[k]]; }));
}
export const DEFAULT_OPTIONS = {
  page: 'sheet', tilePaper: 'A3', checkPaper: 'A4', customPaper: 'A3', scale: 0.5,
  mirror: true, negative: false, black: true, separate: false, crop: false, reg: false, strip: true,
  sheetSizeGripper: false, labelGap: false,
  titleBlock: { enabled: true },
};

export const TITLE_FIELDS = ['file', 'scale', 'size', 'date', 'footnote'];
export const TITLE_BLOCK = 'PD_PDF_TITLE';

/** Only typed strings are overrides; an empty string deliberately hides that field. */
export function cleanTitleBlock(value) {
  const out = { enabled: value?.enabled !== false };
  for (const key of [...TITLE_FIELDS, ...SHEET_KEYS]) if (typeof value?.[key] === 'string') out[key] = value[key];       // SHEET_KEYS: the fields of a Layouts sheet's title block (titleblock.js)
  return out;
}

// ---------------------------------------------------------------- the Print data box (TODO 364c2)

export const PRINT_BLOCK = 'PD_PDF_DATA';
/** Every line of the box, in its order; PRINT_TYPED are the ones he types, the rest are read from the layout. */
export const PRINT_FIELDS = [['customer', 'Customer'], ['project', 'Project'], ['jumbo', 'Jumbo size'], ['part', 'Part L x W'], ['sheet', 'Print sheet L x W'],
  ['volume', 'Volume'], ['machine', 'Machine'], ['thickness', 'Thickness'], ['ups', 'Ups'], ['grippers', 'Grippers T / R / B / L'], ['gap', 'Gap X / Y']];
export const PRINT_TYPED = ['customer', 'project', 'volume', 'machine', 'thickness'];

/** { layout, jumbo (which PDF pages get the box, both off unless ticked), hide: [unticked fields], typed strings }. */
export function cleanPrintData(value) {
  const hide = Array.isArray(value?.hide) ? value.hide : [];
  const out = { layout: value?.layout === true, jumbo: value?.jumbo === true, hide: PRINT_FIELDS.map(([k]) => k).filter((k) => hide.includes(k)) };
  for (const key of PRINT_TYPED) if (typeof value?.[key] === 'string') out[key] = value[key];
  return out;
}

/**
 * Every field's text, '' where there is none. info: the layout as it is now { jumboL, jumboW, rollW (cm), kind ('sheet' | 'roll': which
 * jumbo when both are set), partW, partH, sheetW, sheetH, grips: [t, r, b, l], gapX, gapY (mm), ups }.
 */
export function printDataTexts(info, value) {
  const n = (v) => trimNum(v), roll = info.rollW > 0, sheet = info.jumboL > 0 && info.jumboW > 0;
  return {
    ...Object.fromEntries(PRINT_TYPED.map((k) => [k, value?.[k] || ''])),
    jumbo: roll && (!sheet || info.kind === 'roll') ? `${n(info.rollW)} cm roll` : sheet ? `${n(info.jumboL)} x ${n(info.jumboW)} cm` : '',
    part: info.partW > 0 ? `${n(info.partW)} x ${n(info.partH)} mm` : '',
    sheet: `${n(info.sheetW)} x ${n(info.sheetH)} mm`,
    ups: info.ups > 0 ? String(info.ups) : '',
    grippers: `${info.grips.map(n).join(' / ')} mm`,
    gap: `${n(info.gapX)} / ${n(info.gapY)} mm`,
  };
}

/** The box's printed lines: the ticked fields that have a text. */
export function printDataLines(info, value) {
  const texts = printDataTexts(info, value);
  return PRINT_FIELDS.filter(([k]) => texts[k] && !value?.hide?.includes(k)).map(([k, label]) => `${label}: ${texts[k]}`);
}

/** The layout page's box lines, or null (a selection cut to its box is a part's page: none). */
const layoutData = (src) => (!src.part && src.printData?.layout && src.printData.lines.length ? src.printData.lines : null);

/** Per-document PDF settings travel in an unused block, like the layout's metadata. */
function withSettings(raw, name, value) {
  const doc = { ...raw, blocks: { ...raw.blocks } };
  const encoded = btoa(JSON.stringify(value).replace(/[^\u0000-\u007f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')));
  const entities = [];
  for (let i = 0; i < encoded.length; i += 200) entities.push(dxfText(0, 0, 1, encoded.slice(i, i + 200)));
  addBlock(doc, name, entities);
  return doc;
}

function readSettings(raw, name, clean) {
  const block = raw.blocks?.[name];
  if (!block) return undefined;
  try {
    const encoded = block.entities.filter((e) => e.type === 'TEXT' && e.r).map((e) => e.r.v[e.r.c.indexOf(1)] ?? '').join('');
    return clean(JSON.parse(atob(encoded)));
  } catch { return undefined; }
}

export const withTitleBlock = (raw, value) => (value ? withSettings(raw, TITLE_BLOCK, cleanTitleBlock(value)) : raw);
export const readTitleBlock = (raw) => readSettings(raw, TITLE_BLOCK, cleanTitleBlock);
export const withPrintData = (raw, value) => (value ? withSettings(raw, PRINT_BLOCK, cleanPrintData(value)) : raw);
export const readPrintData = (raw) => readSettings(raw, PRINT_BLOCK, cleanPrintData);

const CAPH = 0.718;                                                  // Helvetica's capitals, in ems
const BLACK = [0, 0, 0], WHITE = [1, 1, 1];
const rgbOf = (css) => { const n = parseInt(String(css).slice(1, 7), 16) || 0; return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
/** A layer colour as it prints on white paper: white and near-white go dark. */
function printInk(css) {
  const c = rgbOf(css);
  return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 0.82 ? [0.1, 0.11, 0.13] : c;
}
const mix = (c, bg, a) => c.map((v, i) => v * a + bg[i] * (1 - a));
const trimNum = (n, d = 2) => String(Number(n.toFixed(d)));

// ---------------------------------------------------------------- the plan

/** The first of "base.pdf", "base (2).pdf", … (any `ext`) that `taken(name)` (async) says is free: a batch never replaces a file that is already there. */
export async function freeName(base, taken, ext = 'pdf') {
  let name = `${base}.${ext}`, n = 2;
  while (await taken(name)) name = `${base} (${n++}).${ext}`;
  return name;
}

/** Tiles of a sheet w × h on a paper pw × ph: the printable size and how many across and down. */
export function tileGrid(w, h, pw, ph, m = STANDARD_MARGINS.tile) {
  const tw = pw - m.left - m.right, th = ph - m.top - m.bottom;
  const count = (len, t) => {
    if (t <= 0 || (t <= TILE.overlap && len > t + 1e-9)) return Infinity;
    return len <= t + 1e-9 ? 1 : Math.ceil((len - TILE.overlap) / (t - TILE.overlap) - 1e-9);
  };
  return { tw, th, cols: count(w, tw), rows: count(h, th) };
}

// 2.5 mm lettering: 5.2 mm sheet-size baseline + glyph height fits in 8 mm; narrow grippers need 2 + 2.5 mm.
function labelMargins(m, labels, s, w, h) {
  if (!labels) return m;
  const narrow = (edge) => labels === true || (gripOf(labels, edge) > 0 && Math.min(gripOf(labels, edge) * s, (edge === 'left' || edge === 'right' ? w : h) * s) < 3.5);
  return { top: m.top + 8, left: m.left + 8, right: m.right + (narrow('right') ? 4.5 : 0), bottom: m.bottom + (narrow('bottom') ? 4.5 : 0) };
}

/** The scale and position in page mm. labels: false, true (allow every narrow band), or the layout's grippers. */
export function checkFit(w, h, pw, ph, titleBlock = true, m = STANDARD_MARGINS.check, labels = false) {
  const block = titleBlock ? CHECK.block : 0;
  let s = Math.min((pw - m.left - m.right) / w, (ph - m.top - m.bottom - block) / h), lm;
  // A reduction can make another band narrow; each of the two extra sides can be added only once.
  for (;;) {
    lm = labelMargins(m, labels, s, w, h);
    const next = Math.min((pw - lm.left - lm.right) / w, (ph - lm.top - lm.bottom - block) / h);
    if (next === s) break;
    s = next;
  }
  m = lm;
  const aw = pw - m.left - m.right, ah = ph - m.top - m.bottom - block;
  return { s, ox: m.left + (aw - w * s) / 2, oy: m.bottom + block + (ah - h * s) / 2 };
}

/** "1 : 3.37" for a scale s (page mm per sheet mm); "2 : 1" when enlarged. */
export function scaleText(s) {
  return s >= 1 ? `${trimNum(s)} : 1` : `1 : ${trimNum(1 / s)}`;
}

/** "25.19%" for a scale s: the other form of scaleText. */
export const percentText = (s) => trimNum(s * 100) + '%';

/** Automatic facts stay live until that individual field is typed. The caller supplies today's date. */
export function titleBlockTexts(src, p, value) {
  return {
    file: src.name || 'drawing',
    scale: (src.part ? 'NOT 1:1 · scale ' : 'Scale ') + scaleText(p.scale),
    size: `${src.part ? 'Part' : 'Sheet'} ${trimNum(src.sheetW)} × ${trimNum(src.sheetH)} mm · ${p.layer == null ? 'ALL' : p.layer.toUpperCase()} · page ${p.n}/${p.of}`,
    date: src.date || '',
    footnote: src.part ? 'Fitted to one page: not 1:1, not to be used as film' : 'Check print: not to be used as film',
    ...Object.fromEntries(TITLE_FIELDS.filter((k) => typeof value?.[k] === 'string').map((k) => [k, value[k]])),
  };
}

/**
 * What the Part screen exports: the drawing alone (no sheet, no background: those are not in fl) with its dimensions, laid out on a
 * virtual sheet of the part's box plus a border, its corner at the border. src as planPdf takes it, with part: true. null if
 * nothing is shown. { fl, factor, off, hide, name, date } in; the same plus sheetW, sheetH, origin out.
 */
export function partSource(src, border = PART_BORDER) {
  const hide = new Set((src.hide || []).map((s) => s.toLowerCase()));
  let box = null;
  for (const it of shownItems(src.fl)) {
    if (!itemVisible(it, src.off || new Set()) || it.L.some((l) => hide.has(src.fl.layers[l].name.toLowerCase()))) continue;
    const b = it.b.map((v) => v * src.factor);
    box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
  }
  if (!box || (!(box[2] > box[0]) && !(box[3] > box[1]))) return null;
  return { ...src, part: true, sheetW: box[2] - box[0] + 2 * border, sheetH: box[3] - box[1] + 2 * border, origin: [box[0] - border, box[1] - border] };
}

/** The printed name of a colour page. */
const colourName = (g) => (g.index == null ? 'ALL' : g.name.toUpperCase());

/**
 * src: { fl, factor (mm per drawing unit), off (Set of hidden layer indexes), sheetW, sheetH, name (for the strip),
 *        date (text for the strip), hasTitle (the sheet has its title block: no strip), hide (layer names that are not artwork, e.g. ['sheet', 'marks'] on a layout) }
 * Returns { options, pages: [{ n, of, w, h, layer, tile, scale }], count, build(i) → Page, bytes() → Uint8Array }.
 */
export function planPdf(src, opts) {
  const o = { ...DEFAULT_OPTIONS, ...opts };
  o.titleBlock = cleanTitleBlock(o.titleBlock);
  if (src.hasTitle) o.titleBlock = { ...o.titleBlock, enabled: false };      // TODO 9c: a sheet with its own title block (a drawn object, printed with the sheet) gets no strip and keeps no room for one
  const { fl, off, sheetW: W, sheetH: H } = src;
  const org = src.origin || [0, 0];                                  // where the sheet's corner is, in drawing mm (a part's page: its corner less the border)
  const hide = new Set((src.hide || []).map((s) => s.toLowerCase()));
  const items = shownItems(fl).filter((it) => itemVisible(it, off || new Set()) && !it.L.some((l) => hide.has(fl.layers[l].name.toLowerCase())));
  let groups = [{ index: null, name: 'All', items }];
  if (o.separate) {
    const by = new Map();
    for (const it of items) { if (!by.has(it.L[0])) by.set(it.L[0], []); by.get(it.L[0]).push(it); }
    if (by.size) groups = [...by.keys()].sort((a, b) => a - b).map((index) => ({ index, name: fl.layers[index].name, items: by.get(index) }));
  }
  // what every page is laid out on
  const mg = marginsOf(o);
  const labels = o.sheetSizeGripper && !src.part ? src.grippers || {} : false;
  let geos;
  /** The tiles of a sheet w × h (page mm) in the better paper orientation; extra goes on every page's geometry; perTile (pages per tile) turns on the page cap. */
  const tiled = (w, h, [lw, lh], m, extra, perTile = 0) => {
    const a = tileGrid(w, h, lw, lh, m), b = tileGrid(w, h, lh, lw, m);
    const [pw, ph, g] = b.cols * b.rows < a.cols * a.rows ? [lh, lw, b] : [lw, lh, a];
    if (!Number.isFinite(g.cols * g.rows)) throw new RangeError('Margins leave no printable area for the tiles and overlap. Reduce the margins.');
    if (perTile && g.cols * g.rows * perTile > PAGE_CAP) throw new PageCapError(g.cols * g.rows * perTile);
    const out = [], stepX = g.tw - TILE.overlap, stepY = g.th - TILE.overlap;
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) {
      out.push({ w: pw, h: ph, ...extra, tile: { col: c + 1, row: r + 1, cols: g.cols, rows: g.rows, n: r * g.cols + c + 1, of: g.cols * g.rows, x0: c * stepX, y0: h - r * stepY - g.th, tw: g.tw, th: g.th } });
    }
    return out;
  };
  if (o.page === 'tile') {
    geos = tiled(W, H, PAPERS[o.tilePaper] || PAPERS.A3, mg);
  } else if (o.page === 'custom') {
    const s = o.scale, [lw, lh] = PAPERS[o.customPaper] || PAPERS.A3;
    if (!(s >= SCALE_RANGE[0] && s <= SCALE_RANGE[1])) throw new RangeError('Scale must be between 1 : 1000 and 1000 : 1');
    const cm = marginsOf({ ...o, page: 'check' }), block = o.titleBlock.enabled || layoutData(src) ? CHECK.block : 0;
    const place = (pw, ph, notes) => {                                // keep the typed scale; centre the sheet and its labels above the title block
      const m = labelMargins(cm, notes, s, W, H), aw = pw - m.left - m.right, ah = ph - m.top - m.bottom - block;
      return { w: pw, h: ph, mg: cm, scale: { s, ox: m.left + (aw - W * s) / 2, oy: m.bottom + block + (ah - H * s) / 2 }, ok: W * s <= aw + 1e-9 && H * s <= ah + 1e-9 };
    };
    const one = [place(lw, lh, labels), place(lh, lw, labels)].find((p) => p.ok);
    if (!one && labels && [place(lw, lh, false), place(lh, lw, false)].some((p) => p.ok)) throw new RangeError(`Sheet labels do not fit at ${scaleText(s).replaceAll(' ', '')}`);
    if (one) {
      if (groups.length > PAGE_CAP) throw new PageCapError(groups.length);
      geos = [one];
    } else geos = tiled(W * s, H * s, [lw, lh], mg, { scale: { s }, mg }, groups.length);     // mg: marginsOf's tile side for a custom page
  } else if (o.page === 'check') {
    const [lw, lh] = PAPERS[o.checkPaper] || PAPERS.A4;
    const block = o.titleBlock.enabled || !!layoutData(src);
    const a = checkFit(W, H, lw, lh, block, mg, labels), b = checkFit(W, H, lh, lw, block, mg, labels);
    const land = b.s > a.s * 1.0001 ? [lh, lw, b] : [lw, lh, a];
    if (!(land[2].s > 0)) throw new RangeError('Margins leave no printable area. Reduce the margins.');
    geos = [{ w: land[0], h: land[1], scale: land[2] }];
  } else geos = [{ w: W, h: H }];
  const pages = [];
  for (const g of groups) for (const geo of geos) pages.push({ n: pages.length + 1, w: geo.w, h: geo.h, layer: g.index == null ? null : g.name, tile: geo.tile || null, scale: geo.scale ? geo.scale.s : null, _g: g, _geo: geo });
  if (src.jumbo) {                                                   // the Jumbo view page, after the print sheet's: on that option's paper (A4 for a sheet-size print), turned for the bigger picture
    const paper = { tile: o.tilePaper, check: o.checkPaper, custom: o.customPaper }[o.page];
    const [a, b] = PAPERS[paper] || PAPERS.A4;
    const m = o.page === 'sheet' ? STANDARD_MARGINS.check : marginsOf({ ...o, page: o.page === 'tile' ? 'tile' : 'check' });
    const data = src.printData?.jumbo && src.printData.lines.length ? src.printData.lines : null, block = data ? CHECK.block : 0;
    const x = jumboFit(src.jumbo, a, b, m, block), y = jumboFit(src.jumbo, b, a, m, block), best = y.s > x.s * 1.0001 ? y : x;
    if (!(best.s > 0)) throw new RangeError('Margins leave no printable area. Reduce the margins.');
    pages.push({ n: pages.length + 1, w: best.w, h: best.h, layer: null, tile: null, scale: null, jumbo: best, data });
  }
  pages.forEach((p) => { p.of = pages.length; });

  // the box of everything shown, in sheet mm: the marks go round it
  let box = null;
  for (const it of items) {
    const b = it.b.map((v, i) => v * src.factor - org[i % 2]);
    box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
  }
  const plan = {
    options: o, pages, count: pages.length, box,
    build: (i) => (pages[i].jumbo ? drawJumbo(src.jumbo, pages[i]) : drawPage(src, o, plan, pages[i], box)),
    bytes: () => writePdf(pages.map((_, i) => plan.build(i)), { title: src.name || 'Project D', subject: o.page === 'check' || o.page === 'custom' ? 'Scale ' + scaleText(pages[0].scale) : 'Scale 1 : 1' }),
  };
  return plan;
}

// ---------------------------------------------------------------- drawing a page

/** An arc as cubic Béziers (at most a quarter turn each), through matrix M; the caller has moved to its start. */
function arcTo(page, M, cx, cy, r, a0, sweep) {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9)), da = sweep / n, t = 4 / 3 * Math.tan(da / 4);
  for (let i = 0; i < n; i++) {
    const a = a0 + i * da, b = a + da, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    const p1 = mapply(M, cx + r * (ca - t * sa), cy + r * (sa + t * ca));
    const p2 = mapply(M, cx + r * (cb + t * sb), cy + r * (sb - t * cb));
    const p3 = mapply(M, cx + r * cb, cy + r * sb);
    page.curveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
  }
}

/** flatten's path ops (move, line, arc, close) through matrix M. */
function trace(page, ops, M) {
  let cur = null;
  for (let i = 0; i < ops.length;) {
    const op = ops[i];
    if (op === 0 || op === 1) {
      const p = mapply(M, ops[i + 1], ops[i + 2]);
      if (op === 0) page.moveTo(p[0], p[1]); else page.lineTo(p[0], p[1]);
      cur = [ops[i + 1], ops[i + 2]]; i += 3;
    } else if (op === 2) {
      const [cx, cy, r, a0, a1, cw] = ops.slice(i + 1, i + 7), sw = arcSweep(a0, a1, cw)[1];
      const sx = cx + r * Math.cos(a0), sy = cy + r * Math.sin(a0), p = mapply(M, sx, sy);
      if (!cur) page.moveTo(p[0], p[1]); else if (Math.hypot(sx - cur[0], sy - cur[1]) > 1e-9) page.lineTo(p[0], p[1]);
      arcTo(page, M, cx, cy, r, a0, cw ? -sw : sw);
      cur = [cx + r * Math.cos(cw ? a0 - sw : a0 + sw), cy + r * Math.sin(cw ? a0 - sw : a0 + sw)];
      i += 7;
    } else { page.close(); i++; }
  }
}

function circle(page, M, cx, cy, r) {
  const p = mapply(M, cx + r, cy);
  page.moveTo(p[0], p[1]);
  arcTo(page, M, cx, cy, r, 0, Math.PI * 2);
  page.close();
}

/** Text at (x, y) in page mm with the page-level matrix B (the mirror, or none). ha: 0 left, 1 centre, 2 right. */
function textAt(page, B, str, x, y, size, ha = 0) { codedAt(page, B, winAnsi(str), x, y, size, ha); }
/** As textAt, for text already in WinAnsi (fitText's result): converting it again turns the 0x80-0x9F characters into "?". */
function codedAt(page, B, coded, x, y, size, ha = 0) {
  const w = textWidthEm(coded) * size;
  page.text(mmul(B, [size, 0, 0, size, x - w * ha / 2, y]), coded);
}

/** The text cut to a width, ending in "...". */
function fitText(str, size, maxW) {
  let s = winAnsi(str);
  if (textWidthEm(s) * size <= maxW) return s;
  while (s.length > 1 && textWidthEm(s + '...') * size > maxW) s = s.slice(0, -1);
  return s + '...';
}

function wrapLines(lines, max, size, wf) {
  const out = [];
  for (const line of lines) {
    let now = '';
    for (const word of line.split(' ')) {
      const next = now ? now + ' ' + word : word;
      if (now && textWidthEm(winAnsi(next)) * size * wf > max) { out.push(now); now = word; } else now = next;
    }
    out.push(now);
  }
  return out;
}

function drawText(page, it, M, ink) {
  const size = it.h / CAPH, c = Math.cos(it.rot), s = Math.sin(it.rot);
  const T = mmul(M, [c * it.wf * it.mx, s * it.wf * it.mx, -s * it.my, c * it.my, it.x, it.y]);
  if (it.h * mscale(M) < 0.15) return;
  page.fillColor(ink);
  const put = (line, yUp) => {
    const coded = winAnsi(line);
    if (!coded.trim()) return;
    const x0 = -textWidthEm(coded) * size * it.ha / 2;
    page.text(mmul(T, [size, 0, 0, size, x0, yUp]), coded);
  };
  if (it.multi) {
    const lines = it.wrap > 0 ? wrapLines(it.lines, it.wrap * 1.02, size, it.wf) : it.lines, n = lines.length;
    const total = (n - 1) * it.lh + it.h, top = it.va === 'top' ? 0 : it.va === 'middle' ? -total / 2 : -total;
    lines.forEach((l, i) => put(l, -(top + it.h + i * it.lh)));
  } else put(it.lines.join(' '), { alphabetic: 0, bottom: 0.3 * it.h, middle: -it.h / 2, top: -it.h }[it.va] || 0);
}

/** A patterned hatch: its lines clipped to its boundary; too fine to print apart, a tint. */
function drawHatch(page, it, M, ink, bg) {
  const lb = opsBox(it.ops);
  if (!lb) return;
  const sc = mscale(M), corners = [[lb[0], lb[1]], [lb[2], lb[1]], [lb[2], lb[3]], [lb[0], lb[3]]];
  let tint = !it.fam.length;
  page.save(); page.lineEnds();
  trace(page, it.ops, M); page.clip(true);
  page.strokeColor(ink); page.lineWidth(0.15); page.dash([]);
  const lines = [];
  for (const f of it.fam) {
    const dx = Math.cos(f.a), dy = Math.sin(f.a), nx = -dy, ny = dx, sp = f.ox * nx + f.oy * ny;
    if (Math.abs(sp) * sc < 0.4) { tint = true; continue; }
    const across = corners.map(([x, y]) => ((x - f.bx) * nx + (y - f.by) * ny) / sp);
    const n0 = Math.floor(Math.min(...across)), n1 = Math.ceil(Math.max(...across));
    if (n1 - n0 > 4000) { tint = true; continue; }
    for (let n = n0; n <= n1; n++) {
      const px = f.bx + n * f.ox, py = f.by + n * f.oy;
      const along = corners.map(([x, y]) => (x - px) * dx + (y - py) * dy), s0 = Math.min(...along), s1 = Math.max(...along);
      lines.push([px + dx * s0, py + dy * s0, px + dx * s1, py + dy * s1]);
    }
  }
  for (const [x1, y1, x2, y2] of lines) { const a = mapply(M, x1, y1), b = mapply(M, x2, y2); page.moveTo(a[0], a[1]); page.lineTo(b[0], b[1]); }
  if (lines.length) page.stroke();
  if (tint) {
    page.fillColor(mix(ink, bg, 0.3));
    corners.forEach(([x, y], i) => { const p = mapply(M, x, y); if (i) page.lineTo(p[0], p[1]); else page.moveTo(p[0], p[1]); });
    page.close(); page.fill();
  }
  page.restore();
}

/** Bands and labels use page mm so even a reduced check print keeps its 2.5 mm lettering. */
function drawGrippers(page, src, M, marks) {
  const { sheetW: W, sheetH: H } = src, [scale, , , , x0, y0] = M;
  const w = W * scale, h = H * scale, size = 2.5;
  page.save(); page.lineWidth(0.1); page.dash([]);
  for (const edge of EDGES) {
    const value = gripOf(src.grippers || {}, edge);
    if (!(value > 0)) continue;
    const vertical = edge === 'left' || edge === 'right', len = vertical ? h : w;
    const band = Math.min(value * scale, vertical ? w : h);
    const r = { top: [x0, y0 + h - band, w, band], bottom: [x0, y0, w, band], left: [x0, y0, band, h], right: [x0 + w - band, y0, band, h] }[edge];
    page.fillColor([0.85, 0.85, 0.85]); page.strokeColor([0.65, 0.65, 0.65]);
    page.rect(...r); page.fill(); page.rect(...r); page.stroke();
    let label = `Gripper ${trimNum(value)} mm`;
    if (textWidthEm(label) * size > len) label = `${trimNum(value)} mm`;
    const half = textWidthEm(label) * size / 2, narrow = band < 3.5;
    let cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2;
    if (narrow) {
      if (edge === 'top') cy = y0 + h + 2;
      if (edge === 'bottom') cy = y0 - 2;
      if (edge === 'left') cx = x0 - 2;
      if (edge === 'right') cx = x0 + w + 2;
    }
    const candidates = (narrow ? [0.15, 0.85, 0.25, 0.75] : [0.5, 0.25, 0.75, 0.15, 0.85])
      .map((f) => Math.max(half + 1, Math.min(len - half - 1, len * f)));
    const free = candidates.find((along) => marks.reg.every((m) => {
      const [mx, my] = mapply(M, m.cx, H - m.cy), radius = 12 * scale + 0.5; // cross arms extend beyond the circle
      const x = vertical ? cx : x0 + along, y = vertical ? y0 + along : cy;
      return Math.abs(mx - x) >= radius + (vertical ? size / 2 : half) || Math.abs(my - y) >= radius + (vertical ? half : size / 2);
    })) ?? candidates[0];
    if (vertical) cy = y0 + free; else cx = x0 + free;
    page.fillColor([0.25, 0.25, 0.25]);
    if (vertical) {
      const sign = edge === 'left' ? 1 : -1;
      page.text([0, sign * size, -sign * size, 0, cx + sign * size * CAPH / 2, cy - sign * half], label);
    } else page.text([size, 0, 0, size, cx - half, cy - size * CAPH / 2], label);
  }
  page.restore();
}

/** One dimension's strokes, page mm (the caller sets the pen and strokes): the line from a to b along x (or along y when up) at cross-coordinate c, a slash at each end, and an extension line at each end from e0 to e1. */
function dimension(page, up, a, b, c, e0, e1) {
  const seg = (u0, v0, u1, v1) => { page.moveTo(...(up ? [v0, u0] : [u0, v0])); page.lineTo(...(up ? [v1, u1] : [u1, v1])); };
  for (const u of [a, b]) { seg(u, e0, u, e1); seg(u - 0.7, c - 0.7, u + 0.7, c + 0.7); }
  seg(a, c, b, c);
}

/** The label gaps (src.gaps, sheet mm): one dimension each, 2.5 mm lettering above the line (left of it when vertical); a gap under 3 mm on the page, or too short for its text, has the text beside the line instead. Drawn inside the sheet clip. */
function drawGaps(page, src, M) {
  const size = 2.5;
  page.save(); page.strokeColor(BLACK); page.fillColor(BLACK); page.lineWidth(0.15); page.dash([]);
  const dims = src.gaps.map((g) => {
    const up = g.dir === 'y', [x1, y1] = mapply(M, up ? g.at : g.from, up ? g.from : g.at), [x2, y2] = mapply(M, up ? g.at : g.to, up ? g.to : g.at);
    const a = up ? y1 : x1, b = up ? y2 : x2, c = up ? x1 : y1, label = trimNum(g.size), w = textWidthEm(label) * size;
    dimension(page, up, a, b, c, c - 1.5, c + 1.5);
    return { up, a, b, c, label, beside: Math.abs(b - a) < 3 || w > Math.abs(b - a) - 0.6, w };
  });
  page.stroke();
  for (const { up, a, b, c, label, beside, w } of dims) {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    if (!up) textAt(page, [1, 0, 0, 1, 0, 0], label, beside ? hi + 1.2 : (a + b) / 2, beside ? c - size * CAPH / 2 : c + 1, size, beside ? 0 : 1);
    else page.text([0, size, -size, 0, beside ? c + size * CAPH / 2 : c - 1, beside ? hi + 1.2 : (lo + hi - w) / 2], label);
  }
  page.restore();
}

/** Overall sheet dimensions live outside the artwork clip, within the reserved check margin. */
function drawSheetSize(page, src, M) {
  const [x, y] = mapply(M, 0, 0), [right, top] = mapply(M, src.sheetW, src.sheetH), size = 2.5;
  page.save(); page.strokeColor(BLACK); page.fillColor(BLACK); page.lineWidth(0.15); page.dash([]);
  dimension(page, false, x, right, top + 4, top + 0.5, top + 6);
  dimension(page, true, y, top, x - 4, x - 0.5, x - 6); page.stroke();
  textAt(page, [1, 0, 0, 1, 0, 0], `${trimNum(src.sheetW)} mm`, (x + right) / 2, top + 5.2, size, 1);
  const label = `${trimNum(src.sheetH)} mm`;
  page.text([0, size, -size, 0, x - 5.2, (y + top - textWidthEm(label) * size) / 2], label);
  page.restore();
}

/** Items on a page: pictures first, under every line and text (TODO 305a); pics: px → { px, w, h, rgb, a } from pictures.js rawPixels. M0 sheet mm → page mm, ws its scale, org the sheet corner in drawing mm. */
function drawItems(page, items, { fl, F, org, M0, ws, bg, inkOf, pics }) {
  const fulls = new Map();
  const fullFor = (m) => { let M = fulls.get(m); if (!M) { M = mmul(M0, mmul([F, 0, 0, F, -org[0], -org[1]], fl.mats[m])); fulls.set(m, M); } return M; };
  for (const it of items) {
    const img = it.k === 'i' && pics?.get(it.px);
    if (img) page.image(mmul(fullFor(it.m), it.q), img);
  }
  page.lineWidth(0.25); page.dash([]);
  for (const it of items) {
    const M = fullFor(it.m), sc = mscale(M);
    if (it.k === 'p' && !it.fill) {
      const w = strokeWidth(it, F, mscale(fl.mats[it.m])) * ws;
      let dash = it.dash && it.dash.reduce((a, x) => a + x, 0) * sc >= 0.3 ? it.dash.map((x) => x * sc) : it.dpx ? it.dpx.map((x) => x * 0.3) : null;
      if (dash && dash.reduce((a, x) => a + x, 0) < 0.3) dash = null;
      if (dash) dash = dotDash(dash, w, it.cap);
      page.strokeColor(inkOf(it.css)); page.lineWidth(w); page.dash(dash || []); page.lineEnds(it.cap, it.join);
      trace(page, it.ops, M); page.stroke();
    } else if (it.k === 'p') {
      page.fillColor(it.a != null && it.a < 1 ? mix(inkOf(it.css, it.exact), bg, it.a) : inkOf(it.css, it.exact));
      trace(page, it.ops, M); page.fill(true);
    } else if (it.k === 'w') {
      page.fillColor(bg); trace(page, it.ops, M); page.fill(true);
    } else if (it.k === 'n') {
      page.fillColor(inkOf(it.css)); circle(page, M, it.x, it.y, 0.4 / (sc || 1)); page.fill();
    } else if (it.k === 't') drawText(page, it, M, inkOf(it.css));
    else if (it.k === 'h') drawHatch(page, it, M, inkOf(it.css), bg);
  }
}

/** Is this item a PDF page picture (an IMAGE on layer "PDF pages", TODO 358a)? */
export const isPagePicture = (fl, it) => it.k === 'i' && fl.layers[it.L[0]]?.name.toLowerCase() === PAGES_LAYER.toLowerCase();

/** Does this source (exportSource's shape: fl, off) hold a shown PDF page picture, also one inside a layout part's block? A picture on a hidden layer is not a page. */
export const hasPagePictures = (src) => !!src?.fl && shownItems(src.fl).some((it) => isPagePicture(src.fl, it) && itemVisible(it, src.off || new Set()));

/**
 * TODO 358b: the page pictures of a drawing as a PDF, one page per picture at its (turned) box, left to right as placed. Each page: the picture, then every
 * other shown object whose box touches its frame, as vector, clipped at the page edge (so one across two pages is cut on each). src as planPdf's (fl, factor, off, name, pics).
 * Returns { pages: [{ n, of, w, h, box }], outside (objects touching no page), build(i) → Page, bytes() → Uint8Array }.
 * shortcut: "touches" is the object's box, so a diagonal line whose box only grazes a page's corner counts as on it (and draws nothing there); upgrade with a segment test if that matters.
 */
export function planPagesPdf(src) {
  const { fl, factor: F } = src, off = src.off || new Set();
  const hide = new Set((src.hide || []).map((s) => s.toLowerCase()));                  // a layout's Sheet and Marks layers are not artwork
  const items = shownItems(fl).filter((it) => itemVisible(it, off) && !it.L.some((l) => hide.has(fl.layers[l].name.toLowerCase())));
  const boxOf = (it) => it.b.map((v) => v * F);
  const pics = items.filter((it) => isPagePicture(fl, it) && boxOf(it)[2] > boxOf(it)[0] && boxOf(it)[3] > boxOf(it)[1]).sort((a, b) => a.b[0] - b.b[0]);
  const others = items.filter((it) => !isPagePicture(fl, it));
  const touches = (it, f) => { const b = boxOf(it); return b[0] <= f[2] + 1e-9 && b[2] >= f[0] - 1e-9 && b[1] <= f[3] + 1e-9 && b[3] >= f[1] - 1e-9; };
  const pages = pics.map((it, i) => { const box = boxOf(it); return { n: i + 1, of: pics.length, w: box[2] - box[0], h: box[3] - box[1], box, _it: it, _on: others.filter((o) => touches(o, box)) }; });
  const inside = new Set(pages.flatMap((p) => p._on.map((o) => o.e)));
  const outside = new Set(others.filter((o) => !inside.has(o.e)).map((o) => o.e)).size;
  const build = (i) => {
    const p = pages[i], page = new Page(p.w, p.h);
    page.save(); page.rect(0, 0, p.w, p.h); page.clip();                               // an object across a page edge is cut here
    drawItems(page, [p._it, ...p._on], { fl, F, org: [p.box[0], p.box[1]], M0: [1, 0, 0, 1, 0, 0], ws: 1, bg: WHITE, inkOf: (css, exact) => (exact ? rgbOf(css) : printInk(css)), pics: src.pics });
    page.restore();
    return page;
  };
  return { pages, outside, build, bytes: () => writePdf(pages.map((_, i) => build(i)), { title: src.name || 'Project D', subject: 'Scale 1 : 1' }) };
}

/** Where the jumbo (printsize.js jumboView, cm) goes on a page pw × ph: s = page mm per cm, ox / oy its bottom-left. The text lines sit above, the cm labels above and left. */
function jumboFit(v, pw, ph, mg, block = 0) {                          // block: the room kept at the bottom for the Print data box
  const top = v.text.length * 6 + 6, left = 6;
  const aw = pw - mg.left - mg.right - left, ah = ph - mg.top - mg.bottom - top - block;
  const s = Math.min(aw / v.L, ah / v.W);
  return { w: pw, h: ph, mg, s, ox: mg.left + left + (aw - v.L * s) / 2, oy: mg.bottom + block + (ah - v.W * s) / 2 };
}

const PRINT_W = 130;                                                 // the Print data box's width, mm, where the page has it

/** The Print data box, CHECK.block high from (x, y): the lines in two columns of six; a long line gets smaller, then is cut. */
function drawPrintData(page, lines, x, y, w) {
  const col = w / 2;
  page.lineWidth(0.25); page.dash([]); page.strokeColor(BLACK); page.fillColor(BLACK);
  page.rect(x, y, w, CHECK.block); page.stroke();
  lines.forEach((line, i) => {
    const size = Math.max(1.6, Math.min(2.5, (col - 3) / textWidthEm(winAnsi(line))));
    codedAt(page, [1, 0, 0, 1, 0, 0], fitText(line, size, col - 3), x + 1.5 + Math.floor(i / 6) * col, y + CHECK.block - 3.4 - (i % 6) * 3.4, size);
  });
}

/** The Jumbo view page: wastage grey, the cut pieces white, each print sheet outlined with its parts. */
function drawJumbo(v, p) {
  const { mg, s, ox, oy } = p.jumbo, page = new Page(p.w, p.h), I = [1, 0, 0, 1, 0, 0];
  const M = [s, 0, 0, -s, ox, oy + v.W * s];                         // jumbo cm, y down → page mm
  const rect = (x, y, w, h) => page.rect(ox + x * s, oy + (v.W - y - h) * s, w * s, h * s);
  page.dash([]); page.lineWidth(0.2); page.strokeColor(BLACK);
  page.fillColor([0.85, 0.85, 0.85]); rect(0, 0, v.L, v.W); page.fill();
  if (v.count) { page.fillColor(WHITE); for (const c of v.cuts || [[0, 0, v.nL * v.step[0], v.nW * v.step[1]]]) { rect(...c); page.fill(); } }
  v.at.forEach(([x, y, n], i) => {
    const one = v.shapes?.[n] || v;
    rect(x, y, ...one.step); page.strokeColor([0.65, 0.65, 0.65]); page.stroke();
    page.strokeColor(BLACK); rect(x, y, ...one.size); page.stroke();
    if (i >= v.partSheets) return;
    for (const poly of one.parts) {
      poly.forEach(([u, w], k) => { const q = mapply(M, x + u, y + w); if (k) page.lineTo(q[0], q[1]); else page.moveTo(q[0], q[1]); });
      page.close();
    }
    if (one.parts.length) page.stroke();
  });
  rect(0, 0, v.L, v.W); page.stroke();
  if (v.strips) { page.lineWidth(0.6); for (const c of v.strips) { rect(...c); page.stroke(); } page.lineWidth(0.2); }
  page.fillColor(BLACK);
  v.text.forEach((line, i) => textAt(page, I, line, mg.left, p.h - mg.top - 4 - i * 6, 4));
  const cm = (n) => `${Number(n.toFixed(2))} cm`, high = textWidthEm(winAnsi(cm(v.W))) * 3.5;
  textAt(page, I, cm(v.L), ox + v.L * s / 2, oy + v.W * s + 1.5, 3.5, 1);
  page.text([0, 3.5, -3.5, 0, ox - 1.5, oy + (v.W * s - high) / 2], winAnsi(cm(v.W)));
  if (p.data) {
    const w = Math.min(PRINT_W, p.w - mg.left - mg.right);
    drawPrintData(page, p.data, p.w - mg.right - w, mg.bottom, w);
  }
  return page;
}

function drawPage(src, o, plan, p, artBox) {
  const { fl, factor: F, sheetW: W, sheetH: H } = src, org = src.origin || [0, 0];
  const g = p._g, geo = p._geo, custom = o.page === 'custom', tile = geo.tile, mg = geo.mg || marginsOf(o);
  const check = o.page === 'check' || (custom && !tile), scaled = o.page === 'check' || custom;      // a custom page is a check page when it is one page; check and custom are never film
  const neg = o.negative && !scaled, mirror = o.mirror && !scaled;
  const bg = neg ? BLACK : WHITE, markInk = neg ? WHITE : BLACK;
  const inkOf = (css, exact) => (neg ? WHITE : o.black ? BLACK : exact ? rgbOf(css) : printInk(css));
  const page = new Page(p.w, p.h);
  // sheet mm → page mm
  const flip = mirror ? [-1, 0, 0, 1, W, 0] : [1, 0, 0, 1, 0, 0];
  let B = [1, 0, 0, 1, 0, 0];                                                        // the page-level matrix, for labels
  let M0 = flip;
  if (tile) { M0 = custom ? [geo.scale.s, 0, 0, geo.scale.s, mg.left - tile.x0, mg.bottom - tile.y0] : mmul([1, 0, 0, 1, mg.left - tile.x0, mg.bottom - tile.y0], flip); }
  if (check) { const f = geo.scale; M0 = [f.s, 0, 0, f.s, f.ox, f.oy]; }
  if (!tile && !check && mirror) B = flip;                                           // a sheet-size page is mirrored whole
  const ws = mscale(M0);
  const minW = check ? 0.1 : 0.08;
  const marks = artBox ? markGeometry({ count: 1, x0: artBox[0], y0: H - artBox[3], gridW: artBox[2] - artBox[0], gridH: artBox[3] - artBox[1] }, { crop: o.crop, reg: o.reg }) : { crop: [], reg: [] };
  const sheetNotes = check && !src.part && o.sheetSizeGripper, gapNotes = check && !src.part && o.labelGap && src.gaps?.length;

  if (neg) { page.fillColor(BLACK); page.rect(0, 0, p.w, p.h); page.fill(); }
  if (tile) { page.save(); page.rect(mg.left, mg.bottom, tile.tw, tile.th); page.clip(); }

  if (check) {                                                                       // sheet outline and optional bands; only artwork is clipped to the sheet
    page.strokeColor([0.35, 0.35, 0.35]); page.lineWidth(0.2); page.dash([]);
    const a = mapply(M0, 0, 0), b = mapply(M0, W, H);
    if (!src.part) { page.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]); page.stroke(); }     // a part's page has no sheet outline
    if (sheetNotes) drawGrippers(page, src, M0, marks);
    page.save(); page.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]); page.clip();
  }

  drawItems(page, g.items, { fl, F, org, M0, ws, bg, inkOf, pics: src.pics });

  // crop and registration marks round the art, the same on every page so the colours register
  page.lineEnds();
  if ((o.crop || o.reg) && artBox) {
    page.strokeColor(markInk); page.lineWidth(Math.max(0.25 * (check ? ws : 1), minW)); page.dash([]);
    const seg = ([x1, y1, x2, y2]) => { const a = mapply(M0, x1, H - y1), b = mapply(M0, x2, H - y2); page.moveTo(a[0], a[1]); page.lineTo(b[0], b[1]); };
    marks.crop.forEach(seg);
    for (const m of marks.reg) { circle(page, M0, m.cx, H - m.cy, m.r); m.cross.forEach(seg); }
    page.stroke();
  }
  if (gapNotes) drawGaps(page, src, M0);
  if (tile || check) page.restore();
  if (sheetNotes) drawSheetSize(page, src, M0);

  // labels
  const colour = colourName(g), job = `${src.name || 'drawing'} · ${src.date || ''} · ${colour} · ${p.n}/${p.of}`;
  page.fillColor(markInk); page.strokeColor(markInk);
  if (tile) {
    page.lineWidth(0.1); page.dash([2, 2]); page.rect(mg.left, mg.bottom, tile.tw, tile.th); page.stroke(); page.dash([]);
    const label = `Tile ${tile.n}/${tile.of} · column ${tile.col} of ${tile.cols}, row ${tile.row} of ${tile.rows} · overlap ${TILE.overlap} mm` +
      (custom ? ` · scale ${scaleText(geo.scale.s)}` : '') + (o.strip ? ` · ${job}` : ` · ${colour}`);
    page.fillColor(markInk);
    // Preserve Standard's bytes; custom labels follow the available bottom margin.
    page.text([2.8, 0, 0, 2.8, mg.left, o.margins ? Math.max(1.5, mg.bottom / 2) : 2.6], fitText(label, 2.8, p.w - mg.left - mg.right));
  } else if (check && (o.titleBlock.enabled || layoutData(src))) {
    // bottom band: the Print data box sits bottom right, or left of the title block, which then takes the rest
    const data = layoutData(src), x1 = p.w - mg.right, y0 = mg.bottom, y1 = mg.bottom + CHECK.block;
    const dw = data ? Math.min(PRINT_W, o.titleBlock.enabled ? (x1 - mg.left) / 2 : x1 - mg.left) : 0;
    if (data) drawPrintData(page, data, o.titleBlock.enabled ? mg.left : x1 - dw, y0, dw);
    if (o.titleBlock.enabled) {
      const x0 = mg.left + dw, half = (x1 - x0) / 2;
      page.lineWidth(0.25); page.rect(x0, y0, x1 - x0, CHECK.block); page.stroke();
      const texts = titleBlockTexts(src, p, o.titleBlock);
      // a narrowed title block: a left line takes what its right-hand neighbour leaves, not just half
      const room = (right, size) => (data ? x1 - x0 - textWidthEm(winAnsi(right)) * size - 9 : half - 6);
      page.text([5, 0, 0, 5, x0 + 3, y1 - 8], fitText(texts.file, 5, room(texts.scale, 5)));
      page.text([3.2, 0, 0, 3.2, x0 + 3, y1 - 14], fitText(texts.size, 3.2, room(texts.date, 3.2)));
      page.text([3, 0, 0, 3, x0 + 3, y0 + 3.5], fitText(texts.footnote, 3, room('', 3)));
      codedAt(page, [1, 0, 0, 1, 0, 0], fitText(texts.scale, 5, half - 6), x1 - 3, y1 - 8, 5, 2);
      codedAt(page, [1, 0, 0, 1, 0, 0], fitText(texts.date, 3.2, half - 6), x1 - 3, y1 - 14, 3.2, 2);
    }
  } else if (!check && o.strip) {
    const size = Math.min(6, Math.max(2.5, Math.min(W, H) / 150));
    textAt(page, B, job, W - Math.min(10, W / 20), Math.min(6, H / 20), size, 2);
  }
  return page;
}
