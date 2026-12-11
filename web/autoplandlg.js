// autoplandlg.js — the Auto plan dialog (TODO 364e1, 373a): the parts ticked, ranges, the live count, Run in autoplan-worker.js, the top
// plans in a table; a row clicked is applied to the layout (364e2, 373c). The search is autoplan.js (pure), for two or more parts autoplanmany.js
// (with no jumbo, on this sheet). Part names come from files, so they go in as text, via h().
import { h, icon } from './dom.js';
import { numStepper } from './numstep.js';
import { countCombos, unequalLanes, ROLL_TOP } from './autoplan.js';
import { divisions, mergeManyRows, searchClearances, BUDGET, STEP_BUDGET, CAP } from './autoplanmany.js';
import { freeRollLength, gridRollForSparrow, nearRoll, nearSparrowJob, nearSparrowRow, sparrowJob, sparrowRow } from './autoplansparrow.js';
import { polyArea, polyBox, MAX_PIECES } from './nest.js';
import { MAX_LINE, MAX_COUNT, stepRepeat, usableArea } from './layout.js';
import { placements } from './apply.js';
import { planJumbo, sizeReading, splitReading, cutOf } from './printsize.js';

const WARN = 1e6;
const RUNS = 'Runs until you press Stop. The best layouts so far stay.';      // the warning line of a No time limit Run
const SAMPLED = 'Over 64 combinations. Using Min, middle and Max.';
const SLOW = 20;          // a many-part Run on more print sizes than this asks first
const STALE = 'Part or jumbo changed since this plan: run again';
const MAX_CUTS = 500000;
const RANGES = [['upsAcross', 'Ups across'], ['upsAlong', 'Ups along'], ['gapX', 'Gap X, mm'], ['gapY', 'Gap Y, mm'], ['grip', 'Grippers, mm'], ['extraX', 'Extra gap X, mm'], ['extraY', 'Extra gap Y, mm']];
const PRINT = [['printL', 'Print size L'], ['printW', 'Print size W']];

const num = (text) => (String(text).trim() === '' ? NaN : Number(text));
const bad = (message) => { throw new RangeError(message); };
const validPerSet = (v) => Number.isSafeInteger(v) && v >= 1;
const stripUps = (s, perSet = 1) => Math.floor(s.cols * s.rows / perSet) * perSet;

function validSparrowRow(row, ids) {
  return row?.kind === 'roll' && [row.w, row.h].every((v) => Number.isFinite(v) && v >= 0.1)
    && [row.gap, row.grip, row.total, row.sets, row.rate, row.utilPct, row.unusedPct, row.scrapPct].every((v) => Number.isFinite(v) && v >= 0)
    && Array.isArray(row.counts) && row.counts.length === ids.length && row.counts.every((v) => Number.isInteger(v) && v > 0)
    && Array.isArray(row.placements) && row.placements.length <= MAX_COUNT && row.placements.length === row.total
    && row.placements.every((p) => p && ids.includes(p.partId) && [p.x, p.y, p.rot].every(Number.isFinite));
}

/** TODO 427b: a near Sparrow row's settings (the file is not trusted). */
const validSparrowNear = (near) => !!near && [near.gap, ...(Array.isArray(near.grips) ? near.grips : [NaN]), ...(near.offset === undefined ? [] : [near.offset])].every((v) => Number.isFinite(v) && v >= 0)
  && near.grips.length === 4;

/** The fields as typed, each time the dialog opens. at: the layout's { gapX, gapY, grip } (mm). */
export function autoPlanDefaults({ gapX, gapY, grip }) {
  const r = (min, max = min) => ({ min: String(min), max: String(max), step: '1' });
  const print = () => ({ min: '0', max: '' });
  return { mode: 'fill', maxSets: '', turns: 'all', turnStep: '90', noLimit: false, tolerance: '0.1', spacing: 'gap', offset: '5', upsAcross: r(1, 10), upsAlong: r(1, 10), upsAll: { min: '', max: '' }, gapX: r(gapX), gapY: r(gapY), grip: r(grip), extraX: r(0), extraY: r(0),
    printL: print(), printW: print(), multi: false, strips: '2', stripStep: '5' };
}

/** The - / + rule of a dialog box (TODO 371): Min / Max go by their row's Step, a Step box by 0.5 (Ups: whole, as the search wants), the rest by 1. part: min | max | step, none for the single boxes. */
export function autoPlanRule(key, part, rowStep) {
  if (key.startsWith('print')) return { step: 0.5, lo: 0 };       // Min / Max only, no Step box
  if (key === 'maxSets') return { step: 1, lo: 1 };
  if (key === 'turnStep') return { step: 1, lo: 1, hi: 180 };
  if (key === 'tolerance') return { step: 0.05, lo: 0, hi: 0.5 };
  if (key === 'offset') return { step: 0.5, lo: 0.5, hi: 50 };
  if (part === 'step') return key.startsWith('ups') ? { step: 1, lo: 1 } : { step: 0.5, lo: 0.5 };
  if (part) return { step: Number(rowStep) > 0 ? Number(rowStep) : 1, lo: key.startsWith('ups') ? 1 : 0 };
  if (key === 'stripStep') return { step: 0.5, lo: 1 };
  if (key === 'strips') return { lo: 2, hi: 4 };
  return {};
}

/** The fields a layout file holds, over the defaults: only the ones we know, of the right type (the file is not trusted). */
export function autoPlanTyped(defaults, saved) {
  if (typeof defaults !== 'object') return typeof saved === typeof defaults ? saved : defaults;
  return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, autoPlanTyped(v, saved?.[k])]));
}

/**
 * The last run a layout file holds, { base (part and jumbo), sheet, roll (the rows), pct, status, on: { kind, i } the row applied },
 * or null: only rows the table and planSettings can take (the file is not trusted).
 */
export function autoPlanRun(saved) {
  const from = (v, min = 0) => Number.isFinite(v) && v >= min;
  const list = (a, max, ok) => Array.isArray(a) && a.length <= max && a.every((x) => !!x && ok(x));
  const extra = (a) => list(a, MAX_LINE, (e) => from(e.after) && from(e.mm));
  const strip = (s) => from(s.w, 0.1) && from(s.h, 0.1) && [s.gapX, s.gapY, s.grip].every((v) => from(v))      // 0.1 cm: a sheet of 1 mm or more
    && (s.offset === undefined || (from(s.offset, 0.5) && s.offset <= 50))
    && [s.cols, s.rows].every((v) => Number.isInteger(v) && v >= 1) && [s.size, s.sheets, s.n, s.along, s.nL, s.nW].every((v) => v === undefined || from(v)) && extra(s.extraCols) && extra(s.extraRows);
  const rows = (a, max, keys) => list(a, max, (p) => keys.every((k) => from(p[k])) && (p.near === undefined || p.near === true)
    && [null, 'L', 'W'].includes(p.side) && list(p.strips, 4, strip) && p.strips.length > 0);
  if (!saved || !rows(saved.sheet, 10, ['parts', 'waste', 'utilPct', 'scrapPct']) || !rows(saved.roll, ROLL_TOP, ['perMetre', 'unusedPct', 'utilPct', 'scrapPct'])) return null;
  const { base, sheet, roll, on, partId, perSet } = saved;
  return { base, ...(typeof partId === 'string' && { partId }), ...(validPerSet(perSet) && { perSet }), sheet, roll, on,
    ...(typeof partId === 'string' && validSparrowRow(saved.sparrow, [partId]) && { sparrow: saved.sparrow }),
    ...(typeof partId === 'string' && validSparrowRow(saved.sparrowNear, [partId]) && validSparrowNear(saved.sparrowNear.near) && { sparrowNear: saved.sparrowNear }),
    pct: Math.min(100, Math.max(0, Number(saved.pct) || 0)), status: saved.status === 'Done' ? 'Done' : 'Stopped' };
}

/**
 * The last many-part run a layout file holds, { base (the jumbo, or this sheet as sheetBase), parts: [{ id, w, h }], mode, names, gap, grip,
 * rows (autoplanmany.js's, with every placement), pct, status, on: the row applied, latest: no one-part run since }, or null (the file is not trusted).
 */
export function autoPlanManyRun(saved) {
  const from = (v, min = 0) => Number.isFinite(v) && v >= min;
  const list = (a, max, ok) => Array.isArray(a) && a.length <= max && a.every((x) => !!x && ok(x));
  if (!saved || !list(saved.parts, MAX_PIECES, (p) => typeof p.id === 'string' && from(p.w) && from(p.h))) return null;
  const { base, parts, mode, names, gap, grip, rows, on, perSet, offset } = saved, ids = new Set(parts.map((p) => p.id));
  const row = (r) => ['sheet', 'roll', 'this'].includes(r.kind) && from(r.w, 0.1) && from(r.h, 0.1) && [r.total, r.sets, r.utilPct, r.scrapPct].every((v) => from(v))
    && (r.kind === 'this' || from(r.kind === 'roll' ? r.unusedPct : r.waste))
    && [r.gap, r.grip].every((v) => v === undefined || from(v))
    && (r.near === undefined || (!!r.near && from(r.near.gap) && Array.isArray(r.near.grips)
      && r.near.grips.length === 4 && r.near.grips.every((v) => from(v))))
    && Array.isArray(r.counts) && r.counts.length === parts.length && r.counts.every((v) => from(v))
    && list(r.placements, MAX_PIECES, (p) => ids.has(p.partId) && [p.x, p.y, p.rot].every((v) => Number.isFinite(v)));
  if (!base || typeof base !== 'object' || !['fill', 'sets'].includes(mode) || !from(gap) || !from(grip)
    || !Array.isArray(names) || names.length !== parts.length || !names.every((t) => typeof t === 'string')
    || !list(rows, 10, row)) return null;
  const sparrow = validSparrowRow(saved.sparrow, [...ids]) ? saved.sparrow : null;
  return { base, parts, mode, names, gap, grip, rows, pct: Math.min(100, Math.max(0, Number(saved.pct) || 0)), status: saved.status === 'Done' ? 'Done' : 'Stopped',
    ...(from(offset, 0.5) && offset <= 50 && { offset }),
    ...(saved.sampled === true && { sampled: true }),
    ...(mode === 'sets' && perSet?.length === parts.length && list(perSet, MAX_PIECES, validPerSet) && { perSet }),
    ...(sparrow && { sparrow }), ...((Number.isInteger(on) || (sparrow && on === 'sparrow')) && { on }), latest: saved.latest === true };
}

/** The Parts list search (TODO 379), as the Parts library's: the text trimmed, any case, contained in the name. */
export const partMatches = (name, text) => name.toLowerCase().includes(text.trim().toLowerCase());

/** The Parts heading: "Parts (2 ticked hidden)" when the search hides ticked parts (they still count in the plan), else "Parts". */
export function partsHeading(parts, ticked, text) {
  const hidden = parts.filter((p) => ticked.has(p.id) && !partMatches(p.name, text)).length;
  return hidden ? `Parts (${hidden} ticked hidden)` : 'Parts';
}

