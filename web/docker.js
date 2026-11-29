// Docker width is shared by dragging, keyboard resizing and restored settings.
// `win` (the window width) is given on Layout tabs (TODO 364b1): 30% by default, up to 50%.
export function panelWidth(value, win) {
  const max = win ? Math.max(220, Math.round(win / 2)) : 520;
  const fallback = win ? Math.max(220, Math.round(win * 0.3)) : 290;
  return Number.isFinite(value) ? Math.max(220, Math.min(max, Math.round(value))) : fallback;
}
