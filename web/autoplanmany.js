// autoplanmany.js — pure: the Auto plan search for two or more parts (no DOM) — autoplanmany.test.mjs; TODO 373b.
// Every jumbo division the one-part path can print (autoplan.js) is packed by nest.js. Outlines, gap and gripper in mm; sizes in cm.
import { printSizeFits } from './autoplan.js';
import { packSteps, pack, freeTry, polyAt, polyBox, polyArea, MAX_PIECES } from './nest.js';
import { roundUpHalf } from './printsize.js';

const TOP = 10, TOL = 0.001, BUDGET = 5000;   // BUDGET: ms of any-angle tries on one print size (grill-373 F5)
const division = (side, n) => Math.floor(side / n * 100 + 1e-6) / 100;   // cm, cut down to 0.01 as printsize.js fitDivision

function fitsLimits({ machineL, machineW, printL, printW }) {
  const inside = (w, h) => w <= machineL + TOL && h <= machineW + TOL;
  return (w, h) => (!(machineL > 0) || inside(w, h) || inside(h, w)) && printSizeFits(w, h, printL, printW);
}

/**
 * The print sizes to try, biggest first: [{ kind: 'sheet' | 'roll', w, h (cm) }]. Sheet: each side / 1..16. Roll: the width / 1..16, and as h
 * the longest it may be (a size limit, or the roll width when none allows more); the search cuts it to what the parts use.
 */
export function divisions(input) {
  const { jumboL, jumboW, rollW, machineL, machineW, printL, printW } = input, fits = fitsLimits(input);
  const out = new Map();
  const add = (kind, w, h) => {
    const key = `${kind} ${[w, h].sort((a, b) => a - b).join(' ')}`;
    if (w > 0 && h > 0 && fits(w, h) && !out.has(key)) out.set(key, { kind, w, h });
  };
  for (let a = 1; a <= 16; a++) {
    if (jumboL > 0 && jumboW > 0) for (let b = 1; b <= 16; b++) add('sheet', division(jumboL, a), division(jumboW, b));
    if (rollW > 0) {
      const w = division(rollW, a);
      add('roll', w, Math.max(0, ...[rollW, machineL, machineW, printL?.max, printW?.max].filter((c) => c > 0 && fits(w, c))));
    }
  }
  return [...out.values()].sort((a, b) => b.w * b.h - a.w * a.h);
}

const placedPoly = (parts, pl) => polyAt(parts.find((p) => p.id === pl.partId).poly, pl.rot, pl.x, pl.y);

/**
 * One try on one usable area: one of each part, then the set again while it all fits (whole sets, at most maxSets); Fill then adds the one
 * part that fits most in what is left. parts: largest first. angles: a degree per part, or null (90° steps). null when cut() ran out.
 */
function fill(parts, area, gap, { mode, maxSets }, angles, cut) {
  const P = parts.length, areas = parts.map((p) => polyArea(p.poly)), room = area.w * area.h;
  const most = Math.max(1, Math.min(Math.floor(room / areas.reduce((a, b) => a + b, 0)) + 1, Math.floor(MAX_PIECES / P), (mode === 'sets' && maxSets) || Infinity));
  // the packer numbers the pieces part by part (largest first); order takes them a set at a time
  const order = Array.from({ length: most * P }, (_, k) => (k % P) * most + Math.floor(k / P));
  const g = packSteps({ area, gap, rotations: 'all', order, items: parts.map((p) => ({ id: p.id, count: most, poly: p.poly })),
    ...(angles && { angles: angles.flatMap((deg) => Array(most).fill(deg)) }) });
  let placements = [], sets = 0;
  for (let r = g.next(); !r.done; r = g.next()) {
    if (cut()) return null;
    placements = r.value.placements;
    if (r.value.done % P) continue;
    if (placements.length < r.value.done) break;      // this set did not all fit
    sets++;
  }
  if (mode === 'sets') return { placements: placements.slice(0, sets * P), sets };
  const used = placements.reduce((s, pl) => s + areas[parts.findIndex((p) => p.id === pl.partId)], 0);
  const fixed = placements.map((pl) => placedPoly(parts, pl));
  let extra = [];
  for (const [i, p] of parts.entries()) {
    if (cut()) return null;
    const count = Math.min(MAX_PIECES, Math.floor((room - used) / areas[i]));
    if (count < 1) continue;
    const more = pack({ area, gap, rotations: 'all', fixed, items: [{ id: p.id, count, poly: p.poly }] }).placements;
    if (more.length > extra.length) extra = more;
  }
  return { placements: [...placements, ...extra], sets };
}

