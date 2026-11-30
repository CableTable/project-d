// printsize.js — pure: the Print layout "Sheet size" box (no DOM) — printsize.test.mjs.
// Print sheet and jumbo sizes in cm; part, gap and gripper in mm; areas in cm².
import { extraMap, TOL } from './layout.js';

/** One side of the print sheet: both grippers + ups × part + (ups − 1) × gap + the extra gaps between those ups (mm in, cm out). */
export function needCm(ups, part, gap, grips, extra = []) {
  let mm = grips[0] + grips[1] + ups * part + (ups - 1) * gap;
  for (const [after, e] of extraMap(extra)) if (after < ups) mm += e;
  return mm / 10;
}

/** The smallest jumbo division /1../16 (/1 = the whole side) that still holds `need` cm: { n, cm } or null. cm is cut down to 0.01 so n of them always fit, but never below the need. */
export function fitDivision(size, need) {
  for (let n = 16; n >= 1; n--) {
    // never above size / n: a need a hair over it still fits (TOL mm = TOL / 10 cm)
    if (size / n >= need - TOL / 10) return { n, cm: Math.min(size / n, Math.max(need, Math.floor(size / n * 100 + 1e-6) / 100)) };
  }
  return null;
}

/** No turn fits the jumbo sheet: how far over the closer turn is, { mm, side: the print sheet's 'width' | 'height' }. */
export function jumboOver({ jumboL, jumboW, needW, needH }) {
  const turn = (l, w, sl, sw) => (l - jumboL >= w - jumboW ? [l - jumboL, sl] : [w - jumboW, sw]);
  const a = turn(needW, needH, 'width', 'height'), b = turn(needH, needW, 'height', 'width'), [cm, side] = a[0] <= b[0] ? a : b;
  return { mm: +(cm * 10).toFixed(2), side };
}

/** No turn fits across the roll: mm over for the narrower side. */
export const rollOver = ({ rollW, needW, needH }) => +((Math.min(needW, needH) - rollW) * 10).toFixed(2);

/** A roll length, rounded up to the next 0.5 cm. */
export const roundUpHalf = (cm) => Math.ceil(cm * 2 - 1e-6) / 2;

/** The two turns' plans without a repeated size, the best one marked (better(a, b) < 0: a first). */
function ranked(plans, better) {
  const kept = [];
  for (const p of plans.filter(Boolean)) {
    const i = kept.findIndex((q) => q.w === p.w && q.h === p.h);
    if (i < 0) kept.push(p); else if (better(p, kept[i]) < 0) kept[i] = p;
  }
  const best = [...kept].sort(better)[0];
  return kept.map((p) => ({ ...p, best: p === best }));
}

/**
 * Print sheets cut from a jumbo sheet, as is and turned. w / h = the print sheet's width / height; nL / nW = sheets along the jumbo's L / W.
 * waste = cutting waste only (jumbo − sheets), cm². cutPct = sheets / jumbo, partPct = parts / jumbo.
 */
export function sheetPlans({ jumboL, jumboW, needW, needH, perSheet, partArea }) {
  const area = jumboL * jumboW;
  return ranked([false, true].map((turned) => {
    const L = fitDivision(jumboL, turned ? needH : needW), W = fitDivision(jumboW, turned ? needW : needH);
    if (!L || !W) return null;
    const sheets = L.n * W.n, cut = sheets * L.cm * W.cm, parts = sheets * perSheet;
    return { turned, w: turned ? W.cm : L.cm, h: turned ? L.cm : W.cm, nL: L.n, nW: W.n, sheets, parts, waste: Math.max(0, area - cut), cutPct: cut / area * 100, partPct: parts * partArea / area * 100 };
  }), (a, b) => b.parts - a.parts || a.waste - b.waste);
}

// shortcut: past these the view draws only the cut area (counts and shading stay right); raise them if a bigger jumbo has to show every sheet
const DRAW_SHEETS = 400, DRAW_PARTS = 20000;

