// autoplandlg.js — the Auto plan dialog (TODO 364e1): ranges, the live count, Run in autoplan-worker.js, the top plans in a table;
// a row clicked is applied to the layout (364e2). The search is autoplan.js (pure). The part name comes from a file, so it goes in as text, via h().
import { h } from './dom.js';
import { countCombos } from './autoplan.js';
import { MAX_LINE, MAX_COUNT } from './layout.js';

const WARN = 1e6;
const MAX_CUTS = 500000;
const RANGES = [['upsAcross', 'Ups across'], ['upsAlong', 'Ups along'], ['gapX', 'Gap X, mm'], ['gapY', 'Gap Y, mm'], ['grip', 'Grippers, mm'], ['extraX', 'Extra gap X, mm'], ['extraY', 'Extra gap Y, mm']];

const num = (text) => (String(text).trim() === '' ? NaN : Number(text));
const bad = (message) => { throw new RangeError(message); };

/** The fields as typed, each time the dialog opens. at: the layout's { gapX, gapY, grip } (mm). */
export function autoPlanDefaults({ gapX, gapY, grip }) {
  const r = (min, max = min) => ({ min: String(min), max: String(max), step: '1' });
  return { upsAcross: r(1, 10), upsAlong: r(1, 10), gapX: r(gapX), gapY: r(gapY), grip: r(grip), extraX: r(0), extraY: r(0), machineL: '', machineW: '', split: false, strips: '2', stripStep: '5' };
}

/** The fields a layout file holds, over the defaults: only the ones we know, of the right type (the file is not trusted). */
export function autoPlanTyped(defaults, saved) {
  if (typeof defaults !== 'object') return typeof saved === typeof defaults ? saved : defaults;
  return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, autoPlanTyped(v, saved?.[k])]));
}

const tidy = (v) => Math.round(v * 1e6) / 1e6;                 // min + k × step: 8.299999999999999 is 8.3
const upMm = (cm) => Math.ceil(cm * 1000 - 1e-6) / 100;        // cm → mm, up to 0.01: never below what the grid needs

const stripSettings = (s) => {
  const extra = (list) => list.map((e) => ({ after: e.after, mm: tidy(e.mm) }));
  const grip = tidy(s.grip);
  return { sheetW: upMm(s.w), sheetH: upMm(s.h), gripTop: grip, gripRight: grip, gripBottom: grip, gripLeft: grip, gapX: tidy(s.gapX), gapY: tidy(s.gapY),
    fit: false, rows: s.rows, cols: s.cols, extraRows: extra(s.extraRows), extraCols: extra(s.extraCols), rotate: '0' };     // the search lays the part as it is
};

/** A split plan whose strips need different print sheets or grids: a layout holds one, so each strip is applied on its own. */
export const stripsDiffer = (plan) => new Set(plan.strips.map((s) => JSON.stringify(stripSettings(s)))).size > 1;

/** The layout settings strip i of a plan sets (layoutdoc.js keys, mm). RangeError when a layout cannot hold it. */
export function planSettings(plan, i = 0) {
  const set = stripSettings(plan.strips[i]);
  if (set.cols > MAX_LINE || set.rows > MAX_LINE || set.cols * set.rows > MAX_COUNT) bad(`Too many ups for a layout grid (${MAX_LINE} a line, ${MAX_COUNT} in all), so it was not applied.`);
  return set;
}

