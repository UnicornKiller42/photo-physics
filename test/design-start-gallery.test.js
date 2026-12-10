// Start screen and examples gallery: small design rules read from the CSS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const rule = (sel) => {
  const i = css.indexOf(`${sel} {`);
  assert.ok(i >= 0, `${sel} rule exists`);
  return css.slice(i, css.indexOf('}', i));
};

test('the hero mark is monochrome, with no orange accent', () => {
  assert.doesNotMatch(rule('.hero-mark circle'), /orange/);
});

test('the hero heading and text wrap without a lone last word', () => {
  assert.match(rule('.hero-title'), /text-wrap:\s*balance/);
  assert.match(rule('.hero-text'), /text-wrap:\s*pretty/);
});

test('example card titles keep the card inset on both sides', () => {
  assert.match(rule('.case-title'), /padding:\s*0 14px/);
});

test('example thumbnails reserve their space before they load', () => {
  assert.match(rule('.case img'), /aspect-ratio:\s*16 \/ 10/);
});

test('buttons on the start screen and cards press, and stay still with reduced motion', () => {
  assert.match(rule('.btn:active:not(:disabled)'), /scale\(0\.97\)/);
  assert.match(rule('.case:active'), /scale\(0\.98\)/);
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.btn:active, \.bar-btn:active, \.case:active/);
});
