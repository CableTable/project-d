// autoplan.js — pure: the Auto plan search (no DOM) — autoplan.test.mjs; TODO 364d.
// Part, gaps, grippers and extra gaps in mm; jumbo, roll, machine max and print sheet in cm; areas in cm².
// printsize.js is the only size maths.
import { needCm, sheetPlans, rollPlans } from './printsize.js';

const RANGES = { upsAcross: 'Ups across', upsAlong: 'Ups along', gapX: 'Gap X', gapY: 'Gap Y', grip: 'Grippers', extraX: 'Extra gap X', extraY: 'Extra gap Y' };
const TOP = 10;

const bad = (message) => { throw new RangeError(message); };

/** The checked search: the ranges, the pieces to fill (the whole jumbo and, with split on, each strip /2../16) and their counts. */
function setup(input) {
  const { partL, partW, jumboL, jumboW, rollW, machineL, machineW, split = false, strips = 2 } = input;
  if (!(partL > 0 && partW > 0 && Number.isFinite(partL + partW))) bad('The part needs a length and a width');
  const ranges = Object.entries(RANGES).map(([key, name]) => {
    const r = input[key] || (key.startsWith('extra') ? { min: 0, max: 0, step: 1 } : null);
    if (!r || ![r.min, r.max, r.step].every(Number.isFinite)) bad(`${name}: give min, max and step`);
    if (!(r.step > 0)) bad(`${name}: step must be more than 0`);
    if (r.min > r.max) bad(`${name}: min is more than max`);
    if (key.startsWith('ups')) {
      if (!(r.min >= 1 && Number.isInteger(r.min) && Number.isInteger(r.step))) bad(`${name}: whole numbers from 1`);
    } else if (r.min < 0) bad(`${name}: cannot be below 0`);
    return { key, min: r.min, step: r.step, n: Math.floor((r.max - r.min) / r.step + 1e-9) + 1 };
  });
  if (split && !(Number.isInteger(strips) && strips >= 1)) bad('Strips per side: a whole number from 1');
  if ((machineL > 0) !== (machineW > 0)) bad('Machine max needs both a length and a width');
  const sheet = jumboL > 0 && jumboW > 0, roll = rollW > 0;
  if (!sheet && !roll) bad('Give a jumbo sheet or a roll width');
  const most = split ? strips : 1;
  // side: the jumbo side cut into strips (null = not cut); n: the strip is side / n
  const pieces = [];
  const add = (kind, L, W, side = null, n = 1) => pieces.push({ kind, L, W, side, n });
  if (sheet) add('sheet', jumboL, jumboW);
  if (roll) add('roll', null, rollW);
  for (let n = 2; most > 1 && n <= 16; n++) {
    if (sheet) { add('sheet', jumboL / n, jumboW, 'L', n); add('sheet', jumboL, jumboW / n, 'W', n); }
    if (roll) add('roll', null, rollW / n, 'W', n);
  }
  const combos = ranges.reduce((a, r) => a * r.n, 1);
  return { ranges, pieces, combos, total: combos * pieces.length, most };
}

/** How many tries autoPlan(input) makes: every combination of the ranges, on the whole jumbo and on each strip width. */
export const countCombos = (input) => setup(input).total;

// Best first: most parts (sheet: per jumbo, roll: per metre), least wastage (most jumbo used), fewer print sizes.
const diff = (d) => (Math.abs(d) < 1e-6 ? 0 : d);
const compare = (a, b) => diff(b.rate - a.rate) || diff(b.used - a.used) || a.sizes.length - b.sizes.length;
/** One plan per set of print sizes, the best kept (a tie keeps the first). */
function keep(map, plan) {
  const key = plan.sizes.join(' '), old = map.get(key);
  if (!old || compare(plan, old) < 0) map.set(key, plan);
}
const best = (map, count) => [...map.values()].sort(compare).slice(0, count);
const sizeKey = (p) => [p.w, p.h].sort((a, b) => a - b).map((v) => v.toFixed(3)).join('x');   // either turn

/**
 * The top 10 plans for the jumbo sheet and for the roll: { sheet, roll }.
 * input: partL, partW (mm); upsAcross, upsAlong, gapX, gapY, grip (all four sides), extraX, extraY (optional) each { min, max, step };
 * jumboL + jumboW and / or rollW (cm); machineL + machineW (cm, optional); split, strips (per side, default 2); partArea (cm², optional).
 * A plan: sheet { parts, waste } or roll { perMetre, unusedPct }, sizes (print sizes), side ('L' / 'W' cut into strips, or null) and
 * strips: [{ size (strip cm, split only), cols, rows, gapX, gapY, grip, extraCols, extraRows, ...its printsize.js plan }]
 * (that plan's percentages are of its own strip).
 * stop() true ends the search with what was found so far; progress(done, total) counts as countCombos does.
 */
