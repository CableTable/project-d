// autoplanmany.js — pure: the Auto plan search for two or more parts (no DOM) — autoplanmany.test.mjs; TODO 373b.
// Every jumbo division the one-part path can print (autoplan.js) is packed by nest.js. Outlines, gap and gripper in mm; sizes in cm.
import { beforeFirst, keepUtilisationBand, printSizeFits, rankByUtilisation, scrapPercent, utilisationPercent, utilisationWinner } from './autoplan.js';
import { packSteps, compact, largerFirst, cellFor, freeTry, mulberry32, lru, thinOutline, polyAt, polyBox, polyArea, edgeDistance, clear, beamCache as newBeamCache, MAX_PIECES } from './nest.js';
import { roundUpHalf } from './printsize.js';
import { rankedSearch, rankedOutlines, RANKED_PIECES } from './autoplanranked.js';

// ms of search on one print size, BUDGET for Best fit (grill-373 F5), STEP_BUDGET for an angle step; CAP: ms for a whole Run
export const BUDGET = 5000, STEP_BUDGET = 400, CAP = 120000;
const TOP = 10, MAX_TRIES = 300;
const DROPS = 4, BEAM = 8, STAGES = [[180, 15], [10, 5], [4, 2], [2, 1]];      // No time limit (TODO 398): the 403 packer's drop spacing (mm) and beam width; the angle descent's stages [span, step] round a part's best angle
const FINE = [[0.5, 0.5], [0.25, 0.25]];      // TODO 410d: a fine job tries each part at ±0.5° then ±0.25° round its angle on the best row (nest.js job.fine keeps the quarter degree)
const THIN = 0.05, GREEDY_TURNS = Array.from({ length: 24 }, (_, i) => i * 15);
const division = (side, n) => Math.floor(side / n * 100 + 1e-6) / 100;   // cm, cut down to 0.01 as printsize.js fitDivision
const r6 = (v) => Math.round(v * 1e6) / 1e6;

const fitsLimits = ({ printL, printW }) => (w, h) => printSizeFits(w, h, printL, printW);

/**
 * The print sizes to try, biggest first: [{ kind: 'sheet' | 'roll', w, h (cm) }]. Sheet: each side / 1..16. Roll: the width / 1..16, and as h
 * the longest it may be (a size limit, or the roll width when none allows more); the search cuts it to what the parts use.
 * With no Print size L max a roll's length is free (plan()): h is then only how far more than one set is added.
 */
export function divisions(input) {
  const { jumboL, jumboW, rollW, printL, printW } = input, fits = fitsLimits(input);
  const out = new Map();
  const add = (kind, w, h) => {
    const key = `${kind} ${[w, h].sort((a, b) => a - b).join(' ')}`;
    if (w > 0 && h > 0 && fits(w, h) && !out.has(key)) out.set(key, { kind, w, h });
  };
  for (let a = 1; a <= 16; a++) {
    if (jumboL > 0 && jumboW > 0) for (let b = 1; b <= 16; b++) add('sheet', division(jumboL, a), division(jumboW, b));
    if (rollW > 0) {
      const w = division(rollW, a);
      add('roll', w, Math.max(0, ...[rollW, printL?.max, printW?.max].filter((c) => c > 0 && fits(w, c))));
    }
  }
  return [...out.values()].sort((a, b) => b.w * b.h - a.w * a.h);
}

const placedPoly = (parts, pl) => polyAt(parts.find((p) => p.id === pl.partId).poly, pl.rot, pl.x, pl.y);
/** TODO 410e: do the placed FULL outlines (not the thinned packing ones) stay inside the area and at least `gap` apart? The one check a ranked row must pass. */
export function fullOutlinesHold(parts, placements, area, gap) {
  const polys = placements.map((pl) => placedPoly(parts, pl));
  return polys.every((poly, i) => { const [x0, y0, x1, y1] = polyBox(poly);
    return x0 >= area.x - 1e-6 && y0 >= area.y - 1e-6 && x1 <= area.x + area.w + 1e-6 && y1 <= area.y + area.h + 1e-6 && polys.slice(i + 1).every((other) => clear(poly, other, gap)); });
}
const item = (part, count) => ({ id: part.id, count, poly: part.packed || part.poly, outline: part.packed && part.poly });
const shuffle = (list, rnd) => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } };

export function shuffleCombo(head, seed, q) {
  shuffle(head, mulberry32(seed * 65537 + q));
  return head;
}

export function* manySeeds(worker = 0, workers = 1, offset = 0) {      // offset: the bench's --seed (TODO 410e), added to every worker's seed
  for (let seed = 1 + worker + offset; ; seed += workers) yield seed;
}

/**
 * No time limit (TODO 410e): how many pieces of each part the ranked-start job places, or null when it does not run: only worker 0, only Best fit's free angles,
 * and only when the count is fixed (Sets with one set, or Ups (all parts) min = max with one of each), as 2 to 4 pieces, on a roll with nothing fixed.
 */
