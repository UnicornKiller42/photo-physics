// Native-feel rules on a phone, read from style.css, doc.css and the two
// pages as text: no zoom on focus, safe areas, contained scrolling, press
// feedback that survives reduced motion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const css = read('style.css');
const docCss = read('doc.css');
const pages = { 'index.html': read('index.html'), 'how-it-works.html': read('how-it-works.html') };

// The body of the first rule whose selector list is exactly `sel`.
function rule(src, sel) {
  const re = new RegExp(`(^|[}\\n])\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`);
  const m = src.match(re);
  assert.ok(m, `has a rule for ${sel}`);
  return m[2];
}

test('form fields are 16px or more, so iOS does not zoom on focus', () => {
  const body = rule(css, 'input, select, textarea');
  assert.match(body, /font-size:\s*max\(16px,\s*1em\)/);
  // No later rule takes a field back under 16px.
  for (const m of css.matchAll(/(?:^|[}\n])([^{}]*\b(?:input|select|textarea)\b[^{}]*)\{([^}]*)\}/g)) {
    const size = m[2].match(/font-size:\s*(\d+(?:\.\d+)?)px/);
    if (size) assert.ok(Number(size[1]) >= 16, `${m[1].trim()}: ${size[0]}`);
  }
});

test('hover rules sit inside (hover: hover) and (pointer: fine)', () => {
  for (const [name, src] of [['style.css', css], ['doc.css', docCss]]) {
    for (const m of src.matchAll(/@media([^{]*)\{(?:[^{}]*\{[^}]*\})*[^{}]*\}/g)) {
      if (/:hover/.test(m[0])) assert.match(m[1], /\(hover: hover\) and \(pointer: fine\)/, `${name}: ${m[1].trim()}`);
    }
  }
});

test('full-height layouts use dvh with a fallback declared first', () => {
  assert.match(css, /html, body \{ height: 100%; \}/);
  assert.match(rule(css, 'body'), /height: 100dvh;/);
  assert.match(css, /height: calc\(100% - var\(--bar-h\) - 6px\);\s*height: calc\(100dvh - var\(--bar-h\) - 6px\);/);
  assert.match(css, /height: calc\(100% - var\(--bar-h\)\); height: calc\(100dvh - var\(--bar-h\)\);/);
});

test('both pages cover the notch, and the bars pad for the safe area', () => {
  for (const [name, html] of Object.entries(pages)) {
    assert.match(html, /<meta name="viewport" content="[^"]*viewport-fit=cover/, name);
  }
  assert.match(rule(css, '.topbar'), /padding: env\(safe-area-inset-top/);
  assert.match(rule(css, '.gal-bar'), /padding: env\(safe-area-inset-top/);
  assert.match(rule(css, '.panel-scroll'), /env\(safe-area-inset-bottom/);
  assert.match(css, /--bar-h: calc\(52px \+ env\(safe-area-inset-top/);
});

test('theme-color follows light and dark, matching the bars', () => {
  for (const [name, html] of Object.entries(pages)) {
    assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)" content="#f6f6f8">/, name);
    assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content="#161618">/, name);
  }
});

test('scrolling panels keep their scroll to themselves', () => {
  for (const sel of ['.panel-scroll', '.gallery', '.empty', '.keys']) {
    assert.match(rule(css, sel), /overscroll-behavior: contain;/, sel);
  }
});

test('the photo handles its own gestures; the sheet header drags', () => {
  assert.match(rule(css, '.stage'), /touch-action: none;/);
  assert.match(css, /button, a, label, summary \{ touch-action: manipulation; \}/);
});

test('presses still show with reduced motion, where the scale is turned off', () => {
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {'));
  // Same specificity as the scale it undoes, or the scale wins.
  assert.match(reduced, /\.btn:active:not\(:disabled\) \{ transform: none; \}/);
  assert.match(reduced, /\.btn:active:not\(:disabled\), \.bar-btn:active, \.case:active, \.icon-btn:active \{ opacity: 0\.7; \}/);
});

test('icon buttons grow to 44px for fingers', () => {
  const coarse = css.slice(css.indexOf('@media (pointer: coarse) {'));
  for (const sel of ['.zbtn', '.del', '.icon-btn']) {
    assert.match(coarse, new RegExp(`\\${sel} \\{ width: 44px; height: 44px;`), sel);
  }
});
