// Building the page. Text always goes in as text (append / textContent),
// never through innerHTML — a task named "<b>" shows as "<b>".

/** h('button', { class: 'x', onclick: fn, 'aria-label': '…' }, 'text', child, [more]) */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = true;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

/** Replaces an element's children; takes the same nested lists and nulls as h(). */
export function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return el;
}

/** One of our own fixed icon strings → an SVG with a 1.5-unit stroke on the 24 grid. */
const iconCache = new Map();
export function svgIcon(inner, { size = 20, cap, join, label, box = 24 } = {}) {
  const attrs = `xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${box} ${box}" fill="none" stroke="currentColor" stroke-width="${1.5 * box / 24}"` +
    (cap ? ` stroke-linecap="${cap}"` : '') + (join ? ` stroke-linejoin="${join}"` : '') +
    (label ? ` role="img" aria-label="${label}"` : ' aria-hidden="true"');
  const markup = `<svg ${attrs}>${inner}</svg>`;
  let tpl = iconCache.get(markup);                      // Objects can rebuild thousands of copies of the same few icons (TODO 321b).
  if (!tpl) iconCache.set(markup, tpl = document.importNode(new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement, true));
  return tpl.cloneNode(true);
}

const PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  close: '<path d="M5 5l14 14M19 5L5 19"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/>',
  grid: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  folder: '<path d="M3 6h6l2 3h10v10H3z"/>',
  compare: '<path d="M4 4h7v16H4zM13 4h7v16h-7z"/>'
};
export function icon(name, size = 18) {
  return h('span', { class: 'icon', 'aria-hidden': 'true' }, svgIcon(PATHS[name], { size, cap: 'round', join: 'round' }));
}
