// autoplanranked.js — pure: No time limit's ranked full-width starts (TODO 410e, no DOM) — autoplan410e.test.mjs. Ported from the 407b prototype (tmp-407b/search.mjs, "hopround").
// Coarse vertical-drop layouts are ranked by their top; each is then moved apart against the walls and signed vertex-to-edge distances (Gauss-Newton on simplified
// outlines, translations and rotations together), its angles rounded to whole degrees, the translations refitted. It only PROPOSES placements: the caller checks them on the full outlines.
// shortcut: 2 to 4 pieces (the whole-degree fix tries 5^pieces angle tuples); more pieces get no ranked job, raise it with a cheaper tuple screen.
import { polyAt, polyBox, polyArea, thinOutline, mulberry32 } from './nest.js';

export const RANKED_PIECES = 4;
const CELL = 6, STARTS = 12000, STEP = 5;      // mm: a skyline column; layouts per list; a print length step (0.5 cm)
const UNIT = Math.PI / 1.8;                    // the fit's angle unit: 100 times the angle in radians, so a degree is UNIT

/** The part outlines the ranked search works on: the packer's own full outline of each part (a DXF insert's matrix is already in it), never a block-local one. */
export const rankedOutlines = (parts) => parts.map((p) => p.poly);

/**
 * outlines: one per part; counts: how many pieces of each. width: the roll width (mm); wall: the grip; gap: the least distance between pieces.
 * seeds: an iterator of seeds, a spent list of starts takes the next. target(): the print height (mm) to aim for now. cut(): true stops it.
 * Yields null between starts (the caller may pause there) and, for a fit, the placements [{ part, x, y, rot }] of the pieces; the caller answers next(true) when it
 * kept the row (the search then aims 0.5 cm lower) and next(false) when not. Returns when the target is below what the parts' area allows.
 */