/** The typed fields → autoplan.js's input and how many combinations it is. base: part and jumbo. RangeError with the reason. */
export function autoPlanInput(base, typed) {
  const input = { ...base, split: typed.split };
  for (const [key] of RANGES) input[key] = { min: num(typed[key].min), max: num(typed[key].max), step: num(typed[key].step) };
  for (const key of ['machineL', 'machineW']) {
    const v = String(typed[key]).trim() === '' ? 0 : num(typed[key]);
    if (!(v >= 0)) bad('Machine max: a size in cm, or leave both empty');
    input[key] = v;
  }
  if (typed.split) {
    const strips = num(typed.strips), stripStep = num(typed.stripStep);
    if (![2, 3, 4].includes(strips)) bad('Strips per side: 2, 3 or 4');
    if (!(stripStep >= 1)) bad('Strip step: 1 cm or more');
    // the cuts are listed to be counted: a long side with a fine step runs out of memory (about steps^(strips - 1) of them)
    const steps = Math.max(base.jumboL || 0, base.jumboW || 0, base.rollW || 0) / stripStep;
    if (steps ** (strips - 1) / [2, 12, 144][strips - 2] > MAX_CUTS) bad('Too many cuts to count: raise Strip step or lower Strips per side');
    Object.assign(input, { strips, stripStep });
  }
  return { input, total: countCombos(input) };
}

const size = (v) => v.toFixed(1);
const n = (v) => String(Math.round(v * 100) / 100);

/** One plan as the table's cells; a split plan has one line per strip in a cell. kind: 'sheet' | 'roll'. */
export function planCells(kind, plan) {
  const lines = (f) => plan.strips.map(f);
  const gap = (extra) => (extra.length ? ` + ${extra.map((e) => n(e.mm)).join(', ')}` : '');
  return [
    [kind === 'roll' ? 'Roll' : 'Sheet'],
    lines((s) => (s.size ? `${plan.side} strip ${n(s.size)} cm: ` : '') + `${size(s.w)} × ${size(s.h)}`),   // side: the jumbo side that is cut
    lines((s) => `${s.cols} × ${s.rows}`),
    lines((s) => `${n(s.gapX)}${gap(s.extraCols)} × ${n(s.gapY)}${gap(s.extraRows)}`),
    lines((s) => n(s.grip)),
    [kind === 'roll' ? `${size(plan.perMetre)} per m` : `${plan.parts} per jumbo`],
    [kind === 'roll' ? `${size(plan.unusedPct)} %` : `${Math.round(plan.waste)} cm²`],
  ];
}

const HEADS = ['Jumbo', 'Print size, cm', 'Ups', 'Gaps X × Y, mm', 'Grippers, mm', 'Parts', 'Wastage'];

/**
 * cfg: { layName, partName, partL, partW (mm), partArea (cm²), jumboL, jumboW, rollW (cm), gapX, gapY, grip (mm),
 * saved (the fields the layout holds), onTyped(fields), onApply(planSettings of the clicked row) }
 */