/** The ticked parts are the ones that run searched, at the same size. */
export const sameParts = (saved, chosen) => saved.length === chosen.length
  && chosen.every((p) => saved.some((q) => q.id === p.id && Math.abs(q.w - p.w) <= 0.01 && Math.abs(q.h - p.h) <= 0.01));

/**
 * This sheet as a "This sheet" run searched it: its size, usable area and what is on it. sheet: { w, h, area, fixed } (mm).
 * shortcut: what is on it is the count and the mean of the outlines' boxes, so a part turned about its own centre into the same box is missed.
 */
export function sheetBase({ w, h, area, fixed }) {
  const boxes = fixed.map(polyBox), mean = (i) => boxes.reduce((s, b) => s + b[i], 0) / (boxes.length || 1);
  return { sheetW: w, sheetH: h, areaX: area.x, areaY: area.y, areaW: area.w, areaH: area.h, fixed: fixed.length, x0: mean(0), y0: mean(1), x1: mean(2), y1: mean(3) };
}

/** Where the title block was (its outline, sheet mm) as a print size run keeps it; nothing without one. */
export function titleBase(title) {
  if (!title) return {};
  const [titleX0, titleY0, titleX1, titleY1] = polyBox(title);
  return { titleX0, titleY0, titleX1, titleY1 };
}

/** The part or the jumbo is not what that run searched (gaps and grippers do not count). 0.01: a reopened part comes back with float noise. */
export const autoPlanStale = (run, base) => Object.keys(base).some((k) => !(Math.abs((base[k] || 0) - run.base?.[k]) <= 0.01));

const tidy = (v) => Math.round(v * 1e6) / 1e6;                 // min + k × step: 8.299999999999999 is 8.3
const upMm = (cm) => Math.ceil(cm * 1000 - 1e-6) / 100;        // cm → mm, up to 0.01: never below what the grid needs

const stripSettings = (s) => {
  const extra = (list) => list.map((e) => ({ after: e.after, mm: tidy(e.mm) }));
  const grip = tidy(s.grip);
  return { sheetW: upMm(s.w), sheetH: upMm(s.h), gripTop: grip, gripRight: grip, gripBottom: grip, gripLeft: grip, gapX: tidy(s.gapX), gapY: tidy(s.gapY),
    fit: false, rows: s.rows, cols: s.cols, extraRows: extra(s.extraRows), extraCols: extra(s.extraCols), rotate: '0',
    ...(s.offset !== undefined && { gridOffset: s.offset, ...(['cols', 'rows'].includes(s.gridPair) && { gridPair: s.gridPair }) }) };
};

/** One print sheet and grid, whichever way it is turned on the jumbo. */
const sheetKey = (set) => JSON.stringify({ ...set, sheetW: Math.min(set.sheetW, set.sheetH), sheetH: Math.max(set.sheetW, set.sheetH) });

/** A cut plan whose strips need different print sheets or grids: a layout holds one, so each is applied on its own. */
export const stripsDiffer = (plan) => new Set(plan.strips.map((s) => sheetKey(stripSettings(s)))).size > 1;

/** What the layout keeps of a cut plan (s.stripCut, drawn by printsize.js jumboView), or null. kind: 'sheet' | 'roll'; base: the jumbo searched, cm. */
export function stripCutOf(kind, plan, base, perSet = 1) {
  if (!plan.side || plan.strips.length < 2) return null;
  const roll = kind === 'roll';
  return { kind, side: plan.side, jumboL: base?.jumboL || 0, jumboW: base?.jumboW || 0, rollW: base?.rollW || 0,
    strips: plan.strips.map((s) => ({ size: s.size, w: s.w, h: s.h, turned: roll ? !s.turned : !!s.turned,     // turned: down the Jumbo view
      ups: stripUps(s, perSet), nL: roll ? 0 : s.nL, nW: roll ? s.n : s.nW })) };
}

/** The strips of a cut plan that need a layout each: strip 1, then every other print size. → [{ k, set }] */
export function stripLayouts(plan, perSet = 1) {
  const seen = new Map();
  plan.strips.forEach((_, k) => { const set = planSettings(plan, k, perSet), key = sheetKey(set); if (!seen.has(key)) seen.set(key, { k, set }); });
  return [...seen.values()];
}

/** The layout settings strip i of a plan sets (layoutdoc.js keys, mm). RangeError when a layout cannot hold it. */
export function planSettings(plan, i = 0, perSet = 1) {
  const set = stripSettings(plan.strips[i]);
  if (set.cols > MAX_LINE || set.rows > MAX_LINE || set.cols * set.rows > MAX_COUNT) bad(`Too many ups for a layout grid (${MAX_LINE} a line, ${MAX_COUNT} in all), so it was not applied.`);
  return perSet > 1 ? { ...set, gridPerSet: perSet } : set;
}

/** An empty box is 0 (no limit); anything below 0 or not a number is a RangeError with `message`. */
const limit = (text, message) => {
  const v = String(text).trim() === '' ? 0 : num(text);
  if (!(v >= 0)) bad(message);
  return v;
};

/** The print size ranges, cm (Max is the machine limit). */
function sizeLimits(typed) {
  const input = {};
  for (const [key, name] of PRINT) {
    const [min, max] = ['min', 'max'].map((k) => limit(typed[key][k], `${name}: a size in cm, or leave it empty`));
    if (max > 0 && min > max) bad(`${name}: min is more than max`);
    input[key] = { min, max };
  }
  return input;
}

/** Max sets in Sets mode; 0 (none) in Fill mode or when the box is empty. */
function maxSetsOf(typed) {
  if (typed.mode !== 'sets' || String(typed.maxSets).trim() === '') return 0;
  const v = num(typed.maxSets);
  if (!(Number.isInteger(v) && v >= 1)) bad('Max sets: a whole number from 1, or leave it empty');
  return v;
}

/** Turns → 'free' (any angle), or the degrees: 0, step, 2 × step … below 360. */
function rotationsOf(typed) {
  if (typed.turns === 'free') return 'free';
  const v = num(typed.turnStep);
  if (!(Number.isInteger(v) && v >= 1 && v <= 180)) bad('Angle step: a whole number of degrees from 1 to 180');
  return Array.from({ length: Math.ceil(360 / v) }, (_, i) => i * v);
}

/** Empty Max keeps a single value in a many-part search. */
function clearanceRange({ min: lo, max: hi, step: by }, name) {
  const min = num(lo);
  if (!(Number.isFinite(min) && min >= 0)) bad(`${name}: give a min of 0 or more`);
  const max = String(hi ?? '').trim() === '' ? min : num(hi);
  if (!Number.isFinite(max)) bad(`${name}: give a max, or leave it empty`);
  if (max < min) bad(`${name}: min is more than max`);
  const step = num(by), stepped = Number.isFinite(step) && step > 0;
  if (max > min && !stepped) bad(`${name}: step must be more than 0`);
  return { min, max, step: stepped ? step : 1 };
}

function toleranceOf(typed) {
  const v = num(typed.tolerance ?? '0.1');
  if (!(v >= 0 && v <= 0.5)) bad('Tolerance: give a value from 0 to 0.5 mm');
  return v;
}

function contourOffset(typed) {
  if (typed.spacing !== 'contour') return {};
  const offset = num(typed.offset), { lo, hi } = autoPlanRule('offset');
  if (!(offset >= lo && offset <= hi)) bad(`Contour offset: give a value from ${lo} to ${hi} mm`);
  return { offset };
}

/** What every many-part search takes: gap ranges (mm), Mode, Turns and the limits on all parts. */
function packInput(typed) {
  const spacing = typed.spacing === 'contour' ? contourOffset(typed)
    : { gapX: clearanceRange(typed.gapX, 'Gap X'), gapY: clearanceRange(typed.gapY, 'Gap Y') };
  const input = { ...spacing, mode: typed.mode, maxSets: maxSetsOf(typed), rotations: rotationsOf(typed) };
  const [minParts, maxParts] = ['min', 'max'].map((k) => limit(typed.upsAll[k], 'Ups (all parts): a number from 1, or leave it empty'));
  if (maxParts > 0 && minParts > maxParts) bad('Ups (all parts): min is more than max');
  return { ...input, minParts, maxParts, tolerance: toleranceOf(typed), ...(typed.noLimit && { noLimit: true }) };
}

/** The typed fields → autoplanmany.js's input, less the parts. jumbo: { jumboL, jumboW, rollW } (cm). */
export function manyInput(jumbo, typed) {
  return { ...jumbo, ...sizeLimits(typed), grippers: clearanceRange(typed.grip, 'Grippers'), ...packInput(typed) };
}

/** The same for "This sheet" (no jumbo): its own grippers; print size ranges and the Grippers box are not used. sheet: as sheetBase takes it. */
export const thisSheetInput = (sheet, typed) => ({ sheet: { w: sheet.w / 10, h: sheet.h / 10, area: sheet.area, fixed: sheet.fixed,
  ...(sheet.grippers && { grippers: sheet.grippers }) }, ...packInput(typed) });

/** The layout settings a many-part row sets (layoutdoc.js keys, mm). A legal "This sheet" row keeps its own grippers. */
export function manySettings(run, row) {
  const here = row.kind === 'this';
  const gap = row.near ? tidy(row.near.gap) : row.gap ?? tidy(run.gap);
  if (here && !row.near) return row.gap === undefined ? null : { gapX: gap, gapY: gap };
  const [gripTop, gripRight, gripBottom, gripLeft] = row.near?.grips.map(tidy) || Array(4).fill(row.grip ?? tidy(run.grip));
  return { ...(here ? {} : { sheetW: upMm(row.w), sheetH: upMm(row.h) }), gripTop, gripRight, gripBottom, gripLeft, gapX: gap, gapY: gap };
}

/** One many-part row as the table's cells, each a list of lines. names: the ticked parts', in the row's counts order. */
export function manyCells(mode, row, names, perSet = []) {
  const each = row.counts.join(' + ');
  const sets = `${row.sets} set${row.sets === 1 ? '' : 's'}`;
  const summary = perSet.some((count) => count > 1) ? `${sets} (${row.total} parts)` : `${sets} = ${row.sets} of each`;
  const sizeCell = row.kind === 'this' ? ['This sheet', `${size(row.w)} × ${size(row.h)}`] : [sizeReading(row.w, row.h), row.kind === 'roll' ? 'Roll' : 'Sheet'];
  if (row.gap !== undefined && row.grip !== undefined) sizeCell.push(`gap ${row.gap}, gripper ${row.grip} mm`);
  return [
    [percent(row.utilPct)],
    sizeCell,
    mode === 'sets' ? [summary] : [`${row.total} part${row.total === 1 ? '' : 's'}`, each],
    [percent(row.scrapPct)],
    names.map((name, i) => `${name} ${row.counts[i]}`).join(', '),
  ];
}

