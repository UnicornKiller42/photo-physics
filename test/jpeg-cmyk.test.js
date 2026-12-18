// A JPEG stored in CMYK, the inks of print, has four colour components and
// no chroma subsampling to speak of. Cameras and phones never save one, so
// the File details name it as CMYK (not "4:4:4") and a note says software
// saved it, which the File card reads as a routine re-save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const be16 = (n) => [(n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const zz = (t) => ZIGZAG.map((n) => t[n]);
const dqt = (q) => seg(0xdb, [0x00, ...zz(ijgTable(IJG_LUMA, q)), 0x01, ...zz(ijgTable(IJG_CHROMA, q))]);
// Adobe APP14: version 100, flags 0 and 0, then the colour transform
// (0: CMYK or RGB as stored, 1: YCbCr, 2: YCCK).
const adobe = (transform) => seg(0xee, [...Buffer.from('Adobe', 'latin1'), 0, 100, 0, 0, 0, 0, transform]);

/** A JPEG skeleton with the given components [id, sampling, table]. */
function jpeg(comps, { w = 640, h = 480, before = [] } = {}) {
  const sof = seg(0xc0, [8, ...be16(h), ...be16(w), comps.length, ...comps.flat()]);
  const sos = seg(0xda, [comps.length, ...comps.flatMap(([id]) => [id, 0]), 0, 63, 0]);
  return new Uint8Array([0xff, 0xd8, ...before.flat(), ...dqt(85), ...sof, ...sos, 0, 0, 0xff, 0xd9]);
}

const CMYK = [[1, 0x11, 0], [2, 0x11, 0], [3, 0x11, 0], [4, 0x11, 0]];
// libjpeg's YCCK: Y and K at full size, Cb and Cr halved both ways.
const YCCK = [[1, 0x22, 0], [2, 0x11, 1], [3, 0x11, 1], [4, 0x22, 0]];
const YCC = [[1, 0x11, 0], [2, 0x11, 1], [3, 0x11, 1]];

const format = (info) => Object.fromEntries(fileRows(info, { w: 640, h: 480 })).Format;

test('a CMYK JPEG is named CMYK in the details, not given a chroma subsampling', async () => {
  for (const [what, comps, extra] of [['plain CMYK', CMYK, []], ['Adobe CMYK', CMYK, [adobe(0)]], ['Adobe YCCK', YCCK, [adobe(2)]]]) {
    const info = await readFileInfo(jpeg(comps, { before: extra }));
    assert.equal(info.cmyk, true, what);
    assert.match(format(info), /^JPEG · CMYK · /, `${what}: ${format(info)}`);
    assert.doesNotMatch(format(info), /4:\d:\d/, what);
  }
});

test('a CMYK JPEG gets a note that software saved it, read as a routine re-save', async () => {
  const info = await readFileInfo(jpeg(CMYK, { before: [adobe(0)] }));
  const items = fileFindings(info, { w: 640, h: 480 });
  const note = items.find((x) => /CMYK/.test(x.text));
  assert.ok(note, items.map((x) => x.text).join('\n'));
  assert.equal(note.status, 'info');
  assert.equal(fileKey(note.text), 'resaved');
  assert.match(note.text, /print/);
  assert.match(note.text, /cameras and phones/i);
  // Next to camera data (so not the "no camera data" card), the card says it was saved again.
  const card = plainCard('file', [{ ...note, check: 'file' }]);
  assert.equal(card.summary, 'Saved again after it was taken. That is routine.');
});

test('an ordinary YCbCr or greyscale JPEG keeps its subsampling and gets no CMYK note', async () => {
  const colour = await readFileInfo(jpeg(YCC));
  assert.equal(colour.cmyk, false);
  assert.equal(colour.subsampling, '4:4:4');
  assert.match(format(colour), /^JPEG · 4:4:4 · /);
  const grey = await readFileInfo(jpeg([[1, 0x11, 0]]));
  assert.equal(grey.cmyk, false);
  assert.equal(grey.subsampling, 'grey');
  for (const info of [colour, grey]) assert.ok(!fileFindings(info, { w: 640, h: 480 }).some((x) => /CMYK/.test(x.text)));
});
