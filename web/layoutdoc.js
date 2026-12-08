// layoutdoc.js — pure: the layout (its own tab), its parts, and how it is kept in a .dxf (no DOM, no files) — layoutdoc.test.mjs.
//
// A layout is  { name, s, parts, placed }:
//   s       the sheet and step-and-repeat settings (DEFAULTS): size, grippers, marks, gaps, extra gaps, rotate, align,
//           Fit to sheet / rows / columns, and gridPart (the id of the part the step-and-repeat grid is made of; null = no grid)
//   parts   { id: part } — every part the layout uses; a part is apply.js partFromDrawing's result plus id and fl (what is drawn)
//   placed  [{ partId, x, y, rot, mirrorX, mirrorY }] — parts placed one by one (sheet mm, y up, 0,0 at the bottom-left; see apply.js)
// The grid is not stored: it is worked out from s and the grid part, so it is always what the panel says. The placed parts
// of the layout, all together, are placedAll(): the grid's copies first (src 'grid'), then s.placed (src 'loose', i = its index).
//
// In the file: the sheet outline on "Sheet", the parts on "Parts" (one block per part, one INSERT per placed part, a mirror is
// a negative scale), marks on "Marks" — what any CAD app shows. The settings and the placed parts also travel in a block named
// PD_LAYOUT that nothing inserts: a few TEXT entities, each holding up to 200 characters of base64 of a JSON text. Other CAD
// apps ignore (or at most list) an unused block; our reader (drawing.js readDxf) keeps it, and layoutFromRaw() reads it back.
import { readDxf, flatten, ownBlock, mapply } from './drawing.js';
import { writeDxf, text as dxfText, addBlock, addEntities, newDoc, insert } from './dxf-write.js';
import { explodeInsert, explodeDimension, explodeSelection } from './explode.js';
import { unitFactor, startHidden } from './doc.js';
import { markGeometry, MAX_LINE, gripOf } from './layout.js';
import { buildLayoutDoc, gridPlacements, placedBox, partFromDrawing, placement1, placedMat, GRID_KEYS, gridSig, gridLayout, hullOf } from './apply.js';
import { keepOnly, newLayerName, DIM_LAYER, DIM_BLOCK, LDR_BLOCK, dimTag, freeNameWithPrefix } from './edit.js';
import { followDimensions } from './linked-dimensions.js';
import { isDimPart, dimName, isSettled, bakeBlock, turnedTag, freeBlockName } from './layoutdim.js';
import { cleanGuides } from './guides.js';
import { TITLE_BLOCK, PRINT_BLOCK } from './pdf-export.js';
import { titlePartOf, titleAuto, titleValues, withTitleValues } from './titleblock.js';
import { colourKey, withColour, widthKey, withWidth } from './props.js';
import { renameLayer, layerUseMap } from './objects.js';
import { outlinePoints, translate, r6 } from './place.js';

export const LAYOUT_BLOCK = 'PD_LAYOUT';
const CHUNK = 200;

export const DEFAULTS = Object.freeze({
  sheetW: 1000, sheetH: 700, gripTop: 0, gripRight: 0, gripBottom: 0, gripLeft: 0,
  crop: false, reg: false, gapX: 5, gapY: 5, rotate: '0', align: 'centre',
  fit: true, rows: 1, cols: 1, extraRows: [], extraCols: [], gridPart: null,
  guides: [], guidesShow: true, guidesLock: false,       // guidelines (guides.js): per layout, saved with it
  attmode: 1,
  jumboL: 0, jumboW: 0, rollW: 0,                        // the jumbo sheet (L x W) and jumbo roll (width) the print sheets are cut from, cm (0 = none)
  rollLen: 0,                                            // a typed roll length, cm: what its unused width wastes (0 = none)
  roundedPrintSize: null,                               // edited L / W (cm), tied to the print size needed when typed
  stripCut: null,                                        // how an Auto plan row cut the jumbo into strips (printsize.js stripView), or null
});
export const SETTING_KEYS = Object.keys(DEFAULTS);

/** A fresh settings object (its lists are its own). */
export const newSettings = (over = {}) => ({ ...DEFAULTS, extraRows: [], extraCols: [], guides: [], ...over });

/** An empty layout. */
export const newLayout = (name) => ({ name, s: newSettings(), parts: {}, placed: [], grids: {} });

const hasAttributes = (raw) => [raw.entities, ...Object.values(raw.blocks).map((b) => b.entities)].some((ents) => ents.some((e) => e.kids?.some((a) => a.type === 'ATTRIB')));

/** Refresh attribute visibility without changing a part's placement or reference box. */
export function refreshAttributes(lay) {
  for (const [id, part] of Object.entries(lay.parts)) {
    if (!part.raw || +(part.raw.header.$ATTMODE ?? 1) === lay.s.attmode) continue;
    const raw = { ...part.raw, header: { ...part.raw.header, $ATTMODE: String(lay.s.attmode) } };
    lay.parts[id] = { ...part, raw, fl: hasAttributes(raw) ? flatten(raw) : part.fl };
  }
}

// ---------------------------------------------------------------- layout objects
// A layout object (a line, circle… drawn on the sheet) is held as a part with part.obj = true: one entity, in sheet mm, placed at its
// own extents' corner. So select, snap, Move / Copy / Rotate / Scale / Mirror / Array, paint and Undo are the placed parts' code.
// In the file it is a plain entity on its layer (the placement is baked in with Explode's maths); Sheet, Marks and Parts are ours.

export const RESERVED_LAYERS = ['Sheet', 'Marks', 'Parts'];
export const isReserved = (name) => RESERVED_LAYERS.some((n) => n.toLowerCase() === String(name).toLowerCase());
/** The layers of the layout's objects (a raw layer table: name → def); an old layout has just "0". */
export function layersOf(lay) {
  if (!lay.layers) lay.layers = newDoc(4).layers;
  return lay.layers;
}
/** A layout object from one entity (sheet mm; `layers` is the layer table; `blocks`: the one a dimension's INSERT names), or null when it has no extents. */
export function objectPart(id, name, ent, layers, header = {}, blocks = {}) {
  const raw = { header: { ...header }, layers, ltypes: {}, blocks, entities: [{ ...ent, ps: false }] };
  let drawing = raw;
  if (ent.type === 'DIMENSION' && !ownBlock(blocks, String(ent.r.v[ent.r.c.indexOf(2)] || '').trim())) {
    try { drawing = { ...raw, entities: explodeDimension(ent, raw) }; } catch { return null; }
  }
  const fl = flatten(drawing), shown = flatten({ ...drawing, header: { ...drawing.header, $ATTMODE: '1' }, layers: { ...layers, ...(layers[ent.layer] && { [ent.layer]: { ...layers[ent.layer], off: false, frozen: false } }) } });       // the box includes off-layer objects and ignores the attribute display mode (invisible attributes stay out)
  const box = shown.boxes && shown.boxes.model;
  if (!box || !(box[2] >= box[0]) || !(box[3] >= box[1])) return null;
  return { id, name, raw, space: 0, factor: 1, box, w: box[2] - box[0], h: box[3] - box[1], fl, off: startHidden(fl), src: '', obj: true };
}
/** A new object's placement: its extents' lower-left corner is where the entity already is. */
export const objectPlacement = (part) => placement1(part.id, part.box[0], part.box[1]);
/** A placed object as plain entities (its placement baked in), or null when Explode cannot carry that kind (it is then kept as a block). */
function bakeObject(part, p, withBlocks = false) {
  if (isDimPart(part)) return isSettled(part, p) ? [part.raw.entities[0]] : null;       // a dimension is settled (settleDims) before it is baked
  if (part.raw.entities[0].type === 'DIMENSION') return isSettled(part, p) ? [part.raw.entities[0]] : null;
  const e = part.raw.entities[0], mini = newDoc(4), k = p.sc || 1, sx = (p.mirrorX ? -1 : 1) * k, sy = (p.mirrorY ? -1 : 1) * k;
  mini.layers = part.raw.layers;
  if (withBlocks) mini.blocks = { ...part.raw.blocks };       // a block object: its INSERT bakes to one INSERT (the file keeps it as a block: layoutRaw bakes without)
  addBlock(mini, 'O', [e], [part.box[0], part.box[1]]);
  const had = Object.keys(mini.blocks).length;
  try {
    const r = explodeInsert(insert('O', p.x, p.y, { layer: e.layer, rot: p.rot || 0, ...(sx !== 1 || sy !== 1 ? { sx, sy } : {}) }), mini);
    const width = widthKey(e);
    if (r.entities.length === 1 && typeof width === 'number' && ['LWPOLYLINE', 'POLYLINE'].includes(e.type)) {
      r.entities[0] = withWidth(r.entities[0], e.scaleWithObject ? width * k : width) || r.entities[0];
    }
    if (e.scaleWithObject && e.lw > 0) r.entities = r.entities.map((ent) => ({ ...ent, lw: Math.max(1, Math.round(e.lw * k)) }));
    return Object.keys(r.blocks).length === had ? r.entities : null;       // a block Explode had to make (a sheared array) is not in the objects' drawing
  } catch { return null; }
}