export function rankedCounts(input) {
  const { parts, mode, maxSets, minParts, maxParts, rotations, noLimit, sheet, fixed, rollW } = input;
  if (!noLimit || rotations !== 'free' || (input.worker ?? 0) !== 0 || sheet || fixed?.length || !(rollW > 0)) return null;
  const counts = mode === 'sets' ? (maxSets === 1 ? parts.map((p) => p.perSet ?? 1) : null)
    : minParts > 0 && minParts === maxParts && minParts === parts.length ? parts.map(() => 1) : null;
  const total = counts?.reduce((s, c) => s + c, 0);
  return total >= 2 && total <= RANKED_PIECES ? counts : null;
}

/**
 * Sets, one try on one usable area: each part's count in a set, then the set again while it all fits (at most maxSets).
 * parts: largest first. turn: { rotations, angles (a degree per part) or null }. A try cut() ends keeps the whole sets it has.
 */
function packSets(parts, area, gap, maxSets, { rotations, angles, fixed, clearGap, seed, pack, win, cell, past }, cut) {
  const counts = parts.map((p) => p.perSet ?? 1), setSize = counts.reduce((sum, n) => sum + n, 0);
  const setArea = parts.reduce((sum, p, i) => sum + counts[i] * polyArea(p.poly), 0);
  const most = Math.max(1, Math.min(Math.floor(area.w * win / setArea) + 1, Math.floor(MAX_PIECES / setSize), maxSets || Infinity));
  // the packer numbers the pieces part by part (largest first); order takes them a set at a time (a seed: each set's pieces in a new order)
  const order = Array(most * setSize), rnd = seed && mulberry32(seed);
  for (let set = 0; set < most; set++) {
    const ids = [];
    let before = 0;
    for (const count of counts) {
      for (let i = 0; i < count; i++) ids.push(before * most + set * count + i);
      before += count;
    }
    if (rnd) shuffle(ids, rnd);
    ids.forEach((id, j) => { order[set * setSize + j] = id; });
  }
  const g = packSteps({ area, cell, gap, clearGap, rotations, order, fixed, items: parts.map((p, i) => item(p, counts[i] * most)), ...pack,
    ...(angles && { angles: angles.flatMap((deg, i) => Array(counts[i] * most).fill(deg)) }) });
  let placements = [], sets = 0;
  for (let r = g.next(); !r.done && !cut(); r = g.next()) {
    placements = r.value.placements;
    if (r.value.done % setSize) continue;
    if (placements.length < r.value.done) break;      // this set did not all fit
    if (sets && placements.slice(-setSize).some(past)) break;      // free length: only the first set goes past the window
    sets++;
  }
  return { placements: placements.slice(0, sets * setSize), sets };
}

/**
 * Fill, one try: the count combinations with at least one of each part. Every count of each part but the smallest is packed together with as
 * many of the smallest as go with it. found(placements) for each combination that holds; most(): the best total so far.
 * shortcut: MAX_TRIES combinations and the size's ms budget, fewest big parts first (where the most parts are); raise them if a better mix is missed.
 */
function packCombos(parts, area, gap, { rotations, angles, fixed, clearGap, seed, pack, tries = MAX_TRIES, cutHit, win, cell, past }, cut, found, most) {
  const last = parts.length - 1, areas = parts.map((p) => polyArea(p.poly)), room = area.w * win;
  const queue = [{ k: Array(last).fill(1), from: 0 }];
  for (let q = 0; q < queue.length && q < tries && !cut(); q++) {
    const { k, from } = queue[q];
    const big = k.reduce((s, c) => s + c, 0), spare = Math.floor((room - k.reduce((s, c, i) => s + c * areas[i], 0)) / areas[last]);
    const small = Math.min(MAX_PIECES - big, q ? spare : Math.max(1, spare));      // q 0 is one of each: a free length takes it even past the window
    if (small < 1 || big + small < most()) continue;      // more big parts only lower this bound
    const counts = [...k, small];
    // a seed: the big pieces (the first `big`) in a new order, the small ones after them
    const order = seed && Array.from({ length: big + small }, (_, i) => i);
    if (seed) order.splice(0, big, ...shuffleCombo(order.slice(0, big), seed, q));
    const g = packSteps({ area, cell, gap, clearGap, rotations, fixed, items: parts.map((p, i) => item(p, counts[i])), ...pack, ...(seed && { order }),
      ...(angles && { angles: angles.flatMap((deg, i) => Array(counts[i]).fill(deg)) }) });
    let placements = [];
    for (let r = g.next(); !r.done; r = g.next()) {
      if ((pack?.cut || cut)()) return;
      placements = r.value.placements;
      if (r.value.done <= big && placements.length < r.value.done) break;      // the big ones alone do not fit
    }
    placements = placements.filter((p) => p.i === 0 || !past(p));      // free length: only one of each goes past the window
    if (placements.length <= big) continue;               // nor will they with more of any
    found(placements);
    for (let j = from; j < last; j++) queue.push({ k: k.map((c, i) => c + (i === j)), from: j });
  }
  if (cutHit && queue.length > tries) cutHit.on = true;
}

