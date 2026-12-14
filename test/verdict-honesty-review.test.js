// A fact-checker's pass over the card and summary wording: a failed check
// names possible causes, never one as fact, and a passed check speaks only
// for what was marked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainCard } from '../src/cards.js';
import { overall } from '../src/plain.js';

const it = (check, key, status, data) => ({ check, key, status, data, text: '' });

test('a horizon that fails gives causes as possibilities, ordinary first', () => {
  const p = plainCard('perspective', [it('perspective', 'strict-bad', 'bad')]);
  assert.equal(p.body[0], 'Lines on the ground must all meet on one horizon, and these can’t. One of the groups may not really be level, or may come from another photo.');
  const l = plainCard('lines', [it('lines', 'hz-bad', 'bad')]);
  assert.equal(l.body[0], 'Groups marked On ground point at different horizons. One of them may not really be level, or may come from another photo.');
  for (const c of [p, l]) assert.doesNotMatch(c.body.join(' '), /\bis tilted\b|\bbelongs to another photo\b/);
});

test('reflections that miss one point: the honest cause first, both only possible', () => {
  const r = plainCard('reflections', [it('reflections', 'bad', 'bad', { outliers: 0 })]);
  assert.equal(r.body[0], 'In a flat mirror or still water, every line from an object to its reflection meets at one point. These don’t. The surface may be curved or rippled, or a reflection may have been moved.');
});

test('a passed hand check speaks only for the marks, not the whole photo', () => {
  const s = plainCard('shadows', [it('shadows', 'ok', 'ok')], { count: 4 });
  assert.equal(s.summary, 'The marked shadows fit one light.');
  const r = plainCard('reflections', [it('reflections', 'ok', 'ok')]);
  assert.equal(r.summary, 'The marked reflections fit one flat surface.');
});

test('too little to check never says the File card has leads it does not have', () => {
  const noExif = { check: 'file', status: 'info', text: 'File: no camera metadata (EXIF) found.' };
  const o = overall([noExif]);
  assert.equal(o.title, 'Too little to check');
  assert.doesNotMatch(o.sub, /gives leads/);
  assert.match(o.sub, /^None of the checks of the picture itself found enough to test, and the file data alone proves nothing\./);
});
