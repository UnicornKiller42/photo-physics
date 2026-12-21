// The EXIF size is read sideways under Orientation 5 to 8, the four that
// turn the picture a quarter, and as stored under 1 to 4 and anything else.
// Only Orientation 6 had a test, so a range of 6 to 7 or 5 and up passed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileFindings } from '../src/metadata.js';

const base = { format: 'jpeg', generators: [], editors: [], text: [] };
// A camera's 4000 × 3000 pixels, shown at half size with the long side up.
const said = (orientation) => fileFindings(
  { ...base, exif: { orientation, pixelX: 4000, pixelY: 3000 } },
  { w: 1500, h: 2000 },
).filter((x) => /EXIF says/.test(x.text)).map((x) => x.text);

test('Orientation 5 to 8 turns the EXIF size upright before comparing', () => {
  for (const o of [5, 6, 7, 8]) {
    const [text, ...more] = said(o);
    assert.equal(more.length, 0, `orientation ${o}`);
    assert.match(text, /\(3000 × 4000 upright\)/, `orientation ${o}`);
    assert.match(text, /same shape, so it was probably resized/, `orientation ${o}`);
    assert.doesNotMatch(text, /turned on its side/, `orientation ${o}`);
  }
});

test('Orientation 1 to 4 and out-of-range values compare the size as stored', () => {
  for (const o of [1, 2, 3, 4, 0, 9]) {
    const [text, ...more] = said(o);
    assert.equal(more.length, 0, `orientation ${o}`);
    assert.doesNotMatch(text, /upright\)/, `orientation ${o}`);
    assert.match(text, /turned on its side and resized/, `orientation ${o}`);
  }
});
