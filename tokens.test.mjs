import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('./web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, block]) => [
  selector.trim(), Object.fromEntries([...block.matchAll(/([\w-]+):\s*([^;]+)/g)].map(([, key, value]) => [key, value.trim()])),
]);

function declarations(selector) {
  const rule = rules.find(([name]) => name === selector);
  assert.ok(rule, `${selector} rule exists`);
  return rule[1];
}

function resolve(value, tokens) {
  const variable = /^var\((--[\w-]+)\)$/.exec(value);
  if (!variable) return value;
  assert.ok(tokens[variable[1]], `${variable[1]} is defined`);
  return resolve(tokens[variable[1]], tokens);
}

function rgb(hex) {
  assert.match(hex, /^#[a-f\d]{6}$/i);
  return hex.slice(1).match(/../g).map((channel) => parseInt(channel, 16));
}

function luminance(rgb) {
  return rgb.map((channel) => channel / 255)
    .map((channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
    .reduce((sum, channel, i) => sum + channel * [.2126, .7152, .0722][i], 0);
}

function contrast(foreground, background, label) {
  const a = luminance(rgb(foreground)), b = luminance(background);
  const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  assert.ok(ratio >= 4.5, `${label} is ${ratio.toFixed(2)}:1 (needs 4.5:1)`);
}

test('411c keeps the root token names and makes system dark match explicit dark', () => {
  // Custom properties present before 411c, including the drawing and PDF tokens read by JS.
  const names = `app panel ribbon panel-head ctx line line2 text muted mutedink canvas sheet sheetline part partline
    accent accentink accenttext sel mark grip snap-mark grip-cold grip-hover grip-hot box-window field shadow film ok
    pdpaper r dim cmd-log-bg cmd-log-text cmd-log-error cmd-log-answer selection alignment-guide crossing edge-opacity sans mono`;
  const light = declarations(':root');
  for (const name of names.split(/\s+/)) assert.ok(light[`--${name}`], `--${name} still exists`);
  assert.deepEqual(declarations(":root:not([data-theme='light'])"), declarations(":root[data-theme='dark']"));
});

test('411c light and dark chrome text reaches 4.5:1', () => {
  const light = declarations(':root');
  const dark = { ...light, ...declarations(":root[data-theme='dark']") };
  const drawtip = declarations('.drawtip, .meas-tag');
  const dynamicTip = declarations('.drawtip.dynamic-input, .meas-tag');
  const selectedRow = rules.find(([selector]) => selector.startsWith(':where(') && selector.includes('.layer.on,'))?.[1];
  assert.equal(selectedRow?.['--muted'], 'var(--text)', 'selected rows use the body ink for muted labels');

  for (const [theme, tokens] of Object.entries({ light, dark })) {
    const check = (fg, bg, label, palette = tokens) => contrast(resolve(fg, palette), rgb(resolve(bg, palette)), `${theme} ${label}`);
    for (const surface of ['app', 'panel', 'panel-head', 'canvas', 'field', 'sel']) {
      const palette = surface === 'sel' ? { ...tokens, ...selectedRow } : tokens;
      for (const ink of ['text', 'muted', 'accenttext']) {
        check(`var(--${ink})`, `var(--${surface})`, `--${ink} on --${surface}`, palette);
      }
    }
    check('var(--mutedink)', 'var(--app)', '--mutedink on --app');
    check('var(--mutedink)', 'var(--panel)', '--mutedink on --panel');
    check('var(--accentink)', 'var(--accent)', '--accentink on --accent');
    check(drawtip.color, drawtip.background, '.drawtip');

    const commandRoot = theme === 'dark' ? ":root[data-theme='dark']" : ':root';
    const command = rules.find(([selector]) => selector.endsWith(`${commandRoot} .status .cb-hint`))?.[1];
    assert.ok(command, `${theme} command and status palette exists`);
    check('var(--muted)', tokens['--app'], 'status hint on --app', { ...tokens, ...command });
    check(dynamicTip.color, dynamicTip.background, '.drawtip.dynamic-input', { ...tokens, ...command });

    // The translucent command log can sit over white paper or dark geometry.
    const rgba = /^rgba\((\d+), (\d+), (\d+), ([.\d]+)\)$/.exec(tokens['--cmd-log-bg']);
    assert.ok(rgba, `${theme} command log RGBA`);
    const [r, g, b, alpha] = rgba.slice(1).map(Number);
    for (const underlay of [0, 255]) {
      const background = [r, g, b].map((channel) => channel * alpha + underlay * (1 - alpha));
      contrast(tokens['--cmd-log-text'], background, `${theme} --cmd-log-text on --cmd-log-bg over ${underlay}`);
    }
  }
});

test('411c disabled ink is at least 2:1 from --muted, --mutedink and the enabled ink', () => {
  const light = declarations(':root');
  const dark = { ...light, ...declarations(":root[data-theme='dark']") };
  const ratio = (a, b) => {
    const [x, y] = [a, b].map((hex) => luminance(rgb(hex)));
    return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  };
  for (const [theme, tokens] of Object.entries({ light, dark })) {
    for (const other of ['muted', 'mutedink', 'text']) {
      const r = ratio(tokens['--disabled'], tokens[`--${other}`]);
      assert.ok(r >= 2, `${theme} --disabled vs --${other} is ${r.toFixed(2)}:1 (needs 2:1)`);
    }
  }
  const off = rules.filter(([selector, style]) => style.color && /:disabled\b(?!:hover)|\.off\b|\.disabled\b/.test(selector) && !/:hover/.test(selector) && selector !== '.propbox .fld:disabled'); // read-only values: step 189 needs 4.5:1
  assert.ok(off.length >= 10, `found ${off.length} disabled-state colour rules`);
  for (const [selector, style] of off) assert.ok(['var(--disabled)', 'inherit'].includes(style.color), `${selector} uses the disabled ink`);
});

test('411c type sizes and corner radii follow the chrome scale', () => {
  const sizes = ['11px', '12px', '13px', '16px', '20px'];
  const pills = new Set(['.pv-btn', '.status .tool-chip', '.status .plan-chip', '.swin', '.cutchip', '.bn', '.chp', '.chip']);
  assert.equal(declarations(':root')['--r'], '4px');
  for (const [selector, style] of rules) {
    const size = style['font-size'] ?? style.font?.match(/(?:^|\s)(\d+(?:\.\d+)?px)(?=[/\s]|$)/)?.[1];
    // 157b uses the exact AutoCAD caption size in the 16px ribbon group band.
    if (size && size !== 'inherit' && !(selector === '.ribbon-gtitle' && size === '10.5px')) {
      assert.ok(sizes.includes(size), `${selector} type size ${size}`);
    }
    const radii = style['border-radius']?.split(/\s+/) ?? [];
    for (const radius of radii) {
      const allowed = ['0', '4px', '8px', '50%', 'var(--r)'];
      assert.ok(allowed.includes(radius) || (radius === '999px' && pills.has(selector)), `${selector} radius ${radius}`);
    }
  }
});