/** The typed fields → autoplan.js's input and how many combinations it is. base: part and jumbo. RangeError with the reason. */
export function autoPlanInput(base, typed, perSet = 1) {
  const input = { ...base, ...contourOffset(typed), multi: typed.multi, tolerance: toleranceOf(typed) };
  if (input.offset !== undefined) {
    const rotations = typed.mode === 'fill' ? rotationsOf(typed) : [];
    input.turnedPairs = rotations === 'free' || rotations.includes(180);
  }
  for (const [key] of RANGES) {
    if (input.offset !== undefined && (key === 'gapX' || key === 'gapY')) continue;
    input[key] = { min: num(typed[key].min), max: num(typed[key].max), step: num(typed[key].step) };
  }
  Object.assign(input, sizeLimits(typed));
  // Sets of one part: the grid search keeps whole sets and caps the pieces per print sheet.
  const most = maxSetsOf(typed);
  if (typed.mode === 'sets' && perSet > 1) input.perSet = perSet;
  if (most) input.maxUps = most * (input.perSet || 1);
  if (typed.multi) {
    const strips = num(typed.strips), stripStep = num(typed.stripStep);
    if (![2, 3, 4].includes(strips)) bad('Strips per side: 2, 3 or 4');
    if (!(stripStep >= 1)) bad('Strip step: 1 cm or more');
    // the cuts are listed to be counted: a long side with a fine step runs out of memory (about steps^(strips - 1) of them)
    const steps = Math.max(base.jumboL || 0, base.jumboW || 0, base.rollW || 0) / stripStep;
    if (steps ** (strips - 1) / [2, 12, 144][strips - 2] > MAX_CUTS) bad('Too many cuts to count: raise Strip step or lower Strips per side');
    Object.assign(input, { strips, stripStep });
  }
  return { input, total: countCombos(input) };
}

const size = (v) => v.toFixed(1);
const sparrowSize = (row) => sizeReading(row.w, row.h);
const percent = (v) => `${size(v)} %`;
const unusedLabel = (kind) => kind === 'roll' ? 'Roll unused %' : 'Jumbo unused';
const unusedText = (kind, row) => kind === 'roll' ? percent(row.unusedPct) : `${Math.round(row.waste)} cm²`;
const unusedHead = (kinds) => ['sheet', 'roll'].filter((kind) => kinds.includes(kind)).map(unusedLabel).join(' / ');
const round2 = (v) => Math.round(v * 100) / 100;
const n = (v) => String(round2(v));
const nearMark = (gap, grip, offset) => h('span', { class: 'apnear', 'data-testid': 'ap-near' },
  `Near · gap ${gap.toFixed(2)} mm, gripper ${grip.toFixed(2)} mm${offset === undefined ? '' : `, offset ${offset.toFixed(2)} mm`}`);
/** A near grid row's contour offset when it is below the legal rows' (the row before it), else undefined. */
const nearOffset = (rows, plan) => {
  const was = rows.find((p) => !p.near)?.strips[0].offset, now = Math.min(...plan.strips.map((s) => s.offset ?? Infinity));
  return now < was ? now : undefined;
};
const rollSheetsPerMetre = (s) => s.n * 100 / s.along;

// Add the displayed lane rates so the total and gain agree with the breakdown.
function rollRateShown(plan, perSet) {
  const rate = plan.strips.reduce((sum, s) => sum + round2(rollSheetsPerMetre(s) * stripUps(s, perSet)), 0);
  return Number.isFinite(rate) ? round2(rate) : round2(plan.perMetre);
}

/**
 * One plan as the table's cells. One print size cut into strips says it once, with the sheets per jumbo (roll: per metre) of each strip;
 * strips that differ give "60x40 x5 + 50x35 x4" and a line each for the grid. kind: 'sheet' | 'roll'.
 */
export function planCells(kind, plan, bestEqual, perSet = 1) {
  const roll = kind === 'roll', differ = stripsDiffer(plan), per = roll ? rollSheetsPerMetre : (s) => s.sheets;
  const lines = (f) => (differ ? plan.strips : plan.strips.slice(0, 1)).map(f);
  const gap = (extra) => (extra.length ? ` + ${extra.map((e) => n(e.mm)).join(', ')}` : '');
  const rate = roll ? rollRateShown(plan, perSet) : plan.parts;
  const parts = [roll ? `${n(rate)} per m` : `${rate} per jumbo`];
  const printSizes = differ ? [plan.strips.map((s) => `${n(s.w)}x${n(s.h)} x${n(per(s))}`).join(' + ')] : lines((s) => sizeReading(s.w, s.h, '', cutOf(kind, plan, s)));
  if (!differ && plan.strips.length > 1) {
    const each = plan.strips.map((s) => round2(per(s)));
    parts.push(`${n(each.reduce((a, v) => a + v, 0))} = ${each.map(n).join(' + ')} sheets${roll ? ' per m' : ''}`);
  }
  if (roll && unequalLanes(plan)) {
    printSizes.push(`Lanes ${plan.strips.map((s) => n(s.size)).join(' + ')} cm`);
    if (bestEqual?.perMetre > 0 && plan.perMetre > bestEqual.perMetre + 1e-6) {
      const gain = size((rate / rollRateShown(bestEqual, perSet) - 1) * 100);
      if (+gain > 0 && Number.isFinite(+gain)) parts.push(`+${gain} %`);
    }
  }
  return [
    [percent(plan.utilPct)],
    [kind === 'roll' ? 'Roll' : 'Sheet'],
    printSizes,
    lines((s) => {
      const ups = stripUps(s, perSet), sets = ups / perSet;
      return `${s.cols} × ${s.rows} (${ups})` + (perSet > 1 ? ` = ${sets} set${sets === 1 ? '' : 's'}` : '');
    }),
    lines((s) => s.offset === undefined ? `${n(s.gapX)}${gap(s.extraCols)} × ${n(s.gapY)}${gap(s.extraRows)}`
      : `Contour offset ${s.offset}${s.extraCols.length || s.extraRows.length ? ` (X${gap(s.extraCols)}, Y${gap(s.extraRows)})` : ''}`),
    lines((s) => n(s.grip)),
    parts,
    [unusedText(kind, plan)],
    [percent(plan.scrapPct)],
  ];
}

const gridHeads = (unused) => ['Utilisation %', 'Jumbo', 'Print size, cm', 'Ups', 'Gaps X × Y, mm', 'Grippers, mm', 'Parts', unused, 'Scrap %'];
const manyHeads = (mode, unused) => ['Utilisation %', 'Print size, cm', mode === 'sets' ? 'Sets placed' : 'Parts placed', ...(unused ? [unused] : []), 'Scrap %'];

