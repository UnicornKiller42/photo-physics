// A cut-off JPEG must not pass as complete because the EXIF thumbnail's own
// end marker (FF D9) survived the cut, and a complete JPEG with data after
// its end marker (an MPF second image, a phone maker's trailer) must not
// read as cut off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const zz = (t) => ZIGZAG.map((n) => t[n]);
const dqt = (q) => seg(0xdb, [0x00, ...zz(ijgTable(IJG_LUMA, q)), 0x01, ...zz(ijgTable(IJG_CHROMA, q))]);
const sof = (w, h) => seg(0xc0, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const sos = () => seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
// Entropy-coded bytes with stuffed FF 00 pairs and a restart marker, as real
// scans have.
const scan = (n) => Array.from({ length: n }, (_, i) => (i % 50 === 7 ? [0xff, 0x00] : i === 300 ? [0xff, 0xd3] : [(i * 37) & 0x7f])).flat();

const thumb = () => [0xff, 0xd8, ...dqt(50), ...sof(160, 120), ...sos(), ...scan(200), 0xff, 0xd9];

/** Little-endian TIFF: IFD0 with Make, then IFD1 pointing at the thumbnail. */
function exifBlock(t, pad) {
  const le16 = (n) => [n & 255, (n >> 8) & 255];
  const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  const ifd1At = 8 + 2 + 12 + 4;
  const thumbAt = ifd1At + 2 + 2 * 12 + 4;
  return [
    ...enc('Exif\0\0'), ...enc('II'), ...le16(42), ...le32(8),
    ...le16(1), ...le16(0x010f), ...le16(2), ...le32(4), ...enc('Cam\0'), ...le32(ifd1At),
    ...le16(2),
    ...le16(0x0201), ...le16(4), ...le32(1), ...le32(thumbAt),
    ...le16(0x0202), ...le16(4), ...le32(1), ...le32(t.length),
    ...le32(0),
    ...t,
    // Cameras often pad APP1 to a fixed size after the thumbnail.
    ...new Array(pad).fill(0),
  ];
}

/** A camera-like JPEG; returns the bytes and where its parts sit. */
function photo({ pad = 64, trailer = [] } = {}) {
  const head = [0xff, 0xd8];
  const app1 = seg(0xe1, exifBlock(thumb(), pad));
  const app1At = head.length;
  const rest = [...dqt(90), ...sof(4000, 3000), ...sos()];
  const scanAt = app1At + app1.length + rest.length;
  const bytes = [...head, ...app1, ...rest, ...scan(4000), 0xff, 0xd9, ...trailer];
  const t = bytes.indexOf(0xd9, app1At); // the thumbnail's end marker
  return { bytes: Uint8Array.from(bytes), app1At, app1End: app1At + app1.length, thumbEnd: t + 1, scanAt };
}

const info = (u8) => readFileInfo(u8);

test('the thumbnail sits inside APP1 and has its own end marker', async () => {
  const f = photo();
  assert.equal(f.bytes[f.thumbEnd - 2], 0xff);
  assert.equal(f.bytes[f.thumbEnd - 1], 0xd9);
  assert.ok(f.thumbEnd < f.app1End);
  const whole = await info(f.bytes);
  assert.equal(whole.truncated, false);
  assert.equal(whole.width, 4000);
  assert.equal(whole.exif.thumb.width, 160);
});

test('cut inside APP1 after the thumbnail: the thumbnail end marker does not count', async () => {
  const f = photo();
  // Was missed: the segment runs past the file and the backwards scan found
  // the thumbnail's FF D9.
  for (const cut of [f.thumbEnd, f.thumbEnd + 1, f.thumbEnd + 32, f.app1End - 1]) {
    assert.equal((await info(f.bytes.slice(0, cut))).truncated, true, `cut at ${cut}`);
  }
});

test('cut inside the thumbnail itself is flagged', async () => {
  const f = photo();
  assert.equal((await info(f.bytes.slice(0, f.thumbEnd - 2))).truncated, true);
  assert.equal((await info(f.bytes.slice(0, f.thumbEnd - 100))).truncated, true);
});

test('cut on or just past a segment boundary before the scan is flagged', async () => {
  // Was missed: the walk ran out of bytes before any scan and left the flag
  // unset. With no padding the thumbnail ends exactly where APP1 ends.
  const f = photo({ pad: 0 });
  assert.equal(f.thumbEnd, f.app1End);
  for (const cut of [f.app1End, f.app1End + 1, f.app1End + 3, f.app1End + 10]) {
    assert.equal((await info(f.bytes.slice(0, cut))).truncated, true, `cut at ${cut}`);
  }
  const g = photo();
  assert.equal((await info(g.bytes.slice(0, g.app1End))).truncated, true);
  assert.equal((await info(g.bytes.slice(0, g.scanAt))).truncated, true, 'cut right after the scan header');
});

test('cut inside the main scan is flagged', async () => {
  const f = photo();
  for (const cut of [f.scanAt + 1, f.scanAt + 500, f.bytes.length - 2, f.bytes.length - 1]) {
    assert.equal((await info(f.bytes.slice(0, cut))).truncated, true, `cut at ${cut}`);
  }
});

test('complete files with data after the end marker are not cut off', async () => {
  // MPF: a second, complete JPEG after the first one's end marker.
  const second = [0xff, 0xd8, ...dqt(80), ...sof(1920, 1440), ...sos(), ...scan(500), 0xff, 0xd9];
  assert.equal((await info(photo({ trailer: second }).bytes)).truncated, false);
  // The second image itself cut off: the photo is still whole.
  assert.equal((await info(photo({ trailer: second.slice(0, 300) }).bytes)).truncated, false);
  // Samsung-style trailer and Google-style appended data.
  assert.equal((await info(photo({ trailer: [...enc('SEFH'), 1, 0, 0, 0, ...enc('SEFT')] }).bytes)).truncated, false);
  assert.equal((await info(photo({ trailer: [0, 0, 0x18, ...enc('ftypmp42'), ...new Array(40).fill(7)] }).bytes)).truncated, false);
});

test('a damaged APP1 length still finds the photo end marker past the thumbnail', async () => {
  const f = photo();
  const run = Uint8Array.from(f.bytes);
  run[f.app1At + 2] = 0xff; run[f.app1At + 3] = 0xf0; // far past the end
  assert.equal((await info(run)).truncated, false);
  assert.equal((await info(run.slice(0, f.scanAt + 100))).truncated, true);

  const short = Uint8Array.from(f.bytes);
  short[f.app1At + 2] = 0; short[f.app1At + 3] = 12; // walk resumes inside EXIF
  assert.equal((await info(short)).truncated, false);
  // Was missed: the walk stopped at the thumbnail and never set the flag.
  assert.equal((await info(short.slice(0, f.scanAt + 100))).truncated, true);
});
