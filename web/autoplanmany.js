// autoplanmany.js — pure: the Auto plan search for two or more parts (no DOM) — autoplanmany.test.mjs; TODO 373b.
// Every jumbo division the one-part path can print (autoplan.js) is packed by nest.js. Outlines, gap and gripper in mm; sizes in cm.
import { printSizeFits } from './autoplan.js';
import { packSteps, freeTry, mulberry32, lru, thinOutline, polyAt, polyBox, polyArea, MAX_PIECES } from './nest.js';
import { roundUpHalf } from './printsize.js';

// ms of search on one print size, BUDGET for Best fit (grill-373 F5), STEP_BUDGET for an angle step; CAP: ms for a whole Run
export const BUDGET = 5000, STEP_BUDGET = 400, CAP = 120000;
const TOP = 10, MAX_TRIES = 300;
const THIN = 0.05, GREEDY_TURNS = Array.from({ length: 24 }, (_, i) => i * 15);
const division = (side, n) => Math.floor(side / n * 100 + 1e-6) / 100;   // cm, cut down to 0.01 as printsize.js fitDivision
const r6 = (v) => Math.round(v * 1e6) / 1e6;

const fitsLimits = ({ printL, printW }) => (w, h) => printSizeFits(w, h, printL, printW);

/**
 * The print sizes to try, biggest first: [{ kind: 'sheet' | 'roll', w, h (cm) }]. Sheet: each side / 1..16. Roll: the width / 1..16, and as h
 * the longest it may be (a size limit, or the roll width when none allows more); the search cuts it to what the parts use.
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
const item = (part, count) => ({ id: part.id, count, poly: part.packed || part.poly, outline: part.packed && part.poly });

/**
 * Sets, one try on one usable area: each part's count in a set, then the set again while it all fits (at most maxSets).
 * parts: largest first. turn: { rotations, angles (a degree per part) or null }. A try cut() ends keeps the whole sets it has.
 */
function packSets(parts, area, gap, maxSets, { rotations, angles, fixed, clearGap }, cut) {
  const counts = parts.map((p) => p.perSet ?? 1), setSize = counts.reduce((sum, n) => sum + n, 0);
  const setArea = parts.reduce((sum, p, i) => sum + counts[i] * polyArea(p.poly), 0);
  const most = Math.max(1, Math.min(Math.floor(area.w * area.h / setArea) + 1, Math.floor(MAX_PIECES / setSize), maxSets || Infinity));
  // the packer numbers the pieces part by part (largest first); order takes them a set at a time
  const order = Array(most * setSize);
  let before = 0;
  for (const count of counts) {
    for (let set = 0; set < most; set++) {
      for (let i = 0; i < count; i++) order[set * setSize + before + i] = before * most + set * count + i;
    }
    before += count;
  }
  const g = packSteps({ area, gap, clearGap, rotations, order, fixed, items: parts.map((p, i) => item(p, counts[i] * most)),
    ...(angles && { angles: angles.flatMap((deg, i) => Array(counts[i] * most).fill(deg)) }) });
  let placements = [], sets = 0;
  for (let r = g.next(); !r.done && !cut(); r = g.next()) {
    placements = r.value.placements;
    if (r.value.done % setSize) continue;
    if (placements.length < r.value.done) break;      // this set did not all fit
    sets++;
  }
  return { placements: placements.slice(0, sets * setSize), sets };
}

/**
 * Fill, one try: the count combinations with at least one of each part. Every count of each part but the smallest is packed together with as
 * many of the smallest as go with it. found(placements) for each combination that holds; most(): the best total so far.
 * shortcut: MAX_TRIES combinations and the size's ms budget, fewest big parts first (where the most parts are); raise them if a better mix is missed.
 */
