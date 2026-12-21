// The tab title holds the photo's name, cut to 80 characters. It was cut
// between code points, so a name of flags or family emoji ended in half a
// character: a lone regional letter, or a family split into its people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanText, clipText, graphemes } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const a = src.indexOf('    state.name = cleanText(name)');
const b = src.indexOf('    setFileName(state.name);', a);
assert.ok(a >= 0 && b > a, 'src/app.js sets the name and the tab title');
const code = src.slice(a, b);

function title(name) {
  const state = {};
  const document = { title: '' };
  new Function('state', 'document', 'cleanText', 'clipText', 'graphemes', 'name', code)(state, document, cleanText, clipText, graphemes, name);
  return document.title;
}

const SUFFIX = ' – Photo Physics';

test('a long name of flags is cut between flags', () => {
  const t = title(`${'🇩🇪'.repeat(100)}.jpg`);
  assert.ok(t.endsWith(`…${SUFFIX}`), t);
  const shown = t.slice(0, -SUFFIX.length - 1);
  assert.equal(shown, '🇩🇪'.repeat(graphemes(shown).length), 'whole flags only');
  assert.equal(graphemes(shown).length, 79);
});

test('a long name of family emoji keeps each family whole', () => {
  const fam = '👨‍👩‍👧‍👦';
  const t = title(`${fam.repeat(30)}x.jpg`);
  assert.equal(t, `${fam.repeat(30)}x.jpg${SUFFIX}`, '36 characters are not cut');
});

test('short and plain long names are shown as before', () => {
  assert.equal(title('IMG_1234.jpg'), `IMG_1234.jpg${SUFFIX}`);
  assert.equal(title(`${'a'.repeat(100)}.jpg`), `${'a'.repeat(79)}…${SUFFIX}`);
  assert.equal(title(`${'a'.repeat(76)}.jpg`), `${'a'.repeat(76)}.jpg${SUFFIX}`);
  assert.equal(title('   '), 'Photo Physics');
});
