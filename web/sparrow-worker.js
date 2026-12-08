// sparrow-worker.js — module Worker for one roll nest (TODO 424a). A solve blocks this thread: to stop it, terminate() the worker;
// the last progress is then the result.
// In: { type: 'nest_roll', job }. Out: { type: 'nest_roll_progress' | 'nest_roll_done', result } or { type: 'nest_roll_error', message }.
// Job and result: sparrowroll.js.
import init, { solve_cb } from './vendor/sparrow/sparrow_wasm.js';
import { nestRoll } from './sparrowroll.js';

onmessage = async ({ data }) => {
  if (data.type !== 'nest_roll') return;
  try {
    await init();
    const result = nestRoll(solve_cb, data.job, (shorter) => postMessage({ type: 'nest_roll_progress', result: shorter }));
    postMessage({ type: 'nest_roll_done', result });
  } catch (e) {
    postMessage({ type: 'nest_roll_error', message: e.message });
  }
};
