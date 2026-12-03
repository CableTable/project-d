// The Auto plan search, off the page's thread (autoplandlg.js), so the progress bar moves and Stop (terminate) works.
//   in:  { input }   (autoplan.js's input; with parts, autoplanmany.js's)
//   out: { type: 'best', sheet, roll, done, total } every 1000 combos and at the end, then { type: 'done' }; { type: 'error', error }
//        with parts: { type: 'best', rows, done, total } after each print size; 'done' has capped: true when the Run's time cap left sizes out
//        No time limit (input.noLimit): no cap, so never capped; 'best' also has round and foundAt (ms, Date.now's clock)
import { autoPlan } from './autoplan.js';
import { autoPlanMany } from './autoplanmany.js';

self.onmessage = (e) => {
  try {
    let left = 0, all = false;
    const { input } = e.data;
    if (input.parts) autoPlanMany(input, { allTried: (v) => { all = v; }, progress: (done, total, rows, info) => { left = total - done; self.postMessage({ type: 'best', rows, done, total, ...info }); } });     // info (No time limit): round, foundAt
    else autoPlan(input, { progress: (done, total, top) => self.postMessage({ type: 'best', ...top(), done, total }) });
    self.postMessage({ type: 'done', ...(left > 0 && !input.noLimit && { capped: true }), ...(all && { allTried: true }) });
  } catch (err) { self.postMessage({ type: 'error', error: String((err && err.message) || err) }); }
};
