// autoplan.js — pure: the Auto plan search (no DOM) — autoplan.test.mjs; TODO 364d.
// Part, gaps, grippers and extra gaps in mm; jumbo, roll, print sheet and stripStep (split's cut points) in cm; areas in cm².
// printsize.js is the only size maths.
import { needCm, sheetPlans, rollPlans, roundUpHalf } from './printsize.js';
import { contourGridGaps, contourPairGaps } from './layout.js';
import { polyArea } from './nest.js';

const RANGES = { upsAcross: 'Ups across', upsAlong: 'Ups along', gapX: 'Gap X', gapY: 'Gap Y', grip: 'Grippers', extraX: 'Extra gap X', extraY: 'Extra gap Y' };
const TOP = 10;
export const ROLL_TOP = TOP + 3;    // a roll's list: TOP rows + up to 3 better unequal-lane rows (rollRows)
const TOL = 0.001;   // cm (0.01 mm): a size this far over still counts as fitting, as the panel shows it

// Auto plan ranking shared by grid plans and packed print sizes.
const BAND = 1 + 1e-9;

export function rankByUtilisation(plans, compare, group = () => 0) {
  const sorted = Array.from(plans, (plan, i) => ({ plan, i, group: group(plan) }));
  sorted.sort((a, b) => a.group - b.group || b.plan.utilPct - a.plan.utilPct);
  const ranked = [];
  for (let i = 0; i < sorted.length;) {
    const first = sorted[i], limit = first.plan.utilPct - BAND;
    let end = i + 1;
    while (end < sorted.length && sorted[end].group === first.group && sorted[end].plan.utilPct >= limit) end++;
    const band = sorted.slice(i, end).sort((a, b) => compare(a.plan, b.plan) || a.i - b.i);
    for (const { plan } of band) ranked.push(plan);
    i = end;
  }
  return ranked;
}

// Keep the candidates that could still win this key if a higher band start arrives later.
export function keepUtilisationBand(rows, plan, compare) {
  const limit = Math.max(plan.utilPct, ...rows.map((r) => r.utilPct)) - BAND;
  if (plan.utilPct < limit || rows.some((r) => r.utilPct >= plan.utilPct && compare(r, plan) <= 0)) return rows;
  return [...rows.filter((r) => r.utilPct >= limit && !(plan.utilPct >= r.utilPct && compare(plan, r) < 0)), plan];
}

export const utilisationWinner = (band, compare) => band?.reduce((best, plan) => compare(plan, best) < 0 ? plan : best);

export function beforeFirst(plans, first, compare, group) {
  if (!first) return rankByUtilisation(plans, compare, group);
  const ranked = rankByUtilisation([first, ...plans], compare, group);
  return ranked.slice(0, ranked.indexOf(first));
}

export const utilisationPercent = (stockArea, partArea) => stockArea > 0 ? partArea / stockArea * 100 : 0;
export const scrapPercent = (sheetArea, partArea) => sheetArea > 0 ? Math.max(0, 100 - utilisationPercent(sheetArea, partArea)) : 0;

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

const MOST = 16;     // print sheets along a side, as printsize.js fitDivision
const count = (side, cm) => Math.min(MOST, Math.floor((side + TOL) / cm));

/**
 * TODO 374: one print size w × h (cm) on a jumbo cut into two strips of exact widths, the sheet one way in the first and turned in the
 * second. L = 0: a roll (counts per metre). → { score (sheets, roll: per metre), side, strips: [2], most first } or null.
 * strips: { size (strip cm), turned (as sheetPlans / rollPlans mean it), nL, nW, sheets | n, along }.
 */
function bothWays(L, W, w, h) {
  const roll = !L;
  let best = null;
  for (const side of roll ? ['W'] : ['L', 'W']) {
    const S = side === 'L' ? L : W, T = side === 'L' ? W : L;      // S is cut; the strips run along T
    const strip = (size, k, across, along) => {                    // k sheets `across` the strip, repeated every `along`
      if (roll) return { size, turned: across !== w, n: k, along, rate: k * 100 / along };
      const m = count(T, along), turned = (across === w) !== (side === 'L');
      return { size, turned, nL: side === 'L' ? k : m, nW: side === 'L' ? m : k, sheets: k * m, rate: k * m };
    };
    for (let k = 1; k < MOST && k * w <= S + TOL; k++) {
      const cut = round(k * w), rest = round(S - cut), k2 = Math.min(MOST - k, count(rest, h));
      if (k2 < 1) continue;
      const a = strip(cut, k, w, h), b = strip(rest, k2, h, w), score = a.rate + b.rate;
      if (a.rate && b.rate && (!best || score > best.score + 1e-6)) best = { score, side, strips: a.rate >= b.rate ? [a, b] : [b, a] };
    }
  }
  return best;
}