// Trim / Extend / Fillet / Offset on layout objects run the drawing tab's code on objectDoc(): the objects as one little drawing (sheet mm,
// one entity per placed object); what they leave is objectCommit()ed back as objects. Placed parts are not in it.
const bakedCache = new WeakMap();      // part → Map(placement key → entity): the same entity each time, so a command can hold on to it between two steps
const bakeKey = (p) => [p.x, p.y, p.rot || 0, p.sc || 1, p.mirrorX ? 1 : 0, p.mirrorY ? 1 : 0].join('|');
function bakedEntity(part, p) {
  let byKey = bakedCache.get(part);
  if (!byKey) bakedCache.set(part, byKey = new Map());
  const key = bakeKey(p);
  if (!byKey.has(key)) { const ents = bakeObject(part, p, true); byKey.set(key, ents && ents.length === 1 && !isDimPart(part) ? { ...ents[0], ps: false } : null); }       // (a dimension is not in the objects' drawing)
  return byKey.get(key);
}
/** What objectDoc() would be made of, as text: when it is the same, so is the drawing (and the entities in it). `skip(partId)` leaves an object out (hidden). */
export const objectSig = (lay, skip) => lay.placed.map((p) => { const part = lay.parts[p.partId]; return part && part.obj && !skip(p.partId) ? `${p.partId}|${bakeKey(p)}${p.lock ? 'L' : ''}` : '-'; }).join(';') + '#' + lay.s.attmode;
/** The layout's objects as a drawing: { raw, fl, off, at (entity → its index in lay.placed), lockedEnts }. An object Explode cannot carry is left out. */
export function objectDoc(lay, skip = () => false) {
  const entities = [], at = new Map(), lockedEnts = new Set(), blocks = Object.create(null), back = new Map();       // back: placed index → { name in this drawing → the part's own block name }
  lay.placed.forEach((p, i) => {
    const part = lay.parts[p.partId];
    let ent = part && part.obj && !skip(p.partId) ? bakedEntity(part, p) : null;
    if (!ent) return;
    const used = ent.type === 'INSERT' ? blocksUsed(part.raw.blocks, [ent]) : {};
    // A grip edit maps the names back (objectReplace, through `back`): the part keeps its own block names.
    const taken = new Map([...Object.keys(used), ...Object.keys(blocks)].map((n) => [n.toLowerCase(), n]));
    const names = new Map(Object.keys(used).map((n) => [n, taken.get(n.toLowerCase())]));
    const repoint = (e) => retarget(e, names), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    let changed;
    do {
      changed = false;
      for (const [n, b] of Object.entries(used)) {
        const cur = names.get(n), want = { ...b, entities: b.entities.map(repoint) }, low = n.toLowerCase();
        if (same(blocks[cur], want)) continue;
        const hit = Object.keys(blocks).find((k) => (k.toLowerCase() === low || (k.toLowerCase().startsWith(low + '_') && /^\d+$/.test(k.slice(low.length + 1)))) && same(blocks[k], want));       // a copy made for this block before: reuse it
        if (hit) {
          if (!blocks[cur] && cur !== n) taken.delete(cur.toLowerCase());
          names.set(n, hit); changed = true;
        } else if (blocks[cur]) {
          let name, suffix = 2;
          do { name = `${n}_${suffix++}`; } while (taken.has(name.toLowerCase()));
          names.set(n, name); taken.set(name.toLowerCase(), name); changed = true;
        }
      }
    } while (changed);
    const inverse = new Map([...names].filter(([n, m]) => n !== m).map(([n, m]) => [m, n]));
    if (inverse.size) back.set(i, inverse);
    for (const [n, b] of Object.entries(used)) {
      const name = names.get(n), ents = b.entities.map(repoint);
      blocks[name] ??= name === n && ents.every((e, k) => e === b.entities[k]) ? b : { ...b, entities: ents };
    }
    ent = repoint(ent);
    if (at.has(ent)) ent = { ...ent };            // an exact copy on top of it: an entity of its own
    entities.push(ent); at.set(ent, i);
    if (p.lock) lockedEnts.add(ent);
  });
  const raw = { header: { $ATTMODE: String(lay.s.attmode) }, layers: layersOf(lay), ltypes: {}, blocks, entities }, fl = flatten(raw);
  return { raw, fl, off: startHidden(fl), at, lockedEnts, back };
}

/** Quick Select / Select similar: Layout objects only, with indices mapped back to placedAll() (parts survive Append). */
export function objectSelection(lay, placed, selected, skip = () => false) {
  const entities = [], at = [], scope = [], fromPlaced = new Map(), layers = layersOf(lay);
  placed.forEach((p, i) => {
    const part = lay.parts[p.partId];
    if (p.src !== 'loose' || !part?.obj) return;
    const source = part.raw.entities[0], e = source.type === 'INSERT' ? source : bakedEntity(part, p) || source;
    const k = entities.length, layer = layers[e.layer];
    entities.push(e); at.push(i); fromPlaced.set(i, k);
    const hidden = part.fl.layers.some((l, n) => l.name === e.layer && part.off?.has(n));
    if (!skip(p.partId) && !hidden && !p.lock && !layer?.off && !layer?.frozen && !(layer?.flags & 4)) scope.push(k);
  });
  return { entities, layers, scope, selection: new Set(selected.map((i) => fromPlaced.get(i)).filter((i) => i != null)), factor: 1,
    apply: (indices, append = false) => [...new Set([...(append ? selected : []), ...indices.map((i) => at[i])])] };
}
const OBJ_NAMES = { LINE: 'Line', ARC: 'Arc', CIRCLE: 'Circle', LWPOLYLINE: 'Polyline', POLYLINE: 'Polyline', ELLIPSE: 'Ellipse', SPLINE: 'Spline', SOLID: 'Solid', MTEXT: 'Text' };
/** What a command left of objectDoc(lay) (`entities`): objects whose entity is gone are removed (and their part, if nothing else is placed from it), each new entity becomes an object. */
export function objectCommit(lay, view, entities, newId, heir, blocks = view.raw.blocks) {       // heir: the entity of `view` whose group, lock and place a joined result takes; blocks: where a new INSERT's blocks are (the command's result)
  const have = new Set(entities), gone = new Set(), layers = layersOf(lay);
  for (const [e, i] of view.at) if (!have.has(e)) gone.add(i);
  const perPiece = heir instanceof Map, heirOf = (e) => (perPiece ? heir.get(e) : heir);       // a Map (new entity -> the entity it came from): each piece takes its own source's group, lock and place
  const atOf = (e) => { const a = view.at.get(heirOf(e)); return gone.has(a) ? a : !perPiece && gone.size === 1 ? [...gone][0] : -1; };       // split pieces inherit the source member's group and lock, as a single replacement does
  const was = lay.placed, inserted = [], nameAt = new Map([...gone].map((i) => [i, lay.parts[was[i].partId]?.name]));       // names before the unused parts go
  lay.placed = lay.placed.filter((_, i) => !gone.has(i));
  const used = new Set(lay.placed.map((p) => p.partId));
  for (const [id, part] of Object.entries(lay.parts)) if (part.obj && !used.has(id)) delete lay.parts[id];
  const names = new Set(Object.values(lay.parts).map((p) => p.name));
  for (const e of entities) {
    if (view.at.has(e)) continue;
    const oneAt = atOf(e), one = was[oneAt], oneName = nameAt.get(oneAt), back = view.back?.get(oneAt);       // back: the part's own block names, as objectReplace
    const base = oneAt - [...gone].filter((i) => i < oneAt).length;       // where oneAt lands once the gone ones are removed
    e.ps = false;
    const own = Object.create(null);       // a new block object keeps its blocks, under the part's own names
    if (e.type === 'INSERT') for (const [n, b] of Object.entries(blocksUsed(blocks, [e]))) own[back?.get(n) ?? n] = back ? { ...b, entities: b.entities.map((x) => retarget(x, back)) } : b;
    const kept = back ? retarget(e, back) : e, combined = e.type === 'INSERT' && /^combined /i.test(String(e.r.v[e.r.c.indexOf(2)]).trim());
    const reuse = one && oneName && !names.has(oneName) && !combined && !/^combined/i.test(oneName);       // a Combined result and the pieces of one get names of their own
    const part = objectPart(newId(), reuse ? oneName : nextName(combined ? 'Combined' : OBJ_NAMES[e.type] || 'Object', names), kept, layers, {}, own), pl = part && objectPlacement(part);
    if (!part) continue;
    if (one) Object.assign(pl, one.g ? { g: one.g } : {}, one.lock ? { lock: true } : {});
    names.add(part.name); lay.parts[part.id] = part;
    if (one) { lay.placed.splice(base + inserted.filter((b) => b <= base).length, 0, pl); inserted.push(base); } else lay.placed.push(pl);
    bakedCache.set(part, new Map([[bakeKey(pl), kept]]));
  }
}

