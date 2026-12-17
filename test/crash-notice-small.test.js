// The crash notice names a byte size readably: a photo under 1 MB reads in KB
// (or bytes), never "(0.0 MB)".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crashText } from '../src/keep.js';

const size = (v) => crashText(v).match(/^The last photo \((.*?)\) may have been too large/)[1];

test('sizes under 1 MB read in KB, not as 0.0 MB', () => {
  assert.equal(size('48213'), '48 KB');
  assert.equal(size('2048'), '2 KB');
  assert.equal(size('999000'), '999 KB');
});

test('sizes under 1 KB read in bytes', () => {
  assert.equal(size('512'), '512 bytes');
  assert.equal(size('1'), '1 byte');
});

test('near 1 MB rounds up to MB, and larger sizes read as before', () => {
  assert.equal(size('999600'), '1.0 MB');
  assert.equal(size('3500000'), '3.5 MB');
  assert.equal(size('48213000'), '48 MB');
});

test('the wording around the size is unchanged', () => {
  assert.equal(crashText('48213'), "The last photo (48 KB) may have been too large for this device's memory. Try a smaller copy, or a computer.");
});
