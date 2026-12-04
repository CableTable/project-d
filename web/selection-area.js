// Pointer samples stay in client pixels, so direction and the drag threshold agree with the preview.
export function selectionGesture() {
  let start, points, add, moved;
  const at = (e) => [e.clientX, e.clientY];
  const additive = (e) => !!(e.shiftKey || e.ctrlKey || e.metaKey);
  const shape = (end, e) => ({ start, end, polygon: points, crossing: end[0] < start[0], add: add || additive(e) });
  return {
    get open() { return !!start && !points; },
    down(e) {
      if (!this.open) { start = at(e); points = [start]; add = false; moved = false; }
      add ||= additive(e);
    },
    move(e) {
      if (!start) return null;
      const end = at(e);
      if (!points) return shape(end, e);
      moved ||= Math.hypot(end[0] - start[0], end[1] - start[1]) > 4;
      const last = points.at(-1);
      if (end[0] !== last[0] || end[1] !== last[1]) points.push(end);
      return moved ? shape(end, e) : null;
    },
    up(e) {
      if (!start) return null;
      add ||= additive(e);
      const area = this.move(e);
      if (!area) { points = null; return null; }
      this.cancel();
      return area;
    },
    cancel() {
      const active = !!start;
      start = points = null;
      return active;
    }
  };
}

const TOL = 1e-9, TAU = Math.PI * 2;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const unit = (t) => t >= -TOL && t <= 1 + TOL;
const lerp = (a, d, t) => [a[0] + d[0] * t, a[1] + d[1] * t];

/** Closed, even-odd lasso region. Crossing includes boundary contact; a window tests the whole path. */
export function polygonRegion(points, crossing) {
  if (points.length < 3) return null;
  const edges = [], bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length], d = sub(b, a), length = Math.hypot(...d);
    if (length) edges.push({ a, b, d, length });
    bounds[0] = Math.min(bounds[0], a[0]); bounds[1] = Math.min(bounds[1], a[1]);
    bounds[2] = Math.max(bounds[2], a[0]); bounds[3] = Math.max(bounds[3], a[1]);
  }
  if (!edges.some(({ d, length }) => Math.abs(cross(d, edges[0].d)) > TOL * length * edges[0].length)) return null;
  const point = (p) => {
    let inside = false;
    for (const { a, b, d, length } of edges) {
      const q = sub(p, a);
      if (Math.abs(cross(q, d)) <= TOL * length && unit(dot(q, d) / (length * length))) return true;
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + q[1] * d[0] / d[1]) inside = !inside;
    }
    return inside;
  };
  const path = (at, intersections) => {
    const a = point(at(0)), b = point(at(1));
    if (crossing ? a || b : !a || !b) return crossing;
    const cuts = [];
    for (const edge of edges) {
      const hits = intersections(edge);
      if (crossing && hits.length) return true;
      for (const t of hits) cuts.push(Math.max(0, Math.min(1, t)));
    }
    if (crossing) return false;
    if (!cuts.length) return true;
    // Endpoints can lie inside a concave window while the path between them passes outside.
    cuts.sort((a, b) => a - b);
    let last = 0;
    for (const t of [...cuts, 1]) {
      if (t - last > TOL && !point(at((last + t) / 2))) return false;
      last = t;
    }
    return true;
  };
  const segment = (a, b) => {
    const d = sub(b, a), length = Math.hypot(...d);
    if (!length) return point(a);
    return path((t) => lerp(a, d, t), (edge) => {
      const q = sub(edge.a, a), det = cross(d, edge.d);
      if (Math.abs(det) <= TOL * length * edge.length) {
        if (Math.abs(cross(q, d)) > TOL * length) return [];
        return [q, sub(edge.b, a)].map((v) => dot(v, d) / (length * length)).filter(unit);
      }
      const t = cross(q, edge.d) / det, u = cross(q, d) / det;
      return unit(t) && unit(u) ? [t] : [];
    });
  };
  const curve = (c, u, v, start, sweep) => {
    const at = (angle) => lerp(lerp(c, u, Math.cos(angle)), v, Math.sin(angle));
    if (!sweep) return point(at(start));
    return path((t) => at(start + t * sweep), (edge) => {
      const x = cross(u, edge.d), y = cross(v, edge.d), r = Math.hypot(x, y);
      const k = cross(sub(edge.a, c), edge.d);
      if (!r || Math.abs(k) > r * (1 + TOL)) return [];
      const phase = Math.atan2(y, x), angle = Math.acos(Math.max(-1, Math.min(1, k / r))), hits = [];
      for (const t of [phase + angle, phase - angle]) {
        if (!unit(dot(sub(at(t), edge.a), edge.d) / (edge.length * edge.length))) continue;
        const rel = (((t - start) * Math.sign(sweep) % TAU) + TAU) % TAU;
        const f = (rel > TAU - TOL ? 0 : rel) / Math.abs(sweep);
        if (unit(f)) hits.push(f);
      }
      return hits;
    });
  };
  const outline = (corners, contains) => {
    const hit = (p, i) => segment(p, corners[(i + 1) % corners.length]);
    return crossing ? corners.some(hit) || points.some(contains) : corners.every(hit);
  };
  const box = ([x0, y0, x1, y1]) => outline([[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
    ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
  return { bounds, point, segment, curve, box, outline };
}
