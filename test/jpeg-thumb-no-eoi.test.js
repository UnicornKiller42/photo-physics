// A whole JPEG whose APP1 length runs past the file and whose EXIF thumbnail
// lacks its own end marker (FF D9) must not read as cut off: the only end
// marker left is the photo's. A file cut after a whole thumbnail still is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const zz = (t) => ZIGZAG.map((n) => t[n]);
const dqt = (q) => seg(0xdb, [0x00, ...zz(ijgTable(IJG_LUMA, q)), 0x01, ...zz(ijgTable(IJG_CHROMA, q))]);
const sof = (w, h) => seg(0xc0, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const sos = () => seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
const scan = (n) => Array.from({ length: n }, (_, i) => (i % 50 === 7 ? [0xff, 0x00] : i === 300 ? [0xff, 0xd3] : [(i * 37) & 0x7f])).flat();

/** Exif block with IFD0 (Make) and IFD1 pointing at `t`, then `pad` zeros. */
function exifBlock(t, pad = 64) {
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
    ...new Array(pad).fill(0),
  ];
}

/** APP1 with its length set far past the end of the file. */
function overlong(app1) {
  const a = app1.slice();
  a[2] = 0xff; a[3] = 0xf0;
  return a;
}

const thumbNoEoi = () => [0xff, 0xd8, ...dqt(50), ...sof(160, 120), ...sos(), ...scan(200)];
const thumbWhole = () => [...thumbNoEoi(), 0xff, 0xd9];
const rest = () => [...dqt(90), ...sof(4000, 3000), ...sos(), ...scan(4000)];

test('overlong APP1, thumbnail without FF D9, whole photo: not cut off', async () => {
  for (const pad of [0, 64]) {
    const bytes = Uint8Array.from([0xff, 0xd8, ...overlong(seg(0xe1, exifBlock(thumbNoEoi(), pad))), ...rest(), 0xff, 0xd9]);
    assert.equal((await readFileInfo(bytes)).truncated, false, `pad ${pad}`);
  }
});

test('overlong APP1 with a chance FF D8 FF before a whole thumbnail: not cut off', async () => {
  // A stray start marker in maker-note bytes leaves one start marker open.
  const t = [0x00, 0xff, 0xd8, 0xff, 0x12, 0x34, ...thumbWhole()];
  const bytes = Uint8Array.from([0xff, 0xd8, ...overlong(seg(0xe1, exifBlock(t))), ...rest(), 0xff, 0xd9]);
  assert.equal((await readFileInfo(bytes)).truncated, false);
});

test('cut after a whole thumbnail is still cut off', async () => {
  for (const lead of [[], [0x00, 0xff, 0xd8, 0xff, 0x12, 0x34]]) {
    const t = [...lead, ...thumbWhole()];
    const app1 = seg(0xe1, exifBlock(t));
    const bytes = [0xff, 0xd8, ...app1, ...rest(), 0xff, 0xd9];
    const thumbEnd = 2 + app1.lastIndexOf(0xd9) + 1;
    for (const cut of [thumbEnd, thumbEnd + 10, 2 + app1.length + 400]) {
      assert.equal((await readFileInfo(Uint8Array.from(bytes.slice(0, cut)))).truncated, true, `lead ${lead.length} cut ${cut}`);
    }
    // The photo cut inside its scan, after an overlong APP1.
    const run = [0xff, 0xd8, ...overlong(app1), ...rest()];
    assert.equal((await readFileInfo(Uint8Array.from(run))).truncated, true, `lead ${lead.length} overlong`);
  }
});
