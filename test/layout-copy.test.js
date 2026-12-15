// Layout and wording on the start screen, the findings panel and the long
// page: where the notes sit, steady walkthrough buttons, sentence case, the
// phone-only start text, the contents row, and what the grain card says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plainCard } from '../src/cards.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

const index = read('index.html');
const css = read('style.css');
const docCss = read('doc.css');

// The body of the first `@media <query> {` block whose text holds `marker`.
function mediaBlock(src, query, marker = '') {
  let at = src.indexOf(`@media ${query} {`);
  for (;;) {
    assert.ok(at >= 0, `has @media ${query}${marker ? ` with ${marker}` : ''}`);
    let i = src.indexOf('{', at) + 1;
    const start = i;
    for (let depth = 1; depth; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
    }
    const body = src.slice(start, i - 1);
    if (!marker || body.includes(marker)) return body;
    at = src.indexOf(`@media ${query} {`, i);
  }
}
// The declarations of `selector { ... }` (first match).
function rule(src, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = src.match(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `found ${selector}`);
  return m[1];
}

test('the notes come right after the answer, before the findings', () => {
  const home = index.slice(index.indexOf('id="vHome"'));
  const summary = home.indexOf('id="summary"');
  const notes = home.indexOf('id="tour"');
  const cards = home.indexOf('id="h-cards"');
  assert.ok(summary >= 0 && notes >= 0 && cards >= 0);
  assert.ok(summary < notes && notes < cards, 'summary, then notes, then findings');
  // Nothing but a comment between the answer and the notes.
  const between = home.slice(home.indexOf('</section>', summary) + '</section>'.length, notes);
  assert.match(between.replace(/<!--[\s\S]*?-->/g, ''), /^\s*<section class="notes"\s*$/);
});

test('the walkthrough text keeps room on phones so Back and Next stay put', () => {
  const phone = mediaBlock(css, '(max-width: 759px)', '.notes-text');
  assert.match(phone, /\.notes:has\(\.notes-count:not\(:empty\)\) \.notes-text \{\s*min-height:\s*calc\(1\.45em \* 5\);/);
  const narrow = mediaBlock(phone, '(max-width: 389px)');
  assert.match(narrow, /min-height:\s*calc\(1\.45em \* 6\)/);
  // The line height the min-height counts in.
  assert.match(rule(css, '.notes-text'), /line-height:\s*1\.45/);
});

test('the start buttons are in sentence case like the rest of the app', () => {
  assert.match(index, /<label class="btn fill" for="file">Open a photo<\/label>/);
  assert.match(index, /<button class="btn tint" id="demo2" type="button" aria-haspopup="dialog">Try an example<\/button>/);
  assert.doesNotMatch(index, /Open a Photo|Try an Example/);
});

test('phones do not offer drop or paste, but keep the How it works link', () => {
  assert.match(index, /<p class="hero-foot"><span class="hero-drop">You can also drop or paste a photo\.<\/span> <a href="how-it-works\.html">How it works<\/a><\/p>/);
  const coarse = mediaBlock(css, '(pointer: coarse)', '.hero-drop');
  assert.match(rule(coarse, '.hero-drop'), /display:\s*none/);
  assert.match(rule(coarse, '.hero-foot a'), /min-height:\s*44px/);
  assert.doesNotMatch(css, /\.hero-foot a \{[^}]*display:\s*none/);
});

test('on a narrow screen the contents are one row that scrolls inside itself', () => {
  const narrow = mediaBlock(docCss, '(max-width: 760px)', 'overflow-x');
  const toc = rule(narrow, '.toc');
  assert.match(toc, /flex-wrap:\s*nowrap/);
  assert.match(toc, /overflow-x:\s*auto/);
  // A scroll container shrinks in the grid instead of widening the page.
  assert.match(toc, /min-width:\s*0/);
  // Room inside the row for the 3px focus ring and its 2px offset.
  assert.match(toc, /padding:\s*6px /);
  assert.match(rule(narrow, '.doc .toc a'), /flex:\s*none/);
  // Still 44px targets for fingers.
  const coarse = mediaBlock(docCss, '(pointer: coarse)', '.toc');
  assert.match(rule(coarse, '.doc .toc a'), /min-height:\s*44px/);
  // The row comes after the general narrow rules, so it wins over their wrap.
  assert.ok(docCss.indexOf('@media (max-width: 760px) {') > docCss.indexOf('@media (max-width: 760px), (max-height: 500px) {'));
});

test('the grain card says what the blue squares on the photo are', () => {
  const squares = /Blue squares on the photo mark smooth areas with little grain/;
  for (const key of ['level-clean', 'level-fairly']) {
    const c = plainCard('grain', [{ check: 'grain', key, status: 'info' }]);
    assert.match(c.body.join(' '), squares, key);
  }
  const patch = plainCard('grain', [{ check: 'grain', key: 'patch', status: 'lead' }]);
  assert.match(patch.body.join(' '), squares);
  // With too few smooth areas there are no squares to explain.
  const none = plainCard('grain', [{ check: 'grain', key: 'level-none', status: 'info' }]);
  assert.doesNotMatch(none.body.join(' '), squares);
});
