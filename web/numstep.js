// numstep.js — the - / + buttons of a number box (TODO 371): hold repeats, Shift is x10, ArrowUp / ArrowDown step the same.
import { h, icon } from './dom.js';

/** The value one press (dir -1 / +1) leads to, kept inside lo..hi; null when there is nowhere to go (or the text is no number). Empty is 0. */
export function stepValue(text, dir, { step = 1, lo = 0, hi = Infinity } = {}) {
  const v = Number(String(text).trim());
  if (!Number.isFinite(v) || (dir > 0 ? v >= hi : v <= lo)) return null;
  return Math.min(hi, Math.max(lo, Math.round((v + dir * step) * 1e6) / 1e6));       // 8.1 + 1 is 9.1; rounded before the limits, so never past them
}

/**
 * The box between its two buttons. rule(): { step, lo, hi } as they are now. A step fires the box's own 'input'; letting go fires 'change'.
 * onStart / onEnd bracket one press-and-hold. The returned element has paint(): greys the buttons that cannot move.
 * caption: a <label for> above the three, which makes the element a whole field; the box stays its direct child.
 */
export function numStepper(input, label, rule, { onStart, onEnd, caption } = {}) {
  let held = false, timer = 0, minus, plus;
  const next = (dir, times = 1) => {
    if (input.disabled || input.readOnly) return null;
    const r = rule();
    return stepValue(input.value, dir, { ...r, step: (r.step ?? 1) * times });
  };
  const paint = () => { minus.disabled = next(-1) == null; plus.disabled = next(1) == null; };
  function end() {
    clearTimeout(timer);
    window.removeEventListener('blur', end);
    if (!held) return;
    held = false;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    onEnd?.();
    paint();
  }
  const begin = () => { end(); held = true; onStart?.(); };
  /** One step. false: no further step that way. */
  const step = (dir, times) => {
    const v = next(dir, times);
    if (v == null) return false;
    input.value = String(v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    paint();
    return next(dir) != null;
  };
  const button = (dir, name, glyph) => {
    // out of the Tab order, as a spin box's arrows are: the keyboard steps with ArrowUp / ArrowDown in the box
    const b = h('button', { class: 'btn', type: 'button', tabindex: '-1', 'aria-label': `${name} ${label}`, title: `${name} ${label} (Shift: × 10; hold to repeat)` }, icon(glyph, 14));
    b.addEventListener('mousedown', (e) => e.preventDefault());       // the focus stays where it was
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      begin();
      const times = e.shiftKey ? 10 : 1;
      const tick = (wait) => { if (!input.isConnected || !step(dir, times)) end(); else timer = setTimeout(tick, wait, 80); };
      window.addEventListener('blur', end);
      tick(400);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, end);
    b.addEventListener('click', (e) => { if (e.detail) return; begin(); step(dir, e.shiftKey ? 10 : 1); end(); });       // no pointer (a screen reader): a mouse click was handled at pointerdown
    return b;
  };
  minus = button(-1, 'Decrease', 'minus');
  plus = button(1, 'Increase', 'plus');
  input.addEventListener('keydown', (e) => {
    const dir = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (!dir || e.ctrlKey || e.altKey || e.metaKey || input.readOnly) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) begin();
    step(dir, e.shiftKey ? 10 : 1);
  });
  input.addEventListener('keyup', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') end(); });
  input.addEventListener('blur', end);
  input.addEventListener('input', paint);
  paint();
  return Object.assign(h('div', { class: caption ? 'field numstep' : 'numstep' }, caption, minus, input, plus), { paint });
}
