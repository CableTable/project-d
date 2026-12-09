// printsize.js — pure: the Print layout "Sheet size" box (no DOM) — printsize.test.mjs.
// Print sheet and jumbo sizes in cm; part, gap and gripper in mm; areas in cm².
import { extraMap, gridGapTotal, TOL } from './layout.js';

/** One side of the print sheet: both grippers + ups × part + (ups − 1) × gap + the extra gaps between those ups (mm in, cm out). */
export function needCm(ups, part, gap, grips, extra = []) {
  let mm = grips[0] + grips[1] + ups * part + gridGapTotal(gap, ups);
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

/** A print size or roll length, rounded up to the next 0.5 cm. */
export const roundUpHalf = (cm) => Math.ceil((cm - 0.001) * 2) / 2; // 0.001 cm = autoplan's TOL (DECISIONS 376)

/** A print size as read: the actual cm (0.1 mm), then rounded up to 0.5 cm in brackets, "54.50 × 44.61 cm (54.5 × 45.0)"; unit goes after the actual. */
export const sizeReading = (w, h, unit = '', cut = []) => {
  // a side cut from the jumbo (TODO 426 Q12) never reads above the cut: min(rounded up, cut), 2 decimals unless on a 0.1 step
  const up = (v, c) => { const x = c == null ? roundUpHalf(v) : Math.min(roundUpHalf(v), c); return Math.abs(x * 10 - Math.round(x * 10)) < 1e-6 ? x.toFixed(1) : x.toFixed(2); };
  return `${w.toFixed(2)} × ${h.toFixed(2)}${unit} (${up(w, cut[0])} × ${up(h, cut[1])})`;
};

/** The sides of a plan strip that are cut from the jumbo (a roll slit, a sheet split, a strip cut): [w, h] = the cut in cm, or null for a side that is not. */
export function cutOf(kind, plan, s) {
  if (plan.side) return [s.w, s.h];
  const [a, b] = kind === 'roll' ? (s.turned ? [false, s.n > 1] : [s.n > 1, false])
    : s.turned ? [s.nW > 1, s.nL > 1] : [s.nL > 1, s.nW > 1];
  return [a ? s.w : null, b ? s.h : null];
}

/** One sheet side in mm as the canvas label reads it: "446.1 (450)", or "450" when it is already on a 0.5 cm step. */
export function sideReading(mm) {
  const up = roundUpHalf(mm / 10) * 10, one = String(+mm.toFixed(1));
  return Math.abs(up - mm) < 0.05 ? one : `${mm.toFixed(1)} (${up})`;
}

/** The read-only split of one print size side, cm (grips mm): "Width 54.50 = parts 51.50 + gaps 0.00 + grippers 1.50 + 1.50". gaps null: not known, shown "-". */
export function splitReading(label, need, parts, grips, gaps = need - parts - (grips[0] + grips[1]) / 10) {
  const f = (v) => (v == null ? '-' : (+v.toFixed(2)).toFixed(2));      // never "-0.00"
  return `${label} ${f(need)} = parts ${f(parts)} + gaps ${f(gaps)} + grippers ${f(grips[0] / 10)} + ${f(grips[1] / 10)}`;
}

/** One side of the rounded print size: a typed value may go down to the parts' extent, in cm. */
export function roundedSide(need, gripMm, edited) {
  const min = +Math.max(0, need - gripMm / 10).toFixed(9);
  return { min, cm: edited == null ? roundUpHalf(need) : Math.max(min, edited) };
}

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

/** Auto plan preview: use the searched cut, or make one strip for the print size and turn the row used. */
export function planJumbo({ kind, base, w, h, ups, strip, cut }) {
  const { jumboL = 0, jumboW = 0, rollW = 0 } = base;
  const roll = kind === 'roll', W = roll ? rollW : jumboW;
  const turned = strip ? roll !== !!strip.turned : roll;
  const [along, across] = turned ? [h, w] : [w, h];
  const count = (side, step) => Math.min(16, Math.floor((side + TOL / 10) / step));
  const exact = cut || { kind, side: 'W', jumboL, jumboW, rollW, strips: [{ size: W, w, h, turned, ups,
    nL: strip?.nL ?? count(jumboL, along), nW: (roll ? strip?.n : strip?.nW) ?? count(W, across) }] };
  return jumboView({ kind, jumboL, jumboW, rollW, rollLen: roll && !cut ? along : 0,
    sheetW: w * 10, sheetH: h * 10, perSheet: ups, partArea: 0, cut: exact });
}

/**
 * The Jumbo view: the current print sheet (sheetW × sheetH mm) cut from the jumbo sheet or roll, in cm, 0,0 at the jumbo's top left, y down;
 * its L (a roll's length) runs along x. Counts are sheetPlans' / rollPlans' with need = the sheet itself. parts: polygons in sheet mm, y up.
 * → { L, W, nL, nW, count, step: [x, y] of one cut piece, size: [w, h] of the sheet in it, at: [[x, y]], parts, partSheets, text: [lines] }
 * cut: the strip cut the layout holds (TODO 374), drawn instead while it still matches this jumbo and sheet; see stripView.
 */
export function jumboView(opts) {
  const { kind, jumboL, jumboW, rollW, rollLen, sheetW, sheetH, perSheet, partArea, parts = [], cut: strips } = opts;
  const striped = strips && stripView(opts);
  if (striped) return striped;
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
 * The strip cut (cm): { kind, side: the jumbo side cut ('L' / 'W'), jumboL, jumboW, rollW, strips: [{ size (strip width), w, h (print sheet),
 * turned (the sheet's width runs down the view), ups, nL, nW (sheets along x and y; a roll's nL is worked out from its length) }] }.
 * → jumboView's shape plus strips and cuts ([x, y, w, h]), shapes ({ step, size, parts } per strip; at is [x, y, strip]), or null when the
 * jumbo or the print sheet is no longer the one it was cut for. Strips of another print size are drawn without parts.
 */
function stripView({ kind, jumboL, jumboW, rollW, rollLen, sheetW, sheetH, perSheet, partArea, parts = [], cut }) {
  const roll = kind === 'roll', near = (a, b) => Math.abs(a - b) <= 0.002, w = sheetW / 10, h = sheetH / 10;
  const same = (s) => (near(s.w, w) && near(s.h, h)) || (near(s.w, h) && near(s.h, w));
  if (cut.kind !== kind || !(roll ? near(cut.rollW, rollW) : near(cut.jumboL, jumboL) && near(cut.jumboW, jumboW)) || !cut.strips.some(same)) return null;
  const foot = cut.strips.map((s) => (s.turned ? [s.h, s.w] : [s.w, s.h]));        // x, y of one sheet on the drawing
  const given = rollLen > 0, L = !roll ? jumboL : given ? rollLen : Math.max(100, ...foot.map((f) => f[0])), W = roll ? rollW : jumboW;
  const across = cut.side === 'L';             // strips side by side along x
  let off = 0;
  const strips = [], cuts = [], shapes = [], at = [], counts = [], rates = [];
  for (const [i, s] of cut.strips.entries()) {
    const [x, y] = foot[i], nx = roll ? Math.floor(L / x + 1e-6) : s.nL, ny = s.nW;
    const box = across ? [off, 0, s.size, W] : [0, off, L, s.size];
    off += s.size;
    if (nx * x > box[2] + 0.002 || ny * y > box[3] + 0.002 || off > (across ? L : W) + 0.002) return null;
    strips.push(box);
    cuts.push([box[0], box[1], nx * x, ny * y]);
    // this tab's print on that sheet: as it is, or turned a quarter
    const quarter = near(x, w) && near(y, h) ? false : near(x, h) && near(y, w) ? true : null;
    shapes.push({ step: [x, y], size: [x, y], parts: quarter === null ? [] : parts.map((poly) => poly.map(([u, v]) => (quarter ? [v / 10, u / 10] : [u / 10, h - v / 10]))) });
    for (let k = 0; k < nx * ny && at.length < DRAW_SHEETS; k++) at.push([box[0] + (k % nx) * x, box[1] + Math.floor(k / nx) * y, i]);
    counts.push(nx * ny);
    rates.push(ny * 100 / x);                  // a roll without a length: sheets per metre
  }
  const count = counts.reduce((a, n) => a + n, 0);
  if (!count) return null;
  const ups = (i) => (same(cut.strips[i]) ? perSheet : cut.strips[i].ups);
  const perMetre = roll && !given, sum = (list) => list.reduce((a, v) => a + v, 0), two = (v) => Math.round(v * 100) / 100;
  const per = perMetre ? rates : counts;       // per metre the roll goes on: the end leftover is not waste
  const use = sum(per.map((n, i) => n * ups(i))) * partArea / (L * W);
  const waste = L * W - sum(per.map((n, i) => n * foot[i][0] * foot[i][1]));
  const total = perMetre ? `${two(sum(rates.map(two)))} sheets per m (${rates.map(two).join(' + ')})` : `${count} sheets (${counts.join(' + ')})`;
  const text = [`${total} · Part use ${(use * 100).toFixed(1)} % · wastage ${Math.round(Math.max(0, waste))} cm²`];
  if (perMetre) text.push('Type a roll length for the whole roll');
  return { L, W, nL: 0, nW: 0, count, step: [0, 0], size: [0, 0], at, parts: [], strips, cuts, shapes, partSheets: parts.length ? Math.floor(DRAW_PARTS / parts.length) : 0, text };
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
