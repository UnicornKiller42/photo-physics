// Animated AVIF and HEIF image sequences keep their frames in a picture track
// (moov), next to a still image for the canvas. Like an animated GIF, WebP or
// PNG, they get a File note that the checks look at the first frame only.
// Files are built here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const box = (type, ...payload) => { const p = payload.flat(); return [...be32(8 + p.length), ...enc(type), ...p]; };
const full = (type, v, flags, ...payload) => box(type, [v, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...payload);

const note = (info) => fileFindings(info).filter((x) => /animated image/.test(x.text));

const hdlr = (kind) => full('hdlr', 0, 0, be32(0), enc(kind), be32(0), be32(0), be32(0), [0]);

/** One track: a handler and a sample size box (stsz with a table, stsz with one size, or stz2). */
function trak(kind, frames, { sizes = 'table', listed = frames } = {}) {
  let sz;
  if (sizes === 'table') sz = full('stsz', 0, 0, be32(0), be32(frames), ...Array.from({ length: listed }, () => be32(100)));
  else if (sizes === 'one') sz = full('stsz', 0, 0, be32(100), be32(frames));
  else sz = full('stz2', 0, 0, [0, 0, 0, 16], be32(frames), ...Array.from({ length: listed }, () => be16(100)));
  return box('trak', box('mdia', hdlr(kind), box('minf', box('stbl', sz))));
}

const IMAGE = new Array(64).fill(0x5a);

/**
 * An AVIF file as libavif writes an animation: ftyp, a meta box whose primary
 * item is the first frame, a moov box with the tracks, and mdat.
 * tracks: [[handler, frames, opts]]; meta: false leaves the still image out.
 */
function avif({ brands = ['avis', 'avif', 'msf1', 'miaf'], tracks = [['pict', 12]], meta = true } = {}) {
  const ftyp = box('ftyp', enc(brands[0]), be32(0), ...brands.slice(1).map(enc));
  const moov = box('moov', ...tracks.map(([k, n, o]) => trak(k, n, o)));
  const build = (dataAt) => full('meta', 0, 0,
    hdlr('pict'),
    full('pitm', 0, 0, be16(1)),
    full('iinf', 0, 0, be16(1), full('infe', 2, 0, be16(1), be16(0), enc('av01'), [0])),
    full('iloc', 0, 0, [0x44, 0], be16(1), be16(1), be16(0), be16(1), be32(dataAt), be32(IMAGE.length)),
    box('iprp', box('ipco', full('ispe', 0, 0, be32(640), be32(480))), full('ipma', 0, 0, be32(1), be16(1), [1], [0x81])));
  let head = [...ftyp];
  if (meta) {
    const len = build(0).length;
    head = [...head, ...build(ftyp.length + len + moov.length + 8)];
  }
  return Uint8Array.from([...head, ...moov, ...box('mdat', IMAGE)]);
}

test('an animated AVIF gets the same note as an animated GIF, with its frame count', async () => {
  const info = await readFileInfo(avif());
  assert.equal(info.format, 'avif');
  assert.equal(info.width, 640);
  assert.equal(info.height, 480);
  assert.equal(info.truncated, false);
  assert.equal(info.frames, 12);
  const found = note(info);
  assert.equal(found.length, 1);
  assert.equal(found[0].status, 'info');
  assert.equal(found[0].text, 'File: animated image (12 frames). The checks look at the first frame only.');
  assert.equal(fileKey(found[0].text), 'other');
});

test('a HEIF image sequence and a sequence with no still image are counted too', async () => {
  const heifs = await readFileInfo(avif({ brands: ['msf1', 'mif1', 'heic'], tracks: [['pict', 30, { sizes: 'one' }]] }));
  assert.equal(heifs.format, 'heic');
  assert.equal(heifs.frames, 30);
  assert.equal(note(heifs).length, 1);
  const bare = await readFileInfo(avif({ meta: false, tracks: [['pict', 8, { sizes: 'stz2' }]] }));
  assert.equal(bare.format, 'avif');
  assert.equal(bare.frames, 8);
  assert.equal(note(bare).length, 1);
});

test('an alpha track is not counted, and a one-frame sequence or a still AVIF gets no note', async () => {
  const alpha = await readFileInfo(avif({ tracks: [['pict', 5], ['auxv', 9]] }));
  assert.equal(alpha.frames, 5);
  for (const bytes of [avif({ tracks: [['pict', 1]] }), avif({ brands: ['avif', 'mif1', 'miaf'], tracks: [] }), avif({ tracks: [['vide', 40]] })]) {
    const info = await readFileInfo(bytes);
    assert.equal(info.frames, 1);
    assert.equal(note(info).length, 0);
  }
});

test('a claimed frame count is cut to the sizes the file lists', async () => {
  const info = await readFileInfo(avif({ tracks: [['pict', 4_000_000_000, { listed: 6 }]] }));
  assert.equal(info.frames, 6);
  const stz2 = await readFileInfo(avif({ tracks: [['pict', 1_000_000, { sizes: 'stz2', listed: 3 }]] }));
  assert.equal(stz2.frames, 3);
});
