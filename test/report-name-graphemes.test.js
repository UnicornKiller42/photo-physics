// A long photo name is cut to 60 code points for the saved file's name. The
// cut must fall between whole letters as the reader sees them: a Hindi
// vowel sign cut off its consonant leaves a different letter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseName } from '../src/report.js';

test('a long name is not cut inside a letter with a combining sign', () => {
  // 59 letters, then कि (ka with the vowel sign i), 61 code points: the cut
  // drops the whole letter rather than leave a bare क.
  assert.equal(baseName(`${'a'.repeat(59)}कि.jpg`), 'a'.repeat(59));
  assert.equal(baseName(`${'a'.repeat(58)}कि.jpg`), `${'a'.repeat(58)}कि`);
  // A decomposed Hangul syllable keeps its vowel too (NFC joins it first).
  assert.equal(baseName(`${'a'.repeat(59)}\u1112\u1161\u11ab.jpg`), `${'a'.repeat(59)}한`);
});

test('names that fit and plain long names are cut as before', () => {
  assert.equal(baseName('फ़ोटो.jpg'), 'फ़ोटो');
  assert.equal(baseName(`${'a'.repeat(70)}.jpg`), 'a'.repeat(60));
  assert.equal(baseName(`${'写'.repeat(100)}.jpg`), '写'.repeat(60));
});
