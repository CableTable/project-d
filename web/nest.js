// nest.js — pure: Auto-nest (no DOM, no imports) — nest.test.mjs. Parts are packed by their real outline, not their box, turned in 90° steps,
// filled from the bottom-left corner, largest first, on the usable area of the sheet (the sheet less its grippers).
//
// How: a coarse grid of the sheet (cells of `cell` mm, 1 mm unless the sheet is huge) says where parts already are. Each part and turn
// has a mask: the cells within `gap` of its outline (and its inside). A place is tried at every cell, lowest row first and then leftmost
// (bottom-left); the mask must meet no taken cell. The grid only PROPOSES a place: every place is then checked on the real outline
// (the gap to every part placed before, and the part inside the area), so a place the grid got wrong is skipped, never used.
// Positions are on the grid (whole mm), the area's own corner is the origin. A part with a hole is packed as its outer outline (the hole
// is not used by other parts). The packer is deterministic: the same job always gives the same result.
//
// A try (optional, freeTry(seed, total)): job.angles (a degree per piece, that piece is tried at it alone) and job.order (the pieces' order), both by the piece's
// place in the largest-first list; without them the run is as before. Also optional (TODO 403): job.drops (mm) and job.beam (B), see beamSteps; compact() after a pack. job.fine (TODO 410d): job.angles keep a quarter degree, else they round to a whole one.
// A job:   { area: { x, y, w, h } (mm, y up: where parts may go), gap (mm), rotations: 'none' | 'flip' | 'all' | 'free' (free: as 'all'; nestrun.js adds the random tries), or a list of degrees,
//            items: [{ id, count, poly: [[x, y], …] }]  poly: the part's outline in mm, its own lower-left corner is 0,0, y up,
//            fixed: [poly in sheet mm, …]  (parts already on the sheet: kept clear of, never moved), cell (mm, optional) }
// A placement: { partId, i (the piece's number within its part), rot (0 | 90 | 180 | 270, or any degree from a try; anticlockwise about the part's 0,0), x, y }
//            — apply.js's placed part: (x, y) is where the part's own 0,0 lands on the sheet, so rotated outlines are shifted to stay in the area.

export const ROTATIONS = { none: [0], flip: [0, 180], all: [0, 90, 180, 270], free: [0, 90, 180, 270] };   // free: one pack() is the "Every 90°" try; the random tries come from freeRun()
export const MAX_PIECES = 1000;
export const CACHE_MAX = 2048;

/** A seeded random number generator (mulberry32): the same seed always gives the same numbers in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/**
 * The try for a seed, for a job of `total` pieces: { angles, order } to hand to pack() (job.angles: a whole degree 0-359 per piece; job.order: the
 * pieces' order, largest first with random swaps; both by the piece's place in the largest-first list). Seed 0 is the "Every 90°" run: { angles: null, order: null }.
 */
export function freeTry(seed, total) {
  if (!seed) return { angles: null, order: null };
  const rnd = mulberry32(seed), order = Array.from({ length: total }, (_, k) => k), angles = order.map(() => Math.floor(rnd() * 360));
  for (let s = Math.ceil(total / 4); s > 0 && total > 1; s--) { const a = Math.floor(rnd() * total), b = Math.floor(rnd() * total); [order[a], order[b]] = [order[b], order[a]]; }
  return { angles, order };
}
/** Is try `a` better than try `b` (each a pack() result plus its `seed`)? Higher usedPct; a tie goes to the lower seed, whichever arrived first. */
export const betterTry = (a, b) => !b || a.usedPct > b.usedPct + 1e-9 || (Math.abs(a.usedPct - b.usedPct) <= 1e-9 && a.seed < b.seed);
/**
 * Free angles, one worker's share: worker k of K packs seeds k, k+K, k+2K, … (seed 0 = the "Every 90°" run, never cut by `until`; a random
 * try still going at `until` (ms, Date.now's clock) is dropped). A generator: yields { type: 'step', seed, done, total, placements } as it packs
 * and { type: 'best', result, tried } when a try beats this worker's best; returns { tried, best }.
 */
