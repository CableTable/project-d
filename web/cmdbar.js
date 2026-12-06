// The floating command bar's pure parts (TODO 47, mock-up R12b Option B): the command table, alias lookup, autocomplete ranking,
// the option chips of a prompt, which keys open the bar, and where the bar sits. No DOM here.

/** [name, category, description, aliases, where ('draw' | 'layout' | '' = both), default key (optional)] */
const TABLE = [
  ['units', 'View', 'Choose the drawing unit: mm, inch, ft or ft-in', [], ''],
  ['osnap', 'Edit', 'Open the Snap types tick list', ['os'], ''],
  ['ortho', 'Edit', 'Set Ortho ON or OFF', [], ''],
  ['attdisp', 'View', 'Set attribute visibility to Normal, ON or OFF', [], ''],
  ['eattedit', 'Edit', 'Edit the attribute values of a block', [], ''],
  ['fill', 'Edit', 'Fill a closed outline with the current fill colour', [], 'draw'],
  ['eyedropper', 'Edit', 'Copy line and fill colours from an object to targets', [], 'draw'],
  ['readout', 'Edit', 'Show the colour under the cursor. A click copies its hex', [], ''],
  ['line', 'Draw', 'Straight segments', ['l'], 'draw'],
  ['polyline', 'Draw', 'Connected segments in one object', ['pl', 'pline', 'p'], 'draw'],
  ['pen', 'Draw', 'Pen: draw a curve node by node', [], 'draw'],
  ['rectangle', 'Draw', 'Rectangle from two corners', ['rec', 'rect', 'r'], 'draw'],
  ['rrect', 'Draw', 'Rectangle with rounded corners', ['rr'], 'draw'],
  ['circle', 'Draw', 'Circle by centre and radius', ['c'], 'draw'],
  ['ellipse', 'Draw', 'Ellipse by centre and axes', ['el'], 'draw'],
  ['arc', 'Draw', 'Arc by three points', ['a'], 'draw'],
  ['text', 'Draw', 'Text placed and typed in place', ['t'], 'draw'],
  ['dimension', 'Annotate', 'Aligned dimension', ['d'], 'draw'],
  ['dimauto', 'Annotate', 'Dimension of the line, arc or circle you select', ['dim'], 'draw'],
  ['dimlinear', 'Annotate', 'Horizontal or vertical dimension', ['dli'], 'draw'],
  ['dimradius', 'Annotate', 'Radius of a circle or arc', ['dra'], 'draw'],
  ['dimdiameter', 'Annotate', 'Diameter of a circle or arc', ['ddi'], 'draw'],
  ['dimangular', 'Annotate', 'Angle between two lines', ['dan'], 'draw'],
  ['leader', 'Annotate', 'Arrow pointing at a feature, with a note', ['le'], 'draw'],
  ['balloon', 'Annotate', 'Numbered balloon for a feature', ['b'], 'draw'],
  ['dimstyle', 'Annotate', 'Dimension style: arrows, text, units', [], ''],
  ['select', 'Edit', 'Select objects or parts', ['s'], ''],
  ['measure', 'Edit', 'Distance between two points', ['m', 'mea'], ''],
  ['pan', 'View', 'Drag the view around', [], ''],
  ['move', 'Edit', 'Move objects from a base point to a target', ['mv'], 'draw'],
  ['stretch', 'Edit', 'Stretch points inside crossing boxes', ['str'], 'draw'],
  ['array', 'Edit', 'Copies of the selection in columns and rows', ['ar'], 'draw'],
  ['nudge', 'Edit', 'Set the arrow-key Nudge step in mm', ['nu'], ''],
  ['offset', 'Edit', 'A parallel copy at a distance', ['o'], 'draw'],
  ['trim', 'Edit', 'Cut objects back to cutting edges', ['tr'], 'draw'],
  ['extend', 'Edit', 'Extend lines to boundary edges', ['ex'], 'draw'],
  ['mirror', 'Edit', 'Mirror objects about a line', ['mi'], 'draw'],
  ['contour', 'Edit', 'Offset a closed outline in steps', ['ct'], ''],
  ['trace', 'Edit', 'Trace a picture into closed outlines', ['tb'], 'draw'],
  ['rotatebackground', 'Edit', 'Rotate the background picture about a pivot', ['rbg'], ''],
  ['textoutlines', 'Edit', 'Change the selected text into closed outlines', ['txo'], 'draw'],
  ['weld', 'Edit', 'Shaping: join the selected closed outlines into one', [], 'draw'],
  ['explode', 'Edit', 'Split polylines, blocks or dimensions into their members', ['x'], ''],
  ['burst', 'Edit', 'Explode blocks and keep attribute values as visible text', [], ''],
  ['breakapart', 'Edit', 'Separate a group or block into outlines', [], '', 'Ctrl+K'],
  ['combine', 'Edit', 'Make the selected outlines one object. It works like CorelDRAW Combine', ['com'], 'draw', 'Ctrl+L'],
  ['shapetrim', 'Edit', 'Shaping: cut the other outlines out of the last selected one', ['strim'], 'draw'],
  ['intersect', 'Edit', 'Shaping: keep the area the selected outlines share', ['int'], 'draw'],
  ['simplify', 'Edit', 'Shaping: remove the pieces covered by outlines in front', [], 'draw'],
  ['frontminus', 'Edit', 'Shaping: frontmost outline minus all the others', [], 'draw'],
  ['backminus', 'Edit', 'Shaping: backmost outline minus all the others', [], 'draw'],
  ['boundary', 'Edit', 'Shaping: add the union on the current layer. The originals stay', [], 'draw'],
  ['extract', 'Layout', 'Save the selected outline as a part', ['e'], ''],
  ['scale', 'Edit', 'Scale drawing objects uniformly about a base point', ['sc'], 'draw'],
  ['fillet', 'Edit', 'Round the corner between two lines with a radius', ['f'], 'draw'],
  ['chamfer', 'Edit', 'Bevel two lines by distances or a length and angle', ['cha'], 'draw'],
  ['break', 'Edit', 'Remove the piece between two points on an object', ['br'], 'draw'],
  ['breakatpoint', 'Edit', 'Split an open object at one point without a gap', [], 'draw'],
  ['lengthen', 'Edit', 'Change the length of the end you click on a line, arc or open polyline', ['len'], 'draw'],
  ['join', 'Edit', 'Merge lines, arcs and polylines that meet end to end into one object', ['j'], 'draw'],
  ['shape', 'Edit', 'Shape tool: select the nodes of the selected objects and drag them', [], ''],
  ['reducenodes', 'Edit', 'Reduce nodes on selected outlines within a tolerance', [], ''],
  ['close', 'Edit', 'Close an open line, arc or polyline. Extend the ends to where they meet, or add a straight segment', ['cl'], 'draw'],
  ['reverse', 'Edit', 'Reverse the direction of lines, polylines and splines. The start becomes the end', [], 'draw'],
  ['divide', 'Draw', 'Place points at equal divisions along an object', ['div'], 'draw'],
  ['measurepoints', 'Draw', 'Place points every given length along an object', ['me'], 'draw'],
  ['rotate', 'Edit', 'Rotate selected objects or a layout part about a pivot', ['r', 'ro'], ''],
  ['align', 'Edit', 'Move, rotate and scale objects so source points meet destination points', ['al'], 'draw'],
  ['center', 'Edit', 'Centre on first selected object on both axes', ['centre'], ''],
  ['centreonpage', 'Layout', 'Centre the selection as one block on the whole sheet', ['cp'], ''],
  ['centrepagehorizontally', 'Layout', 'Centre the selection as one block on the sheet, left to right only', ['cph'], ''],
  ['centrepagevertically', 'Layout', 'Centre the selection as one block on the sheet, bottom to top only', ['cpv'], ''],
  ['autoplan', 'Layout', 'Auto plan: print sizes and parts for the jumbo', ['ap', 'nest', 'n'], ''],
  ['autofit', 'Layout', 'Fits the sheet to the selected parts, or to every part, plus the grippers.', ['af'], ''],
  ['step', 'Layout', 'Step and repeat the chosen part', ['sr'], 'layout'],
  ['group', 'Layout', 'Group the selected objects or parts', ['g'], '', 'Ctrl+G'],
  ['ungroup', 'Layout', 'Split a group', ['u'], '', 'Ctrl+Shift+G'],
  ['lock', 'Layout', 'Lock the selected parts', [], 'layout'],
  ['unlock', 'Layout', 'Unlock the selected parts', [], 'layout'],
  ['mx', 'Layout', 'Mirror the selected part left to right', [], 'layout'],
  ['my', 'Layout', 'Mirror the selected part top to bottom', [], 'layout'],
  ['newlayout', 'Layout', 'A new layout tab', ['nl'], ''],
  ['library', 'Layout', 'Open the Parts library', ['lib'], 'layout'],
  ['open', 'File', 'Open a DXF or PDF', [], ''],
  ['closetab', 'File', 'Close the current tab', [], '', 'Ctrl+W'],
  ['nexttab', 'View', 'Go to the next tab, wrapping', [], '', 'Ctrl+Tab'],
  ['previoustab', 'View', 'Go to the previous tab, wrapping', [], '', 'Ctrl+Shift+Tab'],
  ['save', 'File', 'Save the open tab', [], '', 'Ctrl+S'],
  ['saveas', 'File', 'Save under another name', [], '', 'Ctrl+Shift+S'],
  ['pdf', 'File', 'PDF / Print', ['print'], ''],
  ['compare', 'File', 'Compare drawings', ['cmp'], ''],
  ['undo', 'Edit', 'Undo the last step', [], '', 'Ctrl+Z'],
  ['redo', 'Edit', 'Redo the last undone step', [], '', 'Ctrl+Y / Ctrl+Shift+Z'],
  ['copy', 'Edit', 'Copy objects repeatedly from a base point to targets. Ctrl+C copies to the clipboard', ['co'], 'draw', 'Ctrl+C'],
  ['paste', 'Edit', 'Paste. It follows the cursor. Click to place', [], '', 'Ctrl+V'],
  ['pasteorig', 'Edit', 'Paste in place: at the same coordinates', [], '', 'Ctrl+Shift+V'],
  ['history', 'Edit', 'Undo history: go back to any step', ['uh'], ''],
  ['selectall', 'Edit', 'Select everything', ['all'], '', 'Ctrl+A'],
  ['qselect', 'Edit', 'Quick Select by object type and property', [], ''],
  ['delete', 'Edit', 'Delete the selection', ['del', 'erase'], '', 'Delete'],
  ['fit', 'View', 'Fit the view to the window', ['z', 'zoom', 'ze'], '', 'Ctrl+0'],
  ['zoomwindow', 'View', 'Zoom into a box you drag', ['zw'], ''],
  ['zoomselection', 'View', 'Zoom to the selected shapes or parts', ['zs'], ''],
  ['zoomprevious', 'View', 'Back to the previous view. The app keeps the last 10', ['zp'], ''],
  ['rulers', 'View', 'Show or hide the rulers', [], ''],
  ['wireframe', 'View', 'Outline-only view. PDF and Print keep fills', [], '', 'F9'],
  ['dotcross', 'View', 'Dotted lines through the pointer to the canvas edges. For reference only', [], ''],
  ['properties', 'View', 'Show or hide the Properties bar', ['props'], '', 'Ctrl+1'],
  ['shortcuts', 'Edit', 'Own typed aliases and key shortcuts', [], ''],
];

