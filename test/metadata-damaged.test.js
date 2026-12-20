// Damaged, not cut-off, metadata: a skipped EXIF block or IFD must not read
// as "no camera metadata". Files are built in code, each under 1 KB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, fileFindings, fileRows, bytesText } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const ent = (tag, type, count, v) => [...be16(tag), ...be16(type), ...be32(count), ...be32(v)];

/** Big-endian TIFF: IFD0 with Make and Model. */
function tiff({ ifd0 = 8, count = 2 } = {}) {
  return [...enc('MM'), ...be16(42), ...be32(ifd0), ...be16(count),
    ...ent(0x010f, 2, 6, 38), ...ent(0x0110, 2, 7, 44), ...be32(0), ...enc('Canon\0EOS R5\0')];
}
const seg = (m, p) => [0xff, m, ...be16(p.length + 2), ...p];
function jpeg({ t = tiff(), app1Len = null, cut = 0 } = {}) {
  const app1 = seg(0xe1, [...enc('Exif\0\0'), ...t]);
  if (app1Len != null) app1.splice(2, 2, ...be16(app1Len));
  const b = [0xff, 0xd8, ...app1, ...seg(0xdb, [0, ...Array(64).fill(1)]),
    ...seg(0xc0, [8, ...be16(16), ...be16(16), 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0xff, 0xd9];
  return Uint8Array.from(b.slice(0, b.length - cut));
}
const chunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];
const png = (t) => Uint8Array.from([0x89, ...enc('PNG\r\n\x1a\n'), ...chunk('IHDR', [...be32(16), ...be32(16), 8, 0, 0, 0, 0]),
  ...chunk('eXIf', t), ...chunk('IDAT', [...deflateSync(Buffer.alloc(16 * 17))]), ...chunk('IEND', [])]);

async function check(bytes) {
  const info = await readFileInfo(bytes);
  const ctx = { w: info.width, h: info.height };
  const texts = fileFindings(info, ctx).map((x) => x.text);
  const rows = fileRows(info, ctx);
  for (const s of [...texts, ...rows.flat()]) assert.doesNotMatch(String(s), /NaN|undefined|null|\[object/);
  return { info, texts, rows, exifRow: rows.find((r) => r[0] === 'EXIF')?.[1] };
}
const DAMAGED = /metadata is damaged/;

test('an intact file has no damage note', async () => {
  const { texts, exifRow } = await check(jpeg());
  assert.ok(!texts.some((t) => DAMAGED.test(t)));
  assert.equal(exifRow, undefined);
});

for (const [name, bytes] of [
  ['an APP1 length past the end of a file that still ends', jpeg({ app1Len: 0xffff })],
  ['an APP1 length under 2', jpeg({ app1Len: 1 })],
  ['an APP1 length that skips into the EXIF data', jpeg({ app1Len: 2 })],
]) {
  test(`JPEG: ${name} is noted as damage, not as no metadata`, async () => {
    const { info, texts, exifRow } = await check(bytes);
    assert.equal(info.truncated, false);
    assert.ok(texts.some((t) => DAMAGED.test(t)), texts.join('\n'));
    assert.ok(!texts.some((t) => /no camera metadata/.test(t)));
    assert.equal(exifRow, 'not read, file damaged');
  });
}

// The usual camera layout: IFD1 points at a JPEG thumbnail after the tags.
function tiffThumb() {
  const t = tiff();
  const thumb = [0xff, 0xd8, 0xff, 0xd9];
  t.splice(34, 4, ...be32(t.length));
  return [...t, ...be16(2), ...ent(0x0201, 4, 1, t.length + 30), ...ent(0x0202, 4, 1, thumb.length), ...be32(0), ...thumb];
}

test('JPEG: an APP1 length that skips to the EXIF thumbnail is noted as damage', async () => {
  assert.equal((await check(jpeg({ t: tiffThumb() }))).info.exif.make, 'Canon');
  const { info, texts, exifRow } = await check(jpeg({ t: tiffThumb(), app1Len: 2 }));
  assert.equal(info.truncated, false);
  assert.ok(texts.some((t) => DAMAGED.test(t)), texts.join('\n'));
  assert.ok(!texts.some((t) => /no camera metadata/.test(t)));
  assert.equal(exifRow, 'not read, file damaged');
});

test('JPEG: zero padding between segments is not damage', async () => {
  for (const n of [1, 4, 16]) {
    const b = [...jpeg()];
    const at = 4 + ((b[4] << 8) | b[5]); // after APP1
    b.splice(at, 0, ...Array(n).fill(0));
    const { info, texts } = await check(Uint8Array.from(b));
    assert.equal(info.exif.make, 'Canon');
    assert.ok(!texts.some((t) => DAMAGED.test(t)), `${n}: ${texts.join('\n')}`);
  }
});

for (const [name, t] of [
  ['IFD0 offset past the end', tiff({ ifd0: 0x7ffffff0 })],
  ['IFD0 offset 0', tiff({ ifd0: 0 })],
  ['IFD0 with 65535 entries', tiff({ count: 65535 })],
]) {
  test(`EXIF: ${name} is noted in JPEG and PNG`, async () => {
    for (const bytes of [jpeg({ t }), png(t)]) {
      const { texts, exifRow } = await check(bytes);
      assert.ok(texts.some((x) => DAMAGED.test(x)), texts.join('\n'));
      assert.ok(!texts.some((x) => /no camera metadata/.test(x)));
      assert.equal(exifRow, 'damaged, partly read');
    }
  });
}

test('a cut-off file keeps its own note, without a second one for damage', async () => {
  const { info, texts } = await check(jpeg({ cut: 30 }));
  assert.equal(info.truncated, true);
  assert.ok(texts.some((t) => /ends early/.test(t)));
  assert.ok(!texts.some((t) => DAMAGED.test(t)));
});

// HEIC: ftyp, meta (hdlr, pitm, [a box running past meta], iinf, iloc, iprp), mdat.
const box = (type, ...p) => { const b = p.flat(); return [...be32(8 + b.length), ...enc(type), ...b]; };
const full = (type, ...p) => box(type, [0, 0, 0, 0], ...p);
function heic({ exif = true, bad = false } = {}) {
  const items = [{ id: 1, type: 'hvc1', data: [0, 0, 0, 1, 2, 3] }];
  if (exif) items.push({ id: 2, type: 'Exif', data: [...be32(6), ...enc('Exif\0\0'), ...tiff()] });
  const ftyp = box('ftyp', enc('heic'), be32(0), enc('mif1'), enc('heic'));
  const build = (at) => {
    let off = at + 8;
    const loc = items.map((x) => { const s = off; off += x.data.length; return [...be16(x.id), ...be16(0), ...be16(1), ...be32(s), ...be32(x.data.length)]; });
    const rest = [full('iinf', be16(items.length), ...items.map((x) => box('infe', [2, 0, 0, 0], be16(x.id), be16(0), enc(x.type), [0]))),
      full('iloc', [0x44, 0], be16(items.length), ...loc),
      box('iprp', box('ipco', full('ispe', be32(64), be32(48))), full('ipma', be32(1), be16(1), [1], [0x81]))].flat();
    // A free box whose size runs 4 bytes past meta, into mdat: the rest of meta goes unread.
    const free = bad ? [...be32(8 + rest.length + 4), ...enc('free')] : [];
    return full('meta', full('hdlr', be32(0), enc('pict'), be32(0), be32(0), be32(0), [0]), full('pitm', be16(1)), free, rest);
  };
  return Uint8Array.from([...ftyp, ...build(ftyp.length + build(0).length), ...box('mdat', items.flatMap((x) => x.data))]);
}

test('HEIC: intact files are unchanged, with or without EXIF', async () => {
  const withExif = await check(heic());
  assert.equal(withExif.info.exif.make, 'Canon');
  assert.ok(!withExif.texts.some((t) => DAMAGED.test(t)));
  assert.equal(withExif.exifRow, undefined);
  const without = await check(heic({ exif: false }));
  assert.ok(without.texts.some((t) => /no camera metadata/.test(t)));
  assert.ok(!without.texts.some((t) => DAMAGED.test(t)));
  assert.equal(without.exifRow, 'none');
});

test('HEIC: a box running past its parent is noted as damage, not as no metadata', async () => {
  for (const exif of [true, false]) {
    const { info, texts, exifRow } = await check(heic({ exif, bad: true }));
    assert.equal(info.format, 'heic');
    assert.equal(info.truncated, false);
    assert.equal(info.exif, null);
    assert.ok(texts.some((t) => /HEIC file's metadata is damaged/.test(t)), texts.join('\n'));
    assert.ok(!texts.some((t) => /no camera metadata/.test(t)));
    assert.equal(exifRow, 'not read, file damaged');
  }
});

test('HEIC: a cut-off file keeps its own note, without a second one for damage', async () => {
  const b = heic();
  const { info, texts } = await check(b.subarray(0, b.length - 20));
  assert.equal(info.truncated, true);
  assert.ok(!texts.some((t) => DAMAGED.test(t)));
});

test('sizes under 1 KB read in bytes, never as 1 KB', async () => {
  for (const [n, want] of [[0, '0 bytes'], [1, '1 byte'], [12, '12 bytes'], [999, '999 bytes'], [1000, '1 KB'], [999_499, '999 KB'], [999_500, '1.0 MB'], [2.4e6, '2.4 MB']]) {
    assert.equal(bytesText(n), want);
  }
  const { rows } = await check(new Uint8Array(0));
  assert.equal(rows[0][1], 'Other · 0 bytes');
  const small = await check(jpeg());
  assert.match(small.rows[0][1], /· \d{3} bytes$/);
});