/** One order: place each piece at the turn with the lowest top, keeping earlier pieces fixed. */
function packGreedy(parts, indices, maxSets, job, cut) {
  const setsMode = maxSets != null;
  const counts = parts.map((p) => setsMode ? p.perSet ?? 1 : 1);
  const batch = counts.reduce((sum, n) => sum + n, 0);
  const copies = setsMode ? Math.min(maxSets, Math.floor(MAX_PIECES / batch)) : 1;
  if (!copies || batch > MAX_PIECES) return { placements: [], sets: 0 };
  const extra = setsMode ? 0 : MAX_PIECES - batch;
  const starts = [];
  let total = 0;
  // packSteps numbers the pieces largest first. Read them in shuffled batches, then fill with the smallest.
  const items = parts.map((p, i) => {
    starts.push(total);
    const count = counts[i] * copies + (i === parts.length - 1 ? extra : 0);
    total += count;
    return item(p, count);
  });
  const order = [];
  for (let set = 0; set < copies; set++) {
    for (const i of indices) {
      for (let n = 0; n < counts[i]; n++) order.push(starts[i] + set * counts[i] + n);
    }
  }
  for (let i = total - extra; i < total; i++) order.push(i);
  let placements = [], placed = 0;
  for (const step of packSteps({ ...job, items, order, rotations: GREEDY_TURNS, lowestTop: true, cut })) {
    if (cut() || step.placements.length < step.done || (step.done > batch && job.past(step.placements.at(-1)))) break;
    placements = step.placements;
    placed = step.done;
  }
  const sets = setsMode ? Math.floor(placed / batch) : 0;
  return { placements: placements.slice(0, setsMode ? sets * batch : placed >= batch ? placed : 0), sets };
}

// The packer searches for more pieces (whole sets in Sets mode) on the size it is trying.
const packingOrder = (mode) => (a, b) => (mode === 'sets' ? b.sets - a.sets : b.total - a.total) || r6(a.scrapPct) - r6(b.scrapPct);

const order = (a, b) => b.total - a.total || r6(b.rate) - r6(a.rate) || a.scrapPct - b.scrapPct;
const clearancesOrder = (a, b) => order(a, b) || b.grip - a.grip || b.gap - a.gap;
const sizeKey = (row) => row.kind === 'roll' ? `roll ${row.w}` : `${row.kind} ${row.w} ${row.h}`;

function ranked(rows, compare) {
  const bySize = new Map();
  for (const row of rows) {
    const key = sizeKey(row);
    bySize.set(key, keepUtilisationBand(bySize.get(key) || [], row, compare));
  }
  return rankByUtilisation(Array.from(bySize.values(), (band) => utilisationWinner(band, compare)), compare);
}

function tableRows(normal, near) {
  return [...normal.slice(0, 1), ...near, ...normal.slice(1)].slice(0, TOP);
}

/** Rank the worker candidates together so every print size uses the same band starts. */
export function mergeManyRows(rowLists) {
  const rows = rowLists.flat();
  const normal = ranked(rows.filter((r) => !r.near), clearancesOrder);
  const near = beforeFirst(ranked(rows.filter((r) => r.near), order), normal[0], order);
  return tableRows(normal, near);
}

/**
 * No time limit (TODO 406): where a worker's angle descent starts: start (the angles as drawn, the first of degs, or each part at its least-box angle,
 * alternating by worker) and order (which part's angle goes first, one part later per two workers), so no two workers search alike. parts: largest first; degs: the angles a part may take.
 */
export function descentStarts(parts, degs, worker = 0) {
  const box = (p, d) => { const [x0, y0, x1, y1] = polyBox(polyAt(p.poly, d)); return (x1 - x0) * (y1 - y0); };
  const starts = [parts.map(() => degs[0]), parts.map((p) => degs.reduce((a, d) => (box(p, d) < box(p, a) - 1e-6 ? d : a)))];
  // one (start, order) pair per worker; when the drawn angles are already the least-box angles the two starts are the same, so only the order tells workers apart
  const same = starts[0].join() === starts[1].join();
  const shift = (same ? worker : worker >> 1) % parts.length;
  return { start: starts[same ? 0 : worker & 1], order: parts.map((_, i) => (i + shift) % parts.length) };
}

/** Give each size all its legal clearance pairs before moving on. Tolerance runs once per size after that. */
export function manyJobs(sizes, passes, nearPass, { noLimit, worker = 0, workers = 1 } = {}) {
  const jobs = sizes.flatMap((size, i) => passes.map((pass) => ({ size, i, pass })));
  if (nearPass) sizes.forEach((size, i) => jobs.push({ size, i, pass: nearPass }));
  return noLimit || workers === 1 ? jobs : jobs.filter((_, i) => i % workers === worker);
}

const MAX_CLEARANCES = 64;
const single = (min) => ({ min, max: min, step: 1 });
const unique = (values) => [...new Set(values)].sort((a, b) => a - b);

// Values below floor can't increase max(Gap X, Gap Y). Count before allocating any values.
function stepped({ min, max, step }, floor = min) {
  const first = Math.max(0, Math.ceil((floor - min) / step - 1e-9));
  const last = Math.floor((max - min) / step + 1e-9);
  const count = max <= floor && first > 0 ? 0 : !Number.isFinite(last) ? Infinity : Math.max(0, last - first + 1);
  const at = (i) => i === 0 ? min : Math.min(max, Number((min + i * step).toPrecision(15)));
  return { count, max: Number.isSafeInteger(last) ? at(last) : max,
    values: () => Array.from({ length: count }, (_, i) => at(first + i)),
    middle: (value) => {
      const i = Math.ceil((value - min) / step - 0.5);
      return Number.isSafeInteger(i) ? at(Math.max(first, Math.min(last, i))) : value;
    } };
}