export function autoPlan(input, { stop, progress } = {}) {
  const { ranges, pieces, combos, total, most } = setup(input);
  const { partL, partW, partArea = partL * partW / 100, jumboL, jumboW, rollW, machineL, machineW } = input;
  const inside = (w, h) => w <= machineL + 1e-9 && h <= machineW + 1e-9;
  const fits = (p) => !(machineL > 0) || inside(p.w, p.h) || inside(p.h, p.w);

  const found = pieces.map(() => new Map());
  let done = 0, stopped = false;
  search: for (let i = 0; i < combos; i++) {
    const c = {};
    let rest = i;
    for (const r of ranges) { c[r.key] = r.min + (rest % r.n) * r.step; rest = Math.floor(rest / r.n); }
    const { upsAcross: cols, upsAlong: rows, gapX, gapY, grip } = c;
    // the one extra gap per axis goes after the middle column / row
    const extra = (ups, mm) => (mm > 0 && ups > 1 ? [{ after: Math.floor(ups / 2), mm }] : []);
    const extraCols = extra(cols, c.extraX), extraRows = extra(rows, c.extraY);
    const set = { cols, rows, gapX, gapY, grip, extraCols, extraRows };
    const o = { needW: needCm(cols, partL, gapX, [grip, grip], extraCols), needH: needCm(rows, partW, gapY, [grip, grip], extraRows), perSheet: cols * rows, partArea };
    for (let j = 0; j < pieces.length; j++, done++) {
      if (done % 1000 === 0) {
        if (stop?.()) { stopped = true; break search; }
        progress?.(done, total);
      }
      const piece = pieces[j], roll = piece.kind === 'roll';
      const plans = roll ? rollPlans({ ...o, rollW: piece.W }) : sheetPlans({ ...o, jumboL: piece.L, jumboW: piece.W });
      for (const { best: _, ...p } of plans) {
        if (!fits(p)) continue;
        const size = piece.side && { size: piece.side === 'L' ? piece.L : piece.W };
        keep(found[j], {
          rate: roll ? p.parts / p.along * 100 : p.parts,
          used: roll ? piece.W - p.unused : piece.L * piece.W - p.waste,
          sizes: [sizeKey(p)], side: piece.side, strips: [{ ...size, ...set, ...p }],
        });
      }
    }
  }

  const lists = { sheet: new Map(), roll: new Map() };
  const cut = {};                                   // 'sheet L' → [n] = the best plans of the strip side / n
  // shortcut: each strip keeps only its best TOP + strips plans, so a tie on parts and wastage past that can miss a fewer-sizes plan
  pieces.forEach((piece, j) => {
    if (!piece.side) for (const plan of found[j].values()) keep(lists[piece.kind], plan);
    else (cut[`${piece.kind} ${piece.side}`] ??= { piece, byN: [] }).byN[piece.n] = best(found[j], TOP + most);
  });

  let joined = 0;
  for (const { piece: { kind, side }, byN } of Object.values(cut)) {
    // 2 .. most strips, widest first, together no wider than the side
    const walk = (from, left, partial, count) => {
      for (let n = from; n <= 16 && !stopped; n++) {
        if (1 / n > left + 1e-9 || !byN[n]?.length) continue;
        const next = new Map();
        for (const a of partial) {
          for (const b of byN[n]) {
            if (++joined % 1000 === 0 && stop?.()) stopped = true;
            keep(next, { rate: a.rate + b.rate, used: a.used + b.used, sizes: [...new Set([...a.sizes, ...b.sizes])].sort(), side, strips: [...a.strips, ...b.strips] });
          }
        }
        const kept = best(next, TOP + most);
        if (count > 0) for (const plan of kept) keep(lists[kind], plan);
        if (count + 1 < most) walk(n, left - 1 / n, kept, count + 1);
      }
    };
    walk(2, 1, [{ rate: 0, used: 0, sizes: [], strips: [] }], 0);
  }
  if (!stopped) progress?.(total, total);

  return {
    sheet: best(lists.sheet, TOP).map(({ rate, used, sizes, side, strips }) => ({ parts: rate, waste: Math.max(0, jumboL * jumboW - used), sizes: sizes.length, side, strips })),
    roll: best(lists.roll, TOP).map(({ rate, used, sizes, side, strips }) => ({ perMetre: rate, unusedPct: Math.max(0, rollW - used) / rollW * 100, sizes: sizes.length, side, strips })),
  };
}
