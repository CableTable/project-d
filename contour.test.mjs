// contour.js — offset closed outlines of lines and arcs, inside or outside, in steps, sharp or rounded corners.   node contour.test.mjs
import assert from 'node:assert/strict';
import * as C from './web/contour.js';
import * as D from './web/drawing.js';
import * as W from './web/dxf-write.js';
import * as E from './web/edit.js';
import pc from './web/vendor/polygon-clipping/polygon-clipping.js';

let n = 0;
function test(name, fn) { fn(); n++; console.log('ok', name); }
const near = (a, b, m, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * (1 + Math.abs(b)), `${m || ''} ${a} !~ ${b}`);
const PI = Math.PI;

test('TODO 155c fixes: partial closed outlines differ from real open chains and unrelated closed selections', () => {
  const doc = W.newDoc();
  W.addEntities(doc, [W.line(0, 0, 10, 0), W.line(10, 0, 10, 10), W.line(10, 10, 0, 10), W.line(0, 10, 0, 0),
    W.line(20, 0, 30, 0), W.line(30, 0, 30, 10), W.circle(50, 50, 2)]);
  const raw = D.readDxf(W.writeDxf(doc)), ed = E.makeIndex(raw, D.flatten(raw));
  for (const i of [0, 1]) assert.equal(C.partialOutline(ed, new Set([i]), .01), true, 'horizontal or vertical edge');
  assert.equal(C.partialOutline(ed, new Set([0, 1, 2, 3]), .01), false, 'already complete');
  assert.equal(C.partialOutline(ed, new Set([4]), .01), false, 'a genuinely open chain');
  assert.equal(C.partialOutline(ed, new Set([4, 6]), .01), false, 'an unrelated selected circle cannot close the open chain');
  assert.equal(C.partialOutline(ed, new Set([0, 6]), .01), true, 'a full loop and a partial loop');
  W.addEntities(doc, [W.line(10, 10, 15, 10), W.line(15, 10, 15, 15), W.line(15, 15, 10, 15), W.line(10, 15, 10, 10)]);
  const joined = D.readDxf(W.writeDxf(doc));
  assert.equal(C.partialOutline(E.makeIndex(joined, D.flatten(joined)), new Set([0, 1, 2, 3]), .01), true, 'a selected loop can still be part of a larger joined outline');
});

const poly = (pts) => pts.map((p, i) => C.seg(p, pts[(i + 1) % pts.length]));
const rect = (x, y, w, h) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
const BU = Math.tan(PI / 8);
/** A rectangle with quarter-circle corners of radius r (anticlockwise). */
function roundRect(x, y, w, h, r) {
  const q = (p0, p1, b = 0) => C.seg(p0, p1, b);
  return [q([x + r, y], [x + w - r, y]), q([x + w - r, y], [x + w, y + r], BU), q([x + w, y + r], [x + w, y + h - r]), q([x + w, y + h - r], [x + w - r, y + h], BU),
    q([x + w - r, y + h], [x + r, y + h]), q([x + r, y + h], [x, y + h - r], BU), q([x, y + h - r], [x, y + r]), q([x, y + r], [x + r, y], BU)];
}
/** A circle as three arcs of 120°. */
function circ(cx, cy, r) {
  const at = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)], b = Math.tan(PI / 6);
  return [C.seg(at(0), at(2 * PI / 3), b), C.seg(at(2 * PI / 3), at(4 * PI / 3), b), C.seg(at(4 * PI / 3), at(2 * PI), b)];
}
test('TODO 200: a 10 m rectangle whose bottom edge dips 0.04 mm keeps the dip point', () => {
  const loop = poly([[0, 0], [5000, -0.04], [10000, 0], [10000, 6000], [0, 6000]]);
  const r = C.offsetLoop(loop, 1, { corners: 'sharp' });
  assert.ok(r.ok);
  assert.equal(r.loop.filter((s) => !s.b && s.p0[1] < -0.5 && s.p1[1] < -0.5).length, 2, 'two pieces on the bottom side');
});

