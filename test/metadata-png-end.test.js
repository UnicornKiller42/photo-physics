// A PNG whose chunks are all complete, picture data included, but which lacks
// the empty IEND chunk is not cut off. Only a chunk running past the end of
// the file, a cut IDAT, or no IDAT at all is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';
import { plainCard, fileKey } from '../src/plain.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const keyed = (items) => items.map((x) => ({ ...x, key: fileKey(x.text) }));
const chunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];
const IEND = chunk('IEND', []);

function png(chunks, end = true) {
  return Uint8Array.from([
    0x89, ...enc('PNG\r\n\x1a\n'),
    ...chunk('IHDR', [...be32(8), ...be32(8), 8, 2, 0, 0, 0]),
    ...chunks.flatMap(([t, d]) => chunk(t, d)),
    ...(end ? IEND : []),
  ]);
}

const data = (n, v) => new Array(n).fill(v);
const twoIdat = [['tEXt', enc('Software\0tool')], ['IDAT', data(60, 1)], ['IDAT', data(40, 2)]];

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
  const lastStart = file.length - chunk('IDAT', data(40, 2)).length;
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