/** A placed part's loose entities (sheet mm) with its placement baked in, one level (a block or dimension inside stays one INSERT): { entities, blocks }. Throws when a member cannot be carried. */
export function explodePart(part, p, burst = false) {
  const mini = newDoc(4), f = part.factor || 1, k = p.sc || 1, sx = (p.mirrorX ? -1 : 1) * f * k, sy = (p.mirrorY ? -1 : 1) * f * k;
  mini.layers = part.raw.layers; mini.blocks = { ...part.raw.blocks };
  let entities = part.raw.entities.filter((e) => (e.ps ? 1 : 0) === part.space), messages = [];
  if (part.obj) {
    const r = explodeSelection({ ...part.raw, entities }, new Set([0]), new Set(), burst);
    if (r.errors.length) throw new Error(r.errors.join('; '));
    if (!r.exploded) return { entities: [], blocks: mini.blocks, messages };
    entities = r.entities; mini.blocks = r.blocks; messages = r.messages;
  }
  addBlock(mini, 'PD_PART', entities, [part.box[0], part.box[1]]);
  return { ...explodeInsert(insert('PD_PART', p.x, p.y, { layer: '0', rot: p.rot || 0, ...(sx !== 1 || sy !== 1 ? { sx, sy } : {}) }), mini), messages };       // layer 0 stays layer 0, as AutoCAD
}
/** Blocks, hatches and native dimensions are also explodable when they are loose layout objects. */
export const canExplodeObject = (part) => !!part?.obj && ['HATCH', 'DIMENSION', 'INSERT'].includes(part.raw.entities[0]?.type);
/** Explode the placed parts at `idxs` (indexes in lay.placed; layout objects and locked parts stay): each becomes its loose entities as layout objects, in its slot, on the part's layers (added to the layout when missing).
 * → { done (parts exploded), pieces (indexes in lay.placed of the new objects), errors } */
export function explodePlaced(lay, idxs, newId, burst = false) {
  const at = new Set(idxs), out = [], pieces = [], errors = new Set(), messages = new Set(), table = { ...layersOf(lay) }, names = new Set(Object.values(lay.parts).map((q) => q.name));
  const find = (t, n) => Object.keys(t).find((k) => k.toLowerCase() === String(n).toLowerCase());
  let done = 0;
  const renamed = new Map();
  lay.placed.forEach((p, i) => {
    const part = lay.parts[p.partId], mine = [];
    if (at.has(i) && part && (!part.obj || canExplodeObject(part)) && !p.lock) {
      try {
        const r = explodePart(part, p, burst);
        for (const message of r.messages) messages.add(message);
        for (let e of r.entities) {
          const k = find(part.raw.layers || {}, e.layer), def = () => (k === undefined ? { aci: 7 } : structuredClone(part.raw.layers[k]));
          if (isReserved(e.layer)) {                       // Sheet, Marks and Parts are not read back as objects: such a piece goes on a layer of its own
            const low = e.layer.toLowerCase();
            if (!renamed.has(low)) { const name = newLayerName([...Object.keys(table), ...RESERVED_LAYERS]); table[name] = def(); renamed.set(low, name); }
            e = { ...e, layer: renamed.get(low) };
          } else if (find(table, e.layer) === undefined) table[e.layer] = def();
          const o = objectPart(newId(), nextName(OBJ_NAMES[e.type] || 'Object', names), e, table, {}, e.type === 'INSERT' ? r.blocks : {});
          if (o) { names.add(o.name); mine.push(o); } else errors.add('pieces with no extent were dropped');
        }
      } catch (err) { errors.add(err.message); mine.length = 0; }
    }
    if (!mine.length) { out.push(p); return; }
    done++;
    for (const o of mine) { lay.parts[o.id] = o; pieces.push(out.length); out.push(objectPlacement(o)); }
  });
  if (done) { lay.placed = out; lay.layers = table; }       // a new layer table, so an undo snapshot keeps the old one
  return { done, pieces, errors: [...errors], messages: [...messages] };
}

/** A grip edit: the object of entity `ent` (from objectDoc `view`) becomes `next`, in place: the same slot, name, group and lock (a part shared with a copy is left to the copy, and the new one gets a name of its own).
 * The new part always has a new id: objectSig() sees a changed entity only through it (the placement can stay the same). False when `next` has no extents. */
export function objectReplace(lay, view, ent, next, newId) {
  const i = view.at.get(ent), old = lay.placed[i], was = lay.parts[old.partId], shared = lay.placed.some((p, k) => k !== i && p.partId === old.partId);
  next.ps = false;
  const back = view.back?.get(i), blocks = Object.create(null);       // a block object keeps its blocks, from the view, under the part's own names
  if (next.type === 'INSERT') for (const [n, b] of Object.entries(blocksUsed(view.raw.blocks, [next]))) blocks[back?.get(n) ?? n] = back ? { ...b, entities: b.entities.map((e) => retarget(e, back)) } : b;
  const kept = retarget(next, back || new Map());
  const part = objectPart(newId(), shared ? nextName(OBJ_NAMES[next.type] || 'Object', new Set(Object.values(lay.parts).map((p) => p.name))) : was.name, kept, layersOf(lay), {}, blocks);
  if (!part) return false;
  const { sc, ...rest } = old, pl = { ...rest, ...objectPlacement(part) };       // placed at its own extents, so no scale / mirror is left over
  if (!shared) delete lay.parts[old.partId];
  lay.parts[part.id] = part; lay.placed[i] = pl;
  bakedCache.set(part, new Map([[bakeKey(pl), kept]]));
  return true;
}

/** What uses each layer of the layout's table (objects.js layerUseMap): the placed layout objects, each placement counted (a placed part's own layers are inside the part, not in the table). */
export function layerUseMapOf(lay) {
  const total = new Map();
  for (const p of lay.placed) {
    const part = lay.parts[p.partId];
    if (!part?.obj) continue;
    for (const [k, u] of layerUseMap(part.raw)) { const t = total.get(k) || total.set(k, { count: 0, nested: false }).get(k); t.count += u.count; t.nested ||= u.nested; }
  }
  return total;
}