export const COMMANDS = TABLE.map(([name, cat, desc, alias, where, key = '']) => ({ name, cat, desc, alias, where, key }));
export const fixedKey = (name) => ['save', 'saveas', 'undo', 'redo', 'copy', 'paste', 'pasteorig', 'delete'].includes(name);

/** Button name followed by its first typed alias and keyboard shortcut, when present. */
export function tooltipText(label, command, tab = '', description = '') {
  const alias = command?.alias.find((word) => !tab || aliasScope(command, word) === command.where || aliasScope(command, word) === tab);
  const hints = [alias?.toUpperCase(), !fixedKey(command?.name) && command?.key].filter(Boolean);
  return label + (hints.length ? ` (${hints.join(', ')})` : '') + (description ? `\n${description}` : '');
}

// R stays Rectangle on drawings and Rotate on layouts; RO / ROTATE work on both.
export const aliasScope = (c, word) => c.name === 'rotate' && word === 'r' ? 'layout' : c.where;

const fits = (c, tab) => !c.where || !tab || c.where === tab;     // tab: 'draw' | 'layout' | '' (unknown)

/** The command a typed word means (its name or an alias, any case), the ones for the open tab first. → a command or null */
export function resolve(text, tab = '', commands = COMMANDS) {
  const w = String(text || '').trim().toLowerCase();
  if (!w) return null;
  const all = commands.filter((c) => c.name === w || c.alias.includes(w));
  return all.find((c) => fits({ where: aliasScope(c, w) }, tab)) || all[0] || null;
}