export function* freeRun(job, k, K, until, now = Date.now) {
  const total = job.items.reduce((s, it) => s + Math.min(MAX_PIECES, Math.max(0, Math.floor(it.count) || 0)), 0);
  let best = null, tried = 0;
  for (let seed = k; ; seed += K) {
    if (seed && now() >= until) break;
    const g = packSteps({ ...job, ...freeTry(seed, total) });
    let r, cut = false;
    for (;;) {
      r = g.next();
      if (r.done) break;
      if (seed && now() >= until) { cut = true; break; }
      yield { type: 'step', seed, ...r.value };
    }
    if (cut) break;
    tried++;
    const res = { ...r.value, seed };
    if (betterTry(res, best)) { best = res; yield { type: 'best', result: res, tried }; }
  }
  return { tried, best };
}
/** A least-recently-used map holding at most `cap` entries (the oldest goes first). */
export function lru(cap = CACHE_MAX) {
  const m = new Map();
  return {
    get(k) { if (!m.has(k)) return undefined; const v = m.get(k); m.delete(k); m.set(k, v); return v; },
    set(k, v) { m.delete(k); m.set(k, v); if (m.size > cap) m.delete(m.keys().next().value); },
    get size() { return m.size; },
  };
}
/**
 * TODO 410c: the beam's partial sheets after the first k pieces, kept for the next try that starts with the same pieces (see beamSteps). Least recently
 * used first out, once `limit` bytes (an estimate: the grids, the logs and the outlines the states hold) are over. A state is never changed after it is stored.
 */
export function beamCache(limit = 32 << 20) {
  const m = new Map(), scopes = new Map();
  let bytes = 0, hits = 0;
  return {
    limit,
    get bytes() { return bytes; },
    get hits() { return hits; },
    /** A short id of one size / clearance / cell / beam / part set: keys of two scopes never meet. */
    scope(s) { if (!scopes.has(s)) { scopes.set(s, scopes.size); bytes += 2 * s.length; } return scopes.get(s); },
    get(k) { const e = m.get(k); if (!e) return undefined; m.delete(k); m.set(k, e); hits++; return e.states; },
    set(k, states) {
      const size = 2 * k.length + 64 + states.reduce((s, st) => s + st.bytes, 0);
      if (size > limit || m.has(k)) return;
      for (m.set(k, { states, size }), bytes += size; bytes > limit && m.size;) { const [old, e] = m.entries().next().value; m.delete(old); bytes -= e.size; }
    },
  };
}

// ---------------------------------------------------------------- outlines
const EPS = 1e-6;

/** A polygon's area (positive), mm². */
export function polyArea(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(s) / 2;
}
/** Sort order for two areas, largest first; areas within rounding noise (a part and its mirror image differ by ~1e-12 mm²) tie, so the given order stands (TODO 406). */
export const largerFirst = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(a, b) ? 0 : b - a;
/** [x0, y0, x1, y1] of a polygon. */
export function polyBox(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
/** The point turned by `deg`: a multiple of 90° is exact (no rounding noise), any other angle uses cos / sin. */
function turn(x, y, deg) {
  const d = ((deg % 360) + 360) % 360;
  switch (d) {
    case 0: return [x, y]; case 90: return [-y, x]; case 180: return [-x, -y]; case 270: return [y, -x];
    default: { const th = d * Math.PI / 180, c = Math.cos(th), s = Math.sin(th); return [x * c - y * s, x * s + y * c]; }
  }
}
/** The outline turned by `deg` (any angle) about its 0,0 and then moved by (dx, dy). */
export const polyAt = (poly, deg, dx = 0, dy = 0) => poly.map(([x, y]) => { const [u, v] = turn(x, y, deg); return [u + dx, v + dy]; });

function inside(p, x, y) {
  let o = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) o = !o;
  }
  return o;
}
function segDist(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  let t = l ? ((px - a[0]) * dx + (py - a[1]) * dy) / l : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}
/** Douglas–Peucker on a closed outline. Kept vertices stay in the part's original coordinates. */
export function thinOutline(poly, tolerance) {
  if (poly.length <= 3) return poly;
  const points = [...poly, poly[0]], middle = poly.length >> 1;
  const keep = new Uint8Array(poly.length), spans = [[0, middle], [middle, poly.length]];
  keep[0] = keep[middle] = 1;
  while (spans.length) {
    const [lo, hi] = spans.pop();
    let far = tolerance, split = 0;
    for (let i = lo + 1; i < hi; i++) {
      const d = segDist(points[i][0], points[i][1], points[lo], points[hi]);
      if (d > far) { far = d; split = i; }
    }
    if (split) {
      keep[split] = 1;
      spans.push([lo, split], [split, hi]);
    }
  }
  const thinned = poly.filter((_, i) => keep[i]);
  return thinned.length >= 3 && thinned.length < poly.length && polyArea(thinned) > 0 ? thinned : poly;
}
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** Do two segments cross properly (their insides meet at one point)? Touching and lying along each other is not crossing. */
function crosses(a, b, c, d) {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  return ((o1 > EPS && o2 < -EPS) || (o1 < -EPS && o2 > EPS)) && ((o3 > EPS && o4 < -EPS) || (o3 < -EPS && o4 > EPS));
}
const boxGap = (a, b) => Math.max(0, a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3]);

