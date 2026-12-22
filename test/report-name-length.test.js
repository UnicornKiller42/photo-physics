// A saved file's name keeps at most 60 code points of the photo's name, cut
// between whole letters. Counting letters alone has no bound: in Devanagari
// a chain of consonants joined by viramas is one letter, so a long name
// could pass whole and the saved name outgrow the 255 bytes file systems allow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseName } from '../src/report.js';

const cp = (s) => [...s].length;

test('a name of one long joined letter is still cut to 60 code points', () => {
  const b = baseName(`${'क्'.repeat(150)}क.jpg`);
  assert.ok(cp(b) <= 60, `${cp(b)} code points`);
  assert.ok(Buffer.byteLength(`${b}-photo-physics-report.png`) <= 255);
});

test('a long Hindi name keeps whole letters within 60 code points', () => {
  const words = 'छुट्टियों की तस्वीरें '.repeat(10);
  const b = baseName(`${words}.jpg`);
  assert.ok(cp(b) <= 60, `${cp(b)} code points`);
  assert.ok(Buffer.byteLength(`${b}-photo-physics-report.png`) <= 255);
  // The cut falls after a whole letter of the full name.
  const full = words.trim().replace(/ /g, '-');
  let at = 0;
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(full)) {
    if (at >= b.length) break;
    at += segment.length;
  }
  assert.equal(full.slice(0, at), b);
});