/** The distinct scalar gaps and grippers to try. On This sheet there is one fixed set of grippers. */
export function searchClearances(input) {
  const { offset, grippers = single(input.grip ?? 0), sheet } = input;
  const { gapX = single(input.gap ?? 0), gapY = gapX } = offset === undefined ? input : { gapX: single(offset) };
  const minGap = Math.max(gapX.min, gapY.min), grip = sheet ? single(Math.max(0, ...(sheet.grippers || []))) : grippers;
  const axes = [stepped(gapX, minGap), stepped(gapY, minGap)].filter(({ count }) => count !== 0);
  const gr = stepped(grip);
  if (axes.every(({ count }) => count <= MAX_CLEARANCES) && gr.count <= MAX_CLEARANCES) {
    const gaps = unique([minGap, ...axes.flatMap((axis) => axis.values()).filter((v) => v >= minGap)]), grips = gr.values();
    if (gaps.length * grips.length <= MAX_CLEARANCES) return { gaps, grips, sampled: false };
  }
  const maxGap = Math.max(minGap, ...axes.map((axis) => axis.max));
  // With overlapping X and Y steps, take the available gap closest to the middle of the effective range.
  const mid = minGap + (maxGap - minGap) / 2;
  const midGap = unique([minGap, ...axes.map((axis) => Math.max(minGap, axis.middle(mid)))]).reduce((a, b) => Math.abs(b - mid) < Math.abs(a - mid) ? b : a);
  return { gaps: unique([minGap, midGap, maxGap]), grips: unique([grip.min, gr.middle(grip.min + (gr.max - grip.min) / 2), gr.max]), sampled: true };
}

// Grippers in sheet coordinates: top, right, bottom, left. This sheet carries its own four grippers and the title strip separately.
function nearInput(input) {
  const { tolerance, gap, grip = 0, sheet, offset } = input;
  if (!(tolerance > 0)) return null;
  const lower = (v) => Math.max(0, r6(v - tolerance));
  const canLowerGap = offset === undefined && gap > 0, nearGap = canLowerGap ? lower(gap) : gap;
  if (!sheet) return canLowerGap || grip > 0 ? { ...input, gap: nearGap, grip: lower(grip) } : null;
  const { area, grippers = [0, 0, 0, 0] } = sheet;
  if (!(canLowerGap || grippers.some((v) => v > 0))) return null;
  const [top, right, bottom, left] = grippers.map((v) => v - lower(v));
  return { ...input, gap: nearGap, sheet: { ...sheet, grippers: grippers.map(lower),
    area: { x: area.x - left, y: area.y - bottom, w: area.w + left + right, h: area.h + bottom + top } } };
}

/** The reduced settings a near row requires, measured on its full outlines. Keep the requested values wherever they fit. */
function nearSettings(row, input, near) {
  const grippers = input.sheet?.grippers || Array(4).fill(input.grip || 0);
  const floors = near.sheet?.grippers || Array(4).fill(near.grip || 0);
  const fixed = (input.sheet?.fixed || input.fixed || []).map((poly) => ({ poly, box: polyBox(poly) }));
  const margins = [...grippers];
  const used = (wanted, floor, actual) => Math.max(floor, Math.min(wanted, r6(actual)));
  const title = input.sheet ? input.sheet.area.y - grippers[2] : 0;
  let gap = input.gap;
  for (const pl of row.placements) {
    const poly = placedPoly(input.parts, pl), box = polyBox(poly), [x0, y0, x1, y1] = box;
    const room = [row.h * 10 - y1, row.w * 10 - x1, y0 - title, x0];
    room.forEach((v, i) => { margins[i] = Math.min(margins[i], v); });
    for (const { poly: other, box: [a, b, c, d] } of fixed) {
      if (gap <= near.gap) break;
      if (Math.max(a - x1, x0 - c, b - y1, y0 - d) < gap) gap = Math.min(gap, edgeDistance(poly, other));
    }
    fixed.push({ poly, box });
  }
  const grips = grippers.map((v, i) => used(v, floors[i], margins[i]));
  if (!input.sheet) grips.fill(Math.min(...grips));
  return { gap: used(input.gap, near.gap, gap), grips };
}

