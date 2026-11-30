// autoplan.js — pure: the Auto plan search (no DOM) — autoplan.test.mjs; TODO 364d.
// Part, gaps, grippers and extra gaps in mm; jumbo, roll, machine max, print sheet and stripStep (split's cut points) in cm; areas in cm².
// printsize.js is the only size maths.
import { needCm, sheetPlans, rollPlans } from './printsize.js';

const RANGES = { upsAcross: 'Ups across', upsAlong: 'Ups along', gapX: 'Gap X', gapY: 'Gap Y', grip: 'Grippers', extraX: 'Extra gap X', extraY: 'Extra gap Y' };
const TOP = 10;
const TOL = 0.001;   // cm (0.01 mm): a size this far over still counts as fitting, as the panel shows it

const bad = (message) => { throw new RangeError(message); };

const round = (v) => Math.round(v * 1e6) / 1e6;     // 3 x 0.1 and side - the other strips are one width

/**
 * Every way to cut `side` cm into 2..most strips of at least `min`, order aside: all but one strip a multiple of `step`,
 * that one the remainder; and the equal cut. step >= side: none.
 */
function cutsOf(side, step, most, min) {
  const cuts = [];
  if (!(step < side)) return cuts;
  const onStep = Number.isInteger(round(side / step));   // then the remainder is a multiple too: it is the widest strip
  const walk = (from, left, parts) => {
    for (let k = from; ; k++) {
      const a = round(k * step), rest = round(left - a);
      if (rest < min - TOL || rest <= 0) break;
      if (!onStep || rest >= a) cuts.push([...parts, a, rest]);
      if (parts.length + 2 < most) walk(k, rest, [...parts, a]);
    }
  };
  walk(Math.max(1, Math.ceil((min - TOL) / step)), side, []);
  for (let n = 2; n <= most && side / n >= min - TOL; n++) {
    if (!Number.isInteger(round(side / n / step))) cuts.push(Array(n).fill(side / n));
  }
  return cuts;
}

/** The checked search: the ranges, the pieces to fill (the whole jumbo and, with split on, each strip width), the cuts and the count. */
function setup(input) {
  const { partL, partW, jumboL, jumboW, rollW, machineL, machineW, split = false, strips = 2, stripStep = 5 } = input;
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
  if (split && !(stripStep > 0)) bad('Strip step: a number above 0');
  if ((machineL > 0) !== (machineW > 0)) bad('Machine max needs both a length and a width');
  const sheet = jumboL > 0 && jumboW > 0, roll = rollW > 0;
  if (!sheet && !roll) bad('Give a jumbo sheet or a roll width');
  const most = split ? strips : 1;
  // side: the jumbo side cut into strips (null = not cut)
  const pieces = [];
  const add = (kind, L, W, side = null) => pieces.push({ kind, L, W, side }) - 1;
  if (sheet) add('sheet', jumboL, jumboW);
  if (roll) add('roll', null, rollW);
  const cuts = [], at = new Map();   // a cut = the piece indexes of its strips; one piece per strip width
  if (most > 1) {
    const grip = ranges.find((r) => r.key === 'grip').min;
    const narrowest = needCm(1, Math.min(partL, partW), 0, [grip, grip]);   // one print sheet of one part
    const cutSide = (kind, side, length) => {
      for (const parts of cutsOf(length, stripStep, most, narrowest)) {
        cuts.push(parts.map((size) => {
          const key = `${kind} ${side} ${round(size)}`;
          if (!at.has(key)) at.set(key, add(kind, ...(kind === 'roll' ? [null, size] : side === 'L' ? [size, jumboW] : [jumboL, size]), side));
          return at.get(key);
        }));
      }
    };
    if (sheet) { cutSide('sheet', 'L', jumboL); cutSide('sheet', 'W', jumboW); }
    if (roll) cutSide('roll', 'W', rollW);
  }
  const combos = ranges.reduce((a, r) => a * r.n, 1);
  return { ranges, pieces, cuts, combos, total: combos * pieces.length + cuts.length, most };
}

/** The size of the search: every combination of the ranges on the whole jumbo and on each strip width, plus the cut choices. */
export const countCombos = (input) => setup(input).total;

// Best first: most parts (sheet: per jumbo, roll: per metre), least wastage (most jumbo used), fewer print sizes.
const diff = (d) => (Math.abs(d) < 1e-6 ? 0 : d);
const compare = (a, b) => diff(b.rate - a.rate) || diff(b.used - a.used) || a.sizes.length - b.sizes.length;
/** One plan per set of print sizes, the best kept (a tie keeps the first). */
function keep(map, plan) {
  const key = plan.sizes.join(' '), old = map.get(key);
  if (!old || compare(plan, old) < 0) map.set(key, plan);
}
/** The first `count` of a stable sort, in one pass: the running top 10 is asked for every 1000 combos. */
function best(map, count) {
  const out = [];
  for (const plan of map.values()) {
    if (out.length === count && compare(plan, out[count - 1]) >= 0) continue;
    let i = out.length;
    while (i && compare(plan, out[i - 1]) < 0) i--;
    out.splice(i, 0, plan);
    if (out.length > count) out.pop();
  }
  return out;
}
const sizeKey = (p) => [p.w, p.h].sort((a, b) => a - b).map((v) => v.toFixed(3)).join('x');   // either turn

