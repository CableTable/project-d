// sidecars.js — the files beside a drawing (drawing unit, balloons): read when it opens or is picked, written by Save.
import * as DU from './units.js';
import * as BAL from './balloons.js';
import { saveDefault, withExt } from './savepath.js';

export function makeSidecars({ state, note, renderStatus, renderEdit, paintOverlay, pathKey, download, balOf }) {
  // Drawing units use the same picked-file and disk-sidecar paths as balloons.
  function unitsAttach(d, text, path) {
    const unit = DU.decode(text);
    if (!unit) { d.unitsBlocked = path; note(path + ': could not read the drawing unit'); return; }
    d.drawingUnit = unit; d.unitsBlocked = null; renderStatus();
  }
  async function unitsLoad(d, path, name) {
    d.unitsName = name;
    const side = DU.sidecarPath(name), t = window.__TAURI__;
    if (path && t?.fs?.readTextFile) {
      const file = DU.sidecarPath(path);
      try {
        if (t.core) await t.core.invoke('grant_balloon_sidecar', { path });
        if (await t.fs.exists(file)) unitsAttach(d, await t.fs.readTextFile(file), file);
      } catch (err) { d.unitsBlocked = file; note(`${side}: could not be read (${err.message || err})`); }
    } else {
      const text = state.sidecars.get(side.toLowerCase());
      state.sidecars.delete(side.toLowerCase());
      if (text != null) unitsAttach(d, text, side);
    }
  }
  function unitsPicked(name, text) {
    const d = state.docs.find((x) => x.unitsName && DU.sidecarPath(x.unitsName).toLowerCase() === name.toLowerCase());
    if (d) unitsAttach(d, text, name);
    else { state.sidecars.set(name.toLowerCase(), text); note(`${name} read: open the drawing of the same name too`); }
  }
  async function unitsSave(d, path = d.path, name = d.name) {
    if (d.pdf) { path = d.openPath; name = d.pdf.name; }
    const unit = d.drawingUnit || DU.defaultUnit(d.raw?.header?.$INSUNITS), base = DU.defaultUnit(d.raw?.header?.$INSUNITS);
    const side = DU.sidecarPath(path || name), t = window.__TAURI__;
    if (d.unitsBlocked && pathKey(d.unitsBlocked) === pathKey(side)) throw new Error(side + ': unreadable drawing unit file; pick another name');
    if (path && t?.fs?.writeTextFile) {
      if (t.core) await t.core.invoke('grant_balloon_sidecar', { path });
      const exists = await t.fs.exists(side);
      if (exists && !DU.decode(await t.fs.readTextFile(side))) throw new Error(side + ': unreadable drawing unit file; pick another name');
      if (unit !== base) await t.fs.writeTextFile(side, DU.encode(unit));
      else if (exists) await t.fs.remove(side);
    } else if (unit !== base) download(side, DU.encode(unit));
    d.unitsDirty = false;
  }

  // -- the sidecar: <name>.pdballoons.json next to the file; read when the file opens, written by Save --
  /** The balloons that belong to a file just opened: in the app from the file next to it, in a browser from the .pdballoons.json picked or dropped with it. */
  async function balLoad(d, path, name) {
    await unitsLoad(d, path, name);
    d.balName = name;
    const side = BAL.sidecarName(name), t = window.__TAURI__;
    let text = null;
    if (path) d.balloonPath = BAL.sidecarPath(path);
    if (path && t && t.fs && t.fs.readTextFile) {
      try {
        if (t.core) {
          try { await t.core.invoke('grant_balloon_sidecar', { path }); }
          catch (err) { console.warn('Balloon file scope:', err); } // Recent files may already be readable through the static scope.
        }
        if (await t.fs.exists(d.balloonPath)) text = await t.fs.readTextFile(d.balloonPath);
      } catch (err) { d.balBlocked = true; note(side + ': could not be read (' + (err && err.message ? err.message : err) + ')'); return; }
    }
    else { text = state.sidecars.get(side.toLowerCase()) ?? null; state.sidecars.delete(side.toLowerCase()); }
    if (text != null) balAttach(d, text, side);
  }
  function balAttach(d, text, side) {
    const r = BAL.decode(text);
    if (r.error) { d.balBlocked = true; note(`${side}: ${r.error}`); return; }       // balSave must not write over a file that could not be read
    d.balBlocked = false; d.balloons = r.set; d.balSaved = r.set;
    renderEdit(); paintOverlay();
    note(`${side}: ${r.set.items.length} ${r.set.items.length === 1 ? 'balloon' : 'balloons'}` + (r.dropped ? `, ${r.dropped} unreadable ones left out` : ''));
  }
  /** Where the sidecar goes: next to the file it was opened from; a picture opened without a path asks once (in the app). */
  const balPath = (d) => d.balloonPath || (d.path ? BAL.sidecarPath(d.path) : null);
  /** Writes the sidecar if the balloons changed since it was read or written. ask: the app may ask where (for a file with no path yet). */
  async function balSave(d, ask = true) {
    const set = balOf(d), t = window.__TAURI__;
    if (set === d.balSaved || (!set.items.length && set.size == null && !d.balSaved)) return;
    const text = BAL.encode(set, { source: d.balName || d.name, pages: d.pdf ? d.pdf.pages : 1 });
    try {
      if (t && t.fs && t.fs.writeTextFile) {
        let path = d.balBlocked ? null : balPath(d);
        if (!path) {
          if (!ask || !t.dialog || !t.dialog.save) return;
          path = await t.dialog.save({ defaultPath: saveDefault(BAL.sidecarName(d.balName || d.name), d.path || d.openPath), filters: [{ name: 'Balloons', extensions: ['json'] }] });
          path = path && await withExt(t, path, 'json');
          if (!path) { note('The balloons are still unsaved'); return false; }
          d.balloonPath = String(path); d.balBlocked = false;
        }
        await t.fs.writeTextFile(path, text);
        note('Saved the balloons to ' + path);
      } else download(BAL.sidecarName(d.balName || d.name), text);
      d.balSaved = set;
    } catch (err) { note('Saving the balloons failed: ' + (err && err.message ? err.message : err)); return false; }
  }

  /** Balloon files first, so a drawing picked together with its balloons finds them waiting. */
  const balFirst = (files) => [...files].sort((a, b) => Number(BAL.isSidecar(b.name) || DU.isSidecar(b.name)) - Number(BAL.isSidecar(a.name) || DU.isSidecar(a.name)));
  /** A .pdballoons.json picked or dropped (a browser cannot look next to the file): kept for its drawing, or given to the open tab it belongs to. */
  function balPicked(name, text) {
    state.sidecars.set(name.toLowerCase(), text);
    const d = state.docs.find((x) => x.balName && BAL.sidecarName(x.balName).toLowerCase() === name.toLowerCase() && !balOf(x).items.length);
    if (d) { balAttach(d, text, name); state.sidecars.delete(name.toLowerCase()); return; }
    note(`${name} read: it goes with the drawing of the same name. Open that too`);
  }

  return { unitsPicked, unitsSave, balLoad, balSave, balFirst, balPicked };
}