/** The layout's layer `name` is renamed to `to` and / or gets the properties `def` (Layers panel, TODO 8a): a new layer table (an undo snapshot keeps the old one), and each object that uses the layer
 * is made again under a new id (its drawn colour follows; objectSig() sees it through the id), in the same slot. Returns Map(old id → new id) of the objects made again. */
export function changeLayer(lay, name, { to = name, def } = {}, newId) {
  const table = Object.fromEntries(Object.entries(layersOf(lay)).map(([k, v]) => [k === name ? to : k, k === name && def ? def : v]));
  const ids = new Map(), parts = { ...lay.parts };
  for (const [id, part] of Object.entries(lay.parts)) {
    if (!part.obj || ![...part.raw.entities, ...Object.values(part.raw.blocks || {}).flatMap((b) => b.entities || [])].some((e) => e.layer === name)) continue;
    const next = renameLayer({ entities: part.raw.entities, blocks: part.raw.blocks || {}, layers: {} }, name, to), made = objectPart(newId(), part.name, next.entities[0], table, part.raw.header, next.blocks);
    if (!made) continue;
    delete parts[id]; parts[made.id] = made; ids.set(id, made.id);
  }
  lay.layers = table; lay.parts = parts;
  lay.placed = lay.placed.map((p) => (ids.has(p.partId) ? { ...p, partId: ids.get(p.partId) } : p));
  return ids;
}

/** The title block's ATTRIBs follow the settings (`store`: typed values) and the auto values (sheet size, date, file name): the block becomes a new part (a new id) in the same place. → true when it changed. */
export function syncTitle(lay, store, name, date, newId) {
  const old = titlePartOf(lay);
  if (!old) return false;
  const ent = old.raw.entities[0], next = withTitleValues(ent, titleValues(store, titleAuto(lay, name, date)));
  if (next === ent) return false;
  const part = objectPart(newId(), old.name, next, layersOf(lay), old.raw.header, old.raw.blocks);
  if (!part) return false;
  for (const p of lay.placed) {
    if (p.partId !== old.id) continue;
    const o = mapply(placedMat(old, p, 0), part.box[0], part.box[1]);       // a wider value can move the box's corner: the drawing stays where it is
    Object.assign(p, { partId: part.id, x: o[0], y: -o[1] });
  }
  delete lay.parts[old.id]; lay.parts[part.id] = part;
  return true;
}

// ---------------------------------------------------------------- dimensions on a layout (TODO 156b2c1; layoutdim.js)

/** Block names, ignoring case; drawings' names also reserve a dimension's existing name. */
export function dimensionNames(lay) {
  const taken = new Set(), drawn = new Set();
  for (const q of Object.values(lay.parts)) for (const n of Object.keys(q.raw?.blocks || {})) { taken.add(n.toLowerCase()); if (!q.obj) drawn.add(n.toLowerCase()); }
  return { taken, drawn };
}
/** Replace a dimension with its new entity and blocks, keeping its placement slot and metadata. */
export function replaceDim(lay, p, ent, blocks, newId, names) {
  const part = lay.parts[p.partId], shared = lay.placed.filter((q) => q.partId === p.partId).length > 1;
  const next = objectPart(newId(), shared ? nextName('Dimension', names) : part.name, ent, layersOf(lay), part.raw.header, blocks);
  if (!next) return false;
  names.add(next.name); lay.parts[next.id] = next;
  Object.assign(p, objectPlacement(next));
  return true;
}
/** Explode the dimensions at `lay.placed` indexes `ats`: each becomes its lines, arrowheads and text as separate objects in its slot (its lock kept; the pieces follow nothing). → the number of dimensions exploded. */
export function explodeDims(lay, ats, newId) {
  const layers = layersOf(lay), names = new Set(Object.values(lay.parts).map((q) => q.name));
  let n = 0;
  for (const p of ats.map((i) => lay.placed[i])) {
    const part = lay.parts[p.partId], at = lay.placed.indexOf(p);
    const native = part?.obj && part.raw.entities[0]?.type === 'DIMENSION';
    if (!native && (!isDimPart(part) || !isSettled(part, p))) continue;
    const pieces = [];
    const raw = { ...part.raw, layers }, leader = LDR_BLOCK.test(dimName(part));       // a leader breaks as on a drawing: Explode's INSERT (lines, SOLID arrowhead, TEXT)
    for (const e of native ? explodePart(part, p).entities : leader ? explodeInsert(part.raw.entities[0], raw).entities : explodeDimension(part.raw.entities[0], raw)) {
      const obj = objectPart(newId(), nextName(OBJ_NAMES[e.type] || 'Object', names), { ...e, ps: false }, layers);
      if (!obj) continue;
      names.add(obj.name); lay.parts[obj.id] = obj;
      pieces.push(Object.assign(objectPlacement(obj), p.lock ? { lock: true } : {}));
    }
    lay.placed.splice(at, 1, ...pieces); n++;
  }
  dropUnusedDims(lay);
  return n;
}
/** Bakes the placement of every moved / turned / scaled / mirrored dimension into its block (a new part, the placement back to the identity).
 * Also gives a dimension a block name of its own when a placed drawing's block, or another dimension (pasted from another layout), has it: they all land in one file. → true when any changed. */
export function settleDims(lay, newId, { taken, drawn } = dimensionNames(lay)) {
  const owner = new Map(), names = new Set(Object.values(lay.parts).map((q) => q.name));
  let changed = false;
  for (const p of lay.placed) {
    const part = lay.parts[p.partId];
    if (!isDimPart(part)) continue;
    const old = dimName(part), lo = old.toLowerCase(), settled = isSettled(part, p), clash = drawn.has(lo) || owner.has(lo) && owner.get(lo) !== p.partId;
    if (settled && !clash) { owner.set(lo, p.partId); continue; }
    const shared = lay.placed.filter((q) => q.partId === p.partId).length > 1, tag = settled ? dimTag(old) : turnedTag(dimTag(old), p.rot);
    const name = !shared && !clash && tag === dimTag(old) ? old : LDR_BLOCK.test(old) ? freeNameWithPrefix(taken, 'PD_LDR_') : freeBlockName(taken, tag), ent = part.raw.entities[0];
    taken.add(name.toLowerCase());
    if (!replaceDim(lay, p, { ...ent, r: { ...ent.r, v: ent.r.v.map((v, k) => (ent.r.c[k] === 2 ? name : v)) } },
      { [name]: settled ? part.raw.blocks[old] : bakeBlock(part.raw.blocks[old], part, p) }, newId, names)) continue;
    owner.set(name.toLowerCase(), p.partId); delete p.sc;
    changed = true;
  }
  dropUnusedDims(lay);
  return changed;
}
function dropUnusedDims(lay) {
  const used = new Set(lay.placed.map((p) => p.partId));
  for (const [id, q] of Object.entries(lay.parts)) if (isDimPart(q) && !used.has(id)) delete lay.parts[id];
}
/** The layout's objects, dimensions included, as they are now (one entity each; a key per object: its part's name and where it is placed): what followDims() compares. */
export function linkView(lay) {
  const keys = [], entities = [], at = [], blocks = {};
  lay.placed.forEach((p, i) => {
    const part = lay.parts[p.partId];
    if (!part || !part.obj) return;
    const dim = isDimPart(part), ent = dim ? part.raw.entities[0] : bakedEntity(part, p);
    if (!ent) return;
    keys.push({ id: part.name, at: bakeKey(p) }); entities.push(ent); at.push(i);
    if (dim) Object.assign(blocks, part.raw.blocks);
  });
  return { keys, entities, at, blocks, layers: layersOf(lay) };
}
const bucket = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
/** [cur index, prev index] of the same object in two linkView()s. Copies share a part name, so an object that did not move pairs with its exact twin first
 * (deleting copy A must not make B look like A moved), the rest by name in order. */