/**
 * The Jumbo view: the current print sheet (sheetW × sheetH mm) cut from the jumbo sheet or roll, in cm, 0,0 at the jumbo's top left, y down;
 * its L (a roll's length) runs along x. Counts are sheetPlans' / rollPlans' with need = the sheet itself. parts: polygons in sheet mm, y up.
 * → { L, W, nL, nW, count, step: [x, y] of one cut piece, size: [w, h] of the sheet in it, at: [[x, y]], parts, partSheets, text: [lines] }
 */
export function jumboView({ kind, jumboL, jumboW, rollW, rollLen, sheetW, sheetH, perSheet, partArea, parts = [] }) {
  const roll = kind === 'roll', w = sheetW / 10, h = sheetH / 10;
  const o = { jumboL, jumboW, rollW, needW: w, needH: h, perSheet, partArea };
  // a typed roll length ranks both turns over that length: most sheets (= most parts), then least waste (= most area cut)
  const over = (q) => Math.floor(rollLen / q.along + 1e-6) * q.n, cut = (q) => over(q) * q.along * (q.turned ? q.h : q.w);
  const p = roll && rollLen > 0 ? rollTurns(o).filter((q) => q && over(q)).sort((a, b) => over(b) - over(a) || cut(b) - cut(a))[0]
    : (roll ? rollPlans : sheetPlans)(o).find((q) => q.best);
  const L = !roll ? jumboL : rollLen > 0 ? rollLen : p ? p.along : rollW, W = roll ? rollW : jumboW;
  const nL = !p ? 0 : roll ? Math.floor(L / p.along + 1e-6) : p.nL, nW = !p ? 0 : roll ? p.n : p.nW, count = nL * nW;
  if (!count) return { L, W, nL: 0, nW: 0, count: 0, step: [0, 0], size: [0, 0], at: [], parts: [], partSheets: 0, text: ['Print sheet does not fit the jumbo'] };
  // the sheet's own width runs down the jumbo (y): a turned plan on a jumbo sheet, an as-is one on a roll
  const quarter = roll ? !p.turned : p.turned;
  const step = [roll ? p.along : p.turned ? p.h : p.w, p.turned === roll ? p.h : p.w];
  // figures over the whole drawn jumbo, so a roll's leftover end counts as wastage too
  const area = L * W;
  const text = [`${count} sheets (${nL} × ${nW}) · Part use ${(count * perSheet * partArea / area * 100).toFixed(1)} % · wastage ${Math.round(area - count * step[0] * step[1])} cm²`];
  if (roll && !(rollLen > 0)) text.push('Type a roll length for the whole roll');
  return {
    L, W, nL, nW, count, step, size: quarter ? [h, w] : [w, h],
    at: Array.from({ length: Math.min(count, DRAW_SHEETS) }, (_, i) => [(i % nL) * step[0], Math.floor(i / nL) * step[1]]),
    parts: parts.map((poly) => poly.map(([x, y]) => (quarter ? [y / 10, x / 10] : [x / 10, h - y / 10]))),
    partSheets: parts.length ? Math.floor(DRAW_PARTS / parts.length) : 0,
    text,
  };
}

/**
 * Print sheets from a jumbo roll, as is and turned: the side across the roll is a division of its width, the side along it is
 * rounded up to 0.5 cm. n = sheets across; unusedPct = % of the roll width left over; parts = per one sheet length of roll.
 */
export function rollPlans(o) {
  return ranked(rollTurns(o), (a, b) => b.partPct - a.partPct || a.unusedPct - b.unusedPct);
}

/** Both turns as they are (null = too wide), repeated sizes kept: over a typed length the two can differ. */
function rollTurns({ rollW, needW, needH, perSheet, partArea }) {
  return [false, true].map((turned) => {
    const across = fitDivision(rollW, turned ? needH : needW);
    if (!across) return null;
    const along = roundUpHalf(turned ? needW : needH), used = across.n * across.cm, parts = across.n * perSheet;
    return { turned, w: turned ? along : across.cm, h: turned ? across.cm : along, n: across.n, along, unused: Math.max(0, rollW - used),
      unusedPct: Math.max(0, rollW - used) / rollW * 100, parts, cutPct: used / rollW * 100, partPct: parts * partArea / (rollW * along) * 100 };
  });
}