/** Autocomplete: commands whose name or alias starts with the text, then words inside the name or description. → [{ cmd, alias, hit }] (hit = how many letters of the name are typed) */
export function suggest(text, tab = '', limit = 6, commands = COMMANDS) {
  const t = String(text || '').trim().toLowerCase();
  if (!t || /\s/.test(t) || !/^[a-z]/.test(t)) return [];
  const out = [];
  for (const c of commands) {
    const exact = c.alias.includes(t) || c.name === t;
    const aliasStart = c.alias.find((a) => a.startsWith(t));
    let rank;
    if (exact) rank = 0;
    else if (c.name.startsWith(t)) rank = 2;
    else if (aliasStart) rank = 3;
    else if (c.name.includes(t)) rank = 5;
    else if (c.desc.toLowerCase().split(/\W+/).some((w) => w.startsWith(t))) rank = 7;
    else continue;
    out.push({ cmd: c, alias: aliasStart || c.alias[0] || '', hit: c.name.startsWith(t) ? t.length : 0, rank: rank + (fits({ where: aliasScope(c, t) }, tab) ? 0 : 10) });
  }
  out.sort((a, b) => a.rank - b.rank || a.cmd.name.length - b.cmd.name.length || (a.cmd.name < b.cmd.name ? -1 : 1));
  return out.slice(0, limit).map(({ cmd, alias, hit }) => ({ cmd, alias, hit }));
}

