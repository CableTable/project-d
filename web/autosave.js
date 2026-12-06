// autosave.js — copies of unsaved work kept inside the app, and the offer to bring them back. The pure store is recovery.js.
import { h } from './dom.js';
import * as Ed from './edit.js';
import * as DU from './units.js';
import * as BAL from './balloons.js';
import * as PS from './pdf-sheets.js';
import * as LD from './layoutdoc.js';
import * as RC from './recovery.js';
import { flatten } from './drawing.js';
import { writeDxfSteps, newDoc } from './dxf-write.js';
import { baseName } from './savepath.js';
import { readTitleBlock, readPrintData } from './pdf-export.js';
import { preloadPictures, docImages } from './pictures.js';

// app.js's own functions and state, set once by initAutosave (before the first autosave round and the recovery offer).
let state, uid, note, balOf, rawForSave, curDoc, showDoc, readDrawing, tabFields, addTab, pathKey, openPdf, dropPageCaches;
export function initAutosave(deps) {
  ({ state, uid, note, balOf, rawForSave, curDoc, showDoc, readDrawing, tabFields, addTab, pathKey, openPdf, dropPageCaches } = deps);
}

// ---- autosave and recovery (TODO 32) ----
// Every 2 minutes a copy of each tab or PDF sheet with unsaved changes is kept inside the app (recovery.js, IndexedDB): the text Save would write,
// with the tab's name, path and kind. A copy goes when the tab is saved or closed. At start-up, copies left over (a crash, a power cut)
// are offered back. Nothing here ever blocks: if storage fails the app simply goes on without recovery.
// ?autosave=<ms> in the page address sets another interval (the browser test uses it); 120000 (2 minutes) otherwise.
let autosaving = false;
export function dropCopy(d) {
  const r = d.recovery;
  if (!r) return;
  r.autoEnts = r.autoBlocks = r.autoLayers = r.autoDxf = null;
  if (!r.hasCopy) return;
  r.hasCopy = false;
  return RC.removeCopy(r.rid).catch(() => {});
}
/** The window is closing: no new autosave round, and a copy still being written finishes first, so it is deleted too (up to 2 s). */
let dropping = false;
export async function dropCopiesNow(docs) {
  dropping = true;
  for (let i = 0; autosaving && i < 100; i++) await new Promise((r) => setTimeout(r, 20));
  return Promise.all(docs.flatMap(PS.pageStates).map(dropCopy));
}
/** The steps of writeDxfSteps in idle slices of at most 8 ms (150k entities: 0.5 s in one task, TODO 237b); resolves with what they return, rejects with what they throw. */
const writeIdle = (doc, opts) => new Promise((resolve, reject) => {
  const steps = writeDxfSteps(doc, opts), slice = (deadline) => {
    const start = performance.now();
    try {
      let r;
      while (!(r = steps.next()).done) if ((!deadline.didTimeout && deadline.timeRemaining() < 1) || performance.now() - start > 8) return requestIdleCallback(slice, { timeout: 200 });
      resolve(r.value.text);
    } catch (e) { reject(e); }
  };
  requestIdleCallback(slice, { timeout: 200 });
});
/** One round: copy changed tabs and PDF sheets; drop copies that have been saved. */
export async function autosaveNow() {
  if (autosaving || dropping) return;
  autosaving = true;
  try {
    for (const d of state.docs.slice()) {
      if (d.pdf?.busy) continue;
      if (!PS.hasChanges(d)) { await Promise.all(PS.pageStates(d).map(dropCopy)); continue; }
      for (const n of d.pdf ? PS.sheetNumbers(d.pdf) : [null]) {
        const page = PS.pageState(d, n);
        if (!page || (!page.raw && !page.lay && !balOf(d).items.some((it) => it.sheet === (n ?? 1)))) continue;
        if (!page.dirty) { await dropCopy(page); continue; }
        // Shared with the kept page so an in-flight copy still belongs to it after switching sheets.
        const r = page.recovery || (page.recovery = { rid: uid() + (n == null ? '' : `-sheet${n}`) });
        const raw = page.raw, titleBlock = d.titleBlock, tab = state.docs.indexOf(d);
        const balloons = d.balloons ? BAL.encode(balOf(d), { source: d.balName || d.name, pages: d.pdf ? d.pdf.pages : 1 }) : null, unit = d.drawingUnit || null;
        if (!page.lay && r.autoTab === tab && r.autoEnts === raw?.entities && r.autoBlocks === raw?.blocks && r.autoLayers === raw?.layers && r.autoGroups === raw?.groups && r.autoLtypes === raw?.ltypes && r.autoHeader === raw?.header && r.autoTitle === titleBlock && r.autoBalloons === balloons && r.autoUnit === unit) continue;        // a drawing's state is replaced at every change: same one, same tab index, same copy
        let dxf, saved;
        try { saved = rawForSave({ ...page, raw: raw || newDoc(), titleBlock }); dxf = await writeIdle(saved, { escapeUnicode: true, extents: page.lay || !page.fl ? null : page.fl.boxes.model }); } catch (e) { console.warn('Autosave: could not write', page.name, e); continue; }
        if (dropping) return;                                                                          // the window closed while the slices ran: its copies are already dropped
        if (page.lay && r.hasCopy && r.autoTab === tab && r.autoDxf === dxf && r.autoBalloons === balloons && r.autoUnit === unit) continue;                    // a layout: the same text, balloons, unit and tab index as the last copy
        const name = n == null ? page.name : `${d.pdf.name} sheet ${n}`;
        await RC.saveCopy({ id: r.rid, name, path: page.path || null, openPath: d.openPath || null, pdfPages: d.pdf?.pages || null, pdfHash: d.pdf?.hash || null, kind: page.lay ? 'layout' : 'drawing', dxf, t: Date.now(),
          tab, sheet: n, balloons, unit, saved: !!page.saved, fromFile: !!d.fromFile, fromPdf: d.fromPdf || null, acceptedLoss: !!page.acceptedLoss, pics: docImages(saved).filter((e) => e.r?.px) });
        r.hasCopy = true; r.autoTab = tab; r.autoBalloons = balloons; r.autoUnit = unit; if (page.lay) r.autoDxf = dxf;
        if (!page.lay) { r.autoEnts = raw?.entities; r.autoBlocks = raw?.blocks; r.autoLayers = raw?.layers; r.autoGroups = raw?.groups; r.autoLtypes = raw?.ltypes; r.autoHeader = raw?.header; r.autoTitle = titleBlock; }
        if (!state.docs.includes(d) || !PS.pageState(d, n)?.dirty || (d.pdf && !PS.sheetNumbers(d.pdf).includes(n))) await dropCopy({ recovery: r }); // closed, saved or deleted while writing
      }
    }
  } catch (err) { console.warn('Autosave failed:', err); } finally { autosaving = false; }
}
/** The Recover / Discard question. → 'recover', 'discard' or null (Esc: ask again next time). */
export function askRecover(text, copies) {
  return new Promise((resolve) => {
    const rec = h('button', { class: 'btn primary', type: 'button', 'data-testid': 'recover-ok' }, 'Recover');
    const dis = h('button', { class: 'btn', type: 'button', 'data-testid': 'recover-discard' }, 'Discard');
    const dlg = h('div', { class: 'pop-dialog', role: 'dialog', 'aria-label': 'Recover unsaved work', 'data-testid': 'recover-dialog' },
      h('strong', { 'data-testid': 'recover-text' }, text),
      h('span', { class: 'lbl' }, 'The app kept these copies itself, from before it closed without saving. Your files are not touched.'),
      h('ul', { class: 'reclist' }, copies.map((c) => h('li', null, c.name + ' (' + c.kind + ', ' + RC.timeText(c.t) + ')'))),
      h('div', { class: 'row end' }, dis, rec));
    const back = h('div', { class: 'pop-back', 'data-testid': 'recover-back' }, dlg);
    const finish = (v) => { back.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); } };
    rec.addEventListener('click', () => finish('recover')); dis.addEventListener('click', () => finish('discard'));
    document.addEventListener('keydown', onKey, true);
    document.body.append(back);
    rec.focus();
  });
}
/** One copy back as a tab marked unsaved, with its old name and path (so Save works as before). */
export async function recoverOne(c, target = null) {
  try {
    const r = await readDrawing(new TextEncoder().encode(c.dxf).buffer);
    if (!r.ok) return false;
    if (c.pics?.length) {
      const images = docImages(r.doc).filter((e) => /^drawing-(img|page)\d+\.png$/.test(e.r.file));
      if (images.length === c.pics.length) images.forEach((e, i) => { e.r.px = c.pics[i].r.px; });
      else r.doc.entities.push(...c.pics); // 305a recovery copies predate IMAGE output.
      r.result = flatten(r.doc); await preloadPictures(r.result.items);
    }
    const lay = c.kind === 'layout' ? LD.layoutFromRaw(r.doc, c.name) : null;
    const openPath = (target ? c.openPath : null) || (c.saved ? null : c.path); // a fallback drawing tab must not claim the PDF (openBytes would call it "already open")
    const doc = lay ? { name: c.name, path: c.path, openPath, dirty: true, lay, titleBlock: readTitleBlock(r.doc), printData: readPrintData(r.doc), fromFile: c.fromFile, saved: c.saved }
      : { name: c.name, path: c.path, openPath, dirty: true, saved: c.saved, fromPdf: c.fromPdf || undefined, acceptedLoss: c.acceptedLoss, ...tabFields(r.doc, r.result) };
    if (lay) lay.name = c.name;
    if (c.balloons) {
      const b = BAL.decode(c.balloons);
      if (!b.error) doc.balloons = { ...b.set, items: b.set.items.filter((it) => it.sheet === (c.sheet ?? 1)).map((it) => ({ ...it, sheet: target ? (c.sheet ?? 1) : 1 })) };
    }
    if (DU.UNITS.includes(c.unit)) { doc.drawingUnit = c.unit; doc.unitsDirty = true; }
    doc.recovery = { rid: c.id, hasCopy: true };                              // the copy stays until the tab is saved or closed
    if (target) {
      doc.name = c.path ? c.path.split(/[\\/]/).pop() : baseName(target.pdf.name) + '.dxf';
      doc.hist = Ed.createHistory();
      if ((c.sheet ?? 1) === target.pdf.page) { Object.assign(target, PS.pageFields(doc), { titleBlock: doc.titleBlock }); dropPageCaches(target); }
      else { const states = target.pdf.states || (target.pdf.states = new Map()); states.set(c.sheet ?? 1, PS.pageFields(doc)); }
      if (doc.balloons) target.balloons = PS.restoreBalloons(balOf(target), doc.balloons, c.sheet ?? 1, true);
      if (DU.UNITS.includes(c.unit)) { target.drawingUnit = c.unit; target.unitsDirty = true; }
      return true;
    }
    state.panel = 'main';
    addTab(doc);
    return true;
  } catch (err) { console.warn('Recover failed for', c.name, err); return false; }
}
/** Is this the only window? Two windows share one recovery store, so a second one must not offer (or discard) the first one's live copies.
 *  The lock is held for as long as the window lives. */