/** Fit the row's sheet (mm) or its Jumbo view (cm) inside the canvas. Placements and outlines are in mm, y up. */
function drawPlanPreview(canvas, scene) {
  const dpr = window.devicePixelRatio || 1;
  const width = Math.round(canvas.clientWidth * dpr), height = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.resetTransform();
  ctx.clearRect(0, 0, width, height);
  if (!scene) return;
  const { w, h, area, placed, outlines, jumbo } = scene;
  const L = jumbo?.L ?? w, W = jumbo?.W ?? h, pad = 10 * dpr;
  const scale = Math.min((width - 2 * pad) / L, (height - 2 * pad) / W);
  if (!(scale > 0 && Number.isFinite(scale))) return;
  const css = getComputedStyle(canvas), colour = (name) => css.getPropertyValue(name).trim();
  ctx.setTransform(scale, 0, 0, scale, (width - L * scale) / 2, (height - W * scale) / 2);
  ctx.lineWidth = dpr / scale;
  const fill = (ink, ...box) => { ctx.fillStyle = ink; ctx.fillRect(...box); };
  const edge = (ink, ...box) => { ctx.strokeStyle = ink; ctx.strokeRect(...box); };
  const sheet = colour('--sheet'), line = colour('--partline'), accent = colour('--accent');
  const parts = () => {
    for (const { partId, x, y, rot } of placed) {
      const { path, ink, fillRule } = outlines.get(partId);
      ctx.save();
      ctx.translate(x, y);
      if (rot) ctx.rotate(rot * Math.PI / 180);
      ctx.fillStyle = ctx.strokeStyle = ink || accent;
      ctx.globalAlpha = .18;
      ctx.fill(path, fillRule);
      ctx.globalAlpha = 1;
      ctx.stroke(path);
      ctx.restore();
    }
  };
  if (jumbo) {
    fill(colour('--sel'), 0, 0, L, W);
    const cuts = jumbo.cuts || [[0, 0, jumbo.nL * jumbo.step[0], jumbo.nW * jumbo.step[1]]];
    for (const cut of cuts) fill(sheet, ...cut);
    const near = (a, b) => Math.abs(a * 10 - b) <= .02;
    const partSheets = Math.floor(MAX_COUNT / placed.length);
    const sheetline = colour('--sheetline');
    for (const [n, [x, y, i]] of jumbo.at.entries()) {
      const [sw, sh] = (jumbo.shapes?.[i] || jumbo).size;
      edge(sheetline, x, y, sw, sh);
      if (n >= partSheets) continue;
      const straight = near(sw, w) && near(sh, h);
      if (!straight && !(near(sw, h) && near(sh, w))) continue;
      ctx.save();
      if (straight) ctx.transform(.1, 0, 0, -.1, x, y + sh);
      else ctx.transform(0, .1, .1, 0, x, y);
      ctx.lineWidth *= 7;
      parts();
      ctx.restore();
    }
    for (const strip of jumbo.strips || []) edge(accent, ...strip);
  } else {
    fill(sheet, 0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.fillStyle = colour('--grip');
    if (area.w > 0 && area.h > 0) ctx.rect(area.x, area.y, area.w, area.h);
    ctx.fill('evenodd');
    ctx.transform(1, 0, 0, -1, 0, h);
    parts();
    ctx.restore();
  }
  edge(line, 0, 0, L, W);
}

let held = null;        // the minimised No time limit run: { owner, show(), stop() }; one run at a time (TODO 408)
/** The minimised run, or null: app.js reopens it from the chip, from Auto plan, and stops it with its drawing. */
export const minimisedPlan = () => held;
/** m:ss */
export const planClock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** The running chip's text; top = the best row so far ({ w, h } cm) or none. */
export const planChipText = (ms, top) => `Auto plan ${planClock(ms)}${top ? ` · best ${sizeReading(top.w, top.h).replaceAll('×', 'x')}` : ''}`;
/** Minimise: only a run with No time limit. */
export const canMinimise = (running, noLimit) => !!running && !!noLimit;

// The dialog fills the app window unless Restore was last pressed (TODO apfull).
const SIZE_SAVED = 'pd-autoplan-size';
export const autoPlanFull = (store) => { try { return (store || localStorage).getItem(SIZE_SAVED) !== 'restored'; } catch { return true; } };
export const saveAutoPlanFull = (full, store) => { try { (store || localStorage).setItem(SIZE_SAVED, full ? 'full' : 'restored'); } catch { /* applies for this window */ } };

/**
 * cfg: { layName, owner (the drawing; app.js switches to it), onChip(text | null) (the running chip), stamp() (what the parts are now; Apply refuses once it differs from the run's start), parts: [{ id, name, w, h (mm), thumb, area() → cm², outline() → [[x, y]] mm }], ticked: [ids], jumboL, jumboW, rollW (cm), gapX, gapY, grip (mm),
 * align: the grid alignment, grippers: the usable area of the current sheet (mm, y down),
 * thisSheet() → { w, h, area, fixed } (mm) of the layout's sheet, or null when the grippers leave no room, title: the title block's outline (sheet mm) or null,
 * saved (the fields the layout holds, and the last runs as .run and .many), onTyped(all of it, to save), onApply(planSettings of the clicked row,
 * the run's part id), onApplyAll(stripLayouts of the row, the run's part id), onApplyMany(the row's placements, manySettings of it) }
 */
export function openAutoPlan(cfg) {
  if (document.querySelector('.autoplandlg') || held) return;
  const typed = autoPlanTyped(autoPlanDefaults(cfg), cfg.saved);
  // kept / keptMany: what the layout holds; last: what the table shows
  let kept = autoPlanRun(cfg.saved?.run), keptMany = autoPlanManyRun(cfg.saved?.many), last = null;
  // Tick the parts of the last many-part run, or the part of a one-part Sets run, so its rows and counts show.
  const again = keptMany?.latest ? keptMany.parts.map((p) => p.id).filter((id) => cfg.parts.some((p) => p.id === id)) : [];
  const oneAgain = !keptMany?.latest && kept?.perSet && cfg.parts.some((p) => p.id === kept.partId);
  const ticked = new Set(again.length > 1 ? again : oneAgain ? [kept.partId] : cfg.ticked);
  const perSetText = new Map();
  if (keptMany?.latest) keptMany.perSet?.forEach((n, i) => perSetText.set(keptMany.parts[i].id, String(n)));
  if (oneAgain) perSetText.set(kept.partId, String(kept.perSet));
  const prevFocus = document.activeElement;
  let pool = null, ready = null, asked = false, frame = 0, ticker = 0;      // ticker: keeps "found mm:ss ago" moving between posts
  let sparrowWorker = null, sparrowTimer = 0, finishRun;
  let startedAt = 0, runStamp = null, minimisable = false;     // the run's start, what the parts were then, and whether it may be minimised
  let skipDone = false;                                         // New layout's Skip step was taken by Minimise
  let part = null, base = null;                                 // the one ticked part and what its search is about; null with none or several
  let chosen = [], locked = false;                              // the ticked parts; the many-part rows are for something else and not clickable
  let sheetNow;                                                 // read once: the dialog is modal, the sheet does not change under it
  const thisSheet = () => (sheetNow === undefined ? (sheetNow = cfg.thisSheet()) : sheetNow);
  const save = () => cfg.onTyped({ ...typed, ...(kept && { run: kept }), ...(keptMany && { many: keptMany }) });

  const boxes = [];       // greyed again when the fields lock and unlock around a run
  const field = (testid, label, get, set, rule, { chooseStep = true, keepTyped = true, inputmode = 'decimal' } = {}) => {
    const input = h('input', { class: 'fld nbox', type: 'text', inputmode, autocomplete: 'off', value: get(), 'aria-label': label, 'data-testid': 'ap-' + testid });
    input.addEventListener('input', () => { set(input.value); count(); if (keepTyped) save(); });
    const box = numStepper(input, label, rule, { chooseStep });
    boxes.push(box);
    return box;
  };
  const extraNotes = new Map(['extraX', 'extraY'].map((key) => [key, h('small', { class: 'lbl', hidden: true }, ' · one-part only')]));
  const rangeRow = ([key, label], parts = ['min', 'max', 'step']) => [h('span', null, label, extraNotes.get(key)),
    ...parts.map((end) => field(`${key}-${end}`, `${label} ${end}`, () => typed[key][end], (v) => { typed[key][end] = v; },
      () => autoPlanRule(key, end, typed[key].step), { chooseStep: end === 'step' || key.startsWith('print') })),
    ...(parts.length < 3 ? [h('span')] : [])];
  const upsRows = RANGES.slice(0, 2).flatMap((r) => rangeRow(r)), upsAllRow = rangeRow(['upsAll', 'Ups (all parts)'], ['min', 'max']);
  const heads = [h('span'), h('span', { class: 'lbl' }, 'Min'), h('span', { class: 'lbl' }, 'Max'), h('span', { class: 'lbl' }, 'Step')];
  const groupHead = (label) => h('span', { class: 'aprange-group', role: 'heading', 'aria-level': '3' }, label);
  const gapRows = RANGES.slice(2, 4).flatMap((r) => rangeRow(r));
  const gapInputs = gapRows.flatMap((el) => [...el.querySelectorAll('input')]);
  const gripperRows = RANGES.slice(4).flatMap((r) => rangeRow(r));
  const printRows = PRINT.flatMap(([key, label]) => rangeRow([key, `${label}, cm`], ['min', 'max']));
  const ranges = h('div', { class: 'aprange' });
  const one = (key, label, options) => field(key, label, () => typed[key], (v) => { typed[key] = v; }, () => autoPlanRule(key), options);
  const toleranceRow = [h('span', null, 'Tolerance, mm'), one('tolerance', 'Tolerance, mm', { chooseStep: false }), h('span'), h('span')];
  const named = (text, box) => h('div', { class: 'field' }, h('span', null, text), box);       // the box has its own aria-label
  const offsetBox = one('offset', 'Contour offset, mm', { chooseStep: false });
  const offsetField = named('Contour offset, mm', offsetBox);
  const greySpacing = () => {
    const contour = typed.spacing === 'contour';
    offsetField.hidden = !contour;
    offsetBox.querySelector('input').disabled = !contour;
    for (const input of gapInputs) input.disabled = contour;
    for (const box of boxes) box.paint();
  };
  const multi = h('input', { type: 'checkbox', role: 'switch', class: 'swin', 'data-testid': 'ap-multi', 'aria-label': 'Multiple print sizes' });
  const more = h('details', { 'data-testid': 'ap-more' }, h('summary', null, 'More'), h('div', { class: 'grid2' },
    named('Strips per side (max 4)', one('strips', 'Strips per side')),
    named('Strip step, cm', one('stripStep', 'Strip step, cm'))));
  multi.checked = typed.multi;
  more.hidden = !typed.multi;
  multi.addEventListener('change', () => { typed.multi = multi.checked; more.hidden = !multi.checked; count(); save(); paint(); });
  // strips are for one part only
  const greyStrips = () => { const off = ticked.size > 1; for (const input of [multi, ...more.querySelectorAll('input')]) input.disabled = off; };
  const lock = (on) => {
    for (const el of dlg.querySelectorAll('.pd-body input, .apseg:not(.ap-preview-pick) button')) el.disabled = on;
    if (!on) { greyStrips(); greySpacing(); }
    else for (const box of boxes) box.paint();
  };

  // two or more buttons, one pressed; each may have a hint line under it
  const choice = (key, testid, label, options, changed) => {
    if (!options.some(([v]) => v === typed[key])) typed[key] = options[0][0];       // a file's value we do not know
    const buttons = options.map(([v, text]) => h('button', { class: 'btn', type: 'button', 'data-testid': `ap-${testid}-${v}`, 'aria-pressed': String(typed[key] === v), onclick: () => {
      typed[key] = v;
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v)));
      changed?.(); count(); save();
    } }, text));
    return h('div', { class: 'apseg', role: 'group', 'aria-label': label }, options.map(([, , hint], i) => h('div', null, buttons[i], hint && h('span', { class: 'lbl' }, hint))));
  };
  const spacing = choice('spacing', 'spacing', 'Spacing', [['gap', 'Gap X / Gap Y'], ['contour', 'Contour offset']], greySpacing);
  spacing.querySelector('[data-testid="ap-spacing-contour"]').title = 'Minimum distance between outside contours. With several parts, the search uses this single value on both axes.';
  const maxSets = named('Max sets (empty = as many as fit)', one('maxSets', 'Max sets'));
  const mode = choice('mode', 'mode', 'Mode', [['fill', 'Fill', 'Search picks how many of each'], ['sets', 'Sets', 'Most whole sets']], () => showPerSet());
  // for two or more parts; the one-part grid search lays the part as it is
  const turnStep = named('Angle step, degrees', one('turnStep', 'Angle step, degrees'));
  // the hints name the time limits; with No time limit ticked they say so (the line under the fields has the sentence, RUNS)
  const hints = { free: [`Whole degrees, ${BUDGET / 1000} s a size, ${CAP / 60000} min a Run`, 'Whole degrees, no time limit'], all: [`${STEP_BUDGET / 1000} s a size, ${CAP / 60000} min a Run`, 'No time limit'] };
  const turns = choice('turns', 'turns', 'Turns', [['free', 'Best fit (any angle)', hints.free[0]], ['all', 'Angle step', hints.all[0]]], () => { turnStep.hidden = typed.turns !== 'all'; });
  turnStep.hidden = typed.turns !== 'all';
  const noLimit = h('input', { type: 'checkbox', 'data-testid': 'ap-nolimit', 'aria-label': 'No time limit (runs till you press Stop)', checked: typed.noLimit });
  const showHints = () => { const [free, all] = turns.querySelectorAll('.lbl'), on = +typed.noLimit; free.textContent = hints.free[on]; all.textContent = hints.all[on]; };
  noLimit.addEventListener('change', () => { typed.noLimit = noLimit.checked; showHints(); count(); save(); });
  showHints();

  const list = cfg.parts.map((p, i) => {
    const box = h('input', { type: 'checkbox', checked: ticked.has(p.id), 'data-testid': `ap-tick-${i}`, 'aria-label': p.name });
    const stepper = field(`perSet-${i}`, `Count in a set for ${p.name}`, () => perSetText.get(p.id) ?? '1',
      (v) => perSetText.set(p.id, v), () => ({ step: 1, lo: 1 }), { chooseStep: false, keepTyped: false, inputmode: 'numeric' });
    const input = stepper.querySelector('input');
    const countBox = h('div', { class: 'ap-per-set' }, h('span', { 'aria-hidden': 'true' }, 'x'), stepper);
    box.addEventListener('change', () => {
      if (box.checked) ticked.add(p.id);
      else { ticked.delete(p.id); perSetText.delete(p.id); input.value = '1'; }
      pick();
    });
    const label = h('label', { class: 'nrow', 'data-testid': `ap-row-${i}` }, box, h('span', { class: 'nth' }, p.thumb ? h('img', { src: p.thumb, alt: '' }) : null),
      h('span', { class: 'ntx' }, h('span', { class: 'nnm', title: p.name }, p.name), h('span', { class: 'lbl mono' }, `${n(p.w)} × ${n(p.h)} mm`)));
    return { row: h('div', { class: 'ap-part-row' }, label), countBox, box };
  });
  function showPerSet() {
    maxSets.hidden = typed.mode !== 'sets';
    for (const { row, countBox, box } of list) {
      if (!maxSets.hidden && box.checked) row.append(countBox);
      else countBox.remove();
    }
  }
  const partsHead = h('span', { class: 'lbl', 'data-testid': 'ap-parts-head' }, 'Parts');
  const tickedText = h('span', { class: 'ap-ticked', 'data-testid': 'ap-ticked' });
  const search = h('input', { class: 'fld', type: 'text', placeholder: 'Search by name', 'aria-label': 'Search parts by name', 'data-testid': 'ap-search', autocomplete: 'off' });
  const noMatch = h('span', { class: 'lbl', 'data-testid': 'ap-nomatch', hidden: true });
  // rows that do not match hide, their ticks stay; the heading says how many ticked ones are hidden
  const filterParts = () => {
    const text = search.value;
    cfg.parts.forEach((p, i) => { list[i].row.hidden = !partMatches(p.name, text); });
    const none = !!text.trim() && list.every(({ row }) => row.hidden);
    noMatch.hidden = !none;
    noMatch.textContent = none ? `No part matches "${text.trim()}"` : '';
    partsHead.textContent = partsHeading(cfg.parts, ticked, text);
    tickedText.textContent = `${chosen.length} of ${cfg.parts.length} ticked`;
  };
  search.addEventListener('input', filterParts);
  let view = 'sheet', pointer = null, previewed, previewScene;
  const previewRows = new WeakMap(), paths = new Map(), sparrowPaths = new Map();
  const previewButtons = ['sheet', 'jumbo'].map((v) => h('button', {
    class: 'btn sm', type: 'button', 'data-testid': `ap-preview-${v}`, onclick: () => { view = v; updatePreview(); },
  }, v === 'sheet' ? 'Sheet' : 'Jumbo'));
  const previewPick = h('div', { class: 'apseg ap-preview-pick', role: 'group', 'aria-label': 'Preview view', hidden: true }, previewButtons);
  const caption = h('div', { id: 'ap-preview-caption', class: 'lbl ap-preview-caption', 'data-testid': 'ap-preview-caption' });
  const canvas = h('canvas', { 'data-testid': 'ap-preview', role: 'img', 'aria-label': 'Layout preview', 'aria-describedby': caption.id });
  const legend = h('div', { class: 'lbl ap-preview-legend', hidden: true });
  const redraw = () => drawPlanPreview(canvas, previewScene);
  const previewResize = new ResizeObserver(redraw);
  const partsCol = h('div', { class: 'pd-left ap-parts' },
    h('div', { class: 'ap-parts-top' }, partsHead, tickedText),
    list.length ? search : null, list.length ? noMatch : null,
    list.length ? h('div', { class: 'nlist', 'data-testid': 'ap-list' }, list.map(({ row }) => row)) : h('span', { class: 'lbl' }, 'There are no parts yet. Add a drawing to the Parts library first.'));

  const partText = h('span', { 'data-testid': 'ap-part' });
  const jumbo = [cfg.jumboL > 0 && cfg.jumboW > 0 && `sheet ${n(cfg.jumboL)} × ${n(cfg.jumboW)} cm`, cfg.rollW > 0 && `roll ${n(cfg.rollW)} cm`].filter(Boolean).join(' · ');

  const countText = h('span', { 'data-testid': 'ap-count', 'aria-live': 'polite' });
  const warn = h('span', { class: 'lbl warn', role: 'alert', 'data-testid': 'ap-warn' });
  const body = h('tbody');
  const pointAt = (e) => { pointer = [e.clientX, e.clientY]; updatePreview(); };
  body.addEventListener('pointerover', pointAt);
  body.addEventListener('pointermove', pointAt);
  body.addEventListener('pointerleave', () => { pointer = null; updatePreview(); });
  body.addEventListener('focusin', () => updatePreview());
  body.addEventListener('focusout', (e) => updatePreview(e.relatedTarget));
  const headRow = h('tr');
  const setHeads = (names) => {
    if (headRow.textContent !== names.join('')) headRow.replaceChildren(...names.map((t) => h('th', { scope: 'col' }, t)));
  };
  const table = h('table', { class: 'aptable', 'data-testid': 'ap-table', 'aria-label': 'Best plans', hidden: true }, h('thead', null, headRow), body);
  const none = h('span', { class: 'lbl', 'data-testid': 'ap-none' }, 'Press Run to search.');
  const stale = h('span', { class: 'apstale', 'data-testid': 'ap-stale', hidden: true });
  const settings = h('div', { class: 'pd-left ap-settings' },
    h('span', { class: 'lbl' }, 'Mode'), mode, maxSets,
    h('span', { class: 'lbl' }, 'Turns'), turns, turnStep,
    h('label', { class: 'row nolimit' }, noLimit, h('span', null, 'No time limit (runs till you press Stop)')),
    h('span', { class: 'lbl' }, 'Spacing'), spacing, offsetField,
    ranges,
    h('label', { class: 'row swrow' }, h('span', null, 'Multiple print sizes'), multi),
    more);
  // TODO 438d2: what Run still needs (only the jumbo can be missing here; a part not ticked has its own line, ap-warn)
  const before = h('div', { class: 'ap-before', role: 'alert', 'data-testid': 'ap-before', hidden: true },
    h('b', null, 'Before Run'),
    h('div', { class: 'ap-before-row' }, h('span', { class: 'warn', 'aria-hidden': 'true' }, '✕'), h('span', { class: 'warn' }, 'Jumbo (sheet or roll) not set'), h('span', { style: 'flex:1' }),
      h('button', { class: 'btn sm', type: 'button', 'data-testid': 'ap-set-jumbo', onclick: () => { dismiss(); cfg.onSetJumbo?.(); } }, 'Set jumbo…')));
  const notReady = h('span', { class: 'lbl', 'data-testid': 'ap-notready', hidden: true }, 'Not ready: 1 thing missing');
  const right = h('div', { class: 'pd-right' }, partText,
    h('span', { 'data-testid': 'ap-jumbo' }, `Jumbo ${jumbo || 'not set'}`),
    before,
    h('div', { class: 'ap-preview' }, previewPick, h('div', { class: 'ap-preview-drawing' }, canvas), caption, legend),
    countText, warn, stale, none, table);

  const bar = h('div', { class: 'pbar', role: 'progressbar', 'aria-label': 'Auto plan progress', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', style: 'flex:1;max-width:320px' }, h('i', { style: 'width:0%' }));
  const status = h('span', { class: 'mono', 'data-testid': 'ap-status' });
  const elapsed = h('span', { class: 'mono lbl', 'data-testid': 'ap-elapsed', hidden: true });
  const minBtn = h('button', { class: 'btn', type: 'button', 'data-testid': 'ap-minimise', hidden: true, title: 'Hide this window; the search keeps running. The chip at the bottom right brings it back', onclick: () => minimise() }, 'Minimise');
  const runBtn = h('button', { class: 'btn primary', type: 'button', 'data-testid': 'ap-run', onclick: () => run() }, 'Run');
  const stopBtn = h('button', { class: 'btn danger', type: 'button', 'data-testid': 'ap-stop', disabled: true, hidden: true, onclick: () => end('Stopped') }, 'Stop');
  // TODO 438d2: Run and Stop take turns in one place: Stop only while a run goes, Run otherwise
  const showRunStop = () => { runBtn.hidden = !!pool; stopBtn.hidden = !pool; };

  const cancelBtn = h('button', { class: 'btn', type: 'button', 'data-testid': 'ap-cancel', hidden: true, onclick: () => { count(); runBtn.focus(); } }, 'Cancel');

  let full = autoPlanFull();
  const sizeBtn = h('button', { class: 'btn sm', type: 'button', 'data-testid': 'ap-size', onclick: () => { full = !full; saveAutoPlanFull(full); showSize(); } });
  const showSize = () => {
    dlg.classList.toggle('full', full);
    sizeBtn.replaceChildren(h('span', { 'aria-hidden': 'true' }, full ? '❐ ' : '⛶ '), full ? 'Restore' : 'Full screen');
  };
  const dlg = h('div', { class: 'pdlg autoplandlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Auto plan', 'data-testid': 'ap-dialog', 'data-state': 'idle' },
    h('div', { class: 'pd-head' }, h('h1', null, 'Auto plan'), h('span', { class: 'lbl' }, cfg.layName), h('span', { style: 'flex:1' }), sizeBtn,
      h('button', { class: 'ib', type: 'button', 'aria-label': 'Close', onclick: () => dismiss() }, icon('close', 14))),
    h('div', { class: 'pd-body' }, h('div', { class: 'ap-side' }, partsCol, settings), right),
    h('div', { class: 'pd-footer' }, bar, status, elapsed, notReady, h('span', { style: 'flex:1' }),
      h('button', { class: 'btn', type: 'button', 'data-testid': 'ap-close', onclick: () => dismiss() }, cfg.onSkip ? 'Skip' : 'Close'), cancelBtn, minBtn, stopBtn, runBtn));
  showSize();
  const back = h('div', { class: 'pdlg-back' }, dlg);

  function updatePreview(focus = document.activeElement) {
    const stock = last?.base || cfg;
    const hasJumbo = !!((last || pool) && (stock.rollW > 0 || (stock.jumboL > 0 && stock.jumboW > 0)) && stock.fixed === undefined);
    previewPick.hidden = !hasJumbo;
    const showJumbo = hasJumbo && view === 'jumbo';
    previewButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === Number(showJumbo))));
    const hovered = pointer && previewRows.get(document.elementFromPoint(...pointer)?.closest('tr'));
    const focused = previewRows.get(focus?.closest?.('tr'));
    const entry = hovered || focused || previewRows.get(body.querySelector(pool ? 'tr[data-kind]' : 'tr.on') || body.querySelector('tr[data-kind]'));
    if (previewed && previewed.entry === entry && previewed.showJumbo === showJumbo) return;
    previewed = { entry, showJumbo };
    previewScene = null;
    legend.hidden = true;
    legend.replaceChildren();
    let text = 'Run to see a layout';
    if (entry && !entry.off) {
      const { kind, plan, row, sparrow } = entry;
      let set;
      try { set = row ? manySettings(last, row) : planSettings(plan, 0, last.perSet); } catch { text = 'Too many ups to draw'; }
      if (set !== undefined) {
        const { w, h: ht } = row || plan.strips[0];
        const wMm = set?.sheetW ?? w * 10, hMm = set?.sheetH ?? ht * 10;
        const grid = !row && stepRepeat({ ...set, partW: part.w, partH: part.h, align: cfg.align,
          ...(set.gridOffset && { outline: part.outline(), fixed: cfg.gridFixed() }) });
        const placed = row ? row.placements : placements(grid, hMm).map((p) => ({ ...p, partId: part.id }));
        const outlines = new Map(chosen.map((p, i) => {
          const cache = sparrow ? sparrowPaths : paths;
          if (!cache.has(p.id)) {
            const path = new Path2D();
            const { outer, holes } = sparrow ? p.sparrowOutline() : { outer: p.outline(), holes: [] };
            for (const poly of [outer, ...holes]) {
              poly.forEach(([x, y], j) => { if (j) path.lineTo(x, y); else path.moveTo(x, y); });
              path.closePath();
            }
            cache.set(p.id, path);
          }
          const ink = row ? `hsl(${i * 137.508 % 360} 65% 48%)` : null;
          return [p.id, { path: cache.get(p.id), ink, fillRule: sparrow ? 'evenodd' : 'nonzero' }];
        }));
        const ups = placed.length;
        const jumbo = showJumbo ? planJumbo({ kind, base: stock, w, h: ht, ups, strip: plan?.strips[0], cut: plan && stripCutOf(kind, plan, stock, last.perSet) }) : null;
        const area = set?.gripTop === undefined ? cfg.grippers : usableArea({ ...set, sheetW: wMm, sheetH: hMm });
        previewScene = { w: wMm, h: hMm, area, placed, outlines, jumbo };
        text = jumbo ? `Jumbo ${kind} ${n(jumbo.L)} × ${n(jumbo.W)} cm · ${jumbo.count} sheets`
          : `${kind === 'this' ? `${size(w)} × ${size(ht)} cm` : sizeReading(w, ht, ' cm', plan && cutOf(kind, plan, plan.strips[0]))} · ${ups} ups`;      // a fixed sheet has no rounding to read
        const metrics = row || plan;
        text += ` · Utilisation ${percent(metrics.utilPct)}`;
        if (kind !== 'this') text += ` · ${unusedLabel(kind)} ${unusedText(kind, metrics)}`;
        text += ` · Scrap ${percent(metrics.scrapPct)}`;
        // a many-parts row carries its gap and gripper: the print size read as parts + gaps (not counted: "-") + grippers
        if (!jumbo && row && row.gap !== undefined && row.grip !== undefined) {
          // parts = the placed outlines' real extent (as the panel); gaps = the rest (gaps + spare sheet), so the split adds up
          const polys = new Map(chosen.map((p) => [p.id, sparrow ? p.sparrowOutline().outer : p.outline()]));
          const xs = [], ys = [];
          for (const { partId, x, y, rot } of placed) {
            const c = Math.cos((rot || 0) * Math.PI / 180), s = Math.sin((rot || 0) * Math.PI / 180);
            for (const [px, py] of polys.get(partId)) { xs.push(x + px * c - py * s); ys.push(y + px * s + py * c); }
          }
          const ext = (v) => (Math.max(...v) - Math.min(...v)) / 10;
          text += ` · ${splitReading('Width', w, ext(xs), [row.grip, row.grip])} · ${splitReading('Height', ht, ext(ys), [row.grip, row.grip])}`;
        }
        if (row) {
          legend.hidden = false;
          legend.replaceChildren(...chosen.map((p) => h('span', { title: p.name },
            h('i', { style: `background:${outlines.get(p.id).ink}`, 'aria-hidden': 'true' }), p.name)));
        }
      }
    }
    caption.title = caption.textContent = text;
    redraw();
  }

  /** The line under the fields: how many combinations, or why Run is off. */
  function count() {
    asked = false;
    cancelBtn.hidden = true;
    runBtn.textContent = 'Run';
    ready = null;
    countText.textContent = '';
    warn.textContent = '';
    const noJumbo = !!ticked.size && !jumbo && !!part;
    before.hidden = notReady.hidden = !noJumbo;
    if (!ticked.size) warn.textContent = cfg.parts.length ? 'Tick a part to plan.' : 'Add parts in the Parts library, then tick one to plan.';
    else if (noJumbo) { /* the Before Run list says it */ }
    else {
      try {
        const perSet = typed.mode === 'sets' ? chosen.map((p) => {
          const v = num(perSetText.get(p.id) ?? '1');
          if (!validPerSet(v)) bad(`Count in a set for ${p.name}: a whole number from 1`);
          return v;
        }) : undefined;
        if (!part && !jumbo) {
          const sheet = thisSheet();
          if (!sheet) bad('The grippers leave no room on the sheet');
          const input = thisSheetInput(sheet, typed);
          if (input.offset !== undefined && cfg.title) input.sheet.fixed = [...sheet.fixed, cfg.title];
          ready = { many: true, input, sizes: 1, base: { ...sheetBase(sheet), ...(input.offset !== undefined && titleBase(cfg.title)) } };
          countText.textContent = 'This sheet, inside its own grippers (no jumbo set)';
          if (typed.noLimit) warn.textContent = RUNS;
        } else if (!part) {
          const jumboCm = { jumboL: cfg.jumboL, jumboW: cfg.jumboW, rollW: cfg.rollW }, input = manyInput(jumboCm, typed), sizes = divisions(input).length;
          ready = { many: true, input: { ...input, fixed: cfg.title ? [cfg.title] : [] }, sizes, base: { ...jumboCm, ...titleBase(cfg.title) } };
          countText.textContent = `${sizes} print size${sizes === 1 ? '' : 's'}`;
          if (typed.noLimit) warn.textContent = RUNS;
        } else {
          ready = autoPlanInput(base, typed, perSet?.[0]);
          countText.textContent = `${ready.total.toLocaleString('en-GB')} combinations`;
          warn.textContent = ready.total > WARN ? 'More than 1,000,000 combinations: this can take a long time.' : '';
        }
        if (ready.many) ready.clearances = searchClearances(ready.input);
        ready.perSet = perSet;
      } catch (err) {
        warn.textContent = err.message;
      }
    }
    runBtn.disabled = !ready || !!pool;
  }

  /** The ticks changed (or the dialog opened): one part searches and shows the layout's last run; several show its other rows. */
  function pick() {
    chosen = cfg.parts.filter((p) => ticked.has(p.id));
    showPerSet();
    filterParts();
    const many = chosen.length > 1;
    part = chosen.length === 1 ? chosen[0] : null;
    base = part && { partL: part.w, partW: part.h, partArea: part.area(), jumboL: cfg.jumboL, jumboW: cfg.jumboW, rollW: cfg.rollW };
    partText.textContent = part ? `Part ${n(part.w)} × ${n(part.h)} mm (${part.name})` : `${chosen.length} parts ticked`;
    ranges.replaceChildren(...heads,
      groupHead('Ups'), ...(many ? upsAllRow : upsRows),
      groupHead('Gaps and grippers'), ...gapRows, ...gripperRows,
      groupHead('Print size'), ...printRows, ...toleranceRow);
    for (const note of extraNotes.values()) note.hidden = !many;
    greyStrips();
    greySpacing();
    count();
    last = part ? kept : many ? keptMany : null;
    const other = !!(part && last?.partId && last.partId !== part.id);
    let note = '';
    locked = false;
    if (many && last) {
      // several parts: another set's rows show but cannot be clicked; nor can "This sheet" once the sheet or what is on it changed (they would overlap)
      const others = !sameParts(last.parts, chosen), here = last.base.fixed !== undefined;
      let sheet = null;
      try { sheet = here ? thisSheet() : null; } catch { /* an outline that cannot be read: treated as changed */ }
      const changed = here ? !sheet || autoPlanStale(last, sheetBase(sheet)) : autoPlanStale(last, { jumboL: cfg.jumboL, jumboW: cfg.jumboW, rollW: cfg.rollW });
      // A row packed round another title block spot could land too close to it.
      const moved = (!here || last.offset !== undefined) && !!cfg.title && autoPlanStale(last, titleBase(cfg.title));
      locked = others || (here && changed) || moved;
      if (others || changed) note = here && !others ? 'Sheet changed since this plan: run again' : STALE;
      else if (moved) note = 'Title block changed since this plan: run again';
    } else if (last && (other || autoPlanStale(last, base))) note = STALE;
    stale.textContent = note;
    stale.hidden = !note;
    if (other) last = null;                                     // another part's rows are not shown: a click would apply them to it
    body.replaceChildren();
    table.hidden = true;
    none.hidden = false;
    none.textContent = 'Press Run to search.';
    bar.firstChild.style.width = '0%';
    bar.setAttribute('aria-valuenow', '0');
    showStatus(last?.status || '', last?.sampled === true);
    paint();
  }

  function showStatus(message, sampled = ready?.clearances?.sampled) {
    status.textContent = sampled ? `${message} · ${SAMPLED}` : message;
  }

  /** The status while the search runs: the % of the print sizes, or (No time limit) the round and the best so far. */
  function searching() {
    if (last.round == null) return `Searching… ${last.pct ?? (last.total ? Math.floor(last.done / last.total * 100) : 100)} %`;
    const [top] = last.rows, s = Math.max(0, Math.round((Date.now() - last.foundAt) / 1000)), two = (v) => String(v).padStart(2, '0');
    return `Round ${last.round} · ${top ? `best Utilisation ${percent(top.utilPct)} on ${n(top.w)} × ${n(top.h)} cm · found ${two(Math.floor(s / 60))}:${two(s % 60)} ago` : 'no layout yet'}`;
  }

  function paint() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!last) { updatePreview(); return; }
    // TODO 427b: while a Sparrow run (the first or the near one) goes on in a time-limited run, the bar is the share of the cap used, not the finished grid's 100 %
    const sparrowing = !!pool && !!sparrowWorker && !last.rows && !typed.noLimit;
    const pct = sparrowing ? Math.min(99, Math.floor((Date.now() - startedAt) / CAP * 100)) : last.pct ?? (last.total ? Math.floor(last.done / last.total * 100) : 100), endless = !!pool && last.round != null;
    bar.classList.toggle('indet', endless);                     // No time limit: no end to show, no value
    bar.firstChild.style.width = pct + '%';
    if (endless) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow', String(pct));
    if (pool) showStatus(searching());
    if (last.rows) { paintMany(); return; }
    // The Jumbo cell has the row's Apply button, or individual buttons for different strips.
    const btn = (text, more) => h('button', { class: 'btn sm', type: 'button', disabled: !!pool, ...more }, text);
    // shortcut: "on layout" is the row applied last, not read back from the layout (Undo or typed values leave the mark)
    let pinned = null;                                          // that row goes first, the rest keep their rank order
    const bestEqual = last.roll.find((plan) => !unequalLanes(plan));
    const rows = ['sheet', 'roll'].flatMap((kind) => last[kind].map((plan, n) => {
      const differ = stripsDiffer(plan), each = differ && typed.multi, on = { kind, i: n }, here = last.on?.kind === kind && last.on.i === n;
      // a row of different sizes kept from an earlier run, the toggle now off: shown, applies nothing
      const off = differ && !typed.multi;
      const mark = (t) => (each
        ? [h('div', null, t), ...plan.strips.map((_, k) => h('div', null, btn(`Strip ${k + 1}`, { title: `Apply strip ${k + 1} to the layout`, 'aria-label': `Apply strip ${k + 1}`, onclick: () => apply(on, plan, k) }))),
          h('div', null, btn('Apply all strips', { title: 'Strip 1 on this layout, each other print size on a layout of its own', onclick: () => applyAll(on, plan) }))]
        : btn(t, off ? { disabled: true } : undefined));
      const cells = planCells(kind, plan, bestEqual, last.perSet);
      const tr = h('tr', each ? { 'data-kind': kind, class: 'apstrips' } : off ? { 'data-kind': kind, class: 'apoff', title: 'Turn on Multiple print sizes to apply this plan' }
        : { 'data-kind': kind, title: 'Apply this plan to the layout', onclick: () => apply(on, plan) },
        cells.map((cell, i) => h('td', null, cell.map((t) => (i === 1 ? mark(t) : h('div', null, t))),
          i === 2 && plan.near && nearMark(Math.min(...plan.strips.map((s) => s.gapX)), Math.min(...plan.strips.map((s) => s.grip)), nearOffset(last[kind], plan)),
          i === 1 && here && h('span', { class: 'aponl' }, '✓ on layout'))));
      previewRows.set(tr, { kind, plan, off });
      if (here) { tr.classList.add('on'); if (!plan.near) pinned = tr; }
      return tr;
    }));
    const heads = gridHeads(unusedHead(['sheet', 'roll'].filter((kind) => last[kind].length)));
    // TODO 427b: the near Sparrow row (lowered gap / gripper / offset) follows the Sparrow row
    rows.unshift(...[['sparrow', last.sparrow], ['sparrowNear', last.sparrowNear]].filter(([, r]) => r).map(([kind, r]) => {
      const near = kind === 'sparrowNear', here = last.on?.kind === kind;
      const tr = h('tr', { 'data-kind': 'roll', 'data-testid': near ? 'ap-sparrow-near' : 'ap-sparrow', title: 'Apply this plan to the layout', onclick: () => applySparrow(near) },
        h('td', null, percent(r.utilPct)), h('td', null, btn('Sparrow'), h('div', { class: 'lbl' }, 'Roll'),
          near && nearMark(r.near.gap, Math.min(...r.near.grips), r.near.offset),
          here && h('span', { class: 'aponl' }, '✓ on layout')),
        ...[sparrowSize(r), String(r.total), `${n(r.gap)} × ${n(r.gap)}`, n(r.grip), `${n(r.rate)} per m`,
          unusedText('roll', r), percent(r.scrapPct)].map((t) => h('td', null, t)));
      previewRows.set(tr, { kind: 'roll', row: r, sparrow: true });
      if (here) { tr.classList.add('on'); pinned = tr; }
      return tr;
    }));
    setHeads(heads);
    fill(rows, pinned, heads.length);
  }

  /** The row on the layout goes first, the rest keep their rank order. */
  function fill(rows, pinned, cols) {
    const others = rows.filter((r) => r !== pinned);
    body.replaceChildren(...(pinned && others.length ? [pinned, h('tr', { class: 'apgap' }, h('td', { colspan: cols }, 'Other plans')), ...others] : rows));
    shown(rows);
    updatePreview();
  }

  function shown(rows) {
    table.hidden = !rows.length;
    none.hidden = !!rows.length;
    none.textContent = pool ? 'Searching…' : 'No plan found.';
  }

  /** The print size button applies the row from the keyboard. */
  function paintMany() {
    const keyOf = (r) => `${r.kind} ${r.w} ${r.h}${r.near ? ' near' : ''}`;
    const focused = body.contains(document.activeElement) ? document.activeElement.closest('tr')?.dataset.key : null;
    let pinned = null;
    const entries = last.rows.map((row, i) => ({ row, i }));
    if (last.sparrow) entries.unshift({ row: last.sparrow, i: 'sparrow' });
    const unused = unusedHead(entries.map(({ row }) => row.kind));
    const rows = entries.map(({ row, i }) => {
      const sparrow = i === 'sparrow', key = sparrow ? i : keyOf(row), here = last.on === i;
      const settings = { ...row, gap: row.gap ?? last.gap, grip: row.grip ?? (row.kind === 'this' ? cfg.grip : last.grip) };
      const [utilisation, sizeCell, placed, scrap, names] = manyCells(last.mode, settings, last.names, last.perSet);
      const tr = h('tr', { 'data-kind': row.kind, 'data-key': key, ...(sparrow && { 'data-testid': 'ap-sparrow' }),
        ...(locked ? { class: 'apoff' } : { title: 'Apply this plan to the layout', onclick: () => sparrow ? applySparrow() : applyMany(i) }) },
        h('td', null, utilisation[0]),
        h('td', null, h('button', { class: 'btn sm', type: 'button', disabled: !!pool || locked }, sparrow ? sparrowSize(row) : sizeCell[0]),
          h('div', { class: 'lbl' }, sparrow ? 'Roll · Sparrow' : sizeCell[1]),
          row.near ? nearMark(row.near.gap, Math.min(...row.near.grips)) : h('div', { class: 'lbl' }, sizeCell[2]),
          here && h('span', { class: 'aponl' }, '✓ on layout')),
        h('td', { title: names }, placed.map((t) => h('div', null, t))),
        unused && h('td', null, row.kind !== 'this' ? unusedText(row.kind, row) : ''),
        h('td', null, scrap[0]));
      previewRows.set(tr, { kind: row.kind, row, off: locked, sparrow });
      if (here) { tr.classList.add('on'); if (!row.near) pinned = tr; }
      return tr;
    });
    const heads = manyHeads(last.mode, unused);
    setHeads(heads);
    fill(rows, pinned, heads.length);
    rows.find((tr) => tr.dataset.key === focused)?.querySelector('button').focus();
  }

  /** The layout's parts changed since the run started (edited while the dialog was minimised): its rows no longer fit. */
  function partsMoved() {
    if (runStamp === null || cfg.stamp?.() === runStamp) return false;
    warn.textContent = 'Parts changed since the run started; run again';
    warn.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function applyMany(i) {
    if (pool || locked || partsMoved()) return;
    const row = keptMany.rows[i];
    keptMany = { ...keptMany, on: i, latest: true };
    save();
    close();
    cfg.onApplyMany(row.placements, manySettings(keptMany, row));
  }

  function applySparrow(near) {
    const row = near ? last?.sparrowNear : last?.sparrow;
    if (pool || locked || partsMoved() || !row) return;
    const set = manySettings(last, row);
    if (last.rows) keptMany = { ...keptMany, on: 'sparrow', latest: true };
    else {
      kept = { ...kept, on: { kind: near ? 'sparrowNear' : 'sparrow' } };
      if (keptMany) keptMany = { ...keptMany, latest: false };
    }
    save();
    close();
    cfg.onApplyMany(row.placements, set);
  }

  /** A row (or one strip's button) clicked. Not while the search runs: the rows change under the pointer. */
  function apply(on, plan, k) {
    applied(on, () => ({ ...planSettings(plan, k, kept.perSet), stripCut: stripCutOf(on.kind, plan, kept.base, kept.perSet) }), (set) => cfg.onApply(set, kept.partId));
  }

  /** "Apply all strips": every print size of the row at once. */
  function applyAll(on, plan) {
    applied(on, () => stripLayouts(plan, kept.perSet).map(({ k, set }) => ({ k, set: { ...set, stripCut: stripCutOf(on.kind, plan, kept.base, kept.perSet) } })), (list) => cfg.onApplyAll(list, kept.partId));
  }

  /** The row's settings (or why not), the row marked and saved, the dialog closed, then handed on. */
  function applied(on, read, hand) {
    if (pool || partsMoved()) return;
    let got;
    try { got = read(); } catch (err) { warn.textContent = err.message; warn.scrollIntoView({ block: 'nearest' }); return; }
    kept = { ...kept, on };
    if (keptMany) keptMany = { ...keptMany, latest: false };
    save();
    close();
    hand(got);
  }

  function stopSparrow() {
    const worker = sparrowWorker;
    sparrowWorker = null;
    clearTimeout(sparrowTimer);
    worker?.terminate();
  }

  /** The search is over: finished, stopped or failed. What was last posted stays in the table. */
  function end(why) {
    if (!pool) return;
    const active = pool;
    pool = null;
    if (held?.show === show) show();                            // it ended while minimised (the search failed): the window says why
    active.forEach((worker) => worker.terminate());
    stopSparrow();
    clearInterval(ticker);
    minBtn.hidden = elapsed.hidden = true;
    bar.classList.remove('indet');
    dlg.dataset.state = 'idle';
    stopBtn.disabled = true;
    lock(false);
    runBtn.disabled = !ready;
    const stopHadFocus = document.activeElement === stopBtn;
    showRunStop();
    if (stopHadFocus) runBtn.focus();                           // the Stop button is gone: Run takes its place and its focus
    paint();
    showStatus(why);
    if (!last) return;                                          // nothing came in: the layout keeps the run before
    const run = { pct: Number(bar.getAttribute('aria-valuenow')), status: why === 'Done' ? 'Done' : 'Stopped', ...(last.sparrow && { sparrow: last.sparrow }), ...(last.sparrowNear && { sparrowNear: last.sparrowNear }) };
    if (last.rows) {
      const { base: searched, parts, mode, names, gap, grip, rows, perSet, sampled } = last;
      keptMany = { base: searched, parts, mode, names, gap, grip, rows, ...(sampled && { sampled }), ...(perSet && { perSet }), ...run, latest: true };
    } else {
      const { sheet, roll, perSet } = last;
      kept = { base, partId: part.id, sheet, roll, ...(perSet && { perSet }), ...run };
      if (keptMany) keptMany = { ...keptMany, latest: false };
    }
    save();
  }

  function run() {
    if (!ready || pool) return;
    const workers = ready.many ? Math.min(8, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;
    if (ready.total > WARN && !asked) {
      asked = true;
      runBtn.textContent = 'Run anyway';
      warn.textContent = 'More than 1,000,000 combinations: this can take a long time. Press Run anyway to start.';
      return;
    }
    if (ready.many && ready.sizes > SLOW && !asked && !typed.noLimit) {      // No time limit: nothing to warn of, the line says it runs till Stop
      asked = true;
      cancelBtn.hidden = false;
      const free = ready.input.rotations === 'free';
      const { gaps, grips } = ready.clearances;
      const passes = ready.input.tolerance > 0 && (gaps[0] > 0 || grips[0] > 0) ? 2 : 1;
      warn.textContent = `${free ? 'Best fit' : 'Angle step'} on ${ready.sizes} print sizes: about ${Math.ceil(passes * ready.sizes * (free ? BUDGET : STEP_BUDGET) / (60000 * workers))} min. A Run stops at ${CAP / 60000} min and keeps its rows.`;
      warn.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (ready.many) { asked = false; warn.textContent = typed.noLimit ? RUNS : ''; }
    cancelBtn.hidden = true;
    runBtn.textContent = 'Run';
    last = null;
    locked = false;
    stale.hidden = true;
    body.replaceChildren();
    table.hidden = true;
    none.hidden = false;
    none.textContent = 'Searching…';
    updatePreview();
    bar.firstChild.style.width = '0%';
    bar.setAttribute('aria-valuenow', '0');
    bar.classList.toggle('indet', !!ready.input.noLimit);
    showStatus('Searching…');
    // many parts: the outlines go with the input; the rows are named in the ticked order, as their counts are. gap, grip, base: kept with the rows
    const { perSet } = ready;
    const many = ready.many && { mode: ready.input.mode, names: chosen.map((p) => p.name), parts: chosen.map(({ id, w, h: ht }) => ({ id, w, h: ht })),
      gap: ready.clearances.gaps[0], grip: ready.clearances.grips[0], sampled: ready.clearances.sampled, base: ready.base, perSet,
      ...(ready.input.offset !== undefined && { offset: ready.input.offset }) };
    let input = ready.input;
    if (many) {
      try { input = { ...input, parts: chosen.map((p, i) => ({ id: p.id, poly: p.outline(), perSet: perSet?.[i] })) }; } catch (err) { status.textContent = 'Auto plan failed: ' + err.message; return; }
    } else if (input.offset !== undefined) {
      try {
        const outline = part.outline(), area = outline.length >= 3 && polyArea(outline) / 100;
        input = { ...input, outline, partArea: area || input.partArea };
      } catch (err) { status.textContent = 'Auto plan failed: ' + err.message; return; }
    }
    const active = pool = [], posts = Array(workers).fill(null);
    let finished = 0, capped = false, allTried = true;
    let dRoll = null, sparrowTried = false, candidate = null, nearCandidate = null;
    const failed = (message) => { if (pool === active) end('Auto plan failed: ' + message); };
    const paintSoon = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const showSparrow = () => {
      last.sparrow = candidate && candidate.h < dRoll?.h ? candidate : undefined;
      last.sparrowNear = last.sparrow && nearCandidate ? nearCandidate : undefined;
    };
    const finish = finishRun = () => {
      if (finished === workers && !sparrowWorker) end(capped ? `Stopped at ${CAP / 60000} min` : allTried ? 'Done: all tried' : 'Done');
    };
    const startSparrow = () => {
      if (sparrowTried || !freeRollLength(dRoll, input.printL) || typeof Worker !== 'function') return;
      sparrowTried = true;
      const roll = dRoll, contour = input.offset !== undefined;
      // TODO 427b: a one-part, time-limited run may get a second pass at the gap / gripper / offset lowered by the Tolerance (Tolerance 0: none)
      const near = !many && !typed.noLimit && nearRoll(roll, input.tolerance, contour);
      const finishSparrow = (error, second) => {
        stopSparrow();
        if (error) { if (second) nearCandidate = null; else candidate = null; showSparrow(); paintSoon(); }
        if (!many) allowMinimise(false);
        finish();
      };
      // the first run is over (done, or at its share of the cap): the second one starts when it could reach the lower step
      const afterRun = (job, second) => {
        stopSparrow();
        const again = !second && near && candidate && candidate.h < dRoll?.h && nearSparrowJob(job, candidate, near, CAP - (Date.now() - startedAt));
        if (!again) { finishSparrow(false, second); return; }
        try { launch(again, true); } catch { finishSparrow(true, true); }
      };
      const rollInput = many ? input : { ...input, fixed: cfg.title ? [cfg.title] : [] };
      const launch = (job, second) => {
        const worker = sparrowWorker = new Worker('sparrow-worker.js', { type: 'module' });
        worker.onmessage = ({ data: m }) => {
          if (sparrowWorker !== worker) return;
          if (m.type === 'nest_roll_error') { finishSparrow(true, second); return; }
          if (m.type !== 'nest_roll_progress' && m.type !== 'nest_roll_done') return;
          const next = second ? nearSparrowRow(job, candidate, near, m.result, rollInput, contour) : sparrowRow(job, roll, m.result, rollInput);
          const best = second ? nearCandidate : candidate;
          if (next && (!best || next.h < best.h)) { if (second) nearCandidate = next; else candidate = next; showSparrow(); paintSoon(); }
          if (m.type === 'nest_roll_done') afterRun(job, second);
        };
        worker.onerror = (e) => {
          e.preventDefault();
          if (sparrowWorker !== worker) return;
          // A worker that could not load has no result. Dispose of its handle with this run's workers.
          active.push(worker);
          sparrowWorker = null;
          finishSparrow(true, second);
        };
        const left = Math.max(0, CAP - (Date.now() - startedAt)), share = near && !second;
        const stop = () => end(`Stopped at ${CAP / 60000} min`);
        // the first run is cut at 2/3 of the time only when the near gate would fire then; else it keeps the full cap
        const cut = () => {
          const rest = () => CAP - (Date.now() - startedAt);
          if (candidate && candidate.h < dRoll?.h && nearSparrowJob(job, candidate, near, rest())) afterRun(job, false);
          else sparrowTimer = setTimeout(stop, Math.max(0, rest()));
        };
        if (job.time_ms > 0) sparrowTimer = setTimeout(share ? cut : stop, share ? left * 2 / 3 : left);
        if (!many) allowMinimise(typed.noLimit);
        worker.postMessage({ type: 'nest_roll', job });
      };
      try {
        const job = sparrowJob(roll, chosen.map((p) => p.sparrowOutline()), { rotations: input.rotations ?? rotationsOf(typed), noLimit: typed.noLimit });
        if (!job) return;
        launch(job, false);
      } catch { finishSparrow(true); }
    };
    const onMsg = (k, m) => {
      if (pool !== active) return;
      if (m.type === 'best') {
        if (!many) {
          last = { ...m, perSet: perSet?.[0] };
          dRoll = gridRollForSparrow(m.roll.find((plan) => !plan.near), last.perSet);
        }
        else {
          posts[k] = m;
          const rows = mergeManyRows(posts.map((p) => p?.rows || []));
          const done = posts.reduce((sum, p) => sum + (p?.done ?? 0), 0);
          const total = posts.reduce((sum, p) => sum + (p?.total ?? 0), 0);
          const pending = posts.includes(null);
          if (!done && !rows.length && (total || pending)) return;
          const pct = pending ? 0 : undefined;
          const round = input.noLimit ? Math.min(...posts.map((p) => p?.round ?? 1)) : undefined;
          let foundAt = last?.foundAt;
          if (round != null && rows.length) {
            const top = rows[0], previous = last?.rows[0];
            // A worker's next post clones the same winning row again.
            if (top !== previous && JSON.stringify(top) !== JSON.stringify(previous)) foundAt = Date.now();
          }
          last = { ...many, rows, done, total, pct, round, foundAt };
          dRoll = rows.find((row) => row.kind === 'roll' && !row.near);
          if (!dRoll && input.rollW > 0) [dRoll] = mergeManyRows(posts.map((p) => p?.rows.filter((row) => row.kind === 'roll' && !row.near) || []));
        }
        showSparrow();
        paintSoon();
        startSparrow();
      } else if (m.type === 'done') {
        capped ||= !!m.capped;
        allTried &&= !!m.allTried;
        finished++;
        finish();
      } else failed(m.error);
    };
    startedAt = Date.now();
    runStamp = cfg.stamp?.() ?? null;
    function allowMinimise(noLimit) {
      minimisable = canMinimise(true, noLimit);
      minBtn.hidden = elapsed.hidden = !minimisable;
    }
    allowMinimise(ready.input.noLimit);
    const tick = () => {
      if (!pool) return;
      if (last?.round != null) showStatus(searching());
      if (sparrowWorker) paint();                                 // the Sparrow share of the bar moves with the clock
      elapsed.textContent = `Running ${planClock(Date.now() - startedAt)}`;
      if (held?.show === show) cfg.onChip?.(planChipText(Date.now() - startedAt, last?.rows?.[0]));
    };
    ticker = setInterval(tick, 1000);
    tick();
    dlg.dataset.state = 'running';
    runBtn.disabled = true;
    stopBtn.disabled = false;
    showRunStop();
    lock(true);
    updatePreview();
    stopBtn.focus();
    try {
      for (let k = 0; k < workers; k++) {
        const worker = new Worker('autoplan-worker.js', { type: 'module' });
        active.push(worker);
        worker.onmessage = (e) => onMsg(k, e.data);
        worker.onerror = (e) => failed(e.message || 'the worker did not start');
        worker.postMessage({ input: many ? { ...input, worker: k, workers } : input });
      }
    } catch (err) { failed(err.message); }
  }

  /** Hide the window and take its backdrop and Esc out of the page; the workers go on. New layout: its Skip step is taken, once. */
  function minimise() {
    if (!pool || !minimisable || held) return;
    cancelAnimationFrame(frame);
    frame = 0;
    document.removeEventListener('keydown', onKey, true);
    back.remove();
    held = { owner: cfg.owner, show, stop: () => close() };
    cfg.onChip?.(planChipText(Date.now() - startedAt, last?.rows?.[0]));
    prevFocus?.focus?.();
    if (cfg.onSkip && !skipDone) {
      skipDone = true;
      dlg.querySelector('[data-testid=ap-close]').textContent = 'Close';
      cfg.onSkip();
    }
  }
  /** Back as it was (the chip, or Auto plan opened again). */
  function show() {
    if (held?.show !== show) return;
    held = null;
    cfg.onChip?.(null);
    document.addEventListener('keydown', onKey, true);
    document.body.append(back);
    if (last) paint();
    if (pool) stopBtn.focus();
  }

  function close() {
    if (held?.show === show) { held = null; cfg.onChip?.(null); }
    end('Stopped');                                             // closed mid-run: what was found is kept (a no-op when idle)
    cancelAnimationFrame(frame);
    previewResize.disconnect();
    document.removeEventListener('keydown', onKey, true);
    back.remove();
    prevFocus?.focus?.();
  }
  /** Closed with no row applied: Close / Skip, ×, Escape. */
  function dismiss() { close(); if (!skipDone) cfg.onSkip?.(); }
  const onKey = (e) => {
    if (e.key !== 'Escape' || dlg.querySelector('.numstep-menu:popover-open')) return;
    e.preventDefault(); e.stopPropagation();
    if (document.activeElement === search && search.value) { search.value = ''; filterParts(); }   // Esc in a filled search box only clears it
    else if (pool && minimisable && ready.many) { stopSparrow(); finishRun(); minimise(); } // Esc stops Sparrow and minimises D's No time limit run; D already done: the run ends here
    else dismiss();
  };

  document.addEventListener('keydown', onKey, true);
  document.body.append(back);
  pick();
  previewResize.observe(canvas);
  dlg.querySelector('.pd-body input:not([data-testid="ap-search"])')?.focus();      // as before the search box: the first tick
}
