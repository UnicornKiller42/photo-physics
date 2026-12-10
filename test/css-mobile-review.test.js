// Phone and touch checks on style.css and doc.css, read as text:
// tinted button labels, no sticky hover, no selectable bar titles,
// press feedback where the tap highlight is cleared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const css = readFileSync(new URL('style.css', root), 'utf8');
const docCss = readFileSync(new URL('doc.css', root), 'utf8');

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

test('tinted button labels make 4.5:1 on their fill, at rest and on hover', () => {
  assert.match(css, /\.btn\.tint \{ background: var\(--tint-fill\); color: var\(--tint-text\); \}/);
  const cases = [
    ['light', light, { page: hex(light['--bg']), card: hex(light['--card']), 'sheet over black': [218, 218, 222] }],
    ['dark', dark, { page: hex(dark['--bg']), card: hex(dark['--card']), 'sheet card': hex('#2c2c2e') }],
  ];
  for (const [name, t, grounds] of cases) {
    const fill = rgba(t['--tint-fill']);
    const label = hex(t['--tint-text']);
    for (const [where, bg] of Object.entries(grounds)) {
      // Hover (18% fill) only happens with a mouse, so not on the phone sheet.
      for (const a of /sheet/.test(where) ? [fill[3]] : [fill[3], 0.18]) {
        const r = ratio(label, over([...fill.slice(0, 3), a], bg));
        assert.ok(r >= 4.5, `${name} label on ${where} (fill ${a}): ${r.toFixed(2)}`);
      }
    }
  }
});

test('hover styles only apply on devices that can hover, so taps do not stick', () => {
  for (const [name, src] of [['style.css', css], ['doc.css', docCss]]) {
    const outside = src.replace(/@media[^{]*\(hover: hover\)[^{]*\{(?:[^{}]*\{[^}]*\})*[^{}]*\}/g, '');
    assert.doesNotMatch(outside, /:hover/, name);
  }
});

test('no transition: all and no 100vh heights', () => {
  for (const src of [css, docCss]) {
    assert.doesNotMatch(src, /transition:\s*all\b/);
    assert.doesNotMatch(src, /\b100vh\b/);
  }
});

test('long-press does not select the bar titles or the sheet header', () => {
  const sel = css.match(/\n([^\n{]*)\{ -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; \}/)[1];
  for (const s of ['button', '.topbar', '.panel-nav']) assert.ok(sel.split(',').map((x) => x.trim()).includes(s), s);
});

test('the long page shows a pressed state on its contents links', () => {
  assert.match(css, /-webkit-tap-highlight-color: transparent/);
  assert.match(docCss, /\.doc \.toc a:active \{ background: var\(--fill-2\); \}/);
});