export function openAutoPlan(cfg) {
  if (document.querySelector('.autoplandlg')) return;
  const base = { partL: cfg.partL, partW: cfg.partW, partArea: cfg.partArea, jumboL: cfg.jumboL, jumboW: cfg.jumboW, rollW: cfg.rollW };
  const typed = autoPlanTyped(autoPlanDefaults(cfg), cfg.saved);
  const prevFocus = document.activeElement;
  let worker = null, ready = null, asked = false, last = null, frame = 0;

  const field = (testid, label, get, set) => {
    const input = h('input', { class: 'fld', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: get(), 'aria-label': label, 'data-testid': 'ap-' + testid });
    input.addEventListener('input', () => { set(input.value); count(); cfg.onTyped(typed); });
    return input;
  };
  const rangeRows = RANGES.flatMap(([key, label]) => [h('span', null, label),
    ...['min', 'max', 'step'].map((part) => field(`${key}-${part}`, `${label} ${part}`, () => typed[key][part], (v) => { typed[key][part] = v; }))]);
  const one = (key, label) => field(key, label, () => typed[key], (v) => { typed[key] = v; });
  const split = h('input', { type: 'checkbox', role: 'switch', class: 'swin', 'data-testid': 'ap-split', 'aria-label': 'Split the jumbo into strips' });
  const splitRow = h('div', { class: 'grid2', hidden: true },
    h('label', { class: 'field' }, 'Strips per side (max 4)', one('strips', 'Strips per side')),
    h('label', { class: 'field' }, 'Strip step, cm', one('stripStep', 'Strip step, cm')));
  split.checked = typed.split;
  splitRow.hidden = !typed.split;
  split.addEventListener('change', () => { typed.split = split.checked; splitRow.hidden = !split.checked; count(); cfg.onTyped(typed); });

  const jumbo = [cfg.jumboL > 0 && cfg.jumboW > 0 && `sheet ${n(cfg.jumboL)} × ${n(cfg.jumboW)} cm`, cfg.rollW > 0 && `roll ${n(cfg.rollW)} cm`].filter(Boolean).join(' · ');
  const left = h('div', { class: 'pd-left' },
    h('span', { 'data-testid': 'ap-part' }, `Part ${n(cfg.partL)} × ${n(cfg.partW)} mm (${cfg.partName})`),
    h('span', { 'data-testid': 'ap-jumbo' }, `Jumbo ${jumbo}`),
    h('div', { class: 'aprange' }, h('span'), h('span', { class: 'lbl' }, 'Min'), h('span', { class: 'lbl' }, 'Max'), h('span', { class: 'lbl' }, 'Step'), rangeRows),
    h('span', { class: 'lbl' }, 'Machine max print size, cm (empty = none)'),
    h('div', { class: 'grid2' }, h('label', { class: 'field' }, 'L', one('machineL', 'Machine max L, cm')), h('label', { class: 'field' }, 'W', one('machineW', 'Machine max W, cm'))),
    h('label', { class: 'row swrow' }, h('span', null, 'Split into strips'), split),
    splitRow);

  const countText = h('span', { 'data-testid': 'ap-count', 'aria-live': 'polite' });
  const warn = h('span', { class: 'lbl warn', role: 'alert', 'data-testid': 'ap-warn' });
  const body = h('tbody');
  const table = h('table', { class: 'aptable', 'data-testid': 'ap-table', 'aria-label': 'Best plans', hidden: true },
    h('thead', null, h('tr', null, HEADS.map((t) => h('th', { scope: 'col' }, t)))), body);
  const none = h('span', { class: 'lbl', 'data-testid': 'ap-none' }, 'Press Run to search.');
  const right = h('div', { class: 'pd-right' }, countText, warn, none, table);

  const bar = h('div', { class: 'pbar', role: 'progressbar', 'aria-label': 'Auto plan progress', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', style: 'flex:1;max-width:320px' }, h('i', { style: 'width:0%' }));
  const status = h('span', { class: 'mono', 'data-testid': 'ap-status' });
  const runBtn = h('button', { class: 'btn primary', type: 'button', 'data-testid': 'ap-run', onclick: () => run() }, 'Run');
  const stopBtn = h('button', { class: 'btn danger', type: 'button', 'data-testid': 'ap-stop', disabled: true, onclick: () => end('Stopped') }, 'Stop');

  const dlg = h('div', { class: 'pdlg autoplandlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Auto plan', 'data-testid': 'ap-dialog', 'data-state': 'idle' },
    h('div', { class: 'pd-head' }, h('h1', null, 'Auto plan'), h('span', { class: 'lbl' }, cfg.layName), h('span', { style: 'flex:1' }),
      h('button', { class: 'ib', type: 'button', 'aria-label': 'Close', onclick: () => close() }, '×')),
    h('div', { class: 'pd-body' }, left, right),
    h('div', { class: 'pd-footer' }, bar, status, h('span', { style: 'flex:1' }),
      h('button', { class: 'btn', type: 'button', 'data-testid': 'ap-close', onclick: () => close() }, 'Close'), stopBtn, runBtn));
  const back = h('div', { class: 'pdlg-back' }, dlg);

  /** The line under the fields: how many combinations, or why Run is off. */
  function count() {
    asked = false;
    runBtn.textContent = 'Run';
    try {
      ready = autoPlanInput(base, typed);
      countText.textContent = `${ready.total.toLocaleString('en-GB')} combinations`;
      warn.textContent = ready.total > WARN ? 'More than 1,000,000 combinations: this can take a long time.' : '';
    } catch (err) {
      ready = null;
      countText.textContent = '';
      warn.textContent = err.message;
    }
    runBtn.disabled = !ready || !!worker;
  }

  function paint() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!last) return;
    const pct = last.total ? Math.floor(last.done / last.total * 100) : 100;
    bar.firstChild.style.width = pct + '%';
    bar.setAttribute('aria-valuenow', String(pct));
    if (worker) status.textContent = `Searching… ${pct} %`;
    // the first cell is a button for the keyboard; its click reaches the row's
    const btn = (text, more) => h('button', { class: 'btn sm', type: 'button', disabled: !!worker, ...more }, text);
    // strips that differ: a button each in the first cell, and the row itself applies nothing
    const rows = ['sheet', 'roll'].flatMap((kind) => last[kind].map((plan) => {
      const each = stripsDiffer(plan);
      const mark = (t) => (each
        ? [h('div', null, t), ...plan.strips.map((_, k) => h('div', null, btn(`Strip ${k + 1}`, { title: `Apply strip ${k + 1} to the layout`, 'aria-label': `Apply strip ${k + 1}`, onclick: () => apply(plan, k) })))]
        : btn(t));
      return h('tr', each ? { 'data-kind': kind, class: 'apstrips' } : { 'data-kind': kind, title: 'Apply this plan to the layout', onclick: () => apply(plan) },
        planCells(kind, plan).map((cell, i) => h('td', null, cell.map((t) => (i ? h('div', null, t) : mark(t))))));
    }));
    body.replaceChildren(...rows);
    table.hidden = !rows.length;
    none.hidden = !!rows.length;
    none.textContent = worker ? 'Searching…' : 'No plan found.';
  }

  /** A row (or one strip's button) clicked. Not while the search runs: the rows change under the pointer. */
  function apply(plan, k) {
    if (worker) return;
    let set;
    try { set = planSettings(plan, k); } catch (err) { warn.textContent = err.message; warn.scrollIntoView({ block: 'nearest' }); return; }
    close();
    cfg.onApply(set);
  }

  /** The search is over: finished, stopped or failed. What was last posted stays in the table. */
  function end(why) {
    if (!worker) return;
    worker.terminate();
    worker = null;
    dlg.dataset.state = 'idle';
    stopBtn.disabled = true;
    for (const input of left.querySelectorAll('input')) input.disabled = false;
    runBtn.disabled = !ready;
    paint();
    status.textContent = why;
  }

  function run() {
    if (!ready || worker) return;
    if (ready.total > WARN && !asked) {
      asked = true;
      runBtn.textContent = 'Run anyway';
      warn.textContent = 'More than 1,000,000 combinations: this can take a long time. Press Run anyway to start.';
      return;
    }
    runBtn.textContent = 'Run';
    last = null;
    body.replaceChildren();
    table.hidden = true;
    none.hidden = false;
    none.textContent = 'Searching…';
    bar.firstChild.style.width = '0%';
    status.textContent = 'Searching…';
    const failed = (message) => end('Auto plan failed: ' + message);
    try {
      worker = new Worker('autoplan-worker.js', { type: 'module' });
    } catch (err) { status.textContent = 'Auto plan failed: ' + err.message; return; }
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'best') { last = m; if (!frame) frame = requestAnimationFrame(paint); } else if (m.type === 'done') end('Done'); else failed(m.error);
    };
    worker.onerror = (e) => failed(e.message || 'the worker did not start');
    dlg.dataset.state = 'running';
    runBtn.disabled = true;
    stopBtn.disabled = false;
    for (const input of left.querySelectorAll('input')) input.disabled = true;
    stopBtn.focus();
    worker.postMessage({ input: ready.input });
  }

  function close() {
    if (worker) { worker.terminate(); worker = null; }
    cancelAnimationFrame(frame);
    document.removeEventListener('keydown', onKey, true);
    back.remove();
    prevFocus?.focus?.();
  }
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };

  document.addEventListener('keydown', onKey, true);
  document.body.append(back);
  count();
  left.querySelector('input').focus();
}