function edgeBox(a, b) {
  // segDist's rounded projection at t = 1 can extend past b.
  const x = a[0] + (b[0] - a[0]), y = a[1] + (b[1] - a[1]);
  return [Math.min(a[0], b[0], x), Math.min(a[1], b[1], y), Math.max(a[0], b[0], x), Math.max(a[1], b[1], y)];
}

// With a clearance cutoff, only a distance strictly below it matters.
function scanEdges(A, B, cutoff = 0) {
  let best = cutoff || Infinity;
  const boxes = B.map((b, j) => edgeBox(b, B[(j + 1) % B.length]));
  for (let i = 0; i < A.length; i++) {
    const a0 = A[i], a1 = A[(i + 1) % A.length], box = edgeBox(a0, a1);
    for (let j = 0; j < B.length; j++) {
      const b0 = B[j], b1 = B[(j + 1) % B.length];
      // clear() checks crossings and containment together in overlaps().
      if (!cutoff && crosses(a0, a1, b0, b1)) return 0;
      if (boxGap(box, boxes[j]) >= best) continue;
      const d = Math.min(segDist(a0[0], a0[1], b0, b1), segDist(a1[0], a1[1], b0, b1), segDist(b0[0], b0[1], a0, a1), segDist(b1[0], b1[1], a0, a1));
      if (d === 0 || d < cutoff) return d;
      if (d < best) best = d;
    }
  }
  return best;
}

/** The least distance between two outlines' edges (0 when they cross); outlines that lie one inside the other are NOT told apart here. */
export function edgeDistance(A, B) {
  return scanEdges(A, B);
}

/** Do the two outlines share any area (cross, or one lies inside the other)? Touching along an edge is not overlap. */
export function overlaps(A, B) {
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) if (crosses(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length])) return true;
  // no crossing: one may lie inside the other. A vertex or an edge's middle strictly inside (not on the edge) says so; touching cannot fool it.
  const onEdge = (P, x, y) => { for (let k = 0; k < P.length; k++) if (segDist(x, y, P[k], P[(k + 1) % P.length]) < 1e-7) return true; return false; };
  const strictly = (P, Q) => {
    for (let k = 0; k < P.length; k++) {
      const a = P[k], b = P[(k + 1) % P.length];
      for (const [x, y] of [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]) if (inside(Q, x, y) && !onEdge(Q, x, y)) return true;
    }
    return false;
  };
  return strictly(A, B) || strictly(B, A);
}
/** Are two outlines clear of each other: at least `gap` apart (gap 0: no shared area, touching is fine)? */
export function clear(A, B, gap) {
  const g = boxGap(polyBox(A), polyBox(B)), cutoff = gap - EPS;
  if (g > 0 && g >= cutoff) return true;
  if (cutoff > 0 && scanEdges(A, B, cutoff) < cutoff) return false;
  return !overlaps(A, B);
}