export function* rankedSearch(outlines, counts, { width, wall, gap, seeds, target, cut }) {
  const owner = counts.flatMap((c, i) => Array(c).fill(i)), n = owner.length, dim = 3 * n;
  const center = outlines.map((p) => { const [x, y, u, v] = polyBox(p); return [(u + x) / 2, (v + y) / 2]; });
  const shape = (tol) => { const s = outlines.map((p, i) => thinOutline(p, tol).map(([x, y]) => [x - center[i][0], y - center[i][1]])); return owner.map((i) => s[i]); };
  const coarse = shape(1), fine = shape(0.04), close = shape(0.005), cols = Math.floor((width - 2 * wall) / CELL);
  const floor = owner.reduce((s, i) => s + polyArea(outlines[i]), 0) / (width - 2 * wall) + 2 * wall;
  let rnd;

  const poses = new Map();
  function profile(k, angle) {      // the lowest and highest y of the piece turned by angle, in columns of CELL mm
    const i = owner[k], key = i + '/' + angle;
    if (poses.has(key)) return poses.get(key);
    const p = polyAt(coarse[k], angle), [x, y, u, v] = polyBox(p), m = Math.ceil((u - x) / CELL), low = [], high = [];
    for (let j = 0; j < m; j++) {
      const xx = x + (j + 0.5) * (u - x) / m, hits = [];
      for (let q = 0; q < p.length; q++) {
        const a = p[q], b = p[(q + 1) % p.length];
        if ((a[0] > xx) !== (b[0] > xx)) hits.push(a[1] + (xx - a[0]) * (b[1] - a[1]) / (b[0] - a[0]));
      }
      low.push(hits.length ? Math.min(...hits) : y);
      high.push(hits.length ? Math.max(...hits) : v);
    }
    const out = { x, y, v, n: m, low, high };
    poses.set(key, out);
    return out;
  }
  function skyline() {
    const order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const v = new Float64Array(dim), sky = new Float64Array(cols).fill(wall);
    let top = 0;
    for (const k of order) {
      const vertical = rnd() < 0.25, jitter = rnd() < 0.45 ? [-15, 15][Math.floor(rnd() * 2)] : 0;
      const angle = 180 * Math.floor(rnd() * 2) + (vertical ? 90 : 0) + jitter, p = profile(k, angle);
      if (p.n > cols) return null;
      let best = Infinity, bx = 0, by = 0;
      for (let x = 0; x <= cols - p.n; x++) {
        let y = wall - p.y;
        for (let col = 0; col < p.n; col++) y = Math.max(y, sky[x + col] - p.low[col]);
        const score = y + rnd() * 7;
        if (score < best) { best = score; bx = x; by = y; }
      }
      v[3 * k] = wall + bx * CELL - p.x; v[3 * k + 1] = by; v[3 * k + 2] = angle * UNIT;
      for (let col = 0; col < p.n; col++) sky[bx + col] = by + p.high[col] + 5;
      top = Math.max(top, by + p.v);
    }
    return { v, top };
  }

  // Signed vertex-to-edge distances let even an intersecting starting pose move apart. Pieces turn about their box centre.
  function evaluate(v, ps, height, pad, linear) {
    const A = new Float64Array(dim * dim), b = new Float64Array(dim);
    let loss = 0;
    const p = ps.map((poly, k) => {
      const x = v[3 * k], y = v[3 * k + 1], a = v[3 * k + 2] / 100, c = Math.cos(a), s = Math.sin(a);
      return poly.map(([u, w]) => [x + c * u - s * w, y + s * u + c * w]);
    });
    const edges = p.map((poly) => poly.map(([x, y], q) => {
      const r = poly[(q + 1) % poly.length], dx = r[0] - x, dy = r[1] - y;
      return [x, y, dx, dy, 1 / (dx * dx + dy * dy || 1)];
    }));
    const add = (r, i, x, y, nx, ny, j = -1, qx = 0, qy = 0) => {
      if (r <= 0) return;
      loss += r * r;
      if (!linear) return;
      const k = 3 * i, l = 3 * j, g = [nx, ny, (-(y - v[k + 1]) * nx + (x - v[k]) * ny) / 100], ids = [k, k + 1, k + 2];
      if (j >= 0) { g.push(-nx, -ny, ((qy - v[l + 1]) * nx - (qx - v[l]) * ny) / 100); ids.push(l, l + 1, l + 2); }
      for (let m = 0; m < ids.length; m++) {
        b[ids[m]] += g[m] * r;
        for (let q = 0; q < ids.length; q++) A[dim * ids[m] + ids[q]] += g[m] * g[q];
      }
    };
    const boxes = p.map(polyBox), room = gap + pad;
    for (let i = 0; i < n; i++) for (const [x, y] of p[i]) {
      add(wall + pad - x, i, x, y, 1, 0); add(x - width + wall + pad, i, x, y, -1, 0);
      add(wall + pad - y, i, x, y, 0, 1); add(y - height + wall + pad, i, x, y, 0, -1);
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const [lx, ly, ux, uy] = boxes[j];
        if (x < lx - room || x > ux + room || y < ly - room || y > uy + room) continue;
        let best = Infinity, qx = 0, qy = 0, inside = false;
        for (const [ax, ay, dx, dy, inv] of edges[j]) {
          const u = x - ax, w = y - ay;
          if ((ay > y) !== (ay + dy > y) && u < w * dx / dy) inside = !inside;
          const t = Math.max(0, Math.min(1, (u * dx + w * dy) * inv)), ex = u - t * dx, ey = w - t * dy, d = ex * ex + ey * ey;
          if (d < best) { best = d; qx = ax + t * dx; qy = ay + t * dy; }
        }
        const d = Math.sqrt(best) * (inside ? -1 : 1);
        if (Math.abs(d) > 1e-12) add(room - d, i, x, y, (x - qx) / d, (y - qy) / d, j, qx, qy);
      }
    }
    return { loss, A, b };
  }
  function solve(A, b) {
    for (let i = 0; i < dim; i++) {
      A[dim * i + i] += 0.006;
      for (let j = i + 1; j < dim; j++) {
        const f = A[j * dim + i] / A[i * dim + i];
        for (let k = i + 1; k < dim; k++) A[j * dim + k] -= f * A[i * dim + k];
        b[j] -= f * b[i];
      }
    }
    for (let i = dim - 1; i >= 0; i--) {
      for (let k = i + 1; k < dim; k++) b[i] -= A[i * dim + k] * b[k];
      b[i] /= A[i * dim + i];
    }
    return b;
  }
  function fit(v, ps, h, pad, rounds, translationsOnly = false) {
    for (let r = 0; r < rounds; r++) {
      const { loss, A, b } = evaluate(v, ps, h, pad, true);
      if (loss < 1e-7) return { v, loss };
      if (translationsOnly) {
        for (let i = 2; i < dim; i += 3) {
          for (let k = 0; k < dim; k++) { A[dim * i + k] = 0; A[dim * k + i] = 0; }
          b[i] = 0;
        }
      }
      const d = solve(A, b);
      let advanced = false;
      for (let s = 1; s >= 1 / 64; s /= 2) {
        const q = v.map((x, i) => x + s * d[i]);
        if (evaluate(q, ps, h, pad, false).loss < loss - 1e-8) { v = q; advanced = true; break; }
      }
      if (!advanced) return { v, loss };
    }
    return { v, loss: evaluate(v, ps, h, pad, false).loss };
  }
  const roundAngles = (v) => v.map((x, i) => i % 3 === 2 ? Math.round(x / UNIT) * UNIT : x);
  // Neighbouring whole angles can trade a small translation against a tight edge: screen every tuple of ±2° on the simplified outlines, finish the 60 nearest.
  function integerFit(base, h) {
    const options = [0, -1, 1, -2, 2], tried = [];
    for (let t = 0; t < options.length ** n; t++) {
      const v = base.map((x, i) => i % 3 === 2 ? (Math.round(x / UNIT) + options[Math.floor(t / options.length ** ((i - 2) / 3)) % options.length]) * UNIT : x);
      tried.push(fit(v, coarse, h, 0.02, 35, true));
    }
    tried.sort((a, b) => a.loss - b.loss);
    let best = null;
    for (const q of tried.slice(0, 60)) {
      const f = fit(q.v, fine, h, 0.015, 65, true);
      if (f.loss > 0.8) continue;
      const out = fit(f.v, close, h, 0.008, 100, true);
      if (!best || out.loss < best.loss) best = out;
      if (out.loss < 0.00001) break;
    }
    return best ?? { v: base, loss: Infinity };
  }

  // distinct near misses to move through a different contact
  let pool = [];
  function keep(v, score) {
    if (pool.length === 32 && pool.at(-1).score <= score) return;
    const key = Array.from(v, (x) => Math.round(x / 24)).join('/'), prev = pool.findIndex((q) => q.key === key);
    if (prev >= 0 && pool[prev].score <= score) return;
    if (prev >= 0) pool.splice(prev, 1);
    pool.push({ v, score, key });
    pool.sort((a, b) => a.score - b.score);
    if (pool.length > 32) pool.pop();
  }
  function perturb(v) {
    const w = v.slice(), scale = 0.2 + 2 * rnd() ** 2;
    for (let i = 0; i < n; i++) {
      if (rnd() < 0.18) continue;
      w[3 * i] += (rnd() - 0.5) * 60 * scale;
      w[3 * i + 1] += (rnd() - 0.5) * 42 * scale;
      w[3 * i + 2] += (rnd() - 0.5) * 28 * scale;
      if (rnd() < 0.08) w[3 * i + 2] += Math.PI * 50 * (rnd() < 0.5 ? 1 : -1);
    }
    return w;
  }
  const placements = (v) => owner.map((part, k) => {
    const rot = ((Math.round(v[3 * k + 2] / UNIT) % 360) + 360) % 360, [[cx, cy]] = polyAt([center[part]], rot);
    return { part, x: v[3 * k] - cx, y: v[3 * k + 1] - cy, rot };
  });

  for (;;) {
    rnd = mulberry32(seeds.next().value);
    poses.clear();
    const starts = [];
    for (let i = 0; i < STARTS; i++) { const q = skyline(); if (q) starts.push(q); }
    starts.sort((a, b) => a.top - b.top);
    pool = [];
    let tried = 0;
    for (const start of starts) {
      if (cut()) return;
      let goal = target();
      if (goal < floor) return;
      tried++;
      let v = pool.length && tried % 4 !== 0 ? perturb(pool[Math.floor(rnd() ** 2 * pool.length)].v) : start.v;
      while (goal >= floor && !cut()) {
        const a = fit(v, coarse, goal, 0.08, 55);
        keep(a.v, a.loss);
        if (a.loss > 5) break;
        let f = fit(a.v, fine, goal, 0.105, 65);
        if (f.loss > 0.0001 && f.loss < 2) f = fit(f.v, close, goal, 0.016, 95);
        if (f.loss < 0.0001) {
          const near = fit(roundAngles(f.v), fine, goal, 0.015, 65, true);
          const tight = near.loss < 0.8 ? fit(near.v, close, goal, 0.008, 100, true) : near;
          f = tight.loss < 0.00001 ? tight : integerFit(f.v, goal);
        }
        if (f.loss > 0.0001 || !(yield placements(f.v))) break;
        goal = Math.min(goal - STEP, target());
        v = f.v;
        pool = [];
      }
      yield null;
    }
  }
}
