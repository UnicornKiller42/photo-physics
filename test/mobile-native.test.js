// Phone fixes from the mobile-native audit, read from style.css and
// src/app.js as text: the top bar fits a 320px phone, the Undo pill keeps its
// button inside the capsule, and iOS shows :active presses outside the sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const css = read('style.css');
const app = read('src/app.js');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The body of the first rule whose selector list is exactly `sel`.
function rule(src, sel) {
  const m = src.match(new RegExp(`(^|[}\\n])\\s*${esc(sel)}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `has a rule for ${sel}`);
  return m[2];
}
// The text of the @media block with exactly this query (one level of nesting).
function media(src, query) {
  const m = src.match(new RegExp(`@media ${esc(query)} \\{((?:[^{}]*\\{[^}]*\\})*[^{}]*)\\}`));
  assert.ok(m, `has @media ${query}`);
  return m[1];
}

test('at 320px the Open button drops its icon and the bar tightens, so the wordmark does not run into Examples', () => {
  const narrow = media(css, '(max-width: 359px)');
  assert.match(rule(narrow, '.bar-btn.primary .gl'), /display:\s*none/);
  assert.match(rule(narrow, '.topbar'), /gap:\s*8px/);
  // The tighter padding still clears the notch in landscape.
  assert.match(rule(narrow, '.topbar'), /padding-left:\s*max\(12px,\s*env\(safe-area-inset-left\)\)/);
});

test('the Undo pill wraps its text instead of pushing Undo out of the capsule', () => {
  const pill = rule(css, '.undo-pill');
  assert.match(pill, /width:\s*max-content/);
  assert.match(pill, /max-width:/);
  const text = rule(css, '.undo-text');
  assert.match(text, /min-width:\s*0/);
  assert.match(text, /white-space:\s*normal/);
  assert.match(rule(css, '.undo-btn'), /flex:\s*none/);
});

test('a passive touchstart listener on the document lets iOS show :active presses', () => {
  const line = "document.addEventListener('touchstart', () => {}, { passive: true });";
  assert.ok(app.includes(line), 'has the listener');
  // At the top level, not inside a function that tests lift from app.js.
  assert.match(app, new RegExp(`\\n${esc(line)}\\n`));
  // The tap highlight it stands in for stays cleared.
  assert.match(rule(css, 'html'), /-webkit-tap-highlight-color:\s*transparent/);
});