const lShape = poly([[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]]);
const closed = (loop) => loop.every((s, i) => { const p = loop[(i + loop.length - 1) % loop.length]; return Math.hypot(s.p0[0] - p.p1[0], s.p0[1] - p.p1[1]) < 1e-6; });
test('TODO 289: open chains make closed outlines with three ends, steps and mixed picks', () => {
  for (const ends of ['butt', 'round', 'square']) for (const outward of [false, true]) {
    const chain = [C.seg([0, 0], [10, 0])], before = JSON.stringify(chain);
    const r = C.contour([], { chains: [chain], dist: 2, steps: 2, outward, ends });
    assert.equal(r.made, 2, ends);
    assert.equal(JSON.stringify(chain), before, 'source kept');
    r.steps.forEach(([loop], i) => {
      const d = 2 * (i + 1);
      assert.ok(closed(loop));
      near(C.loopArea(loop), 20 * d + (ends === 'round' ? PI * d * d : ends === 'square' ? 4 * d * d : 0), ends);
      assert.equal(loop.filter((s) => s.b).length, ends === 'round' ? 2 : 0);
    });
  }
  const a = C.seg([0, 0], [10, 0]), b = C.seg([10, 0], [10, 10]);
  const built = C.buildLoops([b, a, ...rect(30, 0, 20, 20)]);
  assert.equal(built.open, 2);
  assert.equal(built.chains.length, 1);
  for (const corners of ['sharp', 'rounded']) {
    const r = C.contour(built.loops, { chains: built.chains, dist: 2, steps: 1, outward: false, corners });
    assert.equal(r.made, 2);
    assert.ok(r.steps[0].every(closed));
    near(C.loopArea(r.steps[0][0]), 256, 'closed loop goes inside');
  }
  const arc = [C.seg([10, 0], [0, 10], BU)];
  for (const ends of ['butt', 'round', 'square']) {
    const r = C.contour([], { chains: [arc, C.reverseLoop(arc)], dist: 2, steps: 1, ends });
    assert.equal(r.made, 2);
    assert.ok(r.steps[0].every(closed));
    near(C.loopArea(r.steps[0][0]), C.loopArea(r.steps[0][1]));
  }
});
test('TODO 289: self-crossing open outlines refuse the step, keeping earlier steps', () => {
  const chains = [[C.seg([0, 0], [20, 0]), C.seg([20, 0], [20, 5]), C.seg([20, 5], [0, 5])]];
  const r = C.contour([], { chains, dist: 2, steps: 3, ends: 'round' });
  assert.equal(r.made, 1);
  assert.deepEqual(r.stopped, { step: 2, why: 'it would close up' });
});
test('TODO 289b: an open line whose sides overlap is united: a C gives an outer ring and a hole, a tight U one ring, a free line keeps its arcs', () => {
  const run = (chain, dist, o = {}) => C.contour([], { chains: [chain], dist, steps: 1, outward: true, corners: 'sharp', ends: 'round', ...o });
  const straight = (loop) => loop.every((s) => !s.b), open = (pts) => pts.slice(1).map((p, i) => C.seg(pts[i], p));
  // the C: its two end caps overlap across the gap
  const Cs = open([[4, 10], [0, 10], [0, 0], [10, 0], [10, 10], [6, 10]]), c = run(Cs, 2);
  assert.equal(c.made, 2);
  const [outer, hole] = c.steps[0];
  assert.ok(C.loopArea(outer) > 0 && C.loopArea(hole) < 0, 'an outer ring and a hole');
  near(C.loopArea(outer), 195.83, 'outer', 1e-4); near(C.loopArea(hole), -36.17, 'hole', 1e-3);
  assert.ok(straight(outer) && straight(hole), 'straight pieces');
  assert.ok(!C.selfCrosses(outer, 1e-6) && !C.selfCrosses(hole, 1e-6));
  const r = 2, chordMax = 2 * Math.sqrt(2 * r * 0.01 * 2) + 1e-9;                        // the sagitta of a cap chord is at most 1% of d
  const capEdges = [...outer, ...hole].filter((s) => [[6, 10], [4, 10]].some((q) => Math.abs(Math.hypot(s.p0[0] - q[0], s.p0[1] - q[1]) - r) < 1e-6 && Math.abs(Math.hypot(s.p1[0] - q[0], s.p1[1] - q[1]) - r) < 1e-6));
  assert.ok(capEdges.length > 20 && capEdges.every((s) => Math.hypot(s.p1[0] - s.p0[0], s.p1[1] - s.p0[1]) <= chordMax), 'cap arcs are sampled finely');
  // the polygon-clipping union accepts a self-crossing ring at all (a figure of eight)
  assert.ok(pc.union([[[[0, 0], [4, 4], [4, 0], [0, 4], [0, 0]]]]).length === 2, 'two lobes');
  // a tight U (inside width 2) with d = 1.2 > 1: the inner sides cross; one ring, no hole
  const U = open([[0, 10], [0.1, 5], [0, 0], [2, 0], [1.9, 5], [2, 10]]), u = run(U, 1.2);
  assert.equal(u.made, 1);
  assert.ok(C.loopArea(u.steps[0][0]) > 0 && straight(u.steps[0][0]) && !C.selfCrosses(u.steps[0][0], 1e-6));
  near(C.loopArea(u.steps[0][0]), 52.66, 'tight U', 1e-3);
  // the same U with d = 0.5 does not cross: lines and arcs as before
  const f = run(U, 0.5);
  assert.equal(f.made, 1);
  assert.equal(f.steps[0][0].filter((s) => s.b).length, 2, 'the two round ends stay arcs');
  // a step that crosses keeps the earlier one as it was
  const two = C.contour([], { chains: [U], dist: 0.5, steps: 3, outward: true, corners: 'sharp', ends: 'round' });
  assert.equal(two.steps.length, 3); assert.equal(two.stopped, null);
  assert.equal(two.steps[0][0].filter((s) => s.b).length, 2);
  assert.equal(two.steps[2][0].filter((s) => s.b).length, 0, 'step 3 (d = 1.5) is the united outline');
});
test('TODO 289b fix: far from the origin the union check gives the same answer as at the origin', () => {
  const run = (chain, dist) => C.contour([], { chains: [chain], dist, steps: 1, outward: true, corners: 'sharp', ends: 'round' }).steps[0];
  const shift = (chain, k) => chain.map((s) => C.seg([s.p0[0] + k, s.p0[1] + k], [s.p1[0] + k, s.p1[1] + k], s.b));
  const pieces = (r) => r && r.map((l) => `${l.length}p/${l.filter((s) => s.b).length}a`).join();
  let kept = 0;
  // two quarter arcs of radius R (the base failed at R 2 / d 1, R 20 / d 10 / 1e6 and R 1000 / d 0.05 / 2e5: pieces 238 or 3264, arcs 0)
  for (const R of [2, 20, 1000]) for (const k of [2e5, 1e6]) for (const d of [0.05, 1, 10]) {
    const b = Math.tan(PI / 8), arcs = [C.seg([R, 0], [0, R], b), C.seg([0, R], [-R, 0], b)];
    const a = run(arcs, d), far = run(shift(arcs, k), d);
    assert.equal(pieces(far), pieces(a), `R ${R}, offset ${k}, d ${d}: same as at the origin`);
    if (a && a[0].some((s) => s.b)) kept++;
  }
  assert.ok(kept >= 12, 'most of the cases keep their arcs: ' + kept);
  const Cs = [[4, 10], [0, 10], [0, 0], [10, 0], [10, 10], [6, 10]].slice(1).map((p, i, a) => C.seg(i ? a[i - 1] : [4, 10], p));
  const a = run(Cs, 2), b = run(shift(Cs, 2e5), 2);
  assert.equal(b.length, 2, 'a C far away is still an outer ring and a hole');
  near(C.loopArea(b[0]), C.loopArea(a[0]), 'outer', 1e-4); near(C.loopArea(b[1]), C.loopArea(a[1]), 'hole', 1e-3);
});
const off = (loop, t, corners = 'sharp') => { const r = C.offsetLoop(loop, t, { corners }); assert.ok(r.ok, 'offset ' + t + ' failed: ' + r.why); assert.ok(closed(r.loop), 'the result is closed'); return r.loop; };