// ---------------------------------------------------------------- the grid
/** Rows of bits: which cells of the area are taken. */
class Grid {
  constructor(gw, gh) { this.gw = gw; this.gh = gh; this.W = Math.ceil(gw / 32) || 1; this.bits = new Uint32Array(this.W * gh); }
  /** Is any cell c0..c1 of row r taken? (cells outside the grid are free) */
  any(r, c0, c1) {
    if (r < 0 || r >= this.gh) return false;
    if (c0 < 0) c0 = 0;
    if (c1 >= this.gw) c1 = this.gw - 1;
    if (c0 > c1) return false;
    const w0 = c0 >>> 5, w1 = c1 >>> 5, base = r * this.W, b = this.bits;
    for (let w = w0; w <= w1; w++) {
      let m = 0xffffffff;
      if (w === w0) m &= 0xffffffff << (c0 & 31);
      if (w === w1) m &= 0xffffffff >>> (31 - (c1 & 31));
      if (b[base + w] & m) return true;
    }
    return false;
  }
  set(r, c0, c1) {
    if (r < 0 || r >= this.gh) return;
    if (c0 < 0) c0 = 0;
    if (c1 >= this.gw) c1 = this.gw - 1;
    if (c0 > c1) return;
    const w0 = c0 >>> 5, w1 = c1 >>> 5, base = r * this.W;
    for (let w = w0; w <= w1; w++) {
      let m = 0xffffffff;
      if (w === w0) m &= 0xffffffff << (c0 & 31);
      if (w === w1) m &= 0xffffffff >>> (31 - (c1 & 31));
      this.bits[base + w] |= m;
    }
  }
}

/** The cell runs of each grid row whose centre lies inside `poly` (sheet mm), as [row, c0, c1, …]: the outline's own cells, nothing added. */
function insideRuns(poly, ax, ay, C, gh) {
  const [, y0, , y1] = polyBox(poly), out = [];
  const j0 = Math.max(0, Math.ceil((y0 - ay) / C - 0.5)), j1 = Math.min(gh - 1, Math.floor((y1 - ay) / C - 0.5));
  for (let j = j0; j <= j1; j++) {
    const y = ay + (j + 0.5) * C, xs = [];
    for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
      const [xi, yi] = poly[i], [xk, yk] = poly[k];
      if ((yi > y) !== (yk > y)) xs.push(((xk - xi) * (y - yi)) / (yk - yi) + xi);
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.ceil((xs[k] - ax) / C - 0.5), c1 = Math.floor((xs[k + 1] - ax) / C - 0.5);
      if (c0 <= c1) out.push(j, c0, c1);
    }
  }
  if (!out.length) for (const [x, y] of poly) out.push(Math.floor((y - ay) / C), Math.floor((x - ax) / C), Math.floor((x - ax) / C));   // narrower than a cell: its vertices' cells
  return out;
}

/** The x interval where a row meets the segment widened by radius R. */
function capsule(a, b, y, R) {
  let lo = Infinity, hi = -Infinity;
  for (const [x, py] of [a, b]) {
    const reach2 = R * R - (y - py) ** 2;
    if (reach2 < 0) continue;
    const reach = Math.sqrt(reach2);
    lo = Math.min(lo, x - reach);
    hi = Math.max(hi, x + reach);
  }

  const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
  if (len2 > 0) {
    let left = -Infinity, right = Infinity;
    const clip = (slope, offset, min, max) => {
      if (slope === 0) {
        if (offset < min || offset > max) { left = Infinity; right = -Infinity; }
        return;
      }
      const x0 = (min - offset) / slope, x1 = (max - offset) / slope;
      left = Math.max(left, Math.min(x0, x1));
      right = Math.min(right, Math.max(x0, x1));
    };
    // Keep the projection on the segment and the perpendicular distance within R.
    const rise = y - a[1], reach = R * Math.sqrt(len2);
    clip(dx / len2, rise * dy / len2, 0, 1);
    clip(dy, -rise * dx, -reach, reach);
    if (left <= right) {
      lo = Math.min(lo, a[0] + left);
      hi = Math.max(hi, a[0] + right);
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** First cell whose centre is at or to the right of a crossing, using the same rounding as the old mask. */
function crossingCol(x, C) {
  const col = Math.ceil(x / C - 0.5);
  if ((col + 0.5) * C < x) return col + 1;
  if ((col - 0.5) * C >= x) return col - 1;
  return col;
}

/** The mask of an outline (its lower-left corner at 0,0 after turning): the cells whose centre is inside it or within `gap` (+ a little) of it. */
export function buildMask(poly, gap, C) {
  const R = gap > 0 ? gap + 0.45 * C : 0, pad = Math.ceil(R / C), [, , bx1, by1] = polyBox(poly);
  const lastCol = Math.ceil(bx1 / C) + pad, lastRow = Math.ceil(by1 / C) + pad, runs = [];
  const edges = poly.map((a, i) => [a, poly[(i + 1) % poly.length]]);
  const roundoff = 8 * Number.EPSILON * (Math.max(bx1, by1) + R);
  for (let row = -pad; row <= lastRow; row++) {
    const y = (row + 0.5) * C, xs = [], spans = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y)) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
    }
    xs.sort((a, b) => a - b);
    // The old inside test includes a centre on the left crossing and excludes one on the right.
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const first = crossingCol(xs[i], C), last = crossingCol(xs[i + 1], C) - 1;
      if (first <= last) spans.push([first, last]);
    }
    if (R > 0) {
      for (const [a, b] of edges) {
        if (Math.min(a[1], b[1]) - R > y || Math.max(a[1], b[1]) + R < y) continue;
        // Widen the candidate interval slightly so rounding at a tangency cannot drop a cell.
        const span = capsule(a, b, y, R + roundoff);
        if (!span) continue;
        let first = Math.ceil((span[0] - roundoff) / C - 0.5), last = Math.floor((span[1] + roundoff) / C - 0.5);
        // Check the end cells with the same distance and radius as the old mask.
        while (first <= last && segDist((first + 0.5) * C, y, a, b) > R) first++;
        while (first <= last && segDist((last + 0.5) * C, y, a, b) > R) last--;
        if (first <= last) spans.push([first, last]);
      }
    }

    spans.sort((a, b) => a[0] - b[0]);
    let start = 0, end = -Infinity;
    for (const [first, hi] of spans) {
      const last = Math.min(lastCol, hi);
      if (first > last) continue;
      if (first > end + 1) {
        if (start <= end) runs.push(row, start, end);
        start = first;
      }
      end = Math.max(end, last);
    }
    if (start <= end) runs.push(row, start, end);
  }
  if (!runs.length) for (const [x, y] of poly) runs.push(Math.floor(y / C), Math.floor(x / C), Math.floor(x / C));   // narrower than a cell: its vertices' cells
  return Int32Array.from(runs);
}

