// The crash notice's size switches to whole megabytes where the rounded
// figure reaches 10, so a photo just under 10 MB reads "10 MB", not "10.0 MB".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crashText } from '../src/keep.js';

const size = (v) => crashText(v).match(/^The last photo \((.*?)\) may have been too large/)[1];

test('sizes that round to 10 MB read as whole megabytes', () => {
  assert.equal(size('9960000'), '10 MB');
  assert.equal(size('9999999'), '10 MB');
  assert.equal(size('10000000'), '10 MB');
});

test('sizes below that keep one decimal', () => {
  assert.equal(size('9940000'), '9.9 MB');
  assert.equal(size('1000000'), '1.0 MB');
});

test('no size reads with a decimal at 10 MB or more', () => {
  for (let n = 9.9e6; n <= 10.1e6; n += 1234) assert.doesNotMatch(size(String(n)), /^\d{2,}\.\d MB$/, String(n));
});
