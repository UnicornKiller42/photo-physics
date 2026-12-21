// Animated images: GIF, WebP and APNG files with more than one frame get a
// File note that the checks look at the first frame only. One-frame files
// get no note. Files are built here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, fileFindings } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];

const note = (info) => fileFindings(info).filter((x) => /animated image/.test(x.text));

// ---- GIF ----
const image = () => [0x2c, 0, 0, 0, 0, ...le16(8), ...le16(8), 0, 2, 4, 7, 7, 7, 7, 0];
const control = () => [0x21, 0xf9, 4, 0, 10, 0, 0, 0];
const loop = () => [0x21, 0xff, 11, ...enc('NETSCAPE2.0'), 3, 1, 0, 0, 0];
const gif = (frames) => Uint8Array.from([
  ...enc('GIF89a'), ...le16(8), ...le16(8), 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
  ...(frames > 1 ? loop() : []),
  ...Array.from({ length: frames }, () => [...control(), ...image()]).flat(),
  0x3b,
]);

// ---- WebP ----
const riffChunk = (type, data) => [...enc(type), ...le32(data.length), ...data, ...(data.length & 1 ? [0] : [])];
function webp(frames) {
  const vp8l = riffChunk('VP8L', [0x2f, 7, 0xc0, 1, 0, 0, 0, 0]);
  let body;
  if (frames > 1) {
    // VP8X with the animation flag, ANIM, then one ANMF per frame.
    const anmf = () => riffChunk('ANMF', [0, 0, 0, 0, 0, 0, 7, 0, 0, 7, 0, 0, 100, 0, 0, 0, ...vp8l]);
    body = [...riffChunk('VP8X', [0x02, 0, 0, 0, 7, 0, 0, 7, 0, 0]), ...riffChunk('ANIM', [0, 0, 0, 0, 0, 0]), ...Array.from({ length: frames }, anmf).flat()];
  } else body = vp8l;
  const all = [...enc('WEBP'), ...body];
  return Uint8Array.from([...enc('RIFF'), ...le32(all.length), ...all]);
}

// ---- APNG ----
const chunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];
const Z = [...deflateSync(Buffer.alloc(8 * (1 + 3 * 8), 9))];
function apng(frames, { actl = true } = {}) {
  let seq = 0;
  const fcTL = () => ['fcTL', [...be32(seq++), ...be32(8), ...be32(8), ...be32(0), ...be32(0), ...be16(1), ...be16(10), 0, 0]];
  const parts = [];
  if (actl) parts.push(['acTL', [...be32(frames), ...be32(0)]]);
  parts.push(fcTL(), ['IDAT', Z]);
  for (let i = 1; i < frames; i++) parts.push(fcTL(), ['fdAT', [...be32(seq++), ...Z]]);
  return Uint8Array.from([
    0x89, ...enc('PNG\r\n\x1a\n'),
    ...chunk('IHDR', [...be32(8), ...be32(8), 8, 2, 0, 0, 0]),
    ...parts.flatMap(([t, d]) => chunk(t, d)),
    ...chunk('IEND', []),
  ]);
}

test('an animated GIF, WebP and APNG get one note with their frame count', async () => {
  for (const [name, bytes, n] of [['GIF', gif(3), 3], ['WebP', webp(4), 4], ['APNG', apng(5), 5]]) {
    const info = await readFileInfo(bytes);
    assert.equal(info.frames, n, name);
    assert.equal(info.truncated, false, name);
    const found = note(info);
    assert.equal(found.length, 1, name);
    assert.equal(found[0].status, 'info', name);
    assert.equal(found[0].text, `File: animated image (${n} frames). The checks look at the first frame only.`, name);
    // Not mistaken for another kind of file finding.
    assert.equal(fileKey(found[0].text), 'other', name);
  }
});

test('one-frame files get no note', async () => {
  for (const [name, bytes] of [['GIF', gif(1)], ['WebP', webp(1)], ['APNG', apng(1)]]) {
    const info = await readFileInfo(bytes);
    assert.equal(info.frames, 1, name);
    assert.equal(note(info).length, 0, name);
  }
});

test('frame headers without an acTL are not an animation: browsers show the default image only', async () => {
  const info = await readFileInfo(apng(3, { actl: false }));
  assert.equal(info.frames, 1);
  assert.equal(note(info).length, 0);
});

test('an APNG counts the frame headers that arrived, not the acTL promise', async () => {
  const bytes = apng(2);
  // Say 9999 frames in the acTL: the count is still the two frame headers.
  const lie = Uint8Array.from(bytes);
  const at = 8 + 25 + 8; // after the signature and IHDR, the acTL's data
  lie.set(be32(9999), at);
  const info = await readFileInfo(lie);
  assert.equal(info.frames, 2);
  assert.match(note(info)[0].text, /\(2 frames\)/);
});

test('a GIF with no frames at all is not called animated', async () => {
  const info = await readFileInfo(gif(0));
  assert.equal(info.frames, 0);
  assert.equal(note(info).length, 0);
});

test('an animated WebP cut inside its EXIF or XMP chunk has every frame: not cut off', async () => {
  // EXIF and XMP come after the last frame (WebP container spec), so a cut
  // inside them leaves the picture whole; a cut inside a frame does not.
  for (const type of ['EXIF', 'XMP ']) {
    const anim = webp(3);
    const all = [...anim.slice(8), ...riffChunk(type, new Array(40).fill(0x41))];
    const whole = Uint8Array.from([...enc('RIFF'), ...le32(all.length), ...all]);
    const info = await readFileInfo(whole);
    assert.equal(info.truncated, false, type);
    const cut = await readFileInfo(whole.slice(0, whole.length - 10));
    assert.equal(cut.truncated, false, type);
    assert.equal(cut.frames, 3, type);
    assert.ok(!fileFindings(cut).some((x) => /ends early/.test(x.text)), type);
  }
  // Cut inside the last frame: still cut off.
  const anim = webp(3);
  assert.equal((await readFileInfo(anim.slice(0, anim.length - 4))).truncated, true);
});
