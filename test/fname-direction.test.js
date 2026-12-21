// The top bar shows a long file name in two pieces, so its end (the
// extension) always shows: a start that shrinks and a tail that stays. In a
// left-to-right bar a right-to-left name was laid out piece by piece from the
// left, so a reader going right to left met its tail first and the ellipsis
// cut away its start. The bar takes its direction from the name itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitName } from '../src/plain.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('a long right-to-left name is split into a start and a tail', () => {
  const [head, tail] = splitName('صورة_العائلة_في_الحديقة.jpg');
  assert.ok(head && tail, 'long enough to be split, so piece order matters');
});

test('the file name in the top bar takes its direction from the name', () => {
  const tag = html.match(/<[^>]*\bid="fname"[^>]*>/)?.[0];
  assert.ok(tag, 'the #fname element');
  assert.match(tag, /\bdir="auto"/);
});
