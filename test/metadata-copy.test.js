// Parsed metadata is kept in app state for as long as the photo is open, so
// nothing in it may be a view into the file's bytes: a view keeps the whole
// file buffer (tens of MB) alive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExif, readFileInfo } from '../src/metadata.js';

const PAD = 4 * 1024 * 1024;

/**
 * A little-endian TIFF block: IFD0 with the given entries and a pointer to an
 * EXIF IFD with its entries; tag data goes after both. Padded to PAD bytes, as
 * if it sat in a large file.
 */
function tiff(ifd0Tags, exifTags) {
  const entries0 = [...ifd0Tags, { tag: 0x8769, type: 4, data: null }];
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + entries0.length * 12 + 4;
  let dataAt = exifAt + 2 + exifTags.length * 12 + 4;
  const buf = new Uint8Array(PAD);
  const dv = new DataView(buf.buffer);
  buf.set([0x49, 0x49]);
  dv.setUint16(2, 42, true);
  dv.setUint32(4, ifd0At, true);
  const writeIfd = (at, list) => {
    dv.setUint16(at, list.length, true);
    list.forEach((t, i) => {
      const e = at + 2 + i * 12;
      dv.setUint16(e, t.tag, true);
      dv.setUint16(e + 2, t.type, true);
      if (t.data === null) {
        dv.setUint32(e + 4, 1, true);
        dv.setUint32(e + 8, exifAt, true);
        return;
      }
      dv.setUint32(e + 4, t.data.length, true);
      if (t.data.length <= 4) buf.set(t.data, e + 8);
      else {
        dv.setUint32(e + 8, dataAt, true);
        buf.set(t.data, dataAt);
        dataAt += t.data.length + (t.data.length & 1);
      }
    });
    dv.setUint32(at + 2 + list.length * 12, 0, true);
  };
  writeIfd(ifd0At, entries0);
  writeIfd(exifAt, exifTags);
  return buf;
}

const bytes = (s) => new Uint8Array(Buffer.from(s, 'latin1'));
const userComment = (s) => new Uint8Array([...bytes('ASCII\0\0\0'), ...bytes(s)]);

/** Every typed array reachable from o. */
function views(o, out = [], seen = new Set()) {
  if (!o || typeof o !== 'object' || seen.has(o)) return out;
  seen.add(o);
  if (ArrayBuffer.isView(o)) out.push(o);
  else for (const v of Object.values(o)) views(v, out, seen);
  return out;
}

test('an UNDEFINED-type tag comes back as a small copy, not a view of the file', () => {
  const make = bytes('Canon\0MakerNote-ish payload');
  const ex = parseExif(tiff([{ tag: 0x010f, type: 7, data: make }], [{ tag: 0x9286, type: 7, data: userComment('a quiet lake') }]));
  assert.ok(ex.make instanceof Uint8Array);
  assert.deepEqual([...ex.make], [...make]);
  assert.equal(ex.make.buffer.byteLength, make.length, 'its own buffer, not the file');
  assert.equal(ex.userComment, 'a quiet lake');
});

test('a huge byte-type tag is capped', () => {
  const big = new Uint8Array(500_000).fill(0x41);
  const ex = parseExif(tiff([{ tag: 0x010f, type: 7, data: big }], []));
  assert.ok(ex.make.length <= 64 * 1024);
  assert.ok(ex.make.buffer.byteLength <= 64 * 1024);
});

test('readFileInfo keeps no view into the file buffer', async () => {
  const block = tiff(
    [{ tag: 0x010f, type: 1, data: bytes('BYTE-typed make') }, { tag: 0x0110, type: 7, data: bytes('UNDEFINED model') }],
    [{ tag: 0x9286, type: 7, data: userComment('kept as text') }, { tag: 0x927c, type: 7, data: new Uint8Array(4096).fill(7) }],
  );
  const app1 = new Uint8Array([0xff, 0xe1, 0, 0, ...bytes('Exif\0\0')]);
  const exif = block.subarray(0, 60_000);
  const len = 2 + 6 + exif.length;
  app1[2] = len >> 8;
  app1[3] = len & 255;
  const file = new Uint8Array(PAD);
  file.set([0xff, 0xd8]);
  file.set(app1, 2);
  file.set(exif, 2 + app1.length);
  const info = await readFileInfo(file);
  assert.ok(info.exif);
  assert.equal(info.exif.userComment, 'kept as text');
  const found = views(info);
  assert.ok(found.length >= 2, 'the odd-typed fields come back as bytes');
  for (const v of found) assert.ok(v.buffer.byteLength < 100_000, `a ${v.buffer.byteLength}-byte buffer is kept`);
});
