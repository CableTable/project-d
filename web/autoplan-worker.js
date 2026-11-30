// The Auto plan search, off the page's thread (autoplandlg.js), so the progress bar moves and Stop (terminate) works.
//   in:  { input }   (autoplan.js's input; with parts, autoplanmany.js's)
//   out: { type: 'best', sheet, roll, done, total } every 1000 combos and at the end, then { type: 'done' }; { type: 'error', error }
//        with parts: { type: 'best', rows, done, total } after each print size; 'done' has capped: true when the Run's time cap left sizes out
import { autoPlan } from './autoplan.js';
import { autoPlanMany } from './autoplanmany.js';

self.onmessage = (e) => {
  try {
    let left = 0;
    if (e.data.input.parts) autoPlanMany(e.data.input, { progress: (done, total, rows) => { left = total - done; self.postMessage({ type: 'best', rows, done, total }); } });
    else autoPlan(e.data.input, { progress: (done, total, top) => self.postMessage({ type: 'best', ...top(), done, total }) });
    self.postMessage({ type: 'done', ...(left > 0 && { capped: true }) });
  } catch (err) { self.postMessage({ type: 'error', error: String((err && err.message) || err) }); }
};