/** A print sheet w × h cm inside the print size L and W ranges, either turn (as Machine max). L, W: { min, max } in cm; 0 or none = no limit. */
export function printSizeFits(w, h, L, W) {
  const within = (v, r) => !r || (v >= (r.min || 0) - TOL && (!(r.max > 0) || v <= r.max + TOL));
  return (within(w, L) && within(h, W)) || (within(h, L) && within(w, W));
}

/**
 * The top 10 plans for the jumbo sheet and for the roll: { sheet, roll }.
 * input: partL, partW (mm); upsAcross, upsAlong, gapX, gapY, grip (all four sides), extraX, extraY (optional) each { min, max, step };
 * jumboL + jumboW and / or rollW (cm); machineL + machineW (cm, optional); split, strips (per side, default 2),
 * stripStep (cm between the places a side may be cut, default 5, above 0); partArea (cm², optional);
 * printL, printW (optional, printSizeFits) and maxUps (optional, ups on one print sheet) only drop plans, countCombos ignores them.
 * A split plan's strips add up to the side it cuts.
 * A plan: sheet { parts, waste } or roll { perMetre, unusedPct }, sizes (print sizes), side ('L' / 'W' cut into strips, or null) and
 * strips: [{ size (strip cm, split only), cols, rows, gapX, gapY, grip, extraCols, extraRows, ...its printsize.js plan }]
 * (that plan's percentages are of its own strip).
 * stop() true ends the search with what was found so far; progress(done, total, top) counts as countCombos does,
 * and top() is the { sheet, roll } found up to then.
 */
export function autoPlan(input, { stop, progress } = {}) {
  const { ranges, pieces, cuts, combos, total, most } = setup(input);
  const { partL, partW, partArea = partL * partW / 100, jumboL, jumboW, rollW, machineL, machineW, printL, printW, maxUps = Infinity } = input;
  const inside = (w, h) => w <= machineL + TOL && h <= machineW + TOL;
  const fits = (p) => (!(machineL > 0) || inside(p.w, p.h) || inside(p.h, p.w)) && printSizeFits(p.w, p.h, printL, printW);

  const lists = { sheet: new Map(), roll: new Map() };
  const found = pieces.map((piece) => (piece.side ? new Map() : lists[piece.kind]));   // a whole jumbo's plans go straight to its list
  const top = () => ({
    sheet: best(lists.sheet, TOP).map(({ rate, used, sizes, side, strips }) => ({ parts: rate, waste: Math.max(0, jumboL * jumboW - used), sizes: sizes.length, side, strips })),
    roll: best(lists.roll, TOP).map(({ rate, used, sizes, side, strips }) => ({ perMetre: rate, unusedPct: Math.max(0, rollW - used) / rollW * 100, sizes: sizes.length, side, strips })),
  });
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
        progress?.(done, total, top);
      }
      const piece = pieces[j], roll = piece.kind === 'roll';
      const plans = roll ? rollPlans({ ...o, rollW: piece.W }) : sheetPlans({ ...o, jumboL: piece.L, jumboW: piece.W });
      for (const { best: _, ...p } of plans) {
        if (!fits(p) || o.perSheet > maxUps) continue;
        const size = piece.side && { size: piece.side === 'L' ? piece.L : piece.W };
        keep(found[j], {
          rate: roll ? p.parts / p.along * 100 : p.parts,
          used: roll ? piece.W - p.unused : piece.L * piece.W - p.waste,
          sizes: [sizeKey(p)], side: piece.side, strips: [{ ...size, ...set, ...p }],
        });
      }
    }
  }

  // shortcut: each strip keeps only its best TOP + strips plans, so a tie on parts and wastage past that can miss a fewer-sizes plan
  const stripBest = pieces.map((piece, j) => (piece.side ? best(found[j], TOP + most) : null));

  let joined = 0;
  for (const [n, cut] of cuts.entries()) {
    if (stopped) break;
    const { kind, side } = pieces[cut[0]];
    let partial = [{ rate: 0, used: 0, sizes: [], strips: [] }];
    for (const j of cut) {
      const next = new Map();
      for (const a of partial) {
        for (const b of stripBest[j]) {
          if (++joined % 1000 === 0) { if (stop?.()) stopped = true; progress?.(done + n, total, top); }
          keep(next, { rate: a.rate + b.rate, used: a.used + b.used, sizes: [...new Set([...a.sizes, ...b.sizes])].sort(), side, strips: [...a.strips, ...b.strips] });
        }
      }
      partial = best(next, TOP + most);
    }
    for (const plan of partial) keep(lists[kind], plan);
  }
  if (!stopped) progress?.(total, total, top);

  return top();
}