/** The best of one print size (a row), or null when one of each part does not go on it. end: when the whole Run is over (now()'s clock). */
function* plan(input, size, { now, budget, end, hard, slice, round, variants, found, cutHit, shareSlice, beamCache, fine, lead }) {
  const { gap, grip, rotations, mode, parts } = input, better = packingOrder(mode);
  const area = input.sheet?.area || { x: grip, y: grip, w: size.w * 10 - 2 * grip, h: size.h * 10 - 2 * grip };
  if (!(area.w > 0 && area.h > 0)) return null;
  // TODO 421: a roll with no Print size L max has a free length. The old length (win) is then only how far more is added: the first set
  // (Fill: one of each) goes as long as it needs, at most its pieces end to end. The grid cell stays the window's, not the long area's.
  const open = size.kind === 'roll' && !(input.printL?.max > 0) && fitsLimits(input)(size.w, Infinity);
  const win = area.h, cell = cellFor(area), lid = area.y + win;
  const inSet = (p) => (mode === 'sets' ? p.perSet ?? 1 : 1);
  if (open) {
    const taken = Math.max(0, ...(input.fixed || []).map((f) => polyBox(f)[3]));
    area.h = Math.max(win, taken + parts.reduce((s, p) => { const [x0, y0, x1, y1] = polyBox(p.poly); return s + inSet(p) * (Math.hypot(x1 - x0, y1 - y0) + gap + cell); }, 0));
  }
  const past = open ? (pl) => polyBox(placedPoly(parts, pl))[3] > lid + 1e-6 : () => false;
  const largest = [...parts].sort((a, b) => largerFirst(polyArea(a.poly), polyArea(b.poly)));    // the packer's own order (a stable sort)
  const free = rotations === 'free', degs = free ? Array.from({ length: 180 }, (_, i) => i) : rotations;
  const goes = (p) => degs.some((d) => { const [x0, y0, x1, y1] = polyBox(polyAt(p.poly, d)); return x1 - x0 <= area.w + 1e-6 && y1 - y0 <= area.h + 1e-6; });
  // TODO 422: one set (Fill: one of each) must also fit by its total area
  if (parts.reduce((s, p) => s + inSet(p) * polyArea(p.poly), 0) > area.w * area.h + 1e-3 || !parts.every(goes)) return null;

  const row = (placements, sets = 0) => {
    const counts = parts.map((p) => placements.filter((pl) => pl.partId === p.id).length);
    let h = size.h;
    if (size.kind === 'roll' && placements.length) {
      const top = Math.max(...placements.map((pl) => polyBox(placedPoly(parts, pl))[3]));
      h = Math.min(open ? Infinity : size.h, roundUpHalf((top + grip) / 10));
    }
    const used = parts.reduce((s, p, i) => s + counts[i] * polyArea(p.poly), 0);
    const { kind, w } = size, total = placements.length;
    const count = (stock, size) => Math.min(16, Math.floor((stock + 1e-6) / size));
    const across = count(kind === 'roll' ? input.rollW : input.jumboL, w);
    const sheets = across * count(input.jumboW, h);
    const stock = kind === 'roll' ? { rate: total * across * 100 / h, unusedPct: Math.max(0, 1 - across * w / input.rollW) * 100 }
      : kind === 'sheet' ? { rate: sheets * total, waste: Math.max(0, input.jumboL * input.jumboW - sheets * w * h) } : { rate: total };
    const printArea = w * h * 100;
    const printedShare = kind === 'roll' ? 1 - stock.unusedPct / 100 : kind === 'sheet' ? 1 - stock.waste / (input.jumboL * input.jumboW) : 1;
    return { kind, w, h, gap, grip, counts, total, sets, utilPct: utilisationPercent(printArea, used) * printedShare,
      scrapPct: scrapPercent(printArea, used), ...stock,
      placements: placements.map(({ partId, x, y, rot }) => ({ partId, x: r6(x), y: r6(y), rot })) };
  };
  let best = null;
  const fixed = input.sheet ? input.sheet.fixed : input.fixed;
  // Two thinned edges can each move by THIN. Leave room for clear()'s epsilon and the rounded placement.
  const clearGap = parts.some((p) => p.packed) ? Math.max(0, +gap || 0) + 2 * THIN + 0.000003 : undefined;
  let dirty = false;
  const topOf = (r) => Math.max(...r.placements.map((pl) => polyBox(placedPoly(parts, pl))[3]));
  // No time limit: a row also beats an equal one with a lower top edge (a roll's length counts in 0.5 cm: the angle descent and the settling need the finer step, TODO 406)
  const beats = (r, base) => !base || better(r, base) < 0 || (input.noLimit && better(r, base) === 0 && topOf(r) < topOf(base) - 1e-6);
  const keep = (next) => { if (next.total && beats(next, best)) { best = next; dirty = true; found?.(best); } };
  // `more` (No time limit): { seed, pack, tries }. Returns the best row of this try alone, null when it has none.
  const attempt = (angles, cut, more) => {
    const turn = { rotations: free ? 'all' : rotations, angles, fixed, clearGap, cutHit, win, cell, past, ...more };
    let local = null;
    const got = (next) => { if (!next.total) return; if (!local || better(next, local) < 0) local = next; keep(next); };
    if (mode !== 'sets') packCombos(largest, area, gap, turn, cut, (placements) => got(row(placements)), () => (more ? local : best)?.total || 0);
    else { const r = packSets(largest, area, gap, input.maxSets, turn, more?.pack.cut || cut); got(row(r.placements, r.sets)); }     // a beam pack is one step: only a stop cuts it
    return local;
  };
  // The 5 s Run's search of this size: `budget` ms. The set turns (Best fit: 90°, half of it) go first and are never cut before they have a row, except by the Run's cap.
  // No time limit runs it first and goes on from its best (TODO 406); only a Stop cuts it short there.
  const stopped = input.noLimit ? hard : () => false;
  const quick = () => {
    const start = now(), first = start + (free ? budget / 2 : budget), until = Math.min(end, start + budget);
    attempt(null, () => { const c = now() >= end || stopped() || (!!best && now() >= first); if (c && cutHit) cutHit.on = true; return c; });     // Sets keeps its whole sets when cut
    if (free) {
      // Greedy orders take at most the random tries' half. Random angles use the remaining time.
      const greedyUntil = Math.min(until, now() + budget / 2), greedyCut = () => stopped() || now() >= greedyUntil;
      const seen = new Set(), rnd = mulberry32(1), variants = lru();
      const maxSets = mode === 'sets' ? input.maxSets || Infinity : null;
      for (let seed = 0; seed < MAX_TRIES && !greedyCut(); seed++) {
        const indices = largest.map((_, i) => i);
        if (seed) for (let i = indices.length - 1; i > 0; i--) {
          const j = Math.floor(rnd() * (i + 1));
          [indices[i], indices[j]] = [indices[j], indices[i]];
        }
        const key = indices.join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        const r = packGreedy(largest, indices, maxSets, { area, cell, past, gap, fixed, clearGap, variants }, greedyCut);
        keep(row(r.placements, r.sets));
      }
      const cut = () => stopped() || now() >= until;
      for (let seed = 1; !cut(); seed++) attempt(freeTry(seed, parts.length).angles, cut);
    }
  };
  if (input.noLimit && lead) {
    // `lead` (TODO 410e): { row (the incumbent), counts, current() (the best legal row of this size now) }. Ranked starts aim at the next print length below it. The search only
    // proposes placements: a row is kept through the full-outline check below and keep(), like any try's.
    best = lead.row;
    const target = () => { const latest = lead.current(); if (latest && beats(latest, best)) best = latest; return (best.h - 0.5) * 10; };
    const search = rankedSearch(rankedOutlines(parts), lead.counts, { width: size.w * 10, wall: grip, gap, seeds: manySeeds(input.worker, input.workers, input.seed), target, cut: hard });
    let kept = false;
    for (let r = search.next(); !r.done; r = search.next(kept)) {
      kept = false;
      if (r.value) {
        const next = row(r.value.map(({ part, x, y, rot }) => ({ partId: parts[part].id, x, y, rot })), mode === 'sets' ? 1 : 0);
        if (fullOutlinesHold(parts, next.placements, area, gap)) { keep(next); kept = best === next; }
      } else if (hard()) break;
      else if (now() >= slice.end) yield;
    }
    return best;
  }
  if (input.noLimit) {
    // `fine` (TODO 410d): a row to refine, not searched afresh. It is the incumbent, so only a row that beats it is kept (through the same exact outline check as any try).
    if (fine) best = fine; else quick();
    // Rounds: this runs until the slice (ms, set by the caller each round) is over, then settles (compacts the best found) and pauses.
    const cutSlice = () => hard() || ((shareSlice || !!best) && now() >= slice.end);
    const pack = { drops: DROPS, beam: BEAM, variants: variants(cell), cut: hard, beamCache, ...(fine && { fine: true }) };     // no beamCache for a fine job: its quarter-degree states are not stored
    const settle = () => {
      if (!dirty || !best) return;
      dirty = false;
      const moved = row(compact(best.placements, { area, gap, clearGap, fixed, items: parts.map((p) => item(p, 0)) }), best.sets);
      if (better(moved, best) <= 0) { best = moved; found?.(best); }
    };
    const seen = new Set();
    const look = function* (angles, seed) {
      seen.add(angles.join());
      const r = attempt(angles, cutSlice, { seed, pack, tries: MAX_TRIES * round.n });
      if (now() >= slice.end) { settle(); yield; }
      return r;
    };
    // one part's angle at a time: the sweep (Best fit: 15° steps round its best angle, Angle step: its own angles), then Best fit's smaller steps round the best;
    // passes until none helps. Returns { cur (the angles), row }
    const sweep = free ? GREEDY_TURNS : degs;
    const descend = function* (cur, order, stages = free ? STAGES : [[0, 1]]) {
      let curRow = yield* look(cur);
      const test = function* (p, a) {
        const next = cur.map((v, i) => (i === p ? a : v));
        if (seen.has(next.join()) || hard()) return false;
        const r = yield* look(next);
        if (!r || !beats(r, curRow)) return false;
        cur[p] = a;
        curRow = r;
        return true;
      };
      for (const [span, step] of stages) {
        const ks = [];
        for (let k = -span; k <= span; k += step) if (k) ks.push(k);
        for (let moved = true; moved && !hard();) {
          moved = false;
          for (const p of order) {
            for (const k of free ? ks : sweep) moved = (yield* test(p, free ? (cur[p] + k + 360) % 360 : k)) || moved;      // free: round the part's best so far
          }
        }
      }
      return { cur, row: curRow };
    };
    if (fine) {      // each part's angle on the row (its first piece's), at ±0.5° then ±0.25°
      yield* descend(largest.map((p) => fine.placements.find((pl) => pl.partId === p.id)?.rot ?? 0), largest.map((_, i) => i), FINE);
      settle();
      return best;
    }
    const { start, order } = descentStarts(largest, degs, input.worker);
    if (hard()) return best;
    const { cur } = yield* descend([...start], order);
    // settled: the best angles stay, each try a new order of the parts (the seed keeps growing, so a later round never replays an earlier one)
    for (const seed of manySeeds(input.worker, input.workers, input.seed)) {
      if (hard()) break;
      yield* look(cur, seed);
    }
    return best;
  }
  quick();
  return best;
}