function pairUp(pv, cv) {
  const prev = pv.keys, cur = cv.keys, exact = new Map(), byId = new Map(), out = [], rest = [], used = new Set();
  prev.forEach((k, j) => bucket(exact, k.id + '|' + k.at, j));
  cur.forEach((k, i) => { const l = exact.get(k.id + '|' + k.at); if (l && l.length) { const j = l.shift(); used.add(j); out.push([i, j]); } else rest.push(i); });
  prev.forEach((k, j) => { if (!used.has(j)) bucket(byId, k.id, j); });
  const left = [];
  for (const i of rest) { const l = byId.get(cur[i].id); if (l && l.length) { const j = l.shift(); used.add(j); out.push([i, j]); } else left.push(i); }
  // a grip edit renames the part of a copy that shares one (objectReplace keeps the slot), so what is left pairs by slot
  const bySlot = new Map(pv.at.map((slot, j) => [slot, j]));
  for (const i of left) { const j = bySlot.get(cv.at[i]); if (j !== undefined && !used.has(j)) { used.add(j); out.push([i, j]); } }
  return out.sort((a, b) => a[0] - b[0]);
}
/** Dimensions follow the objects they measure: `prev` and `cur` are linkView()s before and after an edit; a dimension whose end sat on a point that moved is rebuilt (drawings' linked dimensions, linked-dimensions.js). → true when any changed. */
export function followDims(lay, prev, cur, newId) {
  const common = pairUp(prev, cur);
  if (!common.length) return false;
  const before = { header: {}, layers: cur.layers, ltypes: {}, blocks: prev.blocks, entities: common.map(([, j]) => prev.entities[j]) };
  const next = { entities: common.map(([i]) => cur.entities[i]), blocks: cur.blocks }, out = followDimensions(before, next, 1);
  if (out === next) return false;
  let changed = false;
  const names = new Set(Object.values(lay.parts).map((q) => q.name));
  common.forEach(([i]) => {
    const p = lay.placed[cur.at[i]], part = lay.parts[p.partId];
    if (!isDimPart(part)) return;
    const name = dimName(part), block = out.blocks[name];
    if (!block || block === part.raw.blocks[name]) return;
    if (replaceDim(lay, p, part.raw.entities[0], { [name]: block }, newId, names)) changed = true;
  });
  dropUnusedDims(lay);
  return changed;
}

// ---------------------------------------------------------------- parts

/** Parts offered for placing or the library; linked contours stay with their source part. */
export function partsForPlacement(lay) {
  const ctParts = new Set(lay.placed.filter((q) => q.ct).map((q) => q.partId));
  return Object.values(lay.parts).filter((p) => !ctParts.has(p.id) && !p.obj);
}

/** A part keeps drawing blocks, never the source file's PDF title or Print data settings. */
export const partBlocks = (blocks) => Object.fromEntries(Object.entries(blocks).filter(([name]) => name !== TITLE_BLOCK && name !== PRINT_BLOCK));

/** A part from a drawing's document: { id, name, raw, space, factor, box, w, h, fl, off (the layers its file has switched off) }, or null when it has no extents. */
export function makePart(id, name, raw, factor, src = '') {
  const fl = flatten(raw), bounds = +(raw.header.$ATTMODE ?? 1) !== 1 && hasAttributes(raw) ? flatten({ ...raw, header: { ...raw.header, $ATTMODE: '1' } }) : fl;   // bounds follow the attributes' own invisible flags, not the display mode
  const p = partFromDrawing(name, raw, bounds, factor || unitFactor(fl.units));
  return p && { id, ...p, fl, off: startHidden(fl), src };
}

/** A private coloured copy for selected placements; the source and library part stay intact. */
export function withPartColour(part, key, id) {
  if (!part.raw) return null;
  const blocks = Object.values(part.raw.blocks || {});
  if ([...part.raw.entities, ...blocks.flatMap((b) => b.entities)].every((e) => colourKey(e) === key)) return null;
  const colour = (ents) => ents.map((e) => withColour(e, key));
  const raw = { ...part.raw, entities: colour(part.raw.entities), blocks: Object.fromEntries(Object.entries(part.raw.blocks || {}).map(([name, b]) =>
    [name, { ...b, entities: colour(b.entities) }])) };
  return { ...part, id, raw, fl: flatten(raw) };
}

/**
 * The document of a part cut from a drawing: the entities in `sel` (a Set of indexes; null = all) without the ones on the
 * layer "Dimensions" (kept dimensions are not part of a part and never count toward its size), with the blocks they use.
 * Null when nothing is left.
 */
export function extractRaw(raw, sel) {
  const keep = new Set();
  raw.entities.forEach((e, i) => { if ((!sel || sel.has(i)) && e.layer !== DIM_LAYER) keep.add(i); });
  if (!keep.size) return null;
  const { entities, blocks } = keepOnly(raw, keep);
  return { header: { ...raw.header }, layers: raw.layers, ltypes: raw.ltypes, blocks: partBlocks(blocks), entities };
}

/** A part as a DXF text (the library keeps this). */
export const partToDxf = (part) => writeDxf(part.raw, { escapeUnicode: true, pictures: false });

/** A part from a DXF text (as partToDxf wrote it), or null if it has no extents or cannot be read. */
export function partFromDxf(id, name, text) {
  try { return makePart(id, name, readDxf(text)); } catch { return null; }
}

/** The first "<base> 1", "<base> 2", … not in `taken` (compared without case). */
export function nextName(base, taken) {
  const t = new Set([...taken].map((n) => String(n).toLowerCase()));
  let n = 1;
  while (t.has((base + ' ' + n).toLowerCase())) n++;
  return base + ' ' + n;
}

// ---------------------------------------------------------------- the layout's placed parts

/** The grid of the layout's step-and-repeat part (a stepRepeat result), or null when no part is picked. */
export function gridOf(lay) {
  const p = lay.s.gridPart && lay.parts[lay.s.gridPart];
  const placed = lay.placed.filter((pl) => lay.parts[pl.partId] && !lay.parts[pl.partId].obj).map((pl) => {       // layout objects are not in the grid's way
    const [x0, y0, x1, y1] = boxOfPlaced(lay, pl);
    return { ...pl, box: [x0, lay.s.sheetH - y1, x1, lay.s.sheetH - y0] };
  });
  return p ? gridLayout(lay, lay.s, placed) : null;
}

/** Every placed part: the grid's copies, then the loose ones — [{ partId, x, y, rot, mirrorX, mirrorY, src, i }]. */
export function placedAll(lay, L = gridOf(lay)) {
  const out = [];
  if (L && L.count) gridPlacements(L, lay.s.sheetH, lay.s.gridPart).forEach((p, i) => out.push({ ...p, src: 'grid', i }));
  lay.placed.forEach((p, i) => { if (lay.parts[p.partId]) out.push({ ...p, src: 'loose', i }); });
  return out;
}

/** What an Auto plan run is about: the parts on offer, what is on the sheet (live grid copies too), the grid part, sheet size, grippers and jumbo. Apply refuses once it differs. */
export function planStamp(lay, parts) {
  const s = lay.s;
  return JSON.stringify([parts.map((p) => [p.id, p.w, p.h]), placedAll(lay).map((p) => [p.partId, p.x, p.y, p.rot, p.mirrorX, p.mirrorY, p.sc]),
    s.gridPart, s.sheetW, s.sheetH, s.gripTop, s.gripRight, s.gripBottom, s.gripLeft, s.jumboL, s.jumboW, s.rollW]);
}

/** Placed parts per part id: { id: count }. */
export function usesOf(list) {
  const n = {};
  for (const p of list) n[p.partId] = (n[p.partId] || 0) + 1;
  return n;
}