function packCombos(parts, area, gap, { rotations, angles, fixed, clearGap }, cut, found, most) {
  const last = parts.length - 1, areas = parts.map((p) => polyArea(p.poly)), room = area.w * area.h;
  const queue = [{ k: Array(last).fill(1), from: 0 }];
  for (let q = 0; q < queue.length && q < MAX_TRIES && !cut(); q++) {
    const { k, from } = queue[q];
    const big = k.reduce((s, c) => s + c, 0), small = Math.min(MAX_PIECES - big, Math.floor((room - k.reduce((s, c, i) => s + c * areas[i], 0)) / areas[last]));
    if (small < 1 || big + small < most()) continue;      // more big parts only lower this bound
    const counts = [...k, small];
    const g = packSteps({ area, gap, clearGap, rotations, fixed, items: parts.map((p, i) => item(p, counts[i])),
      ...(angles && { angles: angles.flatMap((deg, i) => Array(counts[i]).fill(deg)) }) });
    let placements = [];
    for (let r = g.next(); !r.done; r = g.next()) {
      if (cut()) return;
      placements = r.value.placements;
      if (r.value.done <= big && placements.length < r.value.done) break;      // the big ones alone do not fit
    }
    if (placements.length <= big) continue;               // nor will they with more of any
    found(placements);
    for (let j = from; j < last; j++) queue.push({ k: k.map((c, i) => c + (i === j)), from: j });
  }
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
    if (cut() || step.placements.length < step.done) break;
    placements = step.placements;
    placed = step.done;
  }
  const sets = setsMode ? Math.floor(placed / batch) : 0;
  return { placements: placements.slice(0, setsMode ? sets * batch : placed >= batch ? placed : 0), sets };
}

// Fill: most parts, least wastage. Sets: most sets, least wastage. Below 0: a first.
const order = (mode) => (a, b) => (mode === 'sets' ? b.sets - a.sets : b.total - a.total) || a.waste - b.waste;

/** The best of one print size (a row), or null when one of each part does not go on it. end: when the whole Run is over (now()'s clock). */
function plan(input, size, { now, budget, end }) {
  const { gap, grip, rotations, mode, parts } = input, better = order(mode);
  const area = input.sheet?.area || { x: grip, y: grip, w: size.w * 10 - 2 * grip, h: size.h * 10 - 2 * grip };
  if (!(area.w > 0 && area.h > 0)) return null;
  const largest = [...parts].sort((a, b) => polyArea(b.poly) - polyArea(a.poly));    // the packer's own order (a stable sort)
  const free = rotations === 'free', degs = free ? Array.from({ length: 180 }, (_, i) => i) : rotations;
  const goes = (p) => degs.some((d) => { const [x0, y0, x1, y1] = polyBox(polyAt(p.poly, d)); return x1 - x0 <= area.w + 1e-6 && y1 - y0 <= area.h + 1e-6; });
  if (!parts.every(goes)) return null;

  const row = (placements, sets = 0) => {
    const counts = parts.map((p) => placements.filter((pl) => pl.partId === p.id).length);
    let h = size.h;
    if (size.kind === 'roll' && placements.length) {
      const top = Math.max(...placements.map((pl) => polyBox(placedPoly(parts, pl))[3]));
      h = Math.min(size.h, roundUpHalf((top + grip) / 10));
    }
    const used = parts.reduce((s, p, i) => s + counts[i] * polyArea(p.poly), 0);
    return { kind: size.kind, w: size.w, h, counts, total: placements.length, sets, waste: Math.max(0, 100 - used / (size.w * h * 100) * 100),
      placements: placements.map(({ partId, x, y, rot }) => ({ partId, x: r6(x), y: r6(y), rot })) };
  };
  let best = null;
  const fixed = input.sheet ? input.sheet.fixed : input.fixed;
  // Two thinned edges can each move by THIN. Leave room for clear()'s epsilon and the rounded placement.
  const clearGap = parts.some((p) => p.packed) ? Math.max(0, +gap || 0) + 2 * THIN + 0.000003 : undefined;
  const keep = (next) => { if (next.total && (!best || better(next, best) < 0)) best = next; };
  const attempt = (angles, cut) => {
    const turn = { rotations: free ? 'all' : rotations, angles, fixed, clearGap };
    if (mode !== 'sets') { packCombos(largest, area, gap, turn, cut, (placements) => keep(row(placements)), () => best?.total || 0); return; }
    const r = packSets(largest, area, gap, input.maxSets, turn, cut);
    keep(row(r.placements, r.sets));
  };
  // `budget` ms a size. The set turns (Best fit: 90°, half of it) go first and are never cut before they have a row, except by the Run's cap
  const start = now(), first = start + (free ? budget / 2 : budget), until = Math.min(end, start + budget);
  attempt(null, () => now() >= end || (!!best && now() >= first));     // Sets keeps its whole sets when cut
  if (free) {
    // Greedy orders take at most the random tries' half. Random angles use the remaining time.
    const greedyUntil = Math.min(until, now() + budget / 2), greedyCut = () => now() >= greedyUntil;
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
      const r = packGreedy(largest, indices, maxSets, { area, gap, fixed, clearGap, variants }, greedyCut);
      keep(row(r.placements, r.sets));
    }
    const cut = () => now() >= until;
    for (let seed = 1; !cut(); seed++) attempt(freeTry(seed, parts.length).angles, cut);
  }
  return best;
}

