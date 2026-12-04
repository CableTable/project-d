// j-cmp406, headless. Usage: node tools/bench-autoplan.mjs [--max 1200] [--dxf "Layout 2.dxf"] [--seed 0]   (--seed: added to every worker's seed, TODO 410e)
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { roninParts } from '../autoplan396.test.mjs';
import { decodeDxf, flatten, readDxf } from '../web/drawing.js';
import { autoPlanMany, mergeManyRows } from '../web/autoplanmany.js';
import { clear, polyAt, polyBox } from '../web/nest.js';

const width = 54.5, gap = 5, grip = 15, targets = [36, 35.5];
const threads = availableParallelism(), workers = Math.min(8, Math.max(1, Math.floor(threads / 2)));

// The original j-cmp406 sampling and ticked order. The repo fixture is rounded to 0.00001 mm.
function fromDxf(path) {
  const { items } = flatten(readDxf(decodeDxf(readFileSync(path))));
  const sample = (ops, step) => {
    const points = [];
    for (let i = 0; i < ops.length;) {
      const op = ops[i++];
      if (op === 0 || op === 1) {
        points.push([ops[i++], ops[i++]]);
      } else if (op === 2) {
        const [cx, cy, r, a0, a1, cw] = ops.slice(i, i + 6);
        i += 6;
        let sweep = cw ? a0 - a1 : a1 - a0;
        while (sweep < 0) sweep += 2 * Math.PI;
        const count = Math.max(1, Math.ceil(sweep / (step * Math.PI / 180)));
        for (let s = 1; s <= count; s++) {
          const a = a0 + (cw ? -1 : 1) * sweep * s / count;
          points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
      } else if (op !== 9) throw new Error('Unexpected Ronin outline op: ' + op);
    }
    return points;
  };
  return [['Ronin RH', 2], ['Ronin LH', 4], ['Ronin 4', 1], ['Ronin 3', 6]].map(([id, i]) => {
    const { ops } = items[i], outline = sample(ops, 4);
    const [x0, y0] = polyBox(outline), local = (poly) => poly.map(([x, y]) => [x - x0, y - y0]);
    return { id, poly: local(outline), fine: local(sample(ops, 0.5)) };
  });
}

function legal(row, outlines) {
  if (row.near || row.sets !== 1) return false;
  const placed = row.placements.map(({ partId, x, y, rot }) => polyAt(outlines.get(partId), rot, x, y));
  return placed.every((poly, i) => {
    const [x0, y0, x1, y1] = polyBox(poly);
    // j-cmp406 allows sub-micron rounding in reported placements.
    return Math.min(x0, y0, row.w * 10 - x1, row.h * 10 - y1) >= grip - 0.0005
      && placed.slice(i + 1).every((other) => clear(poly, other, gap - 0.0005));
  });
}

async function run(parts, noLimit, max, seed) {
  const outlines = new Map(parts.map(({ id, poly }) => [id, poly]));
  const fine = new Map(parts.map(({ id, poly, fine }) => [id, fine ?? poly]));
  const hits = new Map(), lists = [], pool = [], start = performance.now();
  let shortest = Infinity;       // the shortest legal row at the width, for when a target is not reached (TODO 410d R6)
  try {
    let stop;
    const reached = new Promise((resolve) => { stop = resolve; });
    const done = Promise.all(Array.from({ length: workers }, (_, worker) => new Promise((resolve, reject) => {
      const thread = new Worker(new URL(import.meta.url), { workerData: { parts, noLimit, max, start, worker, seed } });
      pool.push(thread);
      thread.on('message', ({ rows, seconds }) => {
        lists[worker] = rows;
        if (!noLimit || seconds > max) return;
        for (const row of rows) if (row.w === width && row.h < shortest && legal(row, outlines) && legal(row, fine)) shortest = row.h;
        for (const target of targets) {
          if (hits.has(target) && hits.get(target) <= seconds) continue;
          if (!rows.some((row) => row.w === width && row.h <= target && legal(row, outlines) && legal(row, fine))) continue;
          hits.set(target, seconds);
          console.log(`First legal ${width} x ${target.toFixed(1)} cm or shorter: ${seconds.toFixed(1)} s`);
        }
        if (hits.size === targets.length) stop();
      });
      thread.on('error', reject);
      thread.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Worker ${worker} exited with code ${code}`)));
    })));
    await Promise.race([done, reached]);
    if (noLimit) {
      for (const target of targets) {
        const seconds = hits.get(target);
        const result = seconds === undefined ? `not reached at ${max} s cap` : `${seconds.toFixed(1)} s`;
        console.log(`No time limit, legal ${width} x ${target.toFixed(1)} cm or shorter: ${result}`);
      }
      console.log(`No time limit, best legal print length: ${shortest} cm`);
    } else {
      const best = mergeManyRows(lists.filter(Boolean), 'sets').find((row) => legal(row, outlines) && legal(row, fine));
      console.log(`5 s Run, best legal print length: ${best ? `${best.h.toFixed(1)} cm (width ${best.w} cm)` : 'no legal row'}`);
    }
  } finally {
    await Promise.all(pool.map((thread) => thread.terminate()));
  }
}

if (isMainThread) {
  const { values } = parseArgs({ options: { max: { type: 'string', default: '1200' }, dxf: { type: 'string' }, seed: { type: 'string', default: '0' } } });
  const max = Number(values.max), seed = Number(values.seed);
  if (!(max > 0 && Number.isFinite(max))) throw new Error('--max must be a positive number of seconds');
  if (!Number.isInteger(seed) || seed < 0) throw new Error('--seed must be a whole number from 0');
  const parts = values.dxf ? fromDxf(values.dxf) : roninParts();
  console.log(`j-cmp406: ${workers} workers, Node ${process.version}, ${threads} threads, ${values.dxf ? 'original DXF' : 'repo fixture'}`);
  await run(parts, false, max, seed);
  await run(parts, true, max, seed);
} else {
  const { parts, noLimit, max, start, worker, seed } = workerData;
  const seconds = () => (performance.now() - start) / 1000;
  autoPlanMany({
    parts, noLimit, worker, workers, seed, mode: 'sets', maxSets: 1, rotations: 'free', rollW: width, gap, grip,
    printL: { min: 0, max: 98 }, printW: { min: 0, max: width }, tolerance: 0.1,
  }, {
    candidates: true, stop: () => noLimit && seconds() >= max,
    progress: (done, total, rows) => parentPort.postMessage({ rows, seconds: seconds() }),
  });
}
