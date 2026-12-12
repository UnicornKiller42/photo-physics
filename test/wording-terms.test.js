// One name for each thing the user sees: a shadow mark is a pair, a set of
// lines is a group, the ground tick is On ground, and the AI check keeps its
// card's name. Guards against the old variants coming back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plainCard } from '../src/cards.js';

const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('shadow marks are pairs, not matches', () => {
  assert.doesNotMatch(app, /one match cannot/);
  assert.match(app, /one pair cannot contradict itself/);
  assert.doesNotMatch(html, /fits every match/);
});

test('the ground tick is called On ground everywhere, without quotes', () => {
  assert.doesNotMatch(app, /groups marked as on the ground \(/);
  assert.doesNotMatch(app, /Tick "On ground"/);
  assert.doesNotMatch(html, /tick "On ground"/);
});

test('a flagged perspective group is a group, not a set', () => {
  const c = plainCard('perspective', [{ key: 'flag', status: 'lead', data: { err: 9 } }]);
  assert.equal(c.summary, "One group of lines doesn't point at the scene's horizon.");
});

test('a detected group of one line is not "1 lines"', () => {
  assert.match(app, /`\$\{g\.segments\.length\} line\$\{g\.segments\.length === 1 \? '' : 's'\}\$\{g\.vertical/);
});

test('k1 and sigma come with a plain name in the details', () => {
  assert.match(app, /lens bend \$\{k\}/);
  assert.match(app, /'Lens bend \(k1\)'/);
  assert.match(app, /grain strength σ \$\{sig\}/);
});