test('TODO 200: short in-line edges and a tiny step survive; a narrow slot still closes up', () => {
  const failures = [];
  const check = (loop, outward, corners, label) => {
    const r = C.contour([loop], { dist: 2, steps: 1, outward, corners });
    if (r.stopped) { failures.push(`${label}: ${r.stopped.why}`); return; }
    assert.equal(r.made, 1, label);
    assert.equal(r.steps.length, 1, label);
    assert.equal(r.steps[0].length, 1, label);
    const result = r.steps[0][0], area = C.loopArea(result);
    assert.ok(closed(result), label);
    assert.ok(outward ? area > C.loopArea(loop) : area > 0 && area < C.loopArea(loop), label);
    return result;
  };
  for (const short of [.011, .1, 1]) {
    const loop = poly([[0, 0], [short, 0], [100, 0], [100, 60], [0, 60]]);
    for (let start = 0; start < loop.length; start++) for (const corners of ['sharp', 'rounded']) for (const outward of [false, true]) {
      check([...loop.slice(start), ...loop.slice(0, start)], outward, corners, `${short} mm, start ${start}, ${corners}, outward ${outward}`);
    }
  }
  const step = poly([[0, 0], [100, 0], [100, 40], [70, 40], [70, 40.011], [40, 40.011], [40, 100], [0, 100]]);
  for (const corners of ['sharp', 'rounded']) {
    const result = check(step, false, corners, `.011 mm step, ${corners}`);
    if (result && corners === 'rounded') assert.equal(result.filter((s) => s.b).length, 1, 'the other concave corner stays rounded');
  }
  for (const corners of ['sharp', 'rounded']) {
    const r = C.contour([rect(0, 0, 100, 2)], { dist: 2, steps: 1, outward: false, corners });
    assert.equal(r.made, 0);
    assert.deepEqual(r.stopped, { step: 1, why: 'it would close up' });
  }
  assert.deepEqual(failures, []);
});

test('TODO 199: caller tolerance drops near vertices at all seven hexagon positions, including tiny bulged arcs', () => {
  const hex = [[-100, 0], [-50, 40], [50, 40], [100, 0], [50, -40], [-50, -40]];
  for (const delta of [.00001, .001, .005, .009]) for (let pos = 0; pos < 7; pos++) for (const bulge of [null, 0, -.3]) {
    const pts = hex.map((p) => [...p]), at = pos ? pos - 1 : 0;
    pts.splice(pos, 0, [hex[at][0] + delta, hex[at][1]]);
    const bs = new Array(7).fill(0), tiny = pos ? pos - 1 : 0;
    bs[tiny] = bulge || 0;
    bs[(tiny + 1) % 7] = bulge === null ? 0 : -.3; // test a tiny line or arc next to a full-sized bulge
    const doc = W.newDoc(4);
    W.addEntities(doc, W.lwpoly(pts.map((p, i) => [...p, bs[i]]), { closed: true }));
    const raw = D.readDxf(W.writeDxf(doc)), ed = E.makeIndex(raw, D.flatten(raw));
    const segs = C.segmentsFromItems(ed, [0], undefined, .01), b = C.buildLoops(segs, .01);
    const label = `delta ${delta}, position ${pos}, bulge ${bulge}`;
    assert.equal(segs.some((s) => s.b), bulge !== null, label + ': the adjacent bulge is preserved');
    assert.equal(segs.length, 6, label + ': no tiny piece');
    assert.equal(b.open, 0, label);
    assert.equal(b.loops.length, 1, label);
    assert.ok(segs.every((s) => Math.hypot(s.p1[0] - s.p0[0], s.p1[1] - s.p0[1]) >= .01), label);
    for (const corners of ['rounded', 'sharp']) for (const outward of [true, false]) {
      const r = C.contour(b.loops, { dist: 5, steps: 1, outward, corners });
      assert.equal(r.stopped, null, `${label}, ${corners}, outward ${outward}`);
      assert.equal(r.made, 1, label);
      assert.equal(r.steps[0].length, 1, label);
      const loop = r.steps[0][0], area = C.loopArea(loop), original = C.loopArea(b.loops[0]);
      assert.ok(closed(loop), label);
      assert.ok(outward ? area > original : area > 0 && area < original, label);
    }
  }
});