/**
 * The top 10 print sizes for two or more parts, best first.
 * input: parts [{ id, poly (mm, lower-left 0,0), perSet (optional, default 1) }]; jumboL + jumboW and / or rollW (cm); printL, printW
 * (autoplan.js printSizeFits); gap, grip (mm); mode 'fill' | 'sets', maxSets (0 = as many as fit); rotations 'free' (any whole degree) or
 * the degrees a part may be turned to; minParts, maxParts (all parts on one print sheet, 0 = none). Size and parts limits only drop rows,
 * they are never aimed for. fixed: [poly in sheet mm] kept clear of on every print size (the title block, which stays where it is).
 * No jumbo: sheet { w, h (cm), area (mm, where parts may go), fixed: [poly in sheet mm] (kept clear of) } is the only size, kind 'this';
 * grip and the size limits are not used.
 * A row: { kind, w, h (cm), counts (as parts), total, sets, waste (% of the print sheet), placements: [{ partId, x, y (mm), rot }] }.
 * progress(done, total, rows) after each print size; stop() true ends the search with what was found, as does a Run at `cap` ms.
 */
export function autoPlanMany(input, { stop, progress, now = Date.now, budget = input.rotations === 'free' ? BUDGET : STEP_BUDGET, cap = CAP } = {}) {
  const { sheet } = input, better = order(input.mode);
  if (input.mode === 'sets' && input.parts.reduce((sum, p) => sum + (p.perSet ?? 1), 0) > MAX_PIECES) {
    progress?.(0, 0, []);
    return [];
  }
  if (input.rotations === 'free') input = { ...input, parts: input.parts.map((p) => {
    const poly = thinOutline(p.poly, THIN);
    return poly === p.poly ? p : { ...p, packed: poly };
  }) };
  const sizes = sheet ? [{ kind: 'this', w: sheet.w, h: sheet.h }] : divisions(input), fits = sheet ? () => true : fitsLimits(input);
  const end = now() + cap;
  let rows = [];
  if (!sizes.length) progress?.(0, 0, rows);          // nothing inside the limits: still say so
  for (const [i, size] of sizes.entries()) {
    if (stop?.() || now() >= end) break;
    const r = plan(input, size, { now, budget, end });
    if (r && r.total >= (input.minParts || 0) && (!(input.maxParts > 0) || r.total <= input.maxParts) && fits(r.w, r.h)
      && !rows.some((q) => q.kind === r.kind && q.w === r.w && q.h === r.h)) rows = [...rows, r].sort(better).slice(0, TOP);
    progress?.(i + 1, sizes.length, rows);
  }
  return rows;
}
