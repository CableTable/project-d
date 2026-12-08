// sparrowroll.js — pure (no DOM): D's roll job <-> Sparrow's strip packing JSON (TODO 424a) — sparrowroll.test.mjs.
//
// A job:    { width_mm (usable, across), gap_mm, time_ms (0: until stopped), parts: [{ id, outer: [[x, y], …], holes, count, angles: [deg, …] | null (free) }] }
// A result: { length_mm, placements: [{ id, x_mm, y_mm, angle_deg }] } — x across (0..width_mm), y along; a part is turned angle_deg
// anticlockwise about (0,0), then moved by (x_mm, y_mm).
//
// Sparrow shortens x and keeps y fixed, so its strip is D's turned by 90°: D = turn90(Sparrow) + (width_mm + t + SLACK / 2, −t).
// The gap is jagua-rs's own min_item_separation t: it grows every part and shrinks the strip by t/2, so a part stays t from each edge
// of the strip (the strip is 2t wider than the roll). Holes are not sent (jagua-rs refuses them in parts).
import { polyAt, polyBox, clear } from './nest.js';

const TOL = 0.02; // mm a part may read outside the roll (f32 coordinates)
const sepOf = (gap) => Math.max(gap, 0.1); // parts never touch
const used = (job) => job.parts.filter((p) => p.count > 0);
// The strip's spare height, half to each side: a part exactly as wide as the roll must not touch both edges of the strip (jagua-rs refuses it).
// shortcut: parts that fill the width exactly, gaps included, go side by side only for gaps of 0.1 to about 13 mm; scale this with the gap if it matters
const SLACK = 0.01;
const norm = (a) => ((a % 360) + 360) % 360;

/** The job as jagua-rs's strip packing instance. Item ids are places in the list of parts with a count. */
export function toSparrow(job) {
  const t = sepOf(job.gap_mm);
  return {
    name: 'roll',
    strip_height: job.width_mm + 2 * t + SLACK,
    min_item_separation: t,
    items: used(job).map((p, id) => ({
      id,
      demand: p.count,
      orientation: { rotation: p.angles ? { mode: 'discrete', angles: p.angles.map((a) => norm(a - 90)) } : { mode: 'continuous' } },
      shape: { type: 'simple_polygon', data: p.outer },
    })),
  };
}

/**
 * Runs `solve` (the wasm's solve_cb) on the job. `onShorter` gets each result shorter than every one before; returns the shortest.
 * (Sparrow's strip only shrinks, but the parts' own length inside it can go back up between two reports.)
 */
export function nestRoll(solve, job, onShorter) {
  let best = null;
  const take = (solution) => {
    const result = fromSparrow(solution, job);
    if (!best || result.length_mm < best.length_mm) onShorter(best = result);
  };
  // a throw inside the callback is dropped by the wasm side; the final solution is read outside it, so a bad layout still shows
  const out = JSON.parse(solve(JSON.stringify(toSparrow(job)), job.time_ms, 42, (json) => take(JSON.parse(json))));
  if (out.error) throw new Error(out.error);
  try { take(out); } catch (e) { if (!best) throw e; } // a bad final layout keeps the last good one
  return best;
}

/** Sparrow's solution as D's result. Throws on a layout that leaves the roll or has two parts closer than the gap. */
export function fromSparrow(solution, job) {
  const t = sepOf(job.gap_mm), parts = used(job), placed = [];
  let length_mm = 0;
  const placements = solution.layout.placed_items.map(({ item_id, transformation: { rotation, translation: [tx, ty] } }) => {
    const p = parts[item_id], turned = rotation + 90;
    // Sparrow keeps angles as f32 radians: a listed angle comes back a hair off
    const angle_deg = p.angles?.find((a) => Math.abs(norm(turned - a + 180) - 180) < 0.01) ?? norm(turned);
    const at = { id: p.id, x_mm: job.width_mm + t + SLACK / 2 - ty, y_mm: tx - t, angle_deg };
    const poly = polyAt(p.outer, angle_deg, at.x_mm, at.y_mm), [x0, y0, x1, y1] = polyBox(poly);
    if (x0 < -TOL || y0 < -TOL || x1 > job.width_mm + TOL) throw new Error('Sparrow put a part off the roll');
    if (!placed.every((q) => clear(poly, q, job.gap_mm))) throw new Error('Sparrow put two parts closer than the gap');
    placed.push(poly);
    length_mm = Math.max(length_mm, y1);
    return at;
  });
  return { length_mm, placements };
}