test('TODO 199: near-repeated closing and middle vertices, Inside and Outside, both corners and clockwise', () => {
  const cw = [[-100, 0], [-50, 40], [50, 40], [100, 0], [50, -40], [-50, -40]];
  assert.ok(C.loopArea(poly(cw)) < 0, 'the repro is clockwise');
  for (const pts of [[...cw, [-100 + 1e-5, 0]], [cw[0], cw[1], [-50 + 1e-5, 40], ...cw.slice(2)], cw]) {
    const doc = W.newDoc(4);
    W.addEntities(doc, W.lwpoly(pts, { closed: true }));
    const raw = D.readDxf(W.writeDxf(doc)), ed = E.makeIndex(raw, D.flatten(raw));
    const segs = C.segmentsFromItems(ed, [0], undefined, .01), b = C.buildLoops(segs, .01);
    assert.equal(segs.length, 6, 'near-repeated vertices add no tiny segment');
    assert.equal(b.open, 0);
    assert.equal(b.loops.length, 1);
    near(C.loopArea(b.loops[0]), Math.abs(C.loopArea(poly(cw))), 'the original hexagon is preserved');
    for (const corners of ['rounded', 'sharp']) for (const outward of [true, false]) {
      const r = C.contour(b.loops, { dist: 5, steps: 1, outward, corners });
      assert.equal(r.stopped, null);
      assert.equal(r.made, 1);
      assert.equal(r.steps.length, 1);
      assert.equal(r.steps[0].length, 1);
      const loop = r.steps[0][0], area = C.loopArea(loop);
      assert.ok(closed(loop));
      assert.ok(outward ? area > C.loopArea(b.loops[0]) : area > 0 && area < C.loopArea(b.loops[0]));
    }
  }
});

test('TODO 199b: Outside on an outline with a dent tighter than the distance grows it, never crossing itself', () => {
  const dent = [[0, 0], [100, 0], [100, 40], [55, 40]];                        // a rectangle whose top edge dips into a dent
  const notch = [...dent, [52, 30], [48, 30], [45, 40], [0, 40]];             // a flat-bottomed notch: its short bottom piece is eaten at 5 mm
  const curve = [...dent];                                                    // a curved dent of radius 2 (16 short pieces), all eaten at 5 mm
  for (let k = 0; k <= 16; k++) curve.push([50 + 2 * Math.cos(-PI * k / 16), 40 + 2 * Math.sin(-PI * k / 16)]);
  curve.push([0, 40]);
  const dseg = (p, a, b) => { const u = [b[0] - a[0], b[1] - a[1]], k = Math.max(0, Math.min(1, ((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]) / (u[0] * u[0] + u[1] * u[1]))); return Math.hypot(p[0] - a[0] - k * u[0], p[1] - a[1] - k * u[1]); };
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const crosses = (P) => { for (let i = 0; i < P.length; i++) for (let j = i + 2; j < P.length; j++) { if (i === 0 && j === P.length - 1) continue; const a = P[i], b = P[(i + 1) % P.length], c = P[j], d = P[(j + 1) % P.length]; if (cross(a, b, c) * cross(a, b, d) < -1e-9 && cross(c, d, a) * cross(c, d, b) < -1e-9) return true; } return false; };
  for (const pts of [notch, curve]) {
    const loop = poly(pts), orig = C.loopPoints(loop);
    for (const corners of ['rounded', 'sharp']) for (const steps of [1, 3]) {
      const r = C.contour([loop], { dist: 5, steps, outward: true, corners });
      assert.equal(r.stopped, null, corners + ' ' + steps);
      assert.equal(r.made, steps);
      r.steps.forEach((st, k) => {
        const P = C.loopPoints(st[0], 3);
        assert.ok(!crosses(P), `step ${k + 1} crosses itself`);
        assert.ok(C.loopArea(st[0]) > C.loopArea(loop), 'it grew');
        for (const p of P) assert.ok(Math.min(...orig.map((a, i) => dseg(p, a, orig[(i + 1) % orig.length]))) > 5 * (k + 1) - 0.05, 'every point is a step away');
      });
    }
    const inw = C.contour([loop], { dist: 2, steps: 1, outward: false, corners: 'sharp' });
    assert.equal(inw.made, 1, 'Inside still works');
  }
});

test('TODO 199b fix: Outside on a slot or keyway narrower than 2 × the distance is refused, not written too close to the source', () => {
  const into = (x0, x1, dep) => [[0, 0], [100, 0], [100, 40], [x1, 40], [x1, 40 - dep], [x0, 40 - dep], [x0, 40], [0, 40]];   // a rectangle with a straight-walled slot in its top edge
  const shapes = { slot: into(47, 53, 20), 'keyway 2 wide 3 deep': into(49, 51, 3), 'keyway 6 wide 2 deep': into(47, 53, 2) };
  for (const [name, pts] of Object.entries(shapes)) for (const corners of ['sharp', 'rounded']) {
    const r = C.contour([poly(pts)], { dist: 5, steps: 1, outward: true, corners });
    assert.equal(r.made, 0, name + ' ' + corners);
    assert.deepEqual(r.stopped, { step: 1, why: 'it would close up' }, name + ' ' + corners);
  }
  assert.equal(C.contour([poly(shapes.slot)], { dist: 1, steps: 1, outward: true, corners: 'sharp' }).made, 1, 'the same slot at 1 mm is wide enough');
  // a flared slot: its offset crosses itself, so selfCrosses refuses it first (probe: still refused with the closest-approach check off,
  // accepted with both off; the closest-approach check alone would refuse it too: no input was found that only selfCrosses stops)
  const flared = [[0, 0], [100, 0], [100, 40], [56, 40], [54, 38], [54, 37], [46, 37], [46, 38], [44, 40], [0, 40]];
  assert.equal(C.offsetLoop(poly(flared), 5, { corners: 'sharp' }).ok, false);
  assert.equal(C.selfCrosses(poly([[0, 0], [10, 10], [10, 0], [0, 10]]), 1e-9), true, 'a bow tie crosses itself');
  assert.equal(C.selfCrosses(poly([[0, 0], [10, 0], [10, 10], [0, 10]]), 1e-9), false, 'a square does not');
});