/** The cell size for an area: 1 mm, coarser only when the grid would pass ~400 000 cells. */
export function cellFor(area) {
  let C = 1;
  while ((area.w / C) * (area.h / C) > 400000) C *= 2;
  return C;
}

// ---------------------------------------------------------------- the packer
/**
 * Packs a job piece by piece. A generator: each step places (or fails to place) one piece and yields
 * { done, total, placements } (the placements so far; the same array each time); it returns the result:
 * { placements, placed, total, left: { id: n }, usedArea, areaTotal, usedPct, cell } — usedPct: the area of everything on the usable area
 * (the nested parts and `fixed`) over the usable area, %.
 * Best fit can supply an item's full `outline` for its bounds and a wider `clearGap` for the thinned packing polygons.
 * `lowestTop` compares turns by top edge, and `cut` can end a try before the next piece is placed.
 */
export function* packSteps(job) {
  const { area, items } = job, gap = Math.max(0, +job.gap || 0), rots = Array.isArray(job.rotations) ? job.rotations : ROTATIONS[job.rotations] || ROTATIONS.all;
  const { clearGap = gap, lowestTop, cut: timeUp } = job;
  const C = job.cell > 0 ? job.cell : cellFor(area);
  const gw = Math.max(0, Math.floor(area.w / C + 1e-9)), gh = Math.max(0, Math.floor(area.h / C + 1e-9)), grid = new Grid(gw, gh);
  const areaTotal = area.w * area.h;
  const placedPolys = [];                                   // { poly (sheet mm), box } of everything on the sheet: fixed parts, then the nested ones
  let usedArea = 0;
  for (const f of job.fixed || []) {
    if (!f || f.length < 3) continue;
    placedPolys.push({ poly: f, box: polyBox(f) });
    for (let k = 0, r = insideRuns(f, area.x, area.y, C, gh); k < r.length; k += 3) grid.set(r[k], r[k + 1], r[k + 2]);
    usedArea += polyArea(f);
  }
  // the pieces, largest first (a stable order: by area, then by the order the parts were given, then by piece number)
  let pieces = [];
  items.forEach((it, n) => {
    const a = it.poly && it.poly.length >= 3 ? polyArea(it.outline || it.poly) : 0;
    for (let i = 0; i < Math.min(MAX_PIECES, Math.max(0, Math.floor(it.count) || 0)); i++) pieces.push({ it, n, i, a });
  });
  pieces.sort((p, q) => largerFirst(p.a, q.a) || p.n - q.n || p.i - q.i);
  if (job.angles) pieces.forEach((pc, k) => { if (job.angles[k] != null) pc.deg = (((job.fine ? Math.round(job.angles[k] * 4) / 4 : Math.round(job.angles[k])) % 360) + 360) % 360; });     // a try's angle: that piece is tried at it alone; job.fine (TODO 410d): to a quarter degree
  if (job.order && job.order.length === pieces.length) pieces = job.order.map((k) => pieces[k]);
  const placements = [], left = {}, cache = lru();           // one cache for the masks (`id|deg`) and the no-fit marks (`\0id|deg`)
  const variants = job.variants || cache;                    // greedy orders can share masks, but have different fixed pieces
  const total = pieces.length;
  const variant = (it, deg) => {                          // the outline turned and moved to 0,0, with its mask and the shift that undid
    const key = it.id + '|' + deg;
    let v = variants.get(key);
    if (v) return v;
    const t = polyAt(it.poly, deg), [mx, my, Mx, My] = polyBox(it.outline ? polyAt(it.outline, deg) : t);
    const pts = t.map(([x, y]) => [x - mx, y - my]);
    v = { deg, pts, mx, my, w: Mx - mx, h: My - my, mask: null };
    variants.set(key, v);
    return v;
  };
  if (job.drops > 0 || job.beam > 0) return yield* beamSteps();
  let done = 0;
  for (const pc of pieces) {
    const it = pc.it;
    let best = null;
    if (pc.a > 0) {
      for (const deg of pc.deg != null ? [pc.deg] : rots) {
        if (timeUp?.()) return;
        const nk = '\0' + it.id + '|' + deg;
        if (cache.get(nk)) continue;
        const v = variant(it, deg);
        if (v.w > area.w + EPS || v.h > area.h + EPS) { cache.set(nk, true); continue; }
        const bestY = best ? (lowestTop ? best.oy + (best.v.h - v.h) / C : best.oy) : Infinity;
        if (bestY < -EPS) continue;
        if ((!lowestTop || placedPolys.length) && !v.mask) v.mask = buildMask(v.pts, gap, C);
        const maxX = Math.floor((area.w - v.w) / C + 1e-9), maxY = Math.floor((area.h - v.h) / C + 1e-9), runs = v.mask || [];
        let found = null, cut = false;
        scan: for (let oy = 0; oy <= maxY; oy++) {
          if (timeUp?.()) return;
          if (oy > bestY + EPS) { cut = true; break; }
          for (let ox = 0; ox <= maxX; ox++) {
            if (best && Math.abs(oy - bestY) <= EPS && ox >= best.ox) { cut = true; break scan; }
            let ok = true;
            for (let k = 0; k < runs.length; k += 3) if (grid.any(oy + runs[k], ox + runs[k + 1], ox + runs[k + 2])) { ok = false; break; }
            if (!ok) continue;
            const X = area.x + ox * C, Y = area.y + oy * C, abs = v.pts.map(([x, y]) => [x + X, y + Y]), box = polyBox(abs);
            if (!placedPolys.every((q) => clear(abs, q.poly, clearGap))) continue;
            found = { ox, oy, abs, box };
            break scan;
          }
        }
        if (found) best = { ...found, v };
        else if (!cut) cache.set(nk, true);
      }
    }
    if (best) {
      const X = area.x + best.ox * C, Y = area.y + best.oy * C;
      placements.push({ partId: it.id, i: pc.i, rot: best.v.deg, x: X - best.v.mx, y: Y - best.v.my });
      placedPolys.push({ poly: best.abs, box: best.box });
      for (let k = 0, r = insideRuns(best.abs, area.x, area.y, C, gh); k < r.length; k += 3) grid.set(r[k], r[k + 1], r[k + 2]);
      usedArea += pc.a;
    } else left[it.id] = (left[it.id] || 0) + 1;
    done++;
    yield { done, total, placements };
  }
  return { placements, placed: placements.length, total, left, usedArea, areaTotal, usedPct: areaTotal > 0 ? (usedArea / areaTotal) * 100 : 0, cell: C };

  /**
   * job.drops (mm) and/or job.beam (B): a piece's candidates at each turn are the lowest free spot of every drops-th column (dropped from above into
   * contact; without drops: the bottom-left spot alone), each checked on the real outline like the scan above. A beam keeps the B best partial
   * sheets (most pieces, then lowest top) after each piece; at the end the winning sheet's placements are yielded piece by piece.
   */
  function* beamSteps() {
    const drop = job.drops > 0, step = drop ? Math.max(1, Math.round(job.drops / C)) : 1, B = Math.max(1, Math.floor(job.beam) || 1);
    const free = (st, runs, ox, oy) => { for (let k = 0; k < runs.length; k += 3) if (st.grid.any(oy + runs[k], ox + runs[k + 1], ox + runs[k + 2])) return false; return true; };
    const candidates = (pc, st) => {
      const out = [];
      if (pc.a > 0) for (const deg of pc.deg != null ? [pc.deg] : rots) {
        const v = variant(pc.it, deg);
        if (v.w > area.w + EPS || v.h > area.h + EPS) continue;
        if (st.polys.length && !v.mask) v.mask = buildMask(v.pts, gap, C);
        const maxX = Math.floor((area.w - v.w) / C + 1e-9), maxY = Math.floor((area.h - v.h) / C + 1e-9), runs = v.mask || [], mine = [], cols = [];
        for (let x = 0; x < maxX; x += step) cols.push(x);
        cols.push(maxX);
        for (const ox of cols) {
          if (timeUp?.()) return null;
          for (let oy = 0, last = drop || !mine.length ? maxY : mine[0].oy - 1; oy <= last; oy++) {     // no drops: only a lower spot than the one found beats it
            if (!free(st, runs, ox, oy)) continue;
            const abs = v.pts.map(([x, y]) => [x + area.x + ox * C, y + area.y + oy * C]);
            if (!st.polys.every((q) => clear(abs, q, clearGap))) continue;
            const c = { ox, oy, abs, box: polyBox(abs), v };
            if (drop) mine.push(c); else mine[0] = c;
            break;
          }
        }
        out.push(...mine);
      }
      return out;
    };
    const base = { grid, polys: placedPolys.map((q) => q.poly), log: [], n: 0, top: 0, sum: 0 };
    let states = [base], from = 0;
    // TODO 410c: job.beamCache (nest.js beamCache) hands back the states of an earlier try that began with the same pieces, in the same order, each at the same angle.
    // The scope is everything else the states depend on, so no other size, clearance, cell or beam meets them. A try cut by timeUp stores nothing for its unfinished piece.
    const store = job.beamCache, keys = [];
    if (store) {
      const ids = [...new Set(items.map((it) => it.id))], parts = ids.map((id) => items.find((it) => it.id === id));
      const scope = store.scope(JSON.stringify([area, gap, clearGap, C, job.drops, B, rots, job.fixed, parts.map((it) => [it.id, it.poly, it.outline])]));
      pieces.forEach((pc, k) => keys.push((keys[k - 1] ?? scope + ':') + JSON.stringify([pc.it.id, pc.i, pc.deg ?? null])));
      for (let k = pieces.length; k > 0 && !from; k--) { const hit = store.get(keys[k - 1]); if (hit) { states = hit; from = k; } }
    }
    for (const [k, pc] of pieces.entries()) {
      if (k < from) continue;
      const next = [];
      for (const st of states) {
        const cs = candidates(pc, st);
        if (!cs) return;
        if (!cs.length) next.push({ st, c: null, n: st.n, top: st.top, sum: st.sum });
        for (const c of cs) next.push({ st, c, n: st.n + 1, top: Math.max(st.top, c.box[3]), sum: st.sum + c.box[3] });
      }
      next.sort((a, b) => b.n - a.n || a.top - b.top || a.sum - b.sum);
      states = next.slice(0, B).map(({ st, c, n, top, sum }) => {
        const g = new Grid(gw, gh);
        g.bits.set(st.grid.bits);
        const bytes = g.bits.byteLength + 16 * (st.log.length + st.polys.length + 2);
        if (!c) return Object.freeze({ grid: g, polys: st.polys, log: [...st.log, null], n, top, sum, bytes });
        for (let k = 0, r = insideRuns(c.abs, area.x, area.y, C, gh); k < r.length; k += 3) g.set(r[k], r[k + 1], r[k + 2]);
        const X = area.x + c.ox * C, Y = area.y + c.oy * C;
        return Object.freeze({ grid: g, polys: [...st.polys, c.abs], log: [...st.log, { partId: pc.it.id, i: pc.i, rot: c.v.deg, x: X - c.v.mx, y: Y - c.v.my }], n, top, sum, bytes: bytes + 64 * c.abs.length + 64 });
      });
      store?.set(keys[k], Object.freeze(states));
    }
    for (const [k, pc] of pieces.entries()) {
      const pl = states[0].log[k];
      if (pl) { placements.push(pl); usedArea += pc.a; } else left[pc.it.id] = (left[pc.it.id] || 0) + 1;
      yield { done: k + 1, total, placements };
    }
    return { placements, placed: placements.length, total, left, usedArea, areaTotal, usedPct: areaTotal > 0 ? (usedArea / areaTotal) * 100 : 0, cell: C };
  }
}