/** The options in a prompt's [Brackets]: the last bracket with single words ("Esc" is not one). Capitals, including internal ones, give the key. → [{ word, key, rest, prefix? }] */
export function parseOptions(prompt) {
  const groups = [...String(prompt || '').matchAll(/\[([^\]]+)\]/g)].map((m) => m[1].split('/').map((x) => x.trim().replace(/\s*\([^)]*\)$/, '')));       // "Ttr (tan tan radius)" is the option Ttr
  for (let i = groups.length - 1; i >= 0; i--) {
    const words = groups[i].filter((w) => /^[A-Za-z0-9]+$/.test(w) && w !== 'Esc');
    if (!words.length || words.length !== groups[i].filter((w) => w !== 'Esc').length) continue;
    return words.map((word, n) => {
      const internal = /^[a-z]+([A-Z]+)/.exec(word);
      if (internal) return { word, key: internal[1], prefix: word.slice(0, internal[0].length - internal[1].length), rest: word.slice(internal[0].length) };
      let len = (/^[A-Z0-9]+/.exec(word) || [word[0]])[0].length;
      while (len < word.length && words.some((o, m) => m !== n && o.toLowerCase().startsWith(word.slice(0, len).toLowerCase()) && (m < n || o.length === len))) len++;     // Steps / Sharp: the key grows until it is the only one
      return { word, key: word.slice(0, len), rest: word.slice(len) };
    });
  }
  return [];
}

/** The option a typed text picks: its key (the underlined letters) or the whole word, any case. → an option or null */
export const optionNeedsValue = (word, label = '') => label !== 'CHAMFER' && !(label === 'TEXT' && /^height$/i.test(word)) && /^(distance|steps|height|justify|style)$/i.test(word);

export function matchOption(options, text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return null;
  return options.find((o) => o.key.toLowerCase() === t) || options.find((o) => o.word.toLowerCase() === t) || null;
}

/** Does Space act as Enter? On an empty bar it repeats the last command; after a command or alias it accepts it; never in a text-entry command or in the middle of a sentence. */
export function spaceIsEnter(text, label = '', tab = '', commands = COMMANDS) {
  if (isTextEntry(label)) return false;
  const t = String(text || '').trim();
  return !t || (!/\s/.test(t) && !!resolve(t, tab, commands));
}
export const isTextEntry = (label) => /^(text|rename)$/i.test(String(label || '').trim());

