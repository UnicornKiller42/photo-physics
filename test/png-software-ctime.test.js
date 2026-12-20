// A PNG Software chunk was listed only by its key ("Text chunks = Software"),
// and a Creation Time chunk not as a date. Software now has a row with its
// value, like EXIF Software (both, labelled, when they differ). Creation Time
// shows as a date when it reads as RFC 1123 (the PNG spec) or ISO 8601 (as
// tools also write), as written otherwise. It is free text, often set by hand
// or without a zone, so it adds no finding and feeds no date check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, fileRows, fileFindings } from '../src/metadata.js';

const enc = (s, e = 'latin1') => [...Buffer.from(s, e)];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const tEXt = (k, v) => ['tEXt', [...enc(`${k}\0`), ...enc(v)]];
const iTXt = (k, v, z = false) => ['iTXt', [...enc(`${k}\0`), z ? 1 : 0, 0, 0, 0, ...(z ? [...deflateSync(Buffer.from(v, 'utf8'))] : enc(v, 'utf8'))]];

/** Big-endian TIFF with IFD0 Software only. */
function eXIf(software) {
  const s = enc(`${software}\0`);
  return ['eXIf', [...enc('MM'), ...be16(42), ...be32(8), ...be16(1), ...be16(0x0131), ...be16(2), ...be32(s.length), ...be32(26), ...be32(0), ...s]];
}

function png(chunks) {
  const out = [Buffer.from([0x89, ...enc('PNG\r\n\x1a\n')])];
  const chunk = (type, data) => out.push(Buffer.from([...be32(data.length), ...enc(type)]), Buffer.from(data), Buffer.alloc(4));
  chunk('IHDR', [...be32(8), ...be32(8), 8, 2, 0, 0, 0]);
  for (const [t, d] of chunks) chunk(t, d);
  chunk('IDAT', [...deflateSync(Buffer.alloc(8 * 25))]);
  chunk('IEND', []);
  return new Uint8Array(Buffer.concat(out));
}
const rows = async (chunks) => fileRows(await readFileInfo(png(chunks)), { w: 8, h: 8 });
const get = (r, k) => r.filter((x) => x[0] === k).map((x) => x[1]);

test('a PNG Software chunk shows as a Software row with its value, cleaned', async () => {
  const r = await rows([tEXt('Software', ' Adobe Photoshop 25.0\u0007 ')]);
  assert.deepEqual(get(r, 'Software'), ['Adobe Photoshop 25.0']);
  assert.deepEqual(get(r, 'Text chunks'), []);
  assert.deepEqual(get(await rows([iTXt('Software', 'Grafikprogramm \u00e4', true)]), 'Software'), ['Grafikprogramm \u00e4'], 'compressed iTXt');
  assert.deepEqual(get(await rows([iTXt('Software', 'x'), tEXt('Author', 'A')]), 'Text chunks'), ['Author']);
});

test('EXIF and PNG Software: one row when they agree, both labelled when not', async () => {
  const same = await rows([eXIf('GIMP 2.10'), tEXt('Software', 'GIMP 2.10')]);
  assert.deepEqual(get(same, 'Software'), ['GIMP 2.10']);
  assert.ok(!same.some((x) => /^(EXIF|PNG) Software$/.test(x[0])));
  const diff = await rows([eXIf('GIMP 2.10'), tEXt('Software', 'Paint.NET 5'), tEXt('Software', 'Paint.NET 5')]);
  assert.deepEqual(get(diff, 'Software'), []);
  assert.deepEqual(get(diff, 'EXIF Software'), ['GIMP 2.10']);
  assert.deepEqual(get(diff, 'PNG Software'), ['Paint.NET 5'], 'a repeated value once');
  assert.deepEqual(get(await rows([eXIf('GIMP 2.10')]), 'Software'), ['GIMP 2.10'], 'EXIF alone unchanged');
});

test('Creation Time shows as a date in RFC 1123 or ISO 8601, as written otherwise', async () => {
  const ct = async (v, itxt) => get(await rows([itxt ? iTXt('Creation Time', v) : tEXt('Creation Time', v)]), 'PNG created')[0];
  assert.equal(await ct('Wed, 05 Jun 2024 09:39:12 GMT'), '5 Jun 2024, 09:39 UTC');
  assert.equal(await ct('5 Jun 2024 09:39:12 +0200'), '5 Jun 2024, 09:39 +02:00');
  assert.equal(await ct('Wed, 05 Jun 2024 09:39 -0000'), '5 Jun 2024, 09:39 UTC');
  assert.equal(await ct('2023-05-06T07:08:09Z', true), '6 May 2023, 07:08 UTC');
  assert.equal(await ct('2023-05-06T07:08:09.123+05:30'), '6 May 2023, 07:08 +05:30');
  assert.equal(await ct('2023-05-06 07:08:09+00:00'), '6 May 2023, 07:08 UTC');
  assert.equal(await ct('2023-05-06T07:08:09'), '6 May 2023, 07:08', 'no zone, none shown');
  for (const v of ['last Tuesday', '2023-02-30T07:08:09Z', 'Wed, 05 Foo 2024 09:39:12 GMT', '2023-05-06', '2023-05-06T25:08:09Z', '31 Feb 2024 10:00:00 GMT']) assert.equal(await ct(v), v, v);
  const r = await rows([tEXt('Creation Time', '2023-05-06T07:08:09Z'), tEXt('Author', 'A')]);
  assert.deepEqual(get(r, 'Text chunks'), ['Author']);
});

test('Creation Time adds no finding and feeds no date check', async () => {
  const base = await readFileInfo(png([eXIf('GIMP 2.10')]));
  const more = await readFileInfo(png([eXIf('GIMP 2.10'), tEXt('Creation Time', '1999-01-01T00:00:00Z')]));
  assert.deepEqual(fileFindings(more, { w: 8, h: 8 }).map((x) => x.text), fileFindings(base, { w: 8, h: 8 }).map((x) => x.text));
});
