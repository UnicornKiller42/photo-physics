import test from 'node:test';
import assert from 'node:assert/strict';
import { sniffFormat } from '../src/metadata.js';
import { openError, OPEN_ERRORS, RAW_EXT } from '../src/plain.js';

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

// What a failed open shows for these RAW files, from their own first bytes:
// NRW, SR2, SRF, ERF, 3FR and MEF are plain TIFF; ORF starts IIRO or IIRS,
// RW2 and RWL IIU.
test('other camera RAW files are named as RAW, not TIFF or not a picture', () => {
  const head = (s) => Buffer.from(`${s}\x08\0\0\0\0\0`, 'latin1');
  const files = { nrw: 'II*\0', sr2: 'II*\0', srf: 'II*\0', erf: 'II*\0', '3fr': 'II*\0', mef: 'MM\0*',
    orf: 'IIRO', ORF: 'IIRS', rw2: 'IIU\0', rwl: 'IIU\0' };
  for (const [ext, magic] of Object.entries(files)) {
    const msg = openError(sniffFormat(head(magic)), `P1000001.${ext}`);
    assert.equal(msg, `This browser can't open camera RAW files like this ${ext.toUpperCase()}. Export it as JPEG or PNG first.`, ext);
  }
});

// Canon CR3 is ISO media with the major brand 'crx ', and Fujifilm RAF
// starts "FUJIFILMCCD-RAW "; neither is TIFF, so both were "not a picture".
const cr3Head = Buffer.from('\0\0\0\x18ftypcrx \0\0\0\x01crx isom\0\0\x01\x18moov', 'latin1');
const rafHead = Buffer.from('FUJIFILMCCD-RAW 0201FF383501X-T3\0\0\0\0', 'latin1');

test('Canon CR3 and Fujifilm RAF files are named as RAW from their first bytes', () => {
  assert.equal(sniffFormat(cr3Head), 'cr3');
  assert.equal(sniffFormat(rafHead), 'raf');
  for (const [head, ext] of [[cr3Head, 'CR3'], [rafHead, 'RAF']]) {
    const want = `This browser can't open camera RAW files like this ${ext}. Export it as JPEG or PNG first.`;
    for (const name of [`IMG_0001.${ext}`, `IMG_0001.${ext.toLowerCase()}`, 'download.bin', '']) {
      assert.equal(openError(sniffFormat(head), name), want, `${ext} as ${name}`);
    }
  }
  assert.match('IMG_0001.cr3', RAW_EXT);
  assert.match('DSCF0001.RAF', RAW_EXT);
});

test('a crx brand only counts as the major brand; HEIC and AVIF keep theirs', () => {
  const ftyp = (s) => Buffer.from(`\0\0\0\x18ftyp${s}`, 'latin1');
  assert.equal(sniffFormat(ftyp('heic\0\0\0\0mif1crx ')), 'heic');
  assert.equal(sniffFormat(ftyp('avif\0\0\0\0avifcrx ')), 'avif');
  assert.equal(sniffFormat(ftyp('isom\0\0\0\0crx isom')), null);
  assert.equal(sniffFormat(Buffer.from('FUJIFILM', 'latin1')), null, 'only the full RAF mark');
});

// GoPro GPR (DNG-based), Kodak DCR and KDC, Leaf MOS and Hasselblad FFF are
// TIFF inside too, so they were called TIFF pictures; they also open as photos.
test('GoPro, Kodak, Leaf and Hasselblad RAW files are named as RAW, not TIFF', () => {
  for (const ext of ['gpr', 'dcr', 'kdc', 'mos', 'fff']) {
    const name = `GOPR0001.${ext}`;
    assert.equal(openError(sniffFormat(tiffHead), name), `This browser can't open camera RAW files like this ${ext.toUpperCase()}. Export it as JPEG or PNG first.`, ext);
    assert.match(name.toUpperCase(), RAW_EXT);
  }
  assert.doesNotMatch('notes.gpx', RAW_EXT);
  assert.doesNotMatch('report.doc', RAW_EXT);
});
