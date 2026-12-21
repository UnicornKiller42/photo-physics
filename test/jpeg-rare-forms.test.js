// Lossless JPEG (SOF3) and JPEG with more than 8 bits a sample are valid
// files that most browsers can't decode. When one fails to open, the hint
// says so rather than calling the picture damaged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFileInfo, jpegForm } from '../src/metadata.js';
import { openError, OPEN_ERRORS } from '../src/plain.js';

/** A JPEG's headers: SOI, one frame header (marker, precision, 64 x 48, 3
 * components), a scan header and EOI. Enough for the header reader. */
function jpeg(marker, precision) {
  const sof = [0xff, marker, 0, 17, precision, 0, 48, 0, 64, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0];
  const sos = [0xff, 0xda, 0, 12, 3, 1, 0, 2, 0, 3, 0, 1, 0, 0];
  return new Uint8Array([0xff, 0xd8, ...sof, ...sos, 0x12, 0x34, 0xff, 0xd9]);
}

const hint = async (u8, name = 'a.jpg') => {
  const info = await readFileInfo(u8);
  return openError('jpeg', name, { w: info.width, h: info.height, form: info.form });
};

test('a lossless JPEG that fails to open is named as such, not damaged', async () => {
  for (const m of [0xc3, 0xc7, 0xcb, 0xcf]) {
    const u8 = jpeg(m, 16);
    assert.equal((await readFileInfo(u8)).form, 'lossless', m.toString(16));
    assert.equal(jpegForm(u8), 'lossless');
    assert.equal(await hint(u8), OPEN_ERRORS.lossless);
  }
  assert.match(OPEN_ERRORS.lossless, /lossless JPEG/);
  assert.doesNotMatch(OPEN_ERRORS.lossless, /damaged/);
});

test('a 12-bit JPEG that fails to open is named as such, not damaged', async () => {
  for (const m of [0xc1, 0xc2]) {
    const u8 = jpeg(m, 12);
    assert.equal((await readFileInfo(u8)).form, 'deep');
    assert.equal(jpegForm(u8), 'deep');
    assert.equal(await hint(u8), OPEN_ERRORS.deep);
  }
  assert.match(OPEN_ERRORS.deep, /more than 8 bits/);
  assert.doesNotMatch(OPEN_ERRORS.deep, /damaged/);
});

test('an ordinary 8-bit JPEG that fails to open is still damaged', async () => {
  for (const m of [0xc0, 0xc1, 0xc2]) {
    const u8 = jpeg(m, 8);
    assert.equal((await readFileInfo(u8)).form, null);
    assert.equal(jpegForm(u8), null);
    assert.equal(await hint(u8), OPEN_ERRORS.damaged);
  }
});

test('the form only counts for a JPEG; other files and odd input give none', () => {
  assert.equal(jpegForm(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null);
  assert.equal(jpegForm(new Uint8Array()), null);
  assert.equal(openError('png', 'a.png', { form: 'lossless' }), OPEN_ERRORS.damaged);
  // Too large wins: the size is the likelier cause.
  assert.equal(openError('jpeg', 'a.jpg', { w: 30000, h: 30000, form: 'deep' }), OPEN_ERRORS.tooBig);
});

test('both open paths pass the JPEG form to the hint', () => {
  const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(app, /setHint\(openError\(head, name, \{ w: info\?\.width, h: info\?\.height, form: info\?\.form \}\)\)/);
  // Compare reads the whole file info (patch 5): the form, and the size for "too large".
  assert.match(app, /i: await Promise\.resolve\(\)\.then\(\(\) => m\.readFileInfo\(b\)\)/);
  assert.match(app, /failCompare\(openError\(head\?\.kind \?\? null, file\.name, \{ w: head\?\.i\?\.width, h: head\?\.i\?\.height, form: head\?\.i\?\.form \}\)\)/);
});

test('a garbled precision byte is damage, not a deep JPEG', async () => {
  for (const p of [0, 17, 99, 255]) {
    const u8 = jpeg(0xc0, p);
    assert.equal((await readFileInfo(u8)).form, null, String(p));
    assert.equal(await hint(u8), OPEN_ERRORS.damaged);
  }
  assert.equal((await readFileInfo(jpeg(0xc1, 16))).form, 'deep');
});
