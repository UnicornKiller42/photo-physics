// A smaller image whose shape is within 1% of the EXIF size (by the log of
// the ratio of the two aspect ratios) reads as resized, and one just past
// that as cropped. The fixtures elsewhere are exact halves or far off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';

const base = { format: 'jpeg', generators: [], editors: [], exif: { orientation: 1, pixelX: 4000, pixelY: 3000 }, text: [] };
const said = (w, h) => fileFindings(base, { w, h }).filter((x) => /EXIF says/.test(x.text)).map((x) => x.text);

test('the line between resized and cropped is a 1% change of shape', () => {
  // 4000 × 3000 against 1000 × h: the shape is off by log(4h / 3000).
  for (const [h, word] of [[757, 'resized'], [758, 'cropped'], [743, 'resized'], [742, 'cropped']]) {
    const off = Math.abs(Math.log((4 * h) / 3000));
    assert.ok(Math.abs(off - 0.01) < 0.0015, `h ${h} is off by ${off}`);
    const [text, ...more] = said(1000, h);
    assert.equal(more.length, 0, `1000 × ${h}`);
    assert.match(text, new RegExp(`so it was probably ${word}`), `1000 × ${h}, off by ${off.toFixed(4)}`);
  }
});