/** The checked search: the ranges, the pieces to fill (the whole jumbo and, with multi on, each strip width), the cuts and the count. */
function setup(input) {
  const { partL, partW, jumboL, jumboW, rollW, multi = false, strips = 2, stripStep = 5 } = input;
  if (!(partL > 0 && partW > 0 && Number.isFinite(partL + partW))) bad('The part needs a length and a width');
  const ranges = Object.entries(RANGES).map(([key, name]) => {
    const r = (input.offset !== undefined && (key === 'gapX' || key === 'gapY') ? { min: input.offset, max: input.offset, step: 1 } : input[key])
      || (key.startsWith('extra') ? { min: 0, max: 0, step: 1 } : null);
    if (!r || ![r.min, r.max, r.step].every(Number.isFinite)) bad(`${name}: give min, max and step`);
    if (!(r.step > 0)) bad(`${name}: step must be more than 0`);
    if (r.min > r.max) bad(`${name}: min is more than max`);
    if (key.startsWith('ups')) {
      if (!(r.min >= 1 && Number.isInteger(r.min) && Number.isInteger(r.step))) bad(`${name}: whole numbers from 1`);
    } else if (r.min < 0) bad(`${name}: cannot be below 0`);
    return { key, min: r.min, step: r.step, n: Math.floor((r.max - r.min) / r.step + 1e-9) + 1 };
  });
  if (multi && !(Number.isInteger(strips) && strips >= 1)) bad('Strips per side: a whole number from 1');
  if (multi && !(stripStep > 0)) bad('Strip step: a number above 0');
  const sheet = jumboL > 0 && jumboW > 0, roll = rollW > 0;
  if (!sheet && !roll) bad('Give a jumbo sheet or a roll width');
  const most = multi ? strips : 1;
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

function nearGridInput(input) {
  const { tolerance, offset, gapX, gapY, grip } = input;
  if (!(tolerance > 0)) return null;
  const lower = (v) => Math.max(0, round(v - tolerance));
  const minOnly = (v) => ({ min: lower(v), max: lower(v), step: 1 });
  // TODO 427: the contour offset shrinks too, down to the dialog's own 0.5 mm floor (autoplandlg.js autoPlanRule); never raised
  const nearOffset = offset === undefined ? undefined : Math.min(offset, Math.max(0.5, lower(offset)));
  const gap = offset ?? Math.max(gapX.min, gapY.min);
  if (!(offset === undefined ? gap > 0 || grip.min > 0 : nearOffset < offset || grip.min > 0)) return null;
  return { ...input, ...(offset === undefined ? { gapX: minOnly(gap), gapY: minOnly(gap) } : { offset: nearOffset }), grip: minOnly(grip.min) };
}

/** TODO 427: a single-size row's print side(s) on 0.5 cm steps (roll: the side along the roll; sheet: both, smaller first), or null. */
const stepsOf = (kind, p) => (p.strips.length !== 1 || p.side ? null
  : (kind === 'roll' ? [p.strips[0].along] : [p.strips[0].w, p.strips[0].h].sort((a, b) => a - b)).map(roundUpHalf));

/** The near row `p` has the same ups as the best legal row and no side on a higher step, one on a lower one. */
function lowerStep(kind, p, legalRows) {
  const first = legalRows[0], a = first && stepsOf(kind, p), b = first && stepsOf(kind, first);
  if (!a || !b || p.partsPerSheet !== first.partsPerSheet || !a.every((v, i) => v <= b[i]) || !a.some((v, i) => v < b[i])) return false;
  // a roll keeps the best row's lanes across and turn: only the step drops
  if (kind === 'roll' && (p.strips[0].n !== first.strips[0].n || p.strips[0].turned !== first.strips[0].turned)) return false;
  // no legal row with the same ups already reaches that step
  return !legalRows.some((r) => { const c = r.partsPerSheet === p.partsPerSheet && stepsOf(kind, r); return c && c.every((v, i) => v <= a[i]); });
}

/** The range combinations and cut choices at the requested settings. */
export const countCombos = (input) => setup(input).total;

export function autoPlan(input, { stop, progress } = {}) {
  const legalSetup = setup(input);
  const near = nearGridInput(input);
  if (!near) return gridPass(input, legalSetup, { stop, progress });
  const nearSetup = setup(near), total = legalSetup.total + nearSetup.total;
  let stopped = false;
  const shouldStop = () => (stopped ||= !!stop?.());
  const legal = gridPass(input, legalSetup, { stop: shouldStop, progress: (done, _, top) => progress?.(done, total, top) });
  if (stopped) return legal;
  const merge = (close) => {
    const rows = (kind, max) => {
      const [first, ...rest] = legal[kind];
      const group = kind === 'roll' ? (p) => Number(unequalLanes(p)) : undefined;
      const better = beforeFirst(close[kind], first, compare, group);
      const lower = close[kind].filter((p) => !better.includes(p) && lowerStep(kind, p, legal[kind]));     // TODO 427
      return [...legal[kind].slice(0, 1), ...[...better, ...lower].map((plan) => ({ ...plan, near: true })), ...rest].slice(0, max);
    };
    return { sheet: rows('sheet', TOP), roll: rows('roll', ROLL_TOP) };
  };
  const close = gridPass(near, nearSetup, { all: true, stop: shouldStop, progress: (done, _, top) => progress?.(legalSetup.total + done, total, () => merge(top())) });
  return merge(close);
}

/** A roll cut whose lanes have different widths, even if they use the same print size. */
export function unequalLanes({ strips }) {
  return strips.some((s) => Math.abs(s.size - strips[0].size) > 1e-6);
}

const rateOf = (p) => round(p.rate ?? p.parts ?? p.perMetre);
const sizesOf = (p) => p.sizes.length ?? p.sizes;
const compare = (a, b) => b.partsPerSheet - a.partsPerSheet || rateOf(b) - rateOf(a) || sizesOf(a) - sizesOf(b)
  || a.strips.length - b.strips.length || a.scrapPct - b.scrapPct;
const laneGroup = (p) => Number(!!p.unequal);

function keep(map, plan, roll = false) {
  if (roll && unequalLanes(plan)) plan.unequal = true;
  const key = plan.sizes.join(' ') + (plan.unequal ? ' lanes' : '');
  map.set(key, keepUtilisationBand(map.get(key) || [], plan, compare));
}

const winners = (map) => Array.from(map.values(), (band) => utilisationWinner(band, compare));

function best(map, count) {
  return rankByUtilisation(winners(map), compare, laneGroup).slice(0, count);
}
const sizeKey = (p) => [p.w, p.h].sort((a, b) => a - b).map((v) => v.toFixed(3)).join('x');   // either turn

/** A print sheet w × h cm inside the print size L and W ranges, either turn (Max is the machine limit). L, W: { min, max } in cm; 0 or none = no limit. */
export function printSizeFits(w, h, L, W) {
  const within = (v, r) => !r || (v >= (r.min || 0) - TOL && (!(r.max > 0) || v <= r.max + TOL));
  return (within(w, L) && within(h, W)) || (within(h, L) && within(w, W));
}

/**
 * The top 10 plans for the jumbo sheet and for the roll: { sheet, roll }.
 * input: partL, partW (mm); upsAcross, upsAlong, gapX, gapY, grip (all four sides), extraX, extraY (optional) each { min, max, step };
 * jumboL + jumboW and / or rollW (cm); partArea (cm², optional). Contour spacing takes offset (mm) and outline instead of the gap ranges.
 * printL, printW (optional, printSizeFits), perSet (default 1), maxUps (optional, ups on one print sheet) and turnedPairs do not change countCombos.
 * Every print size is also tried cut both ways (bothWays), kept only with more sheets than the plain cut. multi: strips may also hold
 * different print sizes, strips (per side, default 2), stripStep (cm between the places a side may be cut, default 5, above 0).
 * A cut plan's strips add up to the side it cuts.
 * A plan: sheet { parts, waste } or roll { perMetre, unusedPct }, utilPct, scrapPct, partsPerSheet, sizes (print sizes), side ('L' / 'W' cut into strips, or null) and
 * strips: [{ size (strip cm, cut only), cols, rows, gapX, gapY, grip, extraCols, extraRows, ...its printsize.js plan }]
 * (that plan's percentages are of its own strip).
 * stop() true ends the search with what was found so far; progress(done, total, top) counts as countCombos does,
 * and top() is the { sheet, roll } found up to then.
 */
function gridPass(input, { ranges, pieces, cuts, combos, total, most }, { stop, progress, all }) {
  const { partL, partW, jumboL, jumboW, rollW, printL, printW, maxUps = Infinity, perSet = 1 } = input;
  const fits = (p) => printSizeFits(p.w, p.h, printL, printW);
  const { offset, outline, turnedPairs = perSet === 1 } = input;
  const contour = offset !== undefined && outline?.length >= 3;
  const partArea = input.partArea ?? ((contour && polyArea(outline) / 100) || partL * partW / 100);
  const pitches = new Map();

  const lists = { sheet: new Map(), roll: new Map() };
  const found = pieces.map((piece) => (piece.side ? new Map() : lists[piece.kind]));   // a whole jumbo's plans go straight to its list
  // The extra unequal rows must beat the best equal row on the print metrics alone.
  const rollRows = () => {
    const plans = winners(lists.roll), ranked = rankByUtilisation(plans, compare, laneGroup);
    if (all) return ranked;
    const rows = ranked.slice(0, TOP), first = rows[0];
    const better = first && !first.unequal ? beforeFirst(plans.filter((p) => p.unequal), first, compare) : [];
    return [...rows, ...better.filter((p) => !rows.includes(p)).slice(0, ROLL_TOP - TOP)];
  };
  const metrics = ({ sizes, side, strips, utilPct, scrapPct, partsPerSheet }) => ({ sizes: sizes.length, side, strips, utilPct, scrapPct, partsPerSheet });
  const top = () => ({
    sheet: best(lists.sheet, all ? Infinity : TOP).map((p) => ({ parts: p.rate, waste: Math.max(0, jumboL * jumboW - p.used), ...metrics(p) })),
    roll: rollRows().map((p) => ({ perMetre: p.rate, unusedPct: Math.max(0, rollW - p.used) / rollW * 100, ...metrics(p) })),
  });
  const save = (map, plan, kind, groupLanes = false) => {
    const area = plan.rate * partArea;
    plan.utilPct = utilisationPercent(kind === 'roll' ? rollW * 100 : jumboL * jumboW, area);
    plan.scrapPct = scrapPercent(plan.printArea, area);
    keep(map, plan, groupLanes);
  };
  let done = 0, stopped = false;
  search: for (let i = 0; i < combos; i++) {
    const c = {};
    let rest = i;
    for (const r of ranges) { c[r.key] = r.min + (rest % r.n) * r.step; rest = Math.floor(rest / r.n); }
    const { upsAcross: cols, upsAlong: rows, gapX, gapY, grip } = c;
    const ups = cols * rows - (cols * rows % perSet);
    const grids = [];
    if (ups >= 1 && ups <= maxUps) {
      const axes = [null];
      if (contour && turnedPairs && cols > 1) axes.push('cols');
      if (contour && turnedPairs && rows > 1) axes.push('rows');
      for (const gridPair of axes) {
        // Keep the extra gap near the middle, at a pair boundary when there is one.
        const extra = (n, mm, paired) => {
          const after = paired ? 2 * Math.floor((n + 1) / 4) : Math.floor(n / 2);
          return mm > 0 && after > 0 && after < n ? [{ after, mm }] : [];
        };
        const extraCols = extra(cols, c.extraX, gridPair === 'cols'), extraRows = extra(rows, c.extraY, gridPair === 'rows');
        const set = { cols, rows, gapX, gapY, grip, extraCols, extraRows, ...(offset !== undefined && { offset }), ...(gridPair && { gridPair }) };
        let gx = gapX, gy = gapY;
        if (contour) {
          const key = JSON.stringify([gridPair, extraCols, extraRows]);
          if (!pitches.has(key)) pitches.set(key, gridPair
            ? contourPairGaps(outline, partL, partW, offset, gridPair, extraCols, extraRows)
            : contourGridGaps(outline, partL, partW, offset, extraCols, extraRows));
          [gx, gy] = pitches.get(key);
        }
        const needW = needCm(cols, partL, gx, [grip, grip], extraCols), needH = needCm(rows, partW, gy, [grip, grip], extraRows);
        grids.push({ set, o: { needW, needH, perSheet: ups, partArea } });
      }
    }
    for (let j = 0; j < pieces.length; j++, done++) {
      if (done % 1000 === 0) {
        if (stop?.()) { stopped = true; break search; }
        progress?.(done, total, top);
      }
      const piece = pieces[j], roll = piece.kind === 'roll';
      for (const { set, o } of grids) {
        const plans = roll ? rollPlans({ ...o, rollW: piece.W }) : sheetPlans({ ...o, jumboL: piece.L, jumboW: piece.W });
        if (!piece.side) {
          // on a roll both sides of the print sheet run along it in one strip or the other, so both are cut lengths (0.5 cm)
          const w = roll ? roundUpHalf(o.needW) : o.needW, h = roll ? roundUpHalf(o.needH) : o.needH;
          const cut = fits({ w, h }) && bothWays(roll ? 0 : piece.L, piece.W, w, h);
          const plain = Math.max(0, ...plans.map((p) => (roll ? p.n * 100 / p.along : p.sheets)));
          if (cut && cut.score > plain + 1e-6) {
            save(found[j], {
              rate: cut.score * o.perSheet,
              printArea: cut.score * w * h, partsPerSheet: o.perSheet,
              used: roll ? cut.strips.reduce((a, s) => a + s.n * (s.turned ? h : w), 0) : cut.score * w * h,
              sizes: [sizeKey({ w, h })], side: cut.side,
              strips: cut.strips.map(({ rate, ...s }) => ({ ...set, ...s, w, h, parts: (s.sheets ?? s.n) * o.perSheet })),
            }, piece.kind, roll);
          }
        }
        for (const { best: _, ...p } of plans) {
          if (!fits(p)) continue;
          const size = piece.side && { size: piece.side === 'L' ? piece.L : piece.W };
          save(found[j], {
            rate: roll ? p.parts / p.along * 100 : p.parts,
            printArea: (roll ? p.n * 100 / p.along : p.sheets) * p.w * p.h, partsPerSheet: o.perSheet,
            used: roll ? piece.W - p.unused : piece.L * piece.W - p.waste,
            sizes: [sizeKey(p)], side: piece.side, strips: [{ ...size, ...set, ...p }],
          }, piece.kind, roll);
        }
      }
    }
  }

  // shortcut: each strip keeps only its best TOP + strips plans, so a lower-ranked strip can be missed in a better combined plan
  const stripBest = pieces.map((piece, j) => (piece.side ? best(found[j], TOP + most) : null));

  let joined = 0;
  for (const [n, cut] of cuts.entries()) {
    if (stopped) break;
    const { kind, side } = pieces[cut[0]];
    const roll = kind === 'roll';
    let partial = [{ rate: 0, used: 0, printArea: 0, sizes: [], strips: [] }];
    for (const j of cut) {
      const next = new Map();
      for (const a of partial) {
        for (const b of stripBest[j]) {
          if (++joined % 1000 === 0) { if (stop?.()) stopped = true; progress?.(done + n, total, top); }
          const strips = [...a.strips, ...b.strips], ups = new Map();
          for (const s of strips) {
            const key = sizeKey(s), count = s.parts / (s.sheets ?? s.n);
            ups.set(key, Math.max(ups.get(key) || 0, count));
          }
          const partsPerSheet = [...ups.values()].reduce((sum, n) => sum + n, 0) / ups.size;
          save(next, { rate: a.rate + b.rate, used: a.used + b.used, printArea: a.printArea + b.printArea,
            sizes: [...ups.keys()].sort(), partsPerSheet, side, strips }, kind);
        }
      }
      partial = best(next, TOP + most);
    }
    for (const plan of partial) keep(lists[kind], plan, kind === 'roll');
  }
  if (!stopped) progress?.(total, total, top);

  return top();
}
