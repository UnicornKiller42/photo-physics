// The Lens distortion and Grain stats show a missing value as "–". Screen
// readers skip the dash or say "en dash", so a listener heard "Lens bend (k1)"
// with no value. The dash is now hidden from them and "not measured" is read
// in its place. The grain legend said "σ 0.3–1", heard as "sigma 0.3 1", and
// now says "0.3 to 1". app.js pieces are lifted from its source and run
// against stand-ins, as in grain-no-grain-lead.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// What a screen reader says for a stand-in element, and what is seen.
const spoken = (n) => n.textContent || n.innerHTML.replace(/<span aria-hidden="true">.*?<\/span>|<[^>]+>/g, '');
const seen = (n) => n.textContent || n.innerHTML.replace(/<span class="vh">.*?<\/span>|<[^>]+>/g, '');

function lensStats(lens) {
  const code = slice('function statRows(', '\n}\n') + slice('function renderLensStats() {', '\n}\n');
  const el = { textContent: '', kids: [], append(...k) { this.kids.push(...k); } };
  const document = { createElement: () => ({ textContent: '', innerHTML: '' }) };
  new Function('state', '$', 'document', 'fmtK', `${code}\nrenderLensStats();`)(
    { auto: { lens } }, () => el, document, (k) => k.toFixed(3));
  const rows = {};
  for (let i = 0; i < el.kids.length; i += 2) rows[el.kids[i].textContent] = { seen: seen(el.kids[i + 1]), said: spoken(el.kids[i + 1]) };
  return rows;
}

test('a lens bend that was not measured is read as "not measured", shown as "–"', () => {
  const rows = lensStats({ lines: 1, chains: 2, k1: null, measured: false, reason: 'few' });
  for (const k of ['Lens bend (k1)', 'Edge bow at top']) {
    assert.equal(rows[k].seen, '–', k);
    assert.equal(rows[k].said, 'not measured', k);
  }
  assert.deepEqual(rows['Long edges used'], { seen: '1 of 2', said: '1 of 2' });
});

test('no stats row is read as a bare dash', () => {
  const rows = lensStats({ lines: 1, chains: 2, k1: null, measured: false, reason: 'few' });
  for (const [k, v] of Object.entries(rows)) assert.doesNotMatch(v.said, /^\s*[–—-]?\s*$/, k);
});

test('the grain legend says its range in words', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const legend = html.slice(html.indexOf('<ul class="legend">'), html.indexOf('</ul>', html.indexOf('<ul class="legend">')));
  assert.match(legend, /σ 0\.3 to 1/);
  assert.doesNotMatch(legend, /\d\s*[–—-]\s*\d/);
});
