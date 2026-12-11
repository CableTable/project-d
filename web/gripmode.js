// gripmode.js — the grip modes of a hot grip (TODO 155e1), pure (no DOM): gripmode.test.mjs.
//
// A hot grip starts in STRETCH; Space or Enter cycles STRETCH → MOVE → ROTATE → SCALE → MIRROR → STRETCH (AutoCAD). MOVE, ROTATE, SCALE and
// MIRROR act on every selected object about the hot grip (`base`). The value of a pick `p` is: MOVE / MIRROR the point itself, ROTATE the angle
// from base to p (degrees, 0 = east), SCALE the distance from base to p (a factor, in drawing units). The geometry is the commands' own
// (rotate.js, scale.js, edit.js, modify.js).
//
//   apply(raw, sel, mode, base, v) → the { entities, blocks } after the mode, same indexes; null when it changes nothing; throws when it cannot
import { moveEntities, copyEntities, removeEntities, resizeAbout } from './edit.js';
import { rotateEntities, rotationAngle } from './rotate.js';
import { scaleEntities, scaleDistance } from './scale.js';
import { mirrorEntity } from './modify.js';
import { n2 } from './draw.js';
import { format as formatLength } from './units.js';
import { copy as copyGroups } from './groups.js';

export const MODES = ['STRETCH', 'MOVE', 'ROTATE', 'SCALE', 'MIRROR'];
/** The undo step's name of a mode: 'Rotate' for ROTATE. */
export const nameOf = (mode) => mode[0] + mode.slice(1).toLowerCase();
const PROMPTS = {                                                  // AutoCAD 2027's, as tested (acad-grips-2027.txt)
  STRETCH: 'Specify stretch point or [Base point/Copy/Undo/eXit]:',
  MOVE: 'Specify move point or [Base point/Copy/Undo/eXit]:',
  ROTATE: 'Specify rotation angle or [Base point/Copy/Undo/Reference/eXit]:',
  SCALE: 'Specify scale factor or [Base point/Copy/Undo/Reference/eXit]:',
  MIRROR: 'Specify second point or [Base point/Copy/Undo/eXit]:',
};
/** multi: the Copy option is on (` (multiple)`). */
export const header = (mode, multi = false) => `** ${mode}${multi ? ' (multiple)' : ''} **`;
export const prompt = (mode) => PROMPTS[mode];       // the same after C (AutoCAD keeps Copy in the prompt)
/** The mode index after `i` (Space / Enter). */
export const cycle = (i) => (i + 1) % MODES.length;

/** What a pick `p` means in a mode: the angle (ROTATE), the factor (SCALE) or the point itself. */
export const valueAt = (mode, base, p) => (mode === 'ROTATE' ? rotationAngle(base, p) : mode === 'SCALE' ? scaleDistance(base, p) : [p[0], p[1]]);

/** The readout beside the pointer; factor: mm per unit. */
export function readout(mode, base, v, factor = 1, unit = 'mm') {
  if (mode === 'ROTATE') return `Rotate ${n2(v)}°`;
  if (mode === 'SCALE') return `Scale ×${+v.toPrecision(6)}`;
  if (mode === 'MIRROR') return `Mirror line ${n2(rotationAngle(base, v))}°`;
  return `Move ΔX ${formatLength((v[0] - base[0]) * factor, unit, n2)} ΔY ${formatLength((v[1] - base[1]) * factor, unit, n2)}`;
}

function mirror(raw, sel, p1, p2, copy) {
  let blocks = raw.blocks;
  const entities = raw.entities.slice(), olds = [], skipped = [], indexes = new Map();
  for (const i of sel) {
    const r = mirrorEntity(raw.entities[i], p1, p2, blocks);
    if (r.blocks) blocks = r.blocks;
    if (r.ent) { if (copy) { indexes.set(i, [entities.length]); entities.push(r.ent); } else entities[i] = r.ent; olds.push(raw.entities[i]); } else skipped.push(r.skip);
  }
  if (!olds.length) throw new Error('nothing could be mirrored' + (skipped.length ? ` (${skipped[0]})` : ''));       // as the Mirror command's note
  if (copy) return { entities, blocks, skipped, ...(raw.groups?.length ? { groups: copyGroups(raw.groups, indexes) } : {}) };                  // the originals stay
  // the old entities go through removeEntities so a dimension's block that only they used goes too; skipped: why each left-out object was
  return { entities, blocks: removeEntities({ entities: entities.concat(olds), blocks }, new Set(olds.map((_, k) => entities.length + k))).blocks, skipped };
}

/** 438a2b: a box side handle's Scale: factor v on one axis ('x' | 'y') about base; the objects a one-axis scale cannot keep make resizeAbout throw (its message), as the size boxes do. */
export function stretch(raw, sel, base, v, axis, space = 0, copy = false) {
  if (!(v >= 1e-4 && v <= 1e4)) throw new Error('The scale factor must be between 0.0001 and 10000');
  if (Math.abs(v - 1) < 1e-12) return null;
  let r = raw, s = sel;
  if (copy) { r = copyEntities(raw, sel, 0, 0); s = new Set(Array.from({ length: r.entities.length - raw.entities.length }, (_, k) => raw.entities.length + k)); }       // the originals stay: only the new copies are resized
  return resizeAbout(r, axis === 'x' ? v : 1, axis === 'y' ? v : 1, base[0], base[1], space, s);
}

/** copy: the originals stay and the transformed copies are added at the end (the Copy option, Ctrl). */
export function apply(raw, sel, mode, base, v, copy = false) {
  if (mode === 'MOVE') return Math.hypot(v[0] - base[0], v[1] - base[1]) < 1e-12 ? null : (copy ? copyEntities : moveEntities)(raw, sel, v[0] - base[0], v[1] - base[1]);
  if (mode === 'ROTATE') return Math.abs(v) < 1e-12 ? null : rotateEntities(raw, sel, base, v, copy);
  if (mode === 'SCALE') { if (!(v >= 1e-4 && v <= 1e4)) throw new Error('The scale factor must be between 0.0001 and 10000'); return Math.abs(v - 1) < 1e-12 ? null : scaleEntities(raw, sel, base, v, copy); }
  if (mode === 'MIRROR') return Math.hypot(v[0] - base[0], v[1] - base[1]) < 1e-12 ? null : mirror(raw, sel, base, v, copy);
  return null;
}