/**
 * The top 10 print sizes for two or more parts, best first.
 * input: parts [{ id, poly (mm, lower-left 0,0), perSet (optional, default 1) }]; jumboL + jumboW and / or rollW (cm); printL, printW
 * (autoplan.js printSizeFits); gapX, gapY, grippers ({ min, max, step } in mm), or scalar gap, grip; offset (mm) replaces both gap ranges;
 * mode 'fill' | 'sets',
 * maxSets (0 = as many as fit); rotations 'free' (any whole degree) or
 * the degrees a part may be turned to; minParts, maxParts (all parts on one print sheet, 0 = none). Size and parts limits only drop rows,
 * they are never aimed for. fixed: [poly in sheet mm] kept clear of on every print size (the title block, which stays where it is).
 * No jumbo: sheet { w, h (cm), area (mm, where parts may go), fixed: [poly in sheet mm] (kept clear of) } is the only size, kind 'this';
 * grip and the size limits are not used.
 * A row: { kind, w, h (cm), gap, grip, counts (as parts), total, sets, utilPct, scrapPct, rate, placements: [{ partId, x, y (mm), rot }] }
 * and waste (cm²) on sheets or unusedPct on rolls.
 * progress(done, total, rows) after each clearance pair and print size; candidates sends the bands for the page to merge.
 * stop() true ends the search with what was found, as does a Run at `cap` ms.
 */
