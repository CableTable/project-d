// Auto plan's roll rows and Sparrow's Worker protocol. Job and placement coordinates are mm, y up.
import { printSizeFits, scrapPercent, utilisationPercent } from './autoplan.js';
import { CAP } from './autoplanmany.js';
import { MAX_COUNT } from './layout.js';
import { clear, polyArea, polyAt, polyBox } from './nest.js';
import { roundUpHalf } from './printsize.js';

/** The one-part search's print sheet may lie turned on the roll. */
export function gridRollForSparrow(plan, perSet = 1) {
  if (!plan || plan.side || plan.strips.length !== 1) return null;
  const s = plan.strips[0], count = Math.floor(s.cols * s.rows / perSet) * perSet;
  return { w: s.turned ? s.h : s.w, h: s.along, gap: s.offset ?? Math.max(s.gapX, s.gapY), grip: s.grip, counts: [count], sets: count / perSet };
}

export const freeRollLength = (roll, printL) => !!roll && (!(printL?.max > 0) || printL.max > roll.h);

/** TODO 427b: the roll with gap and grip lowered by the Tolerance, as nearGridInput does (a contour offset is the gap here, floor 0.5 mm); null when nothing drops. */
export function nearRoll(roll, tolerance, contour) {
  if (!(tolerance > 0)) return null;
  const lower = (v) => Math.max(0, Math.round((v - tolerance) * 1e6) / 1e6);
  const gap = contour ? Math.min(roll.gap, Math.max(0.5, lower(roll.gap))) : lower(roll.gap), grip = lower(roll.grip);
  return gap < roll.gap || grip < roll.grip ? { ...roll, gap, grip } : null;
}

/** The most parts one behind the other along the roll (a later one starts further along and shares some width): each pair is a gap. */
function partsAlong(job, row) {
  const shapes = new Map(job.parts.map(({ id, outer }) => [id, outer]));
  const boxes = row.placements.map((p) => polyBox(polyAt(shapes.get(p.partId), p.rot, p.x, p.y))).sort((a, b) => a[1] - b[1]);
  const chain = [];
  let most = 0;
  for (let i = 0; i < boxes.length; i++) {
    chain[i] = 1;
    for (let j = 0; j < i; j++) if (boxes[j][0] < boxes[i][2] && boxes[i][0] < boxes[j][2] && boxes[j][1] < boxes[i][1] && chain[j] >= chain[i]) chain[i] = chain[j] + 1;
    most = Math.max(most, chain[i]);
  }
  return most;
}

/**
 * TODO 427b: the second Sparrow run at the lowered settings `near` (nearRoll's), or null when the first run's row cannot reach the lower 0.5 cm step
 * with them: its length less the gaps along it x the drop and both grippers x the drop. timeMs: what is left of the cap (under MIN_NEAR_MS: no run).
 */
export function nearSparrowJob(job, row, near, timeMs) {
  if (!(timeMs >= MIN_NEAR_MS)) return null;
  const lowerMm = (roundUpHalf(row.h) - 0.5) * 10, saved = (partsAlong(job, row) - 1) * (row.gap - near.gap) + 2 * (row.grip - near.grip);
  if (row.h * 10 - saved > lowerMm + 0.01) return null;
  return { ...job, width_mm: near.w * 10 - 2 * near.grip, gap_mm: near.gap, time_ms: timeMs };
}

/** The near run's row: a shorter print size than the first run's on the lower step only, carrying the settings it needs. */
export function nearSparrowRow(job, row, near, result, input, contour) {
  const next = sparrowRow(job, { ...near, h: row.h }, result, input);
  if (!next || roundUpHalf(next.h) >= roundUpHalf(row.h)) return null;
  return { ...next, near: { gap: near.gap, grips: Array(4).fill(near.grip), ...(contour && near.gap < row.gap && { offset: near.gap }) } };
}

export const MIN_NEAR_MS = 5000;

export function sparrowJob(roll, parts, { rotations, noLimit }) {
  const width = roll.w * 10 - 2 * roll.grip;
  if (!(width > 0) || roll.counts.reduce((sum, count) => sum + count, 0) > MAX_COUNT) return null;
  return { width_mm: width, gap_mm: roll.gap, time_ms: noLimit ? 0 : CAP, parts: parts.map(({ id, outer, holes }, i) =>
    ({ id, outer, holes, count: roll.counts[i], angles: rotations === 'free' ? null : rotations })) };
}

/** Layout placements use the same CCW rotation and origin as Sparrow, with the grippers added back. */
export function sparrowPlacements(job, result, grip) {
  if (!Array.isArray(result?.placements)) return null;
  const left = new Map(job.parts.map(({ id, count }) => [id, count]));
  const out = [];
  for (const p of result.placements) {
    if (!p || !(left.get(p.id) > 0) || ![p.x_mm, p.y_mm, p.angle_deg].every(Number.isFinite)) return null;
    left.set(p.id, left.get(p.id) - 1);
    out.push({ partId: p.id, x: p.x_mm + grip, y: p.y_mm + grip, rot: p.angle_deg });
  }
  return [...left.values()].every((count) => count === 0) ? out : null;
}

/** A shorter print size on the same roll width, at the settings used for the job. */
export function sparrowRow(job, roll, result, input) {
  if (!Number.isFinite(result?.length_mm) || result.length_mm <= 0) return null;
  const { w, gap, grip, counts, sets } = roll;
  const h = Math.ceil((result.length_mm + 2 * grip) * 100 - 1e-6) / 1000;
  if (!(h >= 0.1 && h < roll.h) || !printSizeFits(w, h, input.printL, input.printW)) return null;
  const placements = sparrowPlacements(job, result, grip);
  if (!placements) return null;
  const shapes = new Map(job.parts.map(({ id, outer }) => [id, outer]));
  const outlines = placements.map((p) => polyAt(shapes.get(p.partId), p.rot, p.x, p.y));
  if (outlines.some((poly) => {
    const [x0, y0, x1, y1] = polyBox(poly), tol = 0.02;         // sparrowroll.js's TOL: its strip is a hair wider than the roll
    return x0 < grip - tol || y0 < grip - tol || x1 > w * 10 - grip + tol || y1 > h * 10 - grip + tol;
  })) return null;
  if (input.fixed?.some((fixed) => {
    const [x0, y0, x1, y1] = polyBox(fixed);
    return x0 < 0 || y0 < 0 || x1 > w * 10 || y1 > h * 10 || outlines.some((poly) => !clear(poly, fixed, gap));
  })) return null;
  const used = job.parts.reduce((sum, p) => sum + p.count * (polyArea(p.outer) - p.holes.reduce((area, hole) => area + polyArea(hole), 0)), 0);
  const across = Math.min(16, Math.floor((input.rollW + 1e-6) / w)), share = Math.min(1, across * w / input.rollW), area = w * h * 100;
  return { kind: 'roll', w, h, gap, grip, counts, sets, total: placements.length, placements, rate: placements.length * across * 100 / h,
    unusedPct: (1 - share) * 100, utilPct: utilisationPercent(area, used) * share, scrapPct: scrapPercent(area, used) };
}
