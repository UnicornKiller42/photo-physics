// A saved report or analysis is named after the photo, without its file
// extension. A name with no extension that ends in dotted numbers, as in
// "Demo 12.05" or "frame.2024.06.05", lost its last part as if it were one,
// so "frame.2024.06.05" saved as "frame.2024.06-...". An extension starts
// with a letter (jpg, heic, jp2), so only that is taken off, and Hasselblad's
// 3fr, the one RAW extension (RAW_EXT) that starts with a digit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseName } from '../src/report.js';

test('dotted numbers at the end of a name stay', () => {
  assert.equal(baseName('frame.2024.06.05'), 'frame.2024.06.05');
  assert.equal(baseName('Demo 12.05'), 'Demo-12.05');
  assert.equal(baseName('v1.10'), 'v1.10');
});

test('real extensions still go', () => {
  for (const [n, b] of [['IMG_1234.JPG', 'IMG_1234'], ['photo.jpeg', 'photo'], ['scan.jp2', 'scan'], ['Demo 12.05.2024.heic', 'Demo-12.05.2024'], ['a.webp', 'a'], ['shot.3FR', 'shot'], ['v1.3fr2', 'v1.3fr2']]) {
    assert.equal(baseName(n), b, n);
  }
});
