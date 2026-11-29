// printsize.js — pure: the Print layout "Sheet size" box (no DOM) — printsize.test.mjs.
// Print sheet and jumbo sizes in cm; part, gap and gripper in mm; areas in cm².
import { extraMap } from './layout.js';

/** One side of the print sheet: both grippers + ups × part + (ups − 1) × gap + the extra gaps between those ups (mm in, cm out). */
export function needCm(ups, part, gap, grips, extra = []) {
  let mm = grips[0] + grips[1] + ups * part + (ups - 1) * gap;
  for (const [after, e] of extraMap(extra)) if (after < ups) mm += e;
  return mm / 10;
}

/** The smallest jumbo division /1../16 (/1 = the whole side) that still holds `need` cm: { n, cm } or null. cm is cut down to 0.01 so n of them always fit, but never below the need. */
export function fitDivision(size, need) {
  for (let n = 16; n >= 1; n--) {
    if (size / n >= need - 1e-9) return { n, cm: Math.max(need, Math.floor(size / n * 100 + 1e-6) / 100) };
  }
  return null;
}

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

/**
 * Print sheets from a jumbo roll, as is and turned: the side across the roll is a division of its width, the side along it is
 * rounded up to 0.5 cm. n = sheets across; unusedPct = % of the roll width left over; parts = per one sheet length of roll.
 */
export function rollPlans({ rollW, needW, needH, perSheet, partArea }) {
  return ranked([false, true].map((turned) => {
    const across = fitDivision(rollW, turned ? needH : needW);
    if (!across) return null;
    const along = roundUpHalf(turned ? needW : needH), used = across.n * across.cm, parts = across.n * perSheet;
    return { turned, w: turned ? along : across.cm, h: turned ? across.cm : along, n: across.n, along, unused: Math.max(0, rollW - used),
      unusedPct: Math.max(0, rollW - used) / rollW * 100, parts, cutPct: used / rollW * 100, partPct: parts * partArea / (rollW * along) * 100 };
  }), (a, b) => b.partPct - a.partPct || a.unusedPct - b.unusedPct);
}
