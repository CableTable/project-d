// web/autoplan-worker.js (TODO 364e1): the real worker module on the real engine, with a `self` that only collects what is posted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoPlan } from './web/autoplan.js';

const r = (min, max = min, step = 1) => ({ min, max, step });
const posted = [];
globalThis.self = { postMessage: (m) => posted.push(structuredClone(m)) };
await import('./web/autoplan-worker.js');
const send = (input) => { posted.length = 0; globalThis.self.onmessage({ data: { input } }); return posted.slice(); };

const INPUT = { partL: 215, partW: 24.76, upsAcross: r(1, 25), upsAlong: r(1, 50), gapX: r(8), gapY: r(8), grip: r(15), jumboL: 123, jumboW: 42, rollW: 74 };

test("posts 'best' (top 10 Sheet and Roll so far, done / total) every 1000 combos and at the end, then 'done'", () => {
  const out = send(INPUT), best = out.slice(0, -1), last = best.at(-1);
  assert.deepEqual(out.at(-1), { type: 'done' });
  assert.deepEqual(best.map((m) => [m.type, m.done, m.total]), [['best', 0, 2500], ['best', 1000, 2500], ['best', 2000, 2500], ['best', 2500, 2500]]);
  assert.ok(best[1].sheet.length > 0 && best[1].roll.length > 0, 'a running top before the end');
  assert.ok(best.every((m) => m.sheet.length <= 10 && m.roll.length <= 10));
  assert.deepEqual({ sheet: last.sheet, roll: last.roll }, autoPlan(INPUT));
});

test("with split, 'best' goes on while the strips are joined", () => {
  const out = send({ ...INPUT, upsAcross: r(1, 3), upsAlong: r(1, 12), multi: true }).slice(0, -1);
  const searched = out.filter((m) => m.done < m.total && m.done % 1000 === 0).length;
  assert.ok(out.length > searched + 1, `${out.length} messages, ${searched} of them from the search`);
  assert.ok(out.every((m, i) => !i || m.done >= out[i - 1].done), 'done never goes back');
});

test("a refused input posts 'error'", () => {
  assert.deepEqual(send({ ...INPUT, jumboL: 0, rollW: 0 }), [{ type: 'error', error: 'Give a jumbo sheet or a roll width' }]);
});
