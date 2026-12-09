// Auto plan's roll rows and Sparrow's Worker protocol. Job and placement coordinates are mm, y up.
import { printSizeFits, scrapPercent, utilisationPercent } from './autoplan.js';
import { CAP } from './autoplanmany.js';
import { MAX_COUNT } from './layout.js';
import { clear, polyArea, polyAt, polyBox } from './nest.js';

/** The one-part search's print sheet may lie turned on the roll. */
export function gridRollForSparrow(plan, perSet = 1) {
  if (!plan || plan.side || plan.strips.length !== 1) return null;
  const s = plan.strips[0], count = Math.floor(s.cols * s.rows / perSet) * perSet;
  return { w: s.turned ? s.h : s.w, h: s.along, gap: s.offset ?? Math.max(s.gapX, s.gapY), grip: s.grip, counts: [count], sets: count / perSet };
}

export const freeRollLength = (roll, printL) => !!roll && (!(printL?.max > 0) || printL.max > roll.h);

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