/**
 * Compaction of a finished layout: each piece slides down, then sideways when that lets it drop further, in 0.01 mm steps while it stays
 * clear (job.clearGap ?? job.gap) of every other piece and of `fixed`, and inside job.area (the usable area, margins already off). Stops when
 * no move holds (at most `maxMoves` steps a slide, 8 rounds). job.items gives each part's poly (and outline). Returns new placements.
 */
export function compact(placements, job, maxMoves = 500) {
  const gap = Math.max(0, +job.gap || 0), clearGap = job.clearGap ?? gap, { area } = job, S = 0.01;
  const part = new Map(job.items.map((it) => [it.id, it])), fixed = (job.fixed || []).filter((f) => f && f.length >= 3);
  const P = placements.map((p) => ({ ...p })), at = (p, x, y) => polyAt(part.get(p.partId).poly, p.rot, x, y), polys = P.map((p) => at(p, p.x, p.y));
  const fit = (i, x, y) => {                             // the piece's outline at x, y when that holds, else null
    const p = P[i], it = part.get(p.partId), a = at(p, x, y), [x0, y0, x1, y1] = polyBox(it.outline ? polyAt(it.outline, p.rot, x, y) : a);
    if (x0 < area.x - EPS || y0 < area.y - EPS || x1 > area.x + area.w + EPS || y1 > area.y + area.h + EPS) return null;
    return fixed.every((f) => clear(a, f, clearGap)) && polys.every((q, j) => j === i || clear(a, q, clearGap)) ? a : null;
  };
  const slide = (i, dx, dy) => {
    let n = 0;
    for (; n < maxMoves; n++) {
      const x = P[i].x + dx * S, y = P[i].y + dy * S, a = fit(i, x, y);
      if (!a) break;
      P[i].x = x; P[i].y = y; polys[i] = a;
    }
    return n;
  };
  for (let round = 0, moved = true; moved && round < 8; round++) {
    moved = false;
    for (const i of [...P.keys()].sort((a, b) => P[a].y - P[b].y)) {
      if (slide(i, 0, -1)) moved = true;
      for (const dx of [-1, 1]) {
        const { x, y } = P[i];
        slide(i, dx, 0);
        if (slide(i, 0, -1)) moved = true;
        else { P[i].x = x; P[i].y = y; polys[i] = at(P[i], x, y); }
      }
    }
  }
  return P;
}

/** The whole job at once: packSteps run to the end. */
export function pack(job) {
  const g = packSteps(job);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}

/**
 * The result of a run that was stopped part-way: `placements` is what was placed so far, the rest of the pieces are left over.
 * Same shape as pack()'s result (plus stopped: true).
 */
export function summary(job, placements) {
  const area = job.area, left = {};
  let total = 0, usedArea = 0;
  for (const f of job.fixed || []) if (f && f.length >= 3) usedArea += polyArea(f);
  const placedOf = {};
  for (const p of placements) placedOf[p.partId] = (placedOf[p.partId] || 0) + 1;
  for (const it of job.items) {
    const want = Math.min(MAX_PIECES, Math.max(0, Math.floor(it.count) || 0)), got = placedOf[it.id] || 0;
    total += want;
    if (want > got) left[it.id] = want - got;
    usedArea += got * (it.poly && it.poly.length >= 3 ? polyArea(it.poly) : 0);
  }
  const areaTotal = area.w * area.h;
  return { placements, placed: placements.length, total, left, usedArea, areaTotal, usedPct: areaTotal > 0 ? (usedArea / areaTotal) * 100 : 0, cell: job.cell > 0 ? job.cell : cellFor(area), stopped: true };
}
