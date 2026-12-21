import test from 'node:test';
import assert from 'node:assert/strict';
import { sniffFormat } from '../src/metadata.js';
import { openError, OPEN_ERRORS } from '../src/plain.js';

// Camera RAW files built on TIFF (DNG, NEF, CR2, ARW, PEF, SRW) sniff as
// TIFF, so a failed open must not call them "TIFF pictures".
const tiffHead = Buffer.from('II*\0\x08\0\0\0\0\0', 'latin1');

test('a TIFF-based camera RAW file that fails to open is named as RAW, not TIFF', () => {
  assert.equal(sniffFormat(tiffHead), 'tiff');
  for (const ext of ['dng', 'nef', 'cr2', 'arw', 'orf', 'rw2', 'pef', 'srw']) {
    for (const name of [`IMG_0001.${ext}`, `IMG_0001.${ext.toUpperCase()}`]) {
      const msg = openError('tiff', name);
      assert.doesNotMatch(msg, /TIFF/, name);
      assert.match(msg, /camera RAW/, name);
      assert.ok(msg.includes(`this ${ext.toUpperCase()}`), `${name}: ${msg}`);
    }
  }
});

test('a plain TIFF, or a RAW name that does not sniff as TIFF, keeps its wording', () => {
  assert.equal(openError('tiff', 'scan.tif'), OPEN_ERRORS.tiff);
  assert.equal(openError('tiff', 'scan.tiff'), OPEN_ERRORS.tiff);
  assert.equal(openError('tiff'), OPEN_ERRORS.tiff);
  assert.equal(openError('tiff', 'notes.dng.tif'), OPEN_ERRORS.tiff);
  assert.equal(openError(null, 'IMG_0001.nef'), OPEN_ERRORS.notImage);
});