test('areas: a rectangle, a circle, a rounded rectangle, an L; anticlockwise is positive', () => {
  near(C.loopArea(rect(0, 0, 100, 60)), 6000);
  near(C.loopArea(C.reverseLoop(rect(0, 0, 100, 60))), -6000);
  near(C.loopArea(circ(5, 5, 20)), PI * 400);
  near(C.loopArea(roundRect(0, 0, 100, 60, 18)), 6000 - (4 - PI) * 324);
  near(C.loopArea(lShape), 6400);
});

test('a rectangle: outward sharp is a bigger rectangle, inward a smaller one', () => {
  const o = off(rect(0, 0, 100, 60), 10);
  assert.equal(o.length, 4);
  near(C.loopArea(o), 120 * 80);
  const xs = o.flatMap((s) => [s.p0[0], s.p1[0]]), ys = o.flatMap((s) => [s.p0[1], s.p1[1]]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map((v) => Math.round(v * 1e6) / 1e6), [-10, 110, -10, 70]);
  const i = off(rect(0, 0, 100, 60), -10);
  near(C.loopArea(i), 80 * 40);
  const ix = i.flatMap((s) => [s.p0[0], s.p1[0]]);
  near(Math.min(...ix), 10); near(Math.max(...ix), 90);
});

test('a rectangle, rounded corners outward: an arc of radius d about each corner', () => {
  const o = off(rect(0, 0, 100, 60), 10, 'rounded');
  assert.equal(o.length, 8);
  assert.equal(o.filter((s) => s.b).length, 4);
  near(C.loopArea(o), 100 * 60 + 2 * (100 + 60) * 10 + PI * 100);
  for (const s of o.filter((q) => q.b)) { const A = C.arcOf(s); near(A.r, 10); near(A.sweep, PI / 2); }
  // inward corners stay sharp: they are cut where the sides cross
  const i = off(rect(0, 0, 100, 60), -10, 'rounded');
  assert.equal(i.length, 4); near(C.loopArea(i), 80 * 40);
});

test('a rounded rectangle: the corner radius grows or shrinks by d; when it runs out the corner is sharp', () => {
  const rr = roundRect(0, 0, 100, 60, 18);
  const o = off(rr, 10);
  near(C.loopArea(o), 120 * 80 - (4 - PI) * 28 * 28);
  assert.equal(o.filter((s) => s.b).length, 4);
  for (const s of o.filter((q) => q.b)) near(C.arcOf(s).r, 28);
  const i = off(rr, -10);
  near(C.loopArea(i), 80 * 40 - (4 - PI) * 64);
  for (const s of i.filter((q) => q.b)) near(C.arcOf(s).r, 8);
  const j = off(rr, -20);                                         // r = 18 − 20 < 0: the arcs are gone
  assert.equal(j.filter((s) => s.b).length, 0); assert.equal(j.length, 4);
  near(C.loopArea(j), 60 * 20);
  const same = off(rr, 10, 'rounded');                              // smooth joins: nothing extra is added
  assert.equal(same.length, 8);
});

test('a circle: radius ± d; inward past the radius it closes up', () => {
  const c = circ(50, 50, 20);
  near(C.loopArea(off(c, 5)), PI * 625);
  near(C.loopArea(off(c, -5)), PI * 225);
  assert.equal(off(c, 5).length, 3, 'still three arcs');
  const r = C.offsetLoop(c, -20, {});
  assert.equal(r.ok, false); assert.match(r.why, /close up/);
  assert.equal(C.offsetLoop(c, -25, {}).ok, false);
});

test('a polygon: inward until it closes up (a triangle, at its inradius)', () => {
  const tri = poly([[0, 0], [60, 0], [0, 80]]);                  // 3-4-5 ×20: inradius = area / semi-perimeter = 2400 / 120 = 20
  const a = off(tri, -10);
  const s = (20 - 10) / 20;                                       // similar triangle, scaled by (r − d) / r
  near(C.loopArea(a), 2400 * s * s, 'area', 1e-6);
  assert.equal(C.offsetLoop(tri, -20, {}).ok, false, 'at the inradius it is a point');
  assert.equal(C.offsetLoop(tri, -25, {}).ok, false, 'past it the triangle would be turned round');
  assert.equal(C.offsetLoop(rect(0, 0, 100, 60), -30, {}).ok, false, 'a rectangle closes up at half its short side');
  assert.equal(C.offsetLoop(rect(0, 0, 100, 60), -35, {}).ok, false);
  assert.equal(C.offsetLoop(rect(0, 0, 100, 60), -29, {}).ok, true);
});

test('an L-shaped (concave) outline: sharp and rounded corners outward, inward', () => {
  const d = 5;
  near(C.loopArea(off(lShape, d)), 6400 + 400 * d + 4 * d * d, 'sharp: A + P d + (5 − 1) d²');
  const r = off(lShape, d, 'rounded');
  near(C.loopArea(r), 6400 + 400 * d + (5 * PI / 4 - 1) * d * d, 'rounded: the five outer corners are quarter discs');
  assert.equal(r.filter((s) => s.b).length, 5);
  near(C.loopArea(off(lShape, -d)), 4500, 'inward sharp: legs 30 wide: 90 × 30 + 30 × 60');
});

test('sharp corners: a very sharp point is cut flat (the miter is limited to 4 × d)', () => {
  const spike = poly([[0, 0], [100, 0], [0, 6]]);                 // a thin wedge: its tip, at (100, 0), is a spike of about 3.4°
  const o = off(spike, 3);
  assert.ok(o.length > 3, 'a bevel was added at the spike: ' + o.length);
  const xs = o.flatMap((s) => [s.p0[0], s.p1[0]]);
  assert.ok(Math.max(...xs) < 100 + 4 * 3 + 1e-6, 'it does not run out to a long needle: ' + Math.max(...xs));
  // an ordinary right angle keeps its miter
  assert.equal(off(rect(0, 0, 10, 10), 3).length, 4);
});