export function ownsRecovery() {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((resolve) => navigator.locks.request('pd-app', { ifAvailable: true }, (lock) => { resolve(!!lock); return lock ? new Promise(() => {}) : undefined; }));
}
export async function offerRecovery() {
  let copies;
  try { copies = RC.cleanCopies(await RC.loadCopies()); } catch { return; }
  if (!copies.length) return;
  const choice = await askRecover(RC.recoverPrompt(copies), copies);
  if (choice === 'discard') { try { await RC.clearCopies(); } catch { /* ignore */ } note('Discarded the recovery copies'); return; }
  if (choice !== 'recover') return;
  let n = 0, picture = false;
  const pdfs = new Map(), reasons = new Set();
  for (const c of copies) {
    if (c.fromPdf && c.openPath) {
      const key = pathKey(c.openPath);
      if (!pdfs.has(key)) {
        const group = copies.filter((it) => it.fromPdf && it.openPath && pathKey(it.openPath) === key);
        let doc = null;
        try {
          const t = window.__TAURI__;
          doc = await openPdf(c.fromPdf, await t.fs.readFile(c.openPath), c.openPath, group);
        } catch (err) {
          let missing = false;
          try { missing = await window.__TAURI__?.fs?.exists?.(c.openPath) === false; } catch { /* an existence check can also be denied */ }
          reasons.add(`source PDF ${missing ? 'not found' : err.message === 'source PDF changed' ? 'changed' : 'could not be read'}: recovered as a drawing`);
        }
        pdfs.set(key, doc);
      }
      const doc = pdfs.get(key);
      if (doc) { if (await recoverOne(c, doc)) n++; continue; }
    }
    if (await recoverOne(c)) {
      n++;
      const d = curDoc();
      if (!d.lay && balOf(d).items.length && !d.raw.entities.length) picture = true;
    }
  }
  showDoc();
  note((n === copies.length ? `Recovered ${n} unsaved ${n === 1 ? 'drawing' : 'drawings'}. Save them to keep the changes` : `Recovered ${n} of ${copies.length}. The rest could not be read`) + (picture ? '. Balloons kept. Open the PDF or picture again for the background picture' : '') + [...reasons].map((reason) => '. ' + reason).join(''));
}