export function autoPlanMany(input, { stop, progress, allTried, candidates = false, now = Date.now, budget = input.rotations === 'free' || input.noLimit ? BUDGET : STEP_BUDGET, cap = input.noLimit ? Infinity : CAP } = {}) {
  const { sheet, noLimit } = input;
  if (input.mode === 'sets' && input.parts.reduce((sum, p) => sum + (p.perSet ?? 1), 0) > MAX_PIECES) {
    progress?.(0, 0, []);
    return [];
  }
  if (input.rotations === 'free' || noLimit) input = { ...input, parts: input.parts.map((p) => {
    const poly = thinOutline(p.poly, THIN);
    return poly === p.poly ? p : { ...p, packed: poly };
  }) };
  const sizes = sheet ? [{ kind: 'this', w: sheet.w, h: sheet.h }] : divisions(input), fits = sheet ? () => true : fitsLimits(input);
  const { gaps, grips } = searchClearances(input);
  const minimum = { ...input, gap: gaps[0], grip: grips[0] }, near = nearInput(minimum);
  const end = now() + cap, hard = () => !!stop?.() || now() >= end;
  const round = { n: 1 }, slice = { end: 0 }, cutHit = { on: false }, beamCache = noLimit ? newBeamCache() : undefined;     // TODO 410c: one for the whole No time limit search, its keys name the size
  const legal = new Map(), close = new Map();
  let led = false;
  const made = new WeakMap(), fines = [], fined = new Set();     // made: a stored row -> the pass and size that found it; fines: the live fine jobs; fined: the angles already refined (TODO 410d)
  const passOf = (job, bySize, budget) => {
    // Gap masks are specific to the clearance pair, even if the cell size is the same.
    const caches = new Map(), variants = (C) => caches.get(C) || caches.set(C, lru()).get(C);
    return { job, bySize, budget, gens: new Map(), variants };
  };
  const passes = gaps.flatMap((gap) => grips.map((grip) => passOf({ ...input, gap, grip }, legal, budget / (gaps.length * grips.length))));
  const nearPass = near && passOf(near, close, budget);
  const measured = new WeakMap();
  const rows = (lists = false) => {
    const legalRows = [...legal.values()].flat(), nearRows = [...close.values()].flat();
    const normal = lists ? legalRows : ranked(legalRows, clearancesOrder);
    const contenders = lists ? nearRows : beforeFirst(ranked(nearRows, order), normal[0], order).slice(0, TOP);
    const misses = contenders.map((r) => {
      if (!measured.has(r)) {
        const settings = nearSettings(r, minimum, near);
        measured.set(r, { ...r, gap: settings.gap, grip: Math.min(...settings.grips), near: settings });
      }
      return measured.get(r);
    });
    return lists ? [...normal, ...misses] : tableRows(normal, misses);
  };
  let foundAt = now(), top = null;
  const store = (pass, i, r) => {
    if (!(r && r.total >= (input.minParts || 0) && (!(input.maxParts > 0) || r.total <= input.maxParts) && fits(r.w, r.h))) return;
    const previous = pass.bySize.get(i) || [];
    const compare = pass.bySize === legal ? clearancesOrder : order;
    const band = keepUtilisationBand(previous, r, compare);
    if (band === previous) {
      const tie = previous.findIndex((p) => p.utilPct === r.utilPct && p.scrapPct === r.scrapPct && compare(p, r) === 0);
      if (tie === -1) return;
      pass.bySize.set(i, previous.map((p, j) => j === tie ? r : p));
    } else pass.bySize.set(i, band);
    made.set(r, { pass, i });
    if (noLimit && !candidates) {
      const first = rows()[0];
      if (first && (!top || beforeFirst([first], top, clearancesOrder).length)) foundAt = now();
      top = first;
    }
    return true;
  };
  // progress(done, total, rows, { round, foundAt: ms on now()'s clock the best row was found }): the info only with No time limit
  const jobs = manyJobs(sizes, passes, nearPass, input);
  const total = jobs.length;
  const post = (done) => progress?.(done, total, rows(candidates),
    ...(noLimit ? [candidates ? { round: round.n } : { round: round.n, foundAt }] : []));
  const ctx = { now, end, hard, slice, round, cutHit, shareSlice: !!near || passes.length > 1 };
  if (candidates) post(0);                         // tell the page each worker's total, even when it has no jobs
  else if (!sizes.length) progress?.(0, 0, []);
  if (noLimit) {
    // A slice per size and clearance pair in each round; each search goes on where it paused.
    for (round.n = 1; ; round.n++) {
      // Use the previous round's best legal size so every job in this round uses the same leader.
      const [bestRow] = ranked([...legal.values()].flat(), clearancesOrder), bestSize = made.get(bestRow)?.i;
      let bestSlice = 0;
      // TODO 410d, Best fit only (Angle step keeps its own angles): from round 2 a fine job on the best legal row and on the best near row, once per set of angles
      if (round.n > 1 && input.rotations === 'free') {
        const nearBest = beforeFirst(ranked([...close.values()].flat(), order), bestRow, order).slice(0, 1);
        for (const row of [bestRow, ...nearBest]) {
          const key = row && `${made.get(row)?.i}|${row.gap}|${row.grip}|${row.placements.map((pl) => pl.rot)}`;
          if (!row || !made.has(row) || fined.has(key)) continue;
          fined.add(key);
          const { pass, i } = made.get(row), { budget, variants } = pass;
          fines.push({ pass, i, gen: plan(pass.job, sizes[i], { ...ctx, budget, variants, fine: row, found: (r) => { store(pass, i, r); post(total); } }) });
        }
      }
      // TODO 410e: worker 0 only, once: the ranked-start job on the roll's full width, from the best legal row there; it keeps its ranked list from round to round
      if (round.n > 1 && !led) {
        const at = sizes.findIndex((s) => s.kind === 'roll' && s.w === division(input.rollW, 1)), counts = rankedCounts(input);
        const current = () => utilisationWinner(legal.get(at), clearancesOrder), row = current();
        if (counts && row && made.has(row)) {
          led = true;
          const { pass } = made.get(row), { budget, variants } = pass;
          fines.push({ pass, i: at, gen: plan(pass.job, sizes[at], { ...ctx, budget, variants, lead: { row, counts, current }, found: (r) => { store(pass, at, r); post(total); } }) });
        }
      }
      if (bestRow) {
        let bestJobs = 0;
        for (const { i, pass } of jobs) {
          if (pass.gens.get(i) === null) continue;
          if (i === bestSize) bestJobs++;
          else bestSlice += pass.budget;
        }
        for (const { pass } of fines) bestSlice += pass.budget;       // a fine job is an other job
        if (bestJobs) bestSlice /= bestJobs;
      }
      let alive = false;
      for (const [index, { size, i, pass }] of jobs.entries()) {
        if (hard()) return rows();
        const { gens, job, variants, budget } = pass, done = index + 1;
        if (gens.get(i) === null) continue;
        if (!gens.has(i)) gens.set(i, plan(job, size, { ...ctx, budget, variants, beamCache, found: (r) => { store(pass, i, r); post(done); } }));
        slice.end = now() + (i === bestSize && bestSlice > 0 ? bestSlice : budget);
        const r = gens.get(i).next();
        if (r.done) { gens.set(i, null); store(pass, i, r.value); } else alive = true;
        post(done);
      }
      for (const f of [...fines]) {       // a fine job runs a slice of its own each round, until its angles are all tried
        if (hard()) return rows();
        slice.end = now() + f.pass.budget;
        const r = f.gen.next();
        if (r.done) { fines.splice(fines.indexOf(f), 1); store(f.pass, f.i, r.value); }
        post(total);
      }
      if (!alive) break;
    }
    return rows();
  }
  let ran = 0;
  for (const { size, i, pass } of jobs) {
    if (hard()) break;
    const previous = pass.bySize.get(i);
    let shown = false;
    const found = candidates && input.rotations === 'free' ? (row) => {
      if (shown || !store(pass, i, row)) return;
      shown = true;
      post(ran);
      // The preview is provisional until the job's winning row passes the limits.
      if (previous) pass.bySize.set(i, previous);
      else pass.bySize.delete(i);
    } : undefined;
    store(pass, i, plan(pass.job, size, { ...ctx, budget: pass.budget, found }).next().value);
    post(++ran);
  }
  allTried?.(input.rotations !== 'free' && ran === total && !cutHit.on);     // every size searched whole: the dialog says "Done: all tried"
  return rows();
}