test('contour(): steps from the original, rounded corners grow with the step; stops early with a reason', () => {
  const r = C.contour([rect(0, 0, 100, 60)], { dist: 10, steps: 3, outward: true, corners: 'rounded' });
  assert.equal(r.made, 3); assert.equal(r.steps.length, 3); assert.equal(r.stopped, null);
  [1, 2, 3].forEach((k, i) => near(C.loopArea(r.steps[i][0]), 6000 + 320 * 10 * k + PI * 100 * k * k, 'step ' + k));
  const c = C.contour([rect(0, 0, 100, 60)], { dist: 10, steps: 5, outward: false, corners: 'sharp' });
  assert.equal(c.made, 2, 'steps 1 and 2 fit (80 × 40, 60 × 20); step 3 would be 40 × 0');
  assert.deepEqual(c.stopped, { step: 3, why: 'it would close up' });
  const none = C.contour([circ(0, 0, 5)], { dist: 6, steps: 2, outward: false, corners: 'sharp' });
  assert.equal(none.made, 0); assert.equal(none.stopped.step, 1);
});

test('holes move the other way: a plate with a hole, outward, the hole shrinks; a hole that closes up is dropped', () => {
  const plate = rect(0, 0, 100, 60), hole = C.reverseLoop(circ(50, 30, 12));                 // a hole drawn the other way about: still found
  const r = C.contour([plate, hole], { dist: 5, steps: 2, outward: true, corners: 'sharp' });
  assert.equal(r.steps.length, 2); assert.equal(r.steps[0].length, 2);
  const areas = r.steps[0].map((l) => C.loopArea(l)).sort((a, b) => a - b);
  near(areas[0], PI * 49, 'the hole is 12 − 5 = 7 across'); near(areas[1], 110 * 70);
  const r2 = C.contour([plate, hole], { dist: 5, steps: 3, outward: true, corners: 'sharp' });
  assert.equal(r2.steps.length, 3); assert.equal(r2.steps[2].length, 1, 'at step 3 (15 mm) the hole has closed up');
  assert.equal(r2.dropped, 1);
  const inw = C.contour([plate, hole], { dist: 5, steps: 1, outward: false, corners: 'sharp' });
  const ia = inw.steps[0].map((l) => C.loopArea(l)).sort((a, b) => a - b);
  near(ia[0], PI * 17 * 17, 'inward: the hole grows by 5'); near(ia[1], 90 * 50, 'the plate shrinks');

});

test('buildLoops: pieces in any order and direction join into closed loops; open pieces are counted', () => {
  const segs = [...rect(0, 0, 10, 10), ...rect(50, 50, 5, 5)];
  const shuffled = [segs[3], C.seg(segs[1].p1, segs[1].p0), segs[6], segs[0], segs[4], segs[2], C.seg(segs[7].p1, segs[7].p0), segs[5]];
  const r = C.buildLoops(shuffled, 1e-6);
  assert.equal(r.loops.length, 2); assert.equal(r.open, 0);
  assert.deepEqual(r.loops.map((l) => Math.round(C.loopArea(l))).sort((a, b) => a - b), [25, 100], 'both anticlockwise');
  assert.ok(r.loops.every(closed));
  const openBox = C.buildLoops(rect(0, 0, 10, 10).slice(0, 3), 1e-6);
  assert.equal(openBox.loops.length, 0); assert.equal(openBox.open, 3);
  const gap = C.buildLoops([C.seg([0, 0], [10, 0]), C.seg([10, 0.0004], [10, 10]), C.seg([10, 10], [0, 10]), C.seg([0, 10], [0, 0])], 0.001);
  assert.equal(gap.loops.length, 1, 'a gap under the tolerance is joined');
  assert.equal(C.buildLoops([C.seg([0, 0], [10, 0]), C.seg([10, 0.5], [10, 10]), C.seg([10, 10], [0, 10]), C.seg([0, 10], [0, 0])], 0.001).loops.length, 0);
  // a loop whose last piece starts it: grown from the other end
  const mid = C.buildLoops([segs[1], segs[0], segs[2], segs[3]], 1e-6);
  assert.equal(mid.loops.length, 1);
});

test('arcs: bulge ↔ centre, radius and sweep; three points; reversed', () => {
  const s = C.seg([10, 0], [0, 10], Math.tan(PI / 8));                // a quarter circle about the origin, anticlockwise
  const A = C.arcOf(s);
  near(A.c[0], 0, '', 1e-9); near(A.c[1], 0, '', 1e-9); near(A.r, 10); near(A.sweep, PI / 2); near(A.a0, 0, '', 1e-9);
  const cw = C.arcOf(C.seg([0, 10], [10, 0], -Math.tan(PI / 8)));
  near(cw.c[0], 0, '', 1e-9); near(cw.sweep, -PI / 2);
  near(C.bulgeOf3([10, 0], [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10], [0, 10]), Math.tan(PI / 8));
  near(C.bulgeOf3([0, 10], [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10], [10, 0]), -Math.tan(PI / 8));
  assert.equal(C.bulgeOf3([0, 0], [5, 5], [10, 10]), 0, 'in a line');
  // a big arc (240°) keeps its centre on the right side of the chord
  const big = C.arcOf(C.seg([10 * Math.cos(-PI / 3), 10 * Math.sin(-PI / 3)], [-10, 0], Math.tan(PI / 3)));
  near(big.c[0], 0, '', 1e-9); near(big.c[1], 0, '', 1e-9); near(big.sweep, 4 * PI / 3);
});