/** The part the Ups and Sizes box count and its copies on the sheet: { part, n }, or null with no part. Its grid part; none: the part with most copies, lowest id on a tie. */
export function upsOf(lay, placed) {
  const uses = usesOf(placed.filter((p) => !p.off && lay.parts[p.partId] && !lay.parts[p.partId].obj));
  const id = lay.s.gridPart && lay.parts[lay.s.gridPart] ? lay.s.gridPart : Object.keys(uses).sort((a, b) => uses[b] - uses[a] || (a < b ? -1 : 1))[0];
  return id ? { part: lay.parts[id], n: uses[id] || 0 } : null;
}

/** The status bar's text for a layout: its placed parts (not its drawn objects) and how many have any of their outline outside the sheet (`p.off`, stored by the caller). */
export function partCountText(lay, placed) {
  const mine = placed.filter((p) => lay.parts[p.partId] && !lay.parts[p.partId].obj);
  const off = mine.filter((p) => p.off).length;
  return `Parts: ${mine.length}` + (off ? ` · ${off} off sheet` : '');
}

/** The ids of the parts the layout uses (placed, or the grid's): the others are not written to the file. Layout objects are plain entities, not parts. */
export const usedIds = (lay) => [...new Set([...(lay.s.gridPart ? [lay.s.gridPart] : []), ...lay.placed.map((p) => p.partId)])].filter((id) => lay.parts[id] && !lay.parts[id].obj);

/** The box [x0, y0, x1, y1] (mm, y up) of a placed part on the sheet. */
export const boxOfPlaced = (lay, p) => placedBox(lay.parts[p.partId], p);

/** Crop and registration marks round everything placed (markGeometry of the box that holds it; y down, as the preview draws them). */
export function marksOf(lay, list) {
  const { sheetH, crop, reg } = lay.s;
  if (!list.length) return markGeometry({ count: 0 }, { crop, reg });
  const b = list.map((p) => boxOfPlaced(lay, p));
  const x0 = Math.min(...b.map((v) => v[0])), x1 = Math.max(...b.map((v) => v[2])), yUp0 = Math.min(...b.map((v) => v[1])), yUp1 = Math.max(...b.map((v) => v[3]));
  return markGeometry({ count: list.length, x0, y0: sheetH - yUp1, gridW: x1 - x0, gridH: yUp1 - yUp0 }, { crop, reg });
}

// ---------------------------------------------------------------- Auto fit sheet (TODO 363)

/** [x0, y0, x1, y1] (mm, y up) of the real, turned outlines of the placements; a layout object's outline is worked out here (it keeps none). */
function outlineBox(lay, list) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of list) {
    const part = lay.parts[p.partId];
    for (const [x, y] of outlinePoints(part.obj && part.fl ? { ...part, hull: hullOf(part.fl, 0, 1) } : part, p, 0)) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
  }
  return [x0, y0, x1, y1];
}

/** Moves loose parts (applied grid copies with their slots), layout objects and guides by (dx, dy) mm; `grow`: how much the sheet's height changes (a grid's anchor counts from the top). */
export function shiftLayout(lay, dx, dy, grow = 0) {
  lay.placed = lay.placed.map((p) => translate(p, dx, dy));
  lay.s.guides = (lay.s.guides || []).map((g) => ({ ...g, mm: r6(g.mm + (g.axis === 'x' ? dx : dy)) }));
  for (const [gid, G] of Object.entries(lay.grids || {})) {
    lay.grids[gid] = { ...G, slots: G.slots.map((q) => (q.x == null ? q : { ...q, x: r6(q.x + dx), y: r6(q.y + dy) })), ...(G.at ? { at: [r6(G.at[0] + dx), r6(G.at[1] + grow - dy), G.at[2]] } : {}) };
  }
}

/**
 * The sheet that holds `picked` (placedAll entries: the selection), or every placed part when none: their outlines plus the
 * grippers, rounded up to whole mm, ending at the left and bottom gripper lines (a live grid sits where its Align puts it, under 1 mm off).
 * → { w, h, dx, dy } (everything moves by dx, dy) or { error }.
 */
export function autoFit(lay, picked = [], max = Infinity) {
  const L = gridOf(lay), all = placedAll(lay, L), list = picked.length ? picked : all.filter((p) => !lay.parts[p.partId].obj);
  if (!list.length) return { error: 'Auto fit: no parts on the sheet' };
  const live = !!(lay.s.gridPart && lay.parts[lay.s.gridPart]);
  if (live && lay.s.fit !== false) return { error: 'Auto fit: turn Fit to sheet off first' };
  const left = gripOf(lay.s, 'left'), bottom = gripOf(lay.s, 'bottom'), [x0, y0, x1, y1] = outlineBox(lay, list);
  const side = (v) => Math.max(1, Math.ceil(r6(v)));
  const w = side(x1 - x0 + left + gripOf(lay.s, 'right')), h = side(y1 - y0 + bottom + gripOf(lay.s, 'top'));
  const dx = r6(left - x0), dy = r6(bottom - y0), copies = all.filter((p) => p.src === 'grid');
  if (copies.length) {
    const [gx, gy] = outlineBox(lay, copies), t = 1e-6;
    const outside = all.some((p) => { if (p.src !== 'loose') return false; const [x, y] = outlineBox(lay, [p]); return x < gx - t || y < gy - t; });
    if (outside) return { error: 'Auto fit: a part lies left of or below the grid' };
  }
  if (w > max || h > max) return { error: `Auto fit: ${w} × ${h} mm is past the ${max} mm limit` };
  if (copies.length) {
    // the live grid is placed by its own settings (Align, an anchoring part), not moved: try it on the new sheet
    const next = { ...lay, s: { ...lay.s, sheetW: w, sheetH: h }, placed: lay.placed, grids: { ...lay.grids } };
    shiftLayout(next, dx, dy, h - lay.s.sheetH);
    const after = placedAll(next).filter((p) => p.src === 'grid');
    // under 1 mm: the room rounding up to whole mm adds
    if (after.length !== copies.length || after.some((p, i) => Math.abs(p.x - copies[i].x - dx) >= 1 || Math.abs(p.y - copies[i].y - dy) >= 1)) return { error: 'Auto fit: the grid would move. Apply it first' };
    // everything else takes the grid's leftover too, so it keeps its place against the grid
    return { w, h, dx: r6(after[0].x - copies[0].x), dy: r6(after[0].y - copies[0].y) };
  }
  return { w, h, dx, dy };
}

// ---------------------------------------------------------------- into a file