/** The text a key starts the bar with, or null: a letter or digit (and . , @ < - + while a command waits for a point), never with Ctrl / Alt / Meta, in a field or in a dialog. */
export function keyOpensBar(ev, { inField = false, dialog = false, active = false } = {}) {
  if (inField || dialog || ev.ctrlKey || ev.metaKey || ev.altKey || !ev.key || ev.key.length !== 1) return null;
  if (/^[a-z0-9]$/i.test(ev.key)) return ev.key;
  return active && /^[-+@.,<]$/.test(ev.key) ? ev.key : null;
}

/** The area two boxes ([left, top, right, bottom]) share. */
export const overlapArea = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

const clampBar = (x, y, size, area) => ({ x: Math.max(0, Math.min(x, area.w - size.w)), y: Math.max(0, Math.min(y, area.h - size.h)) });
const barCorner = (cursor, size, area, gap, corner) => clampBar(
  corner < 2 ? cursor.x + gap : cursor.x - gap - size.w,
  corner % 2 === 0 ? cursor.y + gap : cursor.y - gap - size.h, size, area);

/** Keep the anchor until its kept corner overlaps the preview (or the box sits at a spot with no corner); then try the spots round the current cursor. */
export function placeBox(anchor, cursor, size, area, avoid, corner = null) {
  if (avoid) {
    const p = corner != null && barCorner(anchor, size, area, 20, corner);
    if (!p || avoid.reduce((sum, box) => sum + overlapArea([p.x, p.y, p.x + size.w, p.y + size.h], box), 0)) { anchor = cursor; corner = null; }
  }
  return { ...placeBar(anchor, size, area, 20, avoid, corner), anchor };
}

/** Without avoid (a list of [left, top, right, bottom] boxes), preserve the original edge flips. With it, keep a clear previous corner or try right-below, right-above, left-below, left-above; then the spots flush against a box's edges, nearest the cursor first (corner null: they depend on the boxes, so none is kept); a spot covering the cursor (the box ± gap round it) always loses to one that does not, then the least overlap wins. */
export function placeBar(cursor, size, area, gap = 20, avoid = null, corner = null) {
  if (avoid) {
    const zone = [cursor.x - gap, cursor.y - gap, cursor.x + gap, cursor.y + gap];
    const rate = (p, c) => { const r = [p.x, p.y, p.x + size.w, p.y + size.h]; return { ...p, corner: c, covers: overlapArea(r, zone) > 0, hit: avoid.reduce((sum, box) => sum + overlapArea(r, box), 0) }; };
    const candidates = [0, 1, 2, 3].map((c) => rate(barCorner(cursor, size, area, gap, c), c));
    const xs = [cursor.x + gap, cursor.x - gap - size.w, ...avoid.flatMap((b) => [b[2], b[0] - size.w])];
    const ys = [cursor.y + gap, cursor.y - gap - size.h, ...avoid.flatMap((b) => [b[3], b[1] - size.h])];
    const near = (p) => Math.hypot(p.x + size.w / 2 - cursor.x, p.y + size.h / 2 - cursor.y);
    const extra = xs.flatMap((x) => ys.map((y) => rate(clampBar(x, y, size, area), null))).sort((p, q) => near(p) - near(q));
    const kept = candidates[corner];
    const best = kept && !kept.covers && !kept.hit ? kept
      : [...candidates, ...extra].reduce((q, p) => (p.covers !== q.covers ? !p.covers : p.hit < q.hit) ? p : q);
    return { x: best.x, y: best.y, corner: best.corner };
  }
  let x = cursor.x + gap, y = cursor.y + gap;
  if (x + size.w > area.w) x = cursor.x - gap - size.w;
  if (y + size.h > area.h) y = cursor.y - gap - size.h;
  return clampBar(x, y, size, area);
}

/** The history lines that contain the filter text (any case). */
export const filterLines = (lines, q) => { const t = String(q || '').trim().toLowerCase(); return t ? lines.filter((l) => `${l.pre} ${l.ans || ''}`.toLowerCase().includes(t)) : lines; };
/** The history as plain text, one line each, for Copy history. */
export const linesText = (lines) => lines.map((l) => `${l.pre}${l.ans ? ' ' + l.ans : ''}`).join('\n');
/** The last three lines for the fade: 1 newest, 2 and 3 older. */
export const fadeOf = (lines) => lines.slice(-3).map((l, i, a) => ({ ...l, age: a.length - i }));
