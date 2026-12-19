// A PNG's tIME chunk records when the software that wrote it last changed
// the picture, in UTC. It was read but never shown, and kept in another
// form ("2024-06-05 10:00") than the EXIF dates. It now shows in the File
// rows as "PNG modified", worded like the other dates; a tIME with a field
// out of range, or a day the month lacks, is left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, fileRows, fileFindings } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const chunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];
const Z = [...deflateSync(Buffer.alloc(8 * 25))];

function png(extra) {
  return Uint8Array.from([
    0x89, ...enc('PNG\r\n\x1a\n'),
    ...chunk('IHDR', [...be32(8), ...be32(8), 8, 2, 0, 0, 0]),
    ...extra.flatMap(([t, d]) => chunk(t, d)),
    ...chunk('IDAT', Z),
    ...chunk('IEND', []),
  ]);
}
const tIME = (y, mo, d, h, mi, s) => ['tIME', [y >> 8, y & 255, mo, d, h, mi, s]];
const row = (info) => fileRows(info).find((r) => r[0] === 'PNG modified')?.[1];

test('a PNG tIME shows as a dated File row in UTC', async () => {
  const info = await readFileInfo(png([tIME(2024, 6, 5, 9, 39, 12)]));
  assert.equal(info.format, 'png');
  assert.equal(info.time, '2024:06:05 09:39:12');
  assert.equal(row(info), '5 Jun 2024, 09:39 UTC');
});

test('a tIME with a field out of range is left out', async () => {
  for (const bad of [tIME(2024, 13, 5, 9, 0, 0), tIME(2024, 0, 5, 9, 0, 0), tIME(2024, 6, 0, 9, 0, 0), tIME(2024, 6, 5, 24, 0, 0), tIME(2024, 6, 5, 9, 60, 0), tIME(2024, 6, 5, 9, 0, 61), tIME(0, 6, 5, 9, 0, 0), tIME(10000, 6, 5, 9, 0, 0), tIME(65535, 6, 5, 9, 0, 0), tIME(2024, 2, 31, 9, 0, 0), tIME(2023, 2, 29, 9, 0, 0), tIME(2024, 4, 31, 9, 0, 0)]) {
    const info = await readFileInfo(png([bad]));
    assert.equal(info.time, null, String(bad[1]));
    assert.equal(row(info), undefined, String(bad[1]));
  }
});

test('a leap second is kept within the minute, and 29 February only in a leap year', async () => {
  assert.equal(row(await readFileInfo(png([tIME(2016, 12, 31, 23, 59, 60)]))), '31 Dec 2016, 23:59 UTC');
  assert.equal(row(await readFileInfo(png([tIME(2024, 2, 29, 9, 0, 0)]))), '29 Feb 2024, 09:00 UTC');
});

test('a PNG without tIME has no such row, and the row adds no finding', async () => {
  const plain = await readFileInfo(png([]));
  assert.equal(row(plain), undefined);
  const timed = await readFileInfo(png([tIME(2024, 6, 5, 9, 39, 12)]));
  assert.deepEqual(fileFindings(timed), fileFindings(plain));
});