// Fill: at least one of each, most parts, least wastage. Sets: most sets, least wastage. Below 0: a first.
const order = (mode) => (a, b) => (mode === 'sets' ? b.sets - a.sets : b.all - a.all || b.total - a.total) || a.waste - b.waste;

/** The best of one print size (a row), or null when none of the parts (Sets: no whole set) goes on it. */
function plan(input, size, { now, budget }) {
  const { gap, grip, rotations, mode, parts } = input, better = order(mode);
  const area = { x: grip, y: grip, w: size.w * 10 - 2 * grip, h: size.h * 10 - 2 * grip };
  if (!(area.w > 0 && area.h > 0)) return null;
  const largest = [...parts].sort((a, b) => polyArea(b.poly) - polyArea(a.poly));    // the packer's own order (a stable sort)
  const degs = rotations === 'free' ? Array.from({ length: 180 }, (_, i) => i) : [0, 90];
  const goes = (p) => degs.some((d) => { const [x0, y0, x1, y1] = polyBox(polyAt(p.poly, d)); return x1 - x0 <= area.w + 1e-6 && y1 - y0 <= area.h + 1e-6; });
  const can = parts.filter(goes).length;
  if (!can || (mode === 'sets' && can < parts.length)) return null;

  const row = ({ placements, sets }) => {
    const counts = parts.map((p) => placements.filter((pl) => pl.partId === p.id).length);
    let h = size.h;
    if (size.kind === 'roll' && placements.length) {
      const top = Math.max(...placements.map((pl) => polyBox(placedPoly(parts, pl))[3]));
      h = Math.min(size.h, roundUpHalf((top + grip) / 10));
    }
    const used = parts.reduce((s, p, i) => s + counts[i] * polyArea(p.poly), 0);
    return { kind: size.kind, w: size.w, h, counts, total: placements.length, sets, all: counts.every((c) => c > 0), waste: Math.max(0, 100 - used / (size.w * h * 100) * 100) };
  };
  let best = row(fill(largest, area, gap, input, null, () => false));    // the 90° try, never cut short
  if (rotations === 'free') {
    const until = now() + budget, cut = () => now() >= until;
    for (let seed = 1; !cut(); seed++) {
      const r = fill(largest, area, gap, input, freeTry(seed, parts.length).angles, cut);
      if (!r) break;
      const next = row(r);
      if (better(next, best) < 0) best = next;
    }
  }
  return best.total ? best : null;
}

/**
 * The top 10 print sizes for two or more parts, best first.
 * input: parts [{ id, poly (mm, lower-left 0,0) }]; jumboL + jumboW and / or rollW (cm); machineL + machineW (cm, 0 = none); printL, printW
 * (autoplan.js printSizeFits); gap, grip (mm); mode 'fill' | 'sets', maxSets (0 = as many as fit); rotations 'all' | 'free';
 * minParts, maxParts (all parts on one print sheet, 0 = none). Size and parts limits only drop rows, they are never aimed for.
 * A row: { kind, w, h (cm), counts (as parts), total, sets, all, waste (% of the print sheet) }.
 * progress(done, total, rows) after each print size; stop() true ends the search with what was found.
 */
export function autoPlanMany(input, { stop, progress, now = Date.now, budget = BUDGET } = {}) {
  const sizes = divisions(input), fits = fitsLimits(input), better = order(input.mode);
  let rows = [];
  if (!sizes.length) progress?.(0, 0, rows);          // nothing inside the limits: still say so
  for (const [i, size] of sizes.entries()) {
    if (stop?.()) break;
    const r = plan(input, size, { now, budget });
    if (r && r.total >= (input.minParts || 0) && (!(input.maxParts > 0) || r.total <= input.maxParts) && fits(r.w, r.h)
      && !rows.some((q) => q.kind === r.kind && q.w === r.w && q.h === r.h)) rows = [...rows, r].sort(better).slice(0, TOP);
    progress?.(i + 1, sizes.length, rows);
  }
  return rows;
}
