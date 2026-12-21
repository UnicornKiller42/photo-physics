// The start screen: the hero's own "Open a photo" and "Try an example" sit
// right under the top bar, so the bar's Open and Examples stay hidden until a
// photo is open (body.no-img, removed in src/app.js as one loads). They keep
// their place, so nothing moves as they come back, and the file input they
// share with the hero stays focusable, with its ring on the hero's Open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const rule = (sel) => {
  const m = css.match(new RegExp(`(?:^|[}\\s])${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `found ${sel}`);
  return m[1];
};

test('the top bar hides Open and Examples only while no photo is open, keeping their space', () => {
  assert.match(rule('body.no-img .bar-btn'), /visibility:\s*hidden/);
  assert.doesNotMatch(rule('body.no-img .bar-btn'), /display/);
  // Both bar buttons are .bar-btn; the file input is not, so it stays in the tab order.
  assert.equal(index.match(/class="bar-btn[^"]*"/g).length, 2);
  assert.doesNotMatch(index.match(/<input id="file"[^>]*>/)[0], /bar-btn/);
  assert.doesNotMatch(css, /no-img[^{]*(\.actions|#file)[^{]*\{[^}]*(visibility|display)/);
});

test('with the bar buttons hidden, the focused file input rings the hero Open', () => {
  const sel = '.no-img:has(#file:focus-visible) .hero label';
  assert.match(rule(sel), /outline:\s*3px solid var\(--tint\)/);
  assert.match(index, /<label class="btn fill" for="file">Open a photo<\/label>/);
  // The more-contrast colours cover it as they do the other file labels.
  assert.match(css, /label\.row:has\(\+ \.vh:focus-visible\), [^{]*\.no-img:has\(#file:focus-visible\) \.hero label[^{]*\{ outline-color: var\(--tint\); \}/);
});
