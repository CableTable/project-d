// The Auto plan search, off the page's thread (autoplandlg.js), so the progress bar moves and Stop (terminate) works.
//   in:  { input }   (autoplan.js's input)
//   out: { type: 'best', sheet, roll, done, total } every 1000 combos and at the end, then { type: 'done' }; { type: 'error', error }
import { autoPlan } from './autoplan.js';

self.onmessage = (e) => {
  try {
    autoPlan(e.data.input, { progress: (done, total, top) => self.postMessage({ type: 'best', ...top(), done, total }) });
    self.postMessage({ type: 'done' });
  } catch (err) { self.postMessage({ type: 'error', error: String((err && err.message) || err) }); }
};