test('loopPoints samples arcs; toEntities: LINEs and ARCs in degrees, a whole circle is one CIRCLE', () => {
  const pts = C.loopPoints(roundRect(0, 0, 100, 60, 18), 5);
  assert.ok(pts.length > 8 * 2);
  const ents = C.toEntities(roundRect(0, 0, 100, 60, 18), 'Contour');
  assert.deepEqual(ents.map((e) => e.type), ['LINE', 'ARC', 'LINE', 'ARC', 'LINE', 'ARC', 'LINE', 'ARC']);
  assert.ok(ents.every((e) => e.layer === 'Contour'));
  const v = (e, c) => +e.r.v[e.r.c.indexOf(c)];
  assert.deepEqual([v(ents[1], 50), v(ents[1], 51)].map((x) => Math.round(x * 1e6) / 1e6), [270, 0], 'the first corner arc runs from 270° to 0°');
  assert.equal(C.toEntities(circ(5, 5, 7), 'Contour').length, 1);
  assert.equal(C.toEntities(circ(5, 5, 7), 'Contour')[0].type, 'CIRCLE');
  near(+C.toEntities(circ(5, 5, 7), 'Contour')[0].r.v[C.toEntities(circ(5, 5, 7), 'Contour')[0].r.c.indexOf(40)], 7);
  // a clockwise arc is written anticlockwise from its end to its start
  const cwArc = C.toEntities([C.seg([10, 0], [0, 10], -Math.tan(PI / 8)), C.seg([0, 10], [10, 0])], 'X');
  assert.equal(cwArc[0].type, 'ARC');
});

test('from a drawing: a closed polyline, a rounded rectangle and a circle become loops (lines and arcs from what is drawn)', () => {
  const doc = W.newDoc(4);
  W.addEntities(doc, W.rect(0, 0, 100, 60, { layer: 'A' }), W.roundRect(200, 0, 100, 60, 18, { layer: 'B' }), W.circle(400, 30, 20, { layer: 'C' }),
    W.line(500, 0, 600, 0, { layer: 'D' }), W.line(600, 0, 600, 50, { layer: 'D' }), W.arc(600, 70, 20, 270, 360, { layer: 'D' }));
  const raw = D.readDxf(W.writeDxf(doc)), fl = D.flatten(raw), ed = E.makeIndex(raw, fl);
  const loopsOf = (ents) => C.buildLoops(C.segmentsFromItems(ed, ents), 1e-4);
  const r = loopsOf([0]); assert.equal(r.loops.length, 1); near(C.loopArea(r.loops[0]), 6000);
  const rr = loopsOf([1]); assert.equal(rr.loops.length, 1); near(C.loopArea(rr.loops[0]), 6000 - (4 - PI) * 324, '', 1e-5);
  assert.equal(rr.loops[0].filter((s) => s.b).length, 4);
  const cc = loopsOf([2]); assert.equal(cc.loops.length, 1); near(C.loopArea(cc.loops[0]), PI * 400, '', 1e-5);
  assert.equal(cc.loops[0].length, 3, 'a circle is three arcs of 120°');
  const op = loopsOf([3, 4, 5]); assert.equal(op.loops.length, 0); assert.ok(op.open >= 3, 'an open chain stays open');
  const all = loopsOf([0, 1, 2]); assert.equal(all.loops.length, 3);
  // the contour of the drawing's rounded rectangle
  const c = C.contour(rr.loops, { dist: 10, steps: 3, outward: true, corners: 'rounded' });
  assert.equal(c.made, 3);
  assert.equal(c.steps[0][0].length, 8, 'the 6-decimal file data still joins smoothly: no stray bits at the tangent joints');
  near(C.loopArea(c.steps[2][0]), 160 * 120 - (4 - PI) * 48 * 48, 'step 3: 30 mm out, corner radius 18 + 30', 1e-5);
});

test('the contour outlines are ordinary lines and arcs: they pick, chain and snap like any other geometry (his ask)', () => {
  const doc = W.newDoc(4);
  W.addEntities(doc, W.rect(0, 0, 100, 60, { layer: 'A' }));
  const raw0 = D.readDxf(W.writeDxf(doc)), ed0 = E.makeIndex(raw0, D.flatten(raw0));
  const loops = C.buildLoops(C.segmentsFromItems(ed0, [0]), 1e-4).loops;
  const r = C.contour(loops, { dist: 10, steps: 1, outward: true, corners: 'rounded' });
  W.addLayer(doc, 'Contour', { aci: 3 });
  W.addEntities(doc, ...C.toEntities(r.steps[0][0], 'Contour'));
  const raw = D.readDxf(W.writeDxf(doc)), fl = D.flatten(raw), ed = E.makeIndex(raw, fl);
  assert.equal(raw.entities.filter((e) => e.layer === 'Contour').length, 8);
  assert.ok(fl.layers.some((l) => l.name === 'Contour'), 'the layer is in the drawing');
  const sn = E.snapPick(ed, 0.3, -10.2, 1, true);                       // the end of the bottom contour line, (0, -10)
  assert.equal(sn.kind, 'end'); near(sn.x, 0, 'x', 1e-6); near(sn.y, -10, 'y', 1e-6);
  const arcMid = E.snapPick(ed, 50, -9.7, 1, true);                       // the middle of that line
  assert.ok(arcMid && arcMid.kind === 'mid' && Math.abs(arcMid.y + 10) < 1e-6);
  const e = E.hitEntity(ed, 50, -10, 0.5);
  assert.equal(raw.entities[e].layer, 'Contour');
  assert.equal(E.chainAt(ed, e, E.chainTol(fl.boxes.model, 1)).length, 8, 'the eight pieces chain into one outline');
  // and the area of that picked outline is what the contour made
  const ap = E.areaPerimeter(ed, new Set(E.chainAt(ed, e, E.chainTol(fl.boxes.model, 1))), 1, E.chainTol(fl.boxes.model, 1));
  near(ap.area, 6000 + 320 * 10 + PI * 100, 'area', 1e-5);
});

