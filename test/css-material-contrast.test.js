// Tint labels on the translucent bars, pill and phone sheet that float over
// the photo: 4.5:1 in light and dark, even when the photo behind is pure
// black or pure white (blur only averages, so these are the worst cases).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

function block(src, head) {
  const at = src.indexOf(head);
  assert.ok(at >= 0, `has ${head}`);
  let i = src.indexOf('{', at) + 1;
  const start = i;
  for (let depth = 1; depth; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
  }
  return src.slice(start, i - 1);
}
const tokens = (body) => Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const light = tokens(block(css, ':root {'));
const dark = { ...light, ...tokens(block(block(css, '@media (prefers-color-scheme: dark) {'), ':root {')) };

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgba = (s) => s.match(/[\d.]+/g).map(Number);
const lin = (v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = ([r, g, b, a], bg) => [r, g, b].map((v, i) => v * a + bg[i] * (1 - a));

const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const schemes = [['light', light], ['dark', dark]];

// The rule body for a selector, as written at the top level of style.css.
const rule = (sel) => block(css, `\n${sel} {`);

test('tint controls on materials use --tint-text', () => {
  for (const sel of ['.bar-btn', '.text-btn', '.undo-btn', '.nav-back', '.nav-done']) {
    assert.match(rule(sel), /color: var\(--tint-text\);/, sel);
  }
  assert.match(rule('.topbar'), /background: var\(--bar-material\);/);
  assert.match(rule('.gal-bar'), /background: var\(--bar-material\);/);
  assert.match(rule('.undo-pill'), /background: var\(--bar-material\);/);
});

test('bar material keeps tint labels at 4.5:1 over black and white photos', () => {
  for (const [name, t] of schemes) {
    const label = hex(t['--tint-text']);
    for (const [photo, bg] of [['black', BLACK], ['white', WHITE]]) {
      const r = ratio(label, over(rgba(t['--bar-material']), bg));
      assert.ok(r >= 4.5, `${name} bar over ${photo}: ${r.toFixed(2)}`);
    }
  }
});

test('phone sheet keeps tint labels at 4.5:1 over black and white photos', () => {
  for (const [name, t] of schemes) {
    const label = hex(t['--tint-text']);
    for (const [photo, bg] of [['black', BLACK], ['white', WHITE]]) {
      const r = ratio(label, over(rgba(t['--sheet']), bg));
      assert.ok(r >= 4.5, `${name} sheet over ${photo}: ${r.toFixed(2)}`);
    }
  }
});

test('hover and pressed washes sit on solid material and keep 4.5:1', () => {
  assert.match(css, /\.bar-btn:not\(\.primary\):hover \{ background: linear-gradient\(var\(--tint-fill\), var\(--tint-fill\)\), var\(--material-solid\); \}/);
  assert.match(css, /\.undo-btn:active \{ background: linear-gradient\(var\(--fill-2\), var\(--fill-2\)\), var\(--material-solid\); \}/);
  for (const [name, t] of schemes) {
    const label = hex(t['--tint-text']);
    const solid = hex(t['--material-solid']);
    for (const [state, wash] of [['hover', '--tint-fill'], ['pressed', '--fill-2']]) {
      const r = ratio(label, over(rgba(t[wash]), solid));
      assert.ok(r >= 4.5, `${name} ${state}: ${r.toFixed(2)}`);
    }
  }
});

test('reduced transparency and more contrast make the bars solid', () => {
  const solid = block(css, '@media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {');
  assert.match(solid, /--bar-material: var\(--material-solid\);/);
  assert.match(solid, /\.topbar, \.gal-bar, \.hint-pill, \.undo-pill, \.zoom \{ background: var\(--material-solid\);/);
});
