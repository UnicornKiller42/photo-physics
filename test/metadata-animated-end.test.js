// Animations that lack their end marker. An APNG (acTL chunk) cut exactly
// after an fdAT chunk has whole default-image data and ends on a chunk
// boundary, and a looping GIF (NETSCAPE2.0 extension) cut right after its
// first frame has one whole frame: neither may pass as complete. An APNG
// missing only IEND passes when every frame header (fcTL) the acTL counts
// is there and the last frame's data is a whole zlib stream of its size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const le16 = (n) => [n & 255, (n >> 8) & 255];

// ---- APNG ----------------------------------------------------------------

const chunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];
const png = (chunks, end = true) =>
  Uint8Array.from([
    0x89, ...enc('PNG\r\n\x1a\n'),
    ...chunk('IHDR', [...be32(8), ...be32(8), 8, 2, 0, 0, 0]),
    ...chunks.flatMap(([t, d]) => chunk(t, d)),
    ...(end ? chunk('IEND', []) : []),
  ]);

// Rows for a w x h RGB 8-bit frame, barely compressible.
const rows = (w, h, salt = 0) => Buffer.from(Array.from({ length: h * (1 + 3 * w) }, (_, i) => (i * 7919 + salt) % 251));
const Z = [...deflateSync(rows(8, 8))];
const acTL = (n) => ['acTL', [...be32(n), ...be32(0)]];
let seq = 0;
const fcTL = (w, h) => ['fcTL', [...be32(seq++), ...be32(w), ...be32(h), ...be32(0), ...be32(0), ...be16(1), ...be16(10), 0, 0]];
const fdAT = (bytes) => ['fdAT', [...be32(seq++), ...bytes]];

/** Three frames: the default image is frame 0, then two 4 x 4 fdAT frames,
 * the last one's data split over two fdAT chunks. */
function threeFrames() {
  seq = 0;
  const z1 = [...deflateSync(rows(4, 4, 1))];
  const z2 = [...deflateSync(rows(4, 4, 2))];
  return [
    acTL(3),
    fcTL(8, 8), ['IDAT', Z],
    fcTL(4, 4), fdAT(z1),
    fcTL(4, 4), fdAT(z2.slice(0, 20)), fdAT(z2.slice(20)),
  ];
}

test('an APNG cut exactly after an fdAT chunk is cut off, though its IDAT is whole', async () => {
  const all = threeFrames();
  // After the second frame: one fcTL and its data missing.
  const cut = await readFileInfo(png(all.slice(0, 5), false));
  assert.equal(cut.format, 'png');
  assert.equal(cut.truncated, true);
  assert.ok(!cut.noEnd);
  assert.ok(fileFindings(cut).some((x) => /PNG file ends early/.test(x.text)));
  assert.match(fileRows(cut)[0][1], /cut off/);
  assert.ok(!fileRows(cut).some(([k]) => k === 'File end'));
  // Every fcTL there, but the last frame's data cut at an fdAT boundary.
  const partLast = await readFileInfo(png(all.slice(0, 7), false));
  assert.equal(partLast.truncated, true);
  assert.ok(!partLast.noEnd);
  // Last frame header there, no data for it at all.
  const noData = await readFileInfo(png(all.slice(0, 6), false));
  assert.equal(noData.truncated, true);
  // Only the default image: the acTL promises more frames.
  const onlyFirst = await readFileInfo(png(all.slice(0, 3), false));
  assert.equal(onlyFirst.truncated, true);
});

test('an APNG with every frame whole, missing only IEND, is not cut off', async () => {
  const info = await readFileInfo(png(threeFrames(), false));
  assert.equal(info.truncated, false);
  assert.equal(info.noEnd, true);
  // With IEND: complete, no note.
  const whole = await readFileInfo(png(threeFrames()));
  assert.equal(whole.truncated, false);
  assert.ok(!whole.noEnd);
  // A one-frame APNG whose only frame is the default image.
  seq = 0;
  const one = await readFileInfo(png([acTL(1), fcTL(8, 8), ['IDAT', Z]], false));
  assert.equal(one.truncated, false);
  assert.equal(one.noEnd, true);
});

test('an APNG whose default image is not a frame counts only the fcTL frames', async () => {
  seq = 0;
  const z = [...deflateSync(rows(4, 4, 3))];
  const frames = [acTL(1), ['IDAT', Z], fcTL(4, 4), fdAT(z)];
  const info = await readFileInfo(png(frames, false));
  assert.equal(info.truncated, false);
  assert.equal(info.noEnd, true);
  // Cut before the one animation frame: the default image alone is whole.
  const cut = await readFileInfo(png(frames.slice(0, 2), false));
  assert.equal(cut.truncated, true);
  // Frame data whole but for the wrong size: the rows do not add up.
  seq = 0;
  const wrong = await readFileInfo(png([acTL(1), ['IDAT', Z], fcTL(5, 4), fdAT(z)], false));
  assert.equal(wrong.truncated, true);
});

// ---- GIF -----------------------------------------------------------------

const image = (data = new Array(40).fill(7)) => [0x2c, 0, 0, 0, 0, ...le16(8), ...le16(8), 0, 2, data.length, ...data, 0];
const control = () => [0x21, 0xf9, 4, 0, 10, 0, 0, 0];
const loop = (id = 'NETSCAPE2.0') => [0x21, 0xff, 11, ...enc(id), 3, 1, 0, 0, 0];
const gif = (blocks, end = true) =>
  Uint8Array.from([...enc('GIF89a'), ...le16(8), ...le16(8), 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...blocks, ...(end ? [0x3b] : [])]);

test('a looping GIF cut right after its first frame is cut off', async () => {
  for (const id of ['NETSCAPE2.0', 'ANIMEXTS1.0']) {
    const info = await readFileInfo(gif([...loop(id), ...control(), ...image()], false));
    assert.equal(info.truncated, true, id);
    assert.ok(!info.noTrailer, id);
    assert.ok(fileFindings(info).some((x) => /GIF file ends early/.test(x.text)), id);
    assert.ok(!fileRows(info).some(([k]) => k === 'File end'), id);
    // With the trailer: complete, even with only one frame.
    assert.equal((await readFileInfo(gif([...loop(id), ...control(), ...image()]))).truncated, false, id);
  }
  // Another application extension (not a loop) does not make it an animation.
  const other = await readFileInfo(gif([...loop('OTHERAPP1.0'), ...control(), ...image()], false));
  assert.equal(other.truncated, false);
  assert.equal(other.noTrailer, true);
});