test('an arc with no radius or no sweep adds no zero-length piece (the outline still offsets); a very dense loop does not overflow the stack', () => {
  const doc = W.newDoc(4);
  W.addEntities(doc, W.rect(0, 0, 100, 60, { layer: 'A' }), W.arc(50, 30, 0, 0, 90, { layer: 'A' }));
  const raw = D.readDxf(W.writeDxf(doc)), ed = E.makeIndex(raw, D.flatten(raw));
  const segs = C.segmentsFromItems(ed, [0, 1]);
  assert.ok(segs.every((s) => Math.hypot(s.p1[0] - s.p0[0], s.p1[1] - s.p0[1]) > 1e-12), 'no zero-length segment');
  const { loops } = C.buildLoops(segs, 1e-4);
  assert.equal(loops.length, 1);
  assert.equal(C.offsetLoop(loops[0], 5).ok, true);
  const N = 150000, big = Array.from({ length: N }, (_, i) => [1000 * Math.cos((2 * PI * i) / N), 1000 * Math.sin((2 * PI * i) / N)]);
  assert.doesNotThrow(() => C.offsetLoop(poly(big), 1));
});

test('offsetLoop: pieces eaten by a concave stretch are dropped as before (output from 675a243)', () => {
  const star = (k, amp) => poly(Array.from({ length: k }, (_, i) => { const t = (i / k) * 2 * PI, r = 100 + (i % 3 === 0 ? 0 : ((i * i * 37) % 23) / 22 * amp); return [r * Math.cos(t), r * Math.sin(t)]; }));
  const want = [[92.171525,4.312466],[102.947139,11.765618],[102.70577,12.17608],[83.694996,22.772286],[95.266382,34.108121],[92.766684,34.829915],[76.828633,45.346884],[89.550107,64.406146],[60.308234,55.124852],[70.327591,81.871306],[45.212554,70.787497],[47.489335,91.325929],[46.123695,90.596439],[26.018314,84.081707],[22.315714,107.699906],[7.491459,82.66061],[-3.169196,105.047841],[-3.210246,105.019273],[-14.999809,85.645626],[-24.049669,94.969994],[-25.849241,88.577673],[-40.294287,82.941199],[-52.234067,88.002176],[-52.96744,87.667247],[-53.755682,72.11232],[-71.469519,69.073227],[-74.105161,69.764966],[-64.313343,49.878412],[-87.26257,55.122879],[-86.535716,53.692698],[-81.832142,33.665637],[-101.956833,30.353864],[-86.920484,16.574197],[-101.811923,2.380824],[-103.202655,1.581076],[-81.12188,-6.58047],[-100.196176,-17.873209],[-97.611359,-18.735668],[-84.444156,-30.968446],[-92.292004,-44.421636],[-91.861238,-45.103145],[-79.097562,-47.396705],[-70.087513,-60.016064],[-72.07724,-66.351774],[-59.401055,-63.495529],[-60.127608,-86.162777],[-60.108868,-86.209145],[-38.93947,-73.298131],[-40.224297,-102.36829],[-24.206674,-84.621056],[-10.938344,-101.071572],[-10.194069,-102.429211],[-0.866656,-83.989843],[14.096542,-107.00546],[20.337596,-79.134156],[39.741525,-102.897933],[39.515962,-79.984171],[58.611,-79.897004],[61.098448,-80.659948],[57.611385,-64.841019],[79.322143,-66.368137],[79.74871,-66.156529],[71.943284,-47.002893],[92.619077,-46.456967],[92.641512,-45.981326],[82.521905,-26.712629],[98.409196,-23.551597],[96.711315,-21.58013],[91.589593,-9.75736]];
  const r = C.offsetLoop(star(76, 22), -8, { corners: 'sharp' });
  assert.ok(r.ok);
  assert.equal(r.loop.length, want.length, '7 of 76 pieces dropped');
  r.loop.forEach((s, i) => assert.ok(Math.hypot(s.p0[0] - want[i][0], s.p0[1] - want[i][1]) < 1e-5, 'piece ' + i + ' starts where the old loop put it'));
});

test('TODO 423 fix: a loop with a closing gap keeps closing when a stray line or another shape starts at its loose corner', () => {
  const sg = (a, b, c, d) => ({ p0: [a, b], p1: [c, d], b: 0 });
  const sq = (x) => [sg(x, 0, x + 10, 0), sg(x + 10, 0, x + 10, 10), sg(x + 10, 10, x, 10), sg(x, 10, x, 0.05)];   // 0.05 gap at the start corner
  const L = [sg(0, 0.05, -5, 0.05), sg(-5, 0.05, -5, 5)];                                                    // an L from the loose corner
  let r = C.buildLoops([...sq(0), ...L], 0.1);
  assert.equal(r.loops.length, 1, 'the square closes'); assert.equal(r.loops[0].length, 4);
  assert.equal(r.open, 2, 'the L stays an open chain');
  r = C.buildLoops([...sq(0), ...L], 0.001);
  assert.equal(r.loops.length, 0, 'a gap over tol stays open');
  r = C.buildLoops([...sq(0), sg(0, 0.05, -10, 0.05), sg(-10, 0.05, -10, -9.95), sg(-10, -9.95, 0, -9.95), sg(0, -9.95, 0, 0.05)], 0.1);
  assert.equal(r.loops.length, 2, 'two squares touching at a corner stay two loops');
  r.loops.forEach((l) => assert.ok(Math.abs(C.loopArea(l) - 100) < 0.6, 'area ' + C.loopArea(l)));
});

console.log(n + ' contour tests passed');