const ascii = (s) => s.replace(/[^\u0000-\u007f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const enc = (obj) => btoa(ascii(JSON.stringify(obj)));
const dec = (b64) => JSON.parse(atob(b64));

/** The settings and placed parts as the hidden block's TEXT entities. */
function metaEntities(lay, blockOf, ids, ob = [], obAt = null) {
  const meta = {
    v: 1, app: 'Project D', name: lay.name, s: lay.s,
    parts: ids.map((id) => { const p = lay.parts[id]; return { id, name: p.name, block: blockOf[id], factor: p.factor || 1, w: p.w, h: p.h, src: p.src || '', ...(p.obj ? { obj: true } : {}) }; }),
    placed: lay.placed.filter((p) => ids.includes(p.partId)),
    ...(lay.grids && Object.keys(lay.grids).length ? { grids: lay.grids } : {}),       // applied grids (apply.js bakeGrid): the settings and slots of each placement's gid
    ...(ob.some((o) => o) ? { ob, obCount: ob.length } : {}),       // the group / lock of each baked object, in entity order (a plain entity carries neither)
    ...(obAt && { obAt }),                                       // slots of the baked objects among the loose placements
    ...(lay.autoPlan ? { autoPlan: lay.autoPlan } : {}),           // the Auto plan dialog's fields (not in s: Undo leaves them)
  };
  const b = enc(meta), out = [];
  for (let i = 0; i < b.length; i += CHUNK) out.push(dxfText(0, 0, 1, b.slice(i, i + CHUNK), { layer: '0' }));
  return out;
}

/** The layout as a DXF document (writeDxf's shape), plus the hidden PD_LAYOUT block. sheet: false omits its own rectangle and marks for cutter export. */
export function layoutRaw(lay, { sheet = true } = {}) {
  const all = placedAll(lay), baked = [], kept = [], ob = [], obAt = [], sizes = new Map();
  let loose = 0;
  for (const p of all) {
    const part = lay.parts[p.partId], ents = part.obj && bakeObject(part, p);
    if (ents) {
      baked.push({ part, ents });
      sizes.set(p, ents.length);
      for (const _ of ents) {
        obAt.push(loose++);
        ob.push(p.g || p.lock ? { ...(p.g ? { g: p.g } : {}), ...(p.lock ? { lock: true } : {}) } : 0);
      }
    } else {
      kept.push(p);         // an object Explode cannot carry stays a block (and comes back as an object)
      if (p.src === 'loose') loose++;
    }
  }
  const ids = [...new Set([...usedIds(lay), ...kept.filter((p) => lay.parts[p.partId].obj).map((p) => p.partId)])];
  const { doc, blockOf } = buildLayoutDoc({ parts: lay.parts, placed: kept, sheetW: lay.s.sheetW, sheetH: lay.s.sheetH, marks: sheet ? marksOf(lay, all.filter((p) => !lay.parts[p.partId].obj)) : null, keep: ids, sheet });
  for (const [name, def] of Object.entries(layersOf(lay))) if (!(name in doc.layers)) doc.layers[name] = structuredClone(def);
  const dimNames = new Map(), taken = new Set(Object.keys(doc.blocks).map((n) => n.toLowerCase())), entities = [];
  for (const { part, ents } of baked) {
    if (isDimPart(part) || part.raw.entities[0].type === 'DIMENSION') {
      const e = ents[0], name = String(e.r.v[e.r.c.indexOf(2)] || '').trim(), block = ownBlock(part.raw.blocks, name);
      if (!dimNames.has(part.id)) {
        for (const [n, b] of Object.entries(part.raw.blocks)) if (n !== name && !taken.has(n.toLowerCase())) {
          addBlock(doc, n, b.entities, b.base); taken.add(n.toLowerCase());
        }
        const prefix = e.type === 'DIMENSION' ? '*D' : name.startsWith('PD_LDR_') ? 'PD_LDR_' : /^PD_DIM_[RDAHV]?/.exec(name)[0];
        const own = block && taken.has(name.toLowerCase()) ? freeNameWithPrefix(taken, prefix) : name;
        dimNames.set(part.id, own);
        if (block) { addBlock(doc, own, block.entities, block.base); taken.add(own.toLowerCase()); }
      }
      entities.push(retarget(e, new Map([[name, dimNames.get(part.id)]])));
    } else entities.push(...ents);
  }
  const interleaved = obAt.some((at, i) => at !== loose - obAt.length + i);
  if (interleaved) {
    const from = sheet ? 1 : 0, end = from + kept.length;
    let insert = from, object = 0;
    const ordered = [];
    for (const p of all) {
      if (sizes.has(p)) {
        const n = sizes.get(p);
        for (let i = 0; i < n; i++) ordered.push(entities[object++]);
      } else ordered.push(doc.entities[insert++]);
    }
    doc.entities = doc.entities.slice(0, from).concat(ordered, doc.entities.slice(end));
  } else addEntities(doc, entities);
  addBlock(doc, LAYOUT_BLOCK, metaEntities(lay, blockOf, ids, ob, interleaved ? obAt : null));
  doc.header.$ATTMODE = String(lay.s.attmode);
  return doc;
}

// ---------------------------------------------------------------- out of a file

const num = (v, d, min = -Infinity) => (Number.isFinite(+v) && v !== '' && v !== null && +v >= min ? +v : d);
const gaps = (list) => (Array.isArray(list) ? list.filter((e) => e && e.after >= 1 && e.mm > 0).map((e) => ({ after: Math.floor(e.after), mm: +e.mm })) : []);
/** Settings read from a file: anything missing or odd falls back to the default. */
export function cleanSettings(s) {
  const d = DEFAULTS;
  if (!s || typeof s !== 'object') s = {};
  const rounded = s.roundedPrintSize;
  const roundedKeys = ['needW', 'needH', 'w', 'h'];
  return {
    sheetW: num(s.sheetW, d.sheetW, 1), sheetH: num(s.sheetH, d.sheetH, 1),
    gripTop: num(s.gripTop, 0, 0), gripRight: num(s.gripRight, 0, 0), gripBottom: num(s.gripBottom, 0, 0), gripLeft: num(s.gripLeft, 0, 0),
    crop: s.crop === true, reg: s.reg === true, gapX: num(s.gapX, d.gapX, 0), gapY: num(s.gapY, d.gapY, 0),
    rotate: ['best', '0', '90'].includes(String(s.rotate)) ? String(s.rotate) : '0', align: s.align === 'topleft' ? 'topleft' : 'centre',
    fit: s.fit !== false, rows: Math.min(MAX_LINE, Math.max(1, Math.floor(num(s.rows, 1)))), cols: Math.min(MAX_LINE, Math.max(1, Math.floor(num(s.cols, 1)))),     // rows / cols per line: the step-and-repeat limit, so a saved Fit result reads back as saved
    extraRows: gaps(s.extraRows), extraCols: gaps(s.extraCols), gridPart: typeof s.gridPart === 'string' ? s.gridPart : null,
    ...(typeof s.gridPart === 'string' && Number.isSafeInteger(s.gridPerSet) && s.gridPerSet > 1 && { gridPerSet: s.gridPerSet }),
    ...(typeof s.gridPart === 'string' && Number.isFinite(s.gridOffset) && s.gridOffset >= 0.5 && s.gridOffset <= 50
      && { gridOffset: s.gridOffset, ...(['cols', 'rows'].includes(s.gridPair) && { gridPair: s.gridPair }) }),
    guides: cleanGuides(s.guides), guidesShow: s.guidesShow !== false, guidesLock: s.guidesLock === true,
    attmode: [0, 1, 2].includes(s.attmode) ? s.attmode : 1,
    jumboL: num(s.jumboL, 0, 0), jumboW: num(s.jumboW, 0, 0), rollW: num(s.rollW, 0, 0), rollLen: num(s.rollLen, 0, 0),
    roundedPrintSize: rounded && roundedKeys.every((k) => Number.isFinite(rounded[k]) && rounded[k] >= 0)
      ? Object.fromEntries(roundedKeys.map((k) => [k, rounded[k]])) : null,
    stripCut: cleanStripCut(s.stripCut),
  };
}

/** A strip cut read from a file: whole and of numbers, or none. */
function cleanStripCut(c) {
  const from = (v, min = 0) => Number.isFinite(v) && v >= min, whole = (v) => Number.isInteger(v) && v >= 0 && v <= MAX_LINE;
  const strip = (s) => !!s && [s.size, s.w, s.h].every((v) => from(v, 0.1)) && typeof s.turned === 'boolean' && from(s.ups) && [s.nL, s.nW].every(whole);
  if (!c || !['sheet', 'roll'].includes(c.kind) || !['L', 'W'].includes(c.side) || ![c.jumboL, c.jumboW, c.rollW].every((v) => from(v))
    || !Array.isArray(c.strips) || c.strips.length < 2 || c.strips.length > 4 || !c.strips.every(strip)) return null;
  return { kind: c.kind, side: c.side, jumboL: c.jumboL, jumboW: c.jumboW, rollW: c.rollW,
    strips: c.strips.map(({ size, w, h, turned, ups, nL, nW }) => ({ size, w, h, turned, ups, nL, nW })) };
}

/** The applied grids read from a file: only those a placement points to, with a part the layout has, settings cleaned, slots with numbers. */
function cleanGrids(grids, lay) {
  const out = {};
  if (!grids || typeof grids !== 'object') return out;
  for (const gid of new Set(lay.placed.map((p) => p.gid).filter(Boolean))) {
    const G = grids[gid];
    if (!G || typeof G !== 'object' || typeof G.gridPart !== 'string' || !lay.parts[G.gridPart] || !Array.isArray(G.slots)) continue;
    const s = cleanSettings(G), n = (v) => Number.isFinite(+v) && v !== null && v !== '';
    out[gid] = { ...Object.fromEntries(GRID_KEYS.map((k) => [k, s[k]])),
      slots: G.slots.filter((q) => q && Number.isInteger(q.r) && Number.isInteger(q.c)).map((q) => (n(q.x) && n(q.y) && n(q.rot) ? { x: +q.x, y: +q.y, rot: +q.rot, r: q.r, c: q.c } : { r: q.r, c: q.c })) };       // a slot without a position is an empty one
    if (Array.isArray(G.at) && n(G.at[0]) && n(G.at[1])) out[gid].at = [+G.at[0], +G.at[1], !!G.at[2]];
    if (G.sig && G.sig === gridSig(lay, out[gid])) out[gid].sig = G.sig;       // as laid: values typed but not updated before the save differ from the saved sig, so Update after reopen re-lays
  }
  return out;
}

const isRef = (e) => (e.type === 'INSERT' || e.type === 'DIMENSION' || e.type === 'ACAD_TABLE') && e.r;
const refs = (ents) => ents.filter(isRef).map((e) => String(e.r.v[e.r.c.indexOf(2)] || '').trim());
/** The entity pointing to the block `names` (old name → new name) gives, a copy; the same entity when nothing changes. */
const retarget = (e, names) => {
  if (!isRef(e)) return e;
  const k = e.r.c.indexOf(2), name = names.get(String(e.r.v[k] || '').trim());
  return name && name !== e.r.v[k] ? { ...e, r: { ...e.r, v: e.r.v.map((v, i) => i === k ? name : v) } } : e;
};
/** The blocks a list of entities uses, and the blocks those use, as { name: block }. */
export function blocksUsed(blocks, ents) {
  const out = Object.create(null), todo = refs(ents);
  while (todo.length) {
    const n = todo.pop(), b = ownBlock(blocks, n);
    if (out[n] || !b) continue;
    out[n] = b; todo.push(...refs(b.entities || []));
  }
  return out;
}

/** The settings text of a document: the hidden block's TEXT joined and decoded, or null. */
export function readMeta(raw) {
  const blk = raw.blocks && raw.blocks[LAYOUT_BLOCK];
  if (!blk) return null;
  try {
    const b64 = blk.entities.filter((e) => e.type === 'TEXT' && e.r).map((e) => String(e.r.v[e.r.c.indexOf(1)] ?? '').trim()).join('');
    const m = dec(b64);
    return m && m.v === 1 ? m : null;
  } catch { return null; }
}

/** The layout a document holds (what layoutRaw wrote, possibly saved by another app and back), or null if it is not one of ours. */
export function layoutFromRaw(raw, name) {
  try { return layoutFromMeta(raw, name); } catch { return null; }       // a damaged file opens as a plain drawing
}
function layoutFromMeta(raw, name) {
  const m = readMeta(raw);
  if (!m) return null;
  const lay = { name: name || m.name || 'Layout', s: cleanSettings(m.s), parts: {}, placed: [] };
  lay.s.attmode = [0, 1, 2].includes(+raw.header.$ATTMODE) ? +raw.header.$ATTMODE : 1;
  const parts = Array.isArray(m.parts) ? m.parts.filter(Boolean) : [];   // a damaged parts list keeps the layout with no parts; a null entry is skipped
  for (const pm of parts) {
    const blk = ownBlock(raw.blocks, pm.block);
    if (!blk || !Array.isArray(blk.entities) || typeof pm.id !== 'string') continue;
    const ents = blk.entities.map((e) => ({ ...e, ps: false }));
    const part = makePart(pm.id, String(pm.name || pm.block), { header: { ...raw.header }, layers: raw.layers, ltypes: raw.ltypes, blocks: blocksUsed(raw.blocks, ents), entities: ents }, num(pm.factor, 1, 1e-9), String(pm.src || ''));
    if (part) lay.parts[pm.id] = part;
  }
  lay.placed = (Array.isArray(m.placed) ? m.placed : []).filter((p) => p && lay.parts[p.partId] && Number.isFinite(+p.x) && Number.isFinite(+p.y))
    .map((p) => ({ ...placement1(p.partId, +p.x, +p.y, num(p.rot, 0), p.mirrorX, p.mirrorY), ...(typeof p.g === 'string' && p.g ? { g: p.g } : {}), ...(p.lock === true ? { lock: true } : {}), ...(num(p.sc, 1, 1e-6) !== 1 ? { sc: num(p.sc, 1, 1e-6) } : {}),
      ...(typeof p.cid === 'string' && p.cid ? { cid: p.cid } : {}), ...(typeof p.ct === 'string' && p.ct ? { ct: p.ct } : {}),   // cid: a part that has a contour; ct: the contour of the part with that cid (layoutcontour.js)
      ...(typeof p.gid === 'string' && p.gid ? { gid: p.gid } : {}) }));        // gid: the applied grid the copy belongs to
  lay.grids = cleanGrids(m.grids, lay);
  if (m.autoPlan && typeof m.autoPlan === 'object') lay.autoPlan = m.autoPlan;     // cleaned where it is read (autoplandlg.js autoPlanTyped)
  if (lay.s.gridPart && !lay.parts[lay.s.gridPart]) { lay.s.gridPart = null; delete lay.s.gridPerSet; delete lay.s.gridOffset; delete lay.s.gridPair; }
  for (const pm of parts) if (pm.obj === true && lay.parts[pm.id]) {
    const part = lay.parts[pm.id]; part.obj = true;       // an object kept as a block brings its layer colour back too
    for (const e of part.raw.entities) if (raw.layers[e.layer]) layersOf(lay)[e.layer] = raw.layers[e.layer];
  }
  const kept = lay.placed.length;
  readObjects(lay, raw, Array.isArray(m.ob) ? m.ob : [], m.obCount);
  const slots = m.obAt;
  if (Array.isArray(slots) && slots.length === lay.placed.length - kept && slots.every((at, i) => Number.isInteger(at) && at >= 0 && at < lay.placed.length && (!i || slots[i - 1] < at))) {
    let part = 0, object = 0;
    lay.placed = lay.placed.map((_, i) => slots[object] === i ? lay.placed[kept + object++] : lay.placed[part++]);
  }
  return lay;
}

/** The plain entities of the file (not the sheet, the marks or the INSERTs) become layout objects again, one each. */
function readObjects(lay, raw, ob, count) {
  const layers = layersOf(lay), insName = (e) => String(e.r.v[e.r.c.indexOf(2)] ?? '').trim();
  const isDim = (e) => e.type === 'INSERT' && (DIM_BLOCK.test(insName(e)) || LDR_BLOCK.test(insName(e))) && !!raw.blocks[insName(e)];
  const plain = raw.entities.filter((e) => (e.type !== 'INSERT' || isDim(e)) && !e.ps && !isReserved(e.layer));
  // shortcut: equal-count outside reordering remains positional, use stable entity IDs if that must be detected
  if (count !== plain.length) ob = [];       // outside edits can shift the positional group / lock metadata
  let n = 0, k = 0;
  for (const e of plain) {
    const info = ob[k++];
    if (raw.layers[e.layer] && !layers[e.layer]) layers[e.layer] = raw.layers[e.layer];
    let id; do id = 'ob' + (++n); while (lay.parts[id]);
    const part = objectPart(id, 'Object ' + n, e, layers, raw.header, isDim(e) || e.type === 'DIMENSION' ? blocksUsed(raw.blocks, [e]) : {});
    if (!part) continue;
    lay.parts[id] = part; lay.placed.push({ ...objectPlacement(part), ...(info && typeof info.g === 'string' && info.g ? { g: info.g } : {}), ...(info && info.lock === true ? { lock: true } : {}) });
  }
}
