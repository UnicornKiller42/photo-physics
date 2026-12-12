// A PNG whose chunks are all complete, picture data included, but which lacks
// the empty IEND chunk is not cut off. Only a chunk running past the end of
// the file, a cut IDAT, no IDAT at all, or picture data that is not a whole
// zlib stream holding every row is. A file cut exactly at an IDAT chunk
// boundary ends on a whole chunk, so the zlib stream decides.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const keyed = (items) => items.map((x) => ({ ...x, key: fileKey(x.text) }));
const chunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];
const IEND = chunk('IEND', []);

function png(chunks, end = true, interlace = 0) {
  return Uint8Array.from([
    0x89, ...enc('PNG\r\n\x1a\n'),
    ...chunk('IHDR', [...be32(8), ...be32(8), 8, 2, 0, 0, interlace]),
    ...chunks.flatMap(([t, d]) => chunk(t, d)),
    ...(end ? IEND : []),
  ]);
}

const data = (n, v) => new Array(n).fill(v);
// 8 x 8 RGB, 8 bits: 8 rows of a filter byte and 24 bytes.
const ROWS = 8 * (1 + 24);
// Interlaced (Adam7): the seven passes' rows, each with its filter byte.
const ADAM7 = 4 + 4 + 7 + 14 + 26 + 52 + 100;
// Rows that barely compress, so the stream is long enough to cut anywhere.
const rows = (n) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7919) % 251));
const Z = [...deflateSync(rows(ROWS))];
const twoIdat = [['tEXt', enc('Software\0tool')], ['IDAT', Z.slice(0, 60)], ['IDAT', Z.slice(60)]];

test('a PNG with complete picture data missing only IEND is not cut off, and says so plainly in a row', async () => {
  const info = await readFileInfo(png(twoIdat, false));
  assert.equal(info.format, 'png');
  assert.equal(info.truncated, false);
  assert.equal(info.noEnd, true);
  const items = fileFindings(info);
  assert.ok(!items.some((x) => /ends early|missing/.test(x.text)), items.map((x) => x.text).join('\n'));
  assert.ok(!keyed(items).some((x) => x.key === 'truncated'));
  assert.doesNotMatch(plainCard('file', keyed(items)).summary, /cut off|missing/i);
  const rows = fileRows(info);
  assert.doesNotMatch(rows[0][1], /cut off/);
  assert.deepEqual(rows.find(([k]) => k === 'File end'), ['File end', 'no PNG end chunk (IEND); the picture data is complete']);
  // A chunk after the picture data, still no IEND: same.
  const after = await readFileInfo(png([...twoIdat, ['tEXt', enc('Comment\0late')]], false));
  assert.equal(after.truncated, false);
  assert.equal(after.noEnd, true);
  // With IEND: no note at all.
  const whole = await readFileInfo(png(twoIdat));
  assert.equal(whole.truncated, false);
  assert.ok(!whole.noEnd);
  assert.ok(!fileRows(whole).some(([k]) => k === 'File end'));
});

test('a PNG cut inside IDAT, or inside any chunk, is cut off', async () => {
  const file = png(twoIdat, false);
  const lastStart = file.length - chunk('IDAT', Z.slice(60)).length;
  for (const n of [lastStart + 2, lastStart + 8, lastStart + 30, file.length - 4, file.length - 1]) {
    const info = await readFileInfo(file.slice(0, n));
    assert.equal(info.truncated, true, `cut at ${n}`);
    assert.ok(!info.noEnd, `cut at ${n}`);
    assert.ok(fileFindings(info).some((x) => /PNG file ends early/.test(x.text)), `cut at ${n}`);
    assert.match(fileRows(info)[0][1], /cut off/);
  }
  // Cut inside the IEND chunk itself: also cut off (12 bytes expected).
  const whole = png(twoIdat);
  for (const n of [whole.length - 11, whole.length - 4, whole.length - 1]) {
    assert.equal((await readFileInfo(whole.slice(0, n))).truncated, true, `cut at ${n}`);
  }
  // Cut inside a text chunk before any picture data.
  const early = png([['tEXt', enc('Comment\0' + 'x'.repeat(50))], ['IDAT', data(20, 1)]]);
  assert.equal((await readFileInfo(early.slice(0, 8 + 25 + 30))).truncated, true);
});

test('a PNG with no IDAT is cut off, even when it ends on a chunk boundary', async () => {
  const info = await readFileInfo(png([['tEXt', enc('Comment\0hi')]], false));
  assert.equal(info.truncated, true);
  assert.ok(!info.noEnd);
  const bare = await readFileInfo(png([], false));
  assert.equal(bare.truncated, true);
});

test('a PNG cut exactly at an IDAT chunk boundary is cut off: the zlib stream is not whole', async () => {
  // One IDAT with only the first half of the zlib stream; the chunk itself is whole.
  const half = await readFileInfo(png([['IDAT', Z.slice(0, Z.length >> 1)]], false));
  assert.equal(half.truncated, true);
  assert.ok(!half.noEnd);
  assert.ok(fileFindings(half).some((x) => /PNG file ends early/.test(x.text)));
  assert.ok(!fileRows(half).some(([k]) => k === 'File end'));
  // The first of two IDATs only, cut at the boundary between them.
  const first = await readFileInfo(png(twoIdat.slice(0, 2), false));
  assert.equal(first.truncated, true);
  assert.ok(!first.noEnd);
  // Every row there but the zlib checksum missing: the stream never ends.
  const noSum = await readFileInfo(png([['IDAT', Z.slice(0, -4)]], false));
  assert.equal(noSum.truncated, true);
  // A whole zlib stream with too few rows for the picture.
  const short = await readFileInfo(png([['IDAT', [...deflateSync(Buffer.alloc(ROWS - 25))]]], false));
  assert.equal(short.truncated, true);
  // Not zlib at all.
  const junk = await readFileInfo(png([['IDAT', data(60, 1)], ['IDAT', data(40, 2)]], false));
  assert.equal(junk.truncated, true);
  assert.ok(!junk.noEnd);
});

test('an interlaced PNG counts the seven Adam7 passes', async () => {
  const whole = await readFileInfo(png([['IDAT', [...deflateSync(Buffer.alloc(ADAM7))]]], false, 1));
  assert.equal(whole.truncated, false);
  assert.equal(whole.noEnd, true);
  // Rows for a plain 8 x 8 picture are fewer than the passes need.
  const short = await readFileInfo(png([['IDAT', Z]], false, 1));
  assert.equal(short.truncated, true);
  assert.ok(!short.noEnd);
});

test('without DecompressionStream a PNG missing IEND stays cut off: it cannot be checked', async () => {
  const saved = globalThis.DecompressionStream;
  delete globalThis.DecompressionStream;
  try {
    const info = await readFileInfo(png(twoIdat, false));
    assert.equal(info.truncated, true);
    assert.ok(!info.noEnd);
  } finally {
    globalThis.DecompressionStream = saved;
  }
});
