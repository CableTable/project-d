// Saved materials for the New layout dialog (TODO 377): a name + a jumbo sheet (l x w, cm), a jumbo roll width (cm), or both.
// Pure: app.js keeps the list in localStorage and passes the size limit (MAX_JUMBO) in. A size of 0 means "none".
export const MAX_NAME = 40;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const size = (v, max) => v === 0 || (v > 0 && v <= max);
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A clean material, or null: name 1..MAX_NAME chars, sizes in 0..max, L and W both or neither, at least one size. */
export function cleanMaterial(m, max) {
  if (!m || typeof m.name !== 'string') return null;
  const name = m.name.trim(), l = num(m.l), w = num(m.w), roll = num(m.roll);
  if (!name || name.length > MAX_NAME || ![l, w, roll].every((v) => size(v, max)) || !l !== !w || !(l || roll)) return null;
  return { name, l, w, roll };
}

/** The stored list as a clean list: bad entries and repeated names (first wins) dropped. */
export function readMaterials(stored, max) {
  const out = [];
  for (const m of Array.isArray(stored) ? stored : []) {
    const c = cleanMaterial(m, max);
    if (c && !out.some((o) => same(o.name, c.name))) out.push(c);
  }
  return out;
}

/** → { list } with the material added, or { error } (bad name or sizes, name already used). */
export function addMaterial(list, m, max) {
  const c = cleanMaterial(m, max);
  if (!c) return { error: m && typeof m.name === 'string' && (!m.name.trim() || m.name.trim().length > MAX_NAME) ? `A name is 1 to ${MAX_NAME} characters` : 'These sizes cannot be saved' };
  if (list.some((o) => same(o.name, c.name))) return { error: `There is already a material called ${c.name}` };
  return { list: [...list, c] };
}

/** → { list } with the named material's sizes replaced, or { error }. */
export function updateMaterial(list, name, sizes, max) {
  const c = cleanMaterial({ name, ...sizes }, max);
  if (!c || !list.some((o) => o.name === name)) return { error: 'These sizes cannot be saved' };
  return { list: list.map((o) => (o.name === name ? c : o)) };
}

export const deleteMaterial = (list, name) => list.filter((o) => o.name !== name);

/** The saved material with exactly these sizes (the picked one first), or undefined. */
export const findSizes = (list, { l, w, roll }, picked = '') =>
  [...list].sort((a, b) => (b.name === picked) - (a.name === picked)).find((o) => o.l === l && o.w === w && o.roll === roll);
