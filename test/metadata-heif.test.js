// HEIC, HEIF and AVIF: ISO BMFF still images, as iPhones save their photos.
// Files are built in code: an ftyp box, a meta box that lists the items and
// where their bytes are (iloc), and an mdat box with those bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, shownOrientation, orientationText } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const utf = (s) => [...Buffer.from(s, 'utf8')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const be64 = (n) => [...be32(Math.floor(n / 4294967296)), ...be32(n >>> 0)];
const uint = (n, size) => (size === 0 ? [] : size === 4 ? be32(n) : be64(n));

const box = (type, ...payload) => { const p = payload.flat(); return [...be32(8 + p.length), ...enc(type), ...p]; };
const full = (type, v, flags, ...payload) => box(type, [v, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...payload);

/** A big-endian TIFF block with IFD0 (Make, Model, Software) and an EXIF IFD
 * (DateTimeOriginal), as an iPhone writes it. */
function tiff({ make = 'Apple', model = 'iPhone 15 Pro', software = '17.1', date = '2024:06:05 09:39:00' } = {}) {
  const strs = [`${make}\0`, `${model}\0`, `${software}\0`, `${date}\0`];
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + 4 * 12 + 4;
  let heap = exifAt + 2 + 12 + 4;
  const at = strs.map((s) => { const a = heap; heap += s.length; return a; });
  const ent = (tag, type, count, v) => [...be16(tag), ...be16(type), ...be32(count), ...be32(v)];
  return [
    ...enc('MM'), ...be16(42), ...be32(ifd0At),
    ...be16(4),
    ...ent(0x010f, 2, strs[0].length, at[0]),
    ...ent(0x0110, 2, strs[1].length, at[1]),
    ...ent(0x0131, 2, strs[2].length, at[2]),
    ...ent(0x8769, 4, 1, exifAt),
    ...be32(0),
    ...be16(1), ...ent(0x9003, 2, strs[3].length, at[3]), ...be32(0),
    ...strs.flatMap(enc),
  ];
}

/** The Exif item's payload: offset to the TIFF header, 'Exif\0\0', TIFF. */
const exifItem = (t = tiff()) => [...be32(6), ...enc('Exif\0\0'), ...t];

const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmp:CreatorTool="Adobe Photoshop 25.0 (Macintosh)"/></rdf:RDF></x:xmpmeta>';

/**
 * A HEIF file. items: [{ id, type, mime?, data, method?, split?, noLoc? }]; the
 * primary item's ispe is width x height (props: extra ipco boxes for it).
 * iloc: { version, offSize, lenSize, baseSize, idxSize }. method 1 items go
 * in idat; split cuts an item's bytes into that many extents; noLoc leaves
 * an item out of iloc.
 */
function heif({
  brands = ['heic', 'mif1', 'heic'], items, primary = 1, width = 4032, height = 3024, iloc = {}, props = [], pitm = true, tail = [], tiles = [],
} = {}) {
  const { version = 0, offSize = 4, lenSize = 4, baseSize = 0, idxSize = 0 } = iloc;
  const ftyp = box('ftyp', enc(brands[0]), be32(0), ...brands.slice(1).map(enc));
  const idatItems = items.filter((x) => x.method === 1);
  const fileItems = items.filter((x) => x.method !== 1);
  const idat = idatItems.flatMap((x) => x.data);
  const build = (mdatAt) => {
    let fileOff = mdatAt + 8;
    let idatOff = 0;
    const located = items.filter((x) => !x.noLoc);
    const entries = located.map((x) => {
      const inIdat = x.method === 1;
      const start = inIdat ? idatOff : fileOff;
      if (inIdat) idatOff += x.data.length; else fileOff += x.data.length;
      const n = x.split || 1;
      const step = Math.ceil(x.data.length / n);
      const extents = [];
      for (let k = 0; k < n; k++) {
        const a = k * step;
        const len = Math.max(0, Math.min(step, x.data.length - a));
        // With a base offset, extent offsets count from it.
        const base = baseSize ? start : 0;
        extents.push([...uint(k + 1, idxSize), ...uint(start + a - base, offSize), ...uint(x.lenOverride ?? len, lenSize)]);
      }
      return [
        ...(version < 2 ? be16(x.id) : be32(x.id)),
        ...(version >= 1 ? be16(x.method || 0) : []),
        ...be16(0),
        ...uint(baseSize ? start : 0, baseSize),
        ...be16(n), ...extents.flat(),
      ];
    });
    const ilocBox = full('iloc', version, 0, [(offSize << 4) | lenSize, (baseSize << 4) | (version >= 1 ? idxSize : 0)],
      version < 2 ? be16(located.length) : be32(located.length), ...entries);
    const infes = items.map((x) => full('infe', 2, 0, be16(x.id), be16(0), enc(x.type), [0], x.mime ? [...enc(x.mime), 0] : []));
    // Tiles' own ispe boxes come first in ipco, so the primary's is not simply the first one.
    const tileIspe = tiles.length ? [full('ispe', 0, 0, be32(512), be32(512))] : [];
    const ipco = box('ipco', ...tileIspe, full('ispe', 0, 0, be32(width), be32(height)), ...props);
    const first = tileIspe.length + 1;
    const assocs = [first, ...props.map((_, i) => first + i + 1)];
    const tileEntries = tiles.map((id) => [...be16(id), 1, 0x81]);
    const ipma = full('ipma', 0, 0, be32(1 + tiles.length), ...tileEntries, be16(primary), [assocs.length], assocs.map((i) => 0x80 | i));
    const meta = full('meta', 0, 0,
      full('hdlr', 0, 0, be32(0), enc('pict'), be32(0), be32(0), be32(0), [0]),
      pitm ? full('pitm', 0, 0, be16(primary)) : [],
      full('iinf', 0, 0, be16(items.length), ...infes),
      ilocBox,
      idat.length ? box('idat', idat) : [],
      box('iprp', ipco, ipma));
    return meta;
  };
  const metaLen = build(0).length;
  const meta = build(ftyp.length + metaLen);
  return Uint8Array.from([...ftyp, ...meta, ...box('mdat', fileItems.flatMap((x) => x.data)), ...tail]);
}

const IMAGE = new Array(200).fill(0x5a);
const iphone = (o = {}) => heif({
  items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'Exif', data: exifItem() }],
  ...o,
});

test('an iPhone HEIC: format, size and EXIF read, nothing said about editing', async () => {
  const info = await readFileInfo(iphone());
  assert.equal(info.format, 'heic');
  assert.equal(info.width, 4032);
  assert.equal(info.height, 3024);
  assert.equal(info.truncated, false);
  assert.equal(info.exif.make, 'Apple');
  assert.equal(info.exif.model, 'iPhone 15 Pro');
  assert.equal(info.exif.software, '17.1');
  assert.equal(info.exif.dateTimeOriginal, '2024:06:05 09:39:00');
  assert.equal(info.c2pa, null);
  assert.deepEqual(info.editors, []);
  assert.deepEqual(info.generators, []);
  const rows = new Map(fileRows(info));
  assert.match(rows.get('Format'), /^HEIC · /);
  assert.equal(rows.get('Camera'), 'Apple iPhone 15 Pro');
  assert.equal(rows.get('Software'), '17.1');
  const items = fileFindings(info, { w: 4032, h: 3024 });
  const keys = items.map((x) => fileKey(x.text));
  for (const k of ['unread', 'nometa', 'editor', 'resaved', 'generator', 'truncated']) assert.ok(!keys.includes(k), `${k}: ${items.map((x) => x.text).join('\n')}`);
});

test('AVIF and plain HEIF brands are named as such; unknown brands stay unread', async () => {
  const avif = await readFileInfo(heif({ brands: ['avif', 'mif1', 'miaf'], items: [{ id: 1, type: 'av01', data: IMAGE }, { id: 2, type: 'Exif', data: exifItem() }] }));
  assert.equal(avif.format, 'avif');
  assert.match(new Map(fileRows(avif)).get('Format'), /^AVIF · /);
  assert.equal(avif.exif.make, 'Apple');
  const plain = await readFileInfo(heif({ brands: ['mif1', 'miaf'], items: [{ id: 1, type: 'hvc1', data: IMAGE }] }));
  assert.equal(plain.format, 'heif');
  // No EXIF: the plain note, with the format named.
  assert.ok(fileFindings(plain).some((x) => /^File: HEIF with no camera metadata/.test(x.text)));
  // An MP4 is not read and not called a picture.
  const mp4 = await readFileInfo(heif({ brands: ['isom', 'avc1'], items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'Exif', data: exifItem() }] }));
  assert.equal(mp4.format, 'other');
  assert.equal(mp4.exif, null);
});

test('iloc version 1 with construction method 1 reads items from idat', async () => {
  const info = await readFileInfo(heif({
    iloc: { version: 1 },
    items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'Exif', data: exifItem(), method: 1 }],
  }));
  assert.equal(info.exif.model, 'iPhone 15 Pro');
  assert.equal(info.truncated, false);
});

test('iloc version 2, 8-byte offsets and lengths, base offsets and extent indices', async () => {
  for (const iloc of [
    { version: 2, offSize: 8, lenSize: 8 },
    { version: 1, baseSize: 8, offSize: 4, lenSize: 4 },
    { version: 2, baseSize: 8, offSize: 0, lenSize: 4, idxSize: 4 },
    { version: 1, baseSize: 4, offSize: 4, lenSize: 8, idxSize: 8 },
  ]) {
    const info = await readFileInfo(iphone({ iloc, items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'Exif', data: exifItem() }] }));
    assert.equal(info.exif?.software, '17.1', JSON.stringify(iloc));
    assert.equal(info.truncated, false, JSON.stringify(iloc));
  }
});

test('an item in several extents is put together', async () => {
  const info = await readFileInfo(heif({
    iloc: { version: 1, idxSize: 0 },
    items: [{ id: 1, type: 'hvc1', data: IMAGE, split: 3 }, { id: 2, type: 'Exif', data: exifItem(), split: 5 }],
  }));
  assert.equal(info.exif.dateTimeOriginal, '2024:06:05 09:39:00');
  assert.equal(info.exif.make, 'Apple');
});

test('a grid primary takes the size of the grid item, not of its tiles', async () => {
  const info = await readFileInfo(heif({
    width: 4032, height: 3024, primary: 10, tiles: [1, 2],
    items: [
      { id: 10, type: 'grid', data: [0, 0, 7, 5, ...be16(4032), ...be16(3024)], method: 1 },
      { id: 1, type: 'hvc1', data: IMAGE },
      { id: 2, type: 'hvc1', data: IMAGE },
      { id: 3, type: 'Exif', data: exifItem() },
    ],
    iloc: { version: 1 },
    props: [box('irot', [1])],
  }));
  assert.equal(info.width, 4032);
  assert.equal(info.height, 3024);
  assert.equal(info.rotation, 90);
  assert.equal(info.exif.make, 'Apple');
  assert.equal(info.truncated, false);
});

test('an XMP mime item is read, and its creator tool counts as an editor', async () => {
  const info = await readFileInfo(heif({
    items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'mime', mime: 'application/rdf+xml', data: utf(XMP) }, { id: 3, type: 'mime', mime: 'image/jpeg', data: enc('not xmp') }],
  }));
  assert.equal(info.xmp.creatorTool, 'Adobe Photoshop 25.0 (Macintosh)');
  assert.equal(info.editors[0]?.where, 'XMP CreatorTool');
  assert.ok(fileFindings(info).some((x) => fileKey(x.text) === 'editor'));
});

test('a file cut off in the image data is marked so, with its metadata still read', async () => {
  const whole = iphone({ items: [{ id: 2, type: 'Exif', data: exifItem() }, { id: 1, type: 'hvc1', data: IMAGE }] });
  const cut = whole.subarray(0, whole.length - 50);
  const info = await readFileInfo(cut);
  assert.equal(info.truncated, true);
  assert.equal(info.exif.make, 'Apple');
  assert.ok(fileFindings(info).some((x) => /the HEIC file ends early/.test(x.text)));
  assert.match(new Map(fileRows(info)).get('Format'), /cut off/);
  // An extent that claims more than the file holds, mdat whole.
  const over = await readFileInfo(heif({ items: [{ id: 1, type: 'hvc1', data: IMAGE, lenOverride: 1e6 }] }));
  assert.equal(over.truncated, true);
  // The primary item has no location at all.
  const none = await readFileInfo(heif({ primary: 7, items: [{ id: 1, type: 'hvc1', data: IMAGE }] }));
  assert.equal(none.truncated, true);
  // Cut inside the meta box.
  const early = await readFileInfo(whole.subarray(0, 60));
  assert.equal(early.format, 'heic');
  assert.equal(early.truncated, true);
});

test('a box of size 0 runs to the end; size 1 has a 64-bit size', async () => {
  const base = iphone();
  // mdat with size 0: to the end of the file.
  const mdatAt = base.length - (8 + IMAGE.length + exifItem().length);
  assert.equal(String.fromCharCode(...base.subarray(mdatAt + 4, mdatAt + 8)), 'mdat');
  const zero = Uint8Array.from(base);
  zero.set(be32(0), mdatAt);
  const z = await readFileInfo(zero);
  assert.equal(z.truncated, false);
  assert.equal(z.exif.make, 'Apple');
  // Items in idat, so the mdat box can take any header: a largesize one.
  const idatOnly = heif({ iloc: { version: 1 }, items: [{ id: 1, type: 'hvc1', data: IMAGE, method: 1 }, { id: 2, type: 'Exif', data: exifItem(), method: 1 }] });
  const head = idatOnly.subarray(0, idatOnly.length - 8); // without its empty mdat
  const largeMdat = (size) => Uint8Array.from([...head, ...be32(1), ...enc('mdat'), ...size, ...IMAGE]);
  const l = await readFileInfo(largeMdat(be64(16 + IMAGE.length)));
  assert.equal(l.truncated, false);
  assert.equal(l.exif.make, 'Apple');
  // A largesize past the file is a cut-off file.
  assert.equal((await readFileInfo(largeMdat(be64(2 ** 40)))).truncated, true);
  // A 64-bit size beyond 2^53 is never trusted as a number.
  const beyond = largeMdat(new Array(8).fill(0xff));
  assert.equal((await readFileInfo(beyond)).truncated, true);
});

test('hostile files: deep nesting, endless boxes and a box past its parent', async () => {
  // meta nested in itself thousands of times.
  let inner = full('hdlr', 0, 0, be32(0), enc('pict'), be32(0));
  for (let i = 0; i < 2000; i++) inner = box('iprp', inner);
  const deep = Uint8Array.from([...box('ftyp', enc('heic'), be32(0), enc('mif1')), ...full('meta', 0, 0, inner)]);
  let t = performance.now();
  const d = await readFileInfo(deep);
  assert.equal(d.format, 'heic');
  assert.ok(performance.now() - t < 500);
  // A million empty boxes in one ipco.
  const empties = new Uint8Array(8 * 200_000);
  for (let o = 0; o < empties.length; o += 8) empties.set([0, 0, 0, 8, 0x66, 0x72, 0x65, 0x65], o);
  const ipco = [...be32(8 + empties.length), ...enc('ipco')];
  const many = Uint8Array.from([...box('ftyp', enc('heic'), be32(0), enc('mif1')), ...be32(12 + 8 + 8 + empties.length), ...enc('meta'), 0, 0, 0, 0, ...be32(8 + 8 + empties.length), ...enc('iprp'), ...ipco, ...empties]);
  t = performance.now();
  const m = await readFileInfo(many);
  assert.equal(m.format, 'heic');
  assert.ok(performance.now() - t < 1000, `took ${performance.now() - t} ms`);
  // An iloc that claims 2^32 - 1 items in a few bytes.
  const liar = heif({ items: [{ id: 1, type: 'hvc1', data: IMAGE }], iloc: { version: 2 } });
  const at = Buffer.from(liar).indexOf('iloc');
  liar.set(be32(0xffffffff), at + 4 + 4 + 2);
  t = performance.now();
  await readFileInfo(liar);
  assert.ok(performance.now() - t < 500);
  // A box inside meta longer than meta (but inside the file): refused, not followed.
  const base = iphone();
  const hdlrAt = Buffer.from(base).indexOf('hdlr') - 4;
  const bad = Uint8Array.from(base);
  bad.set(be32(base.length - hdlrAt - 1), hdlrAt);
  const b = await readFileInfo(bad);
  assert.equal(b.format, 'heic');
  assert.equal(b.exif, null, 'the rest of meta is not read through a damaged box');
  assert.equal(b.truncated, false, 'damaged, not cut off');
  // A box whose size is smaller than its header.
  const tiny = Uint8Array.from(base);
  tiny.set(be32(4), hdlrAt);
  assert.equal((await readFileInfo(tiny)).format, 'heic');
});

test('a C2PA manifest box is found as in JPEG and PNG', async () => {
  const uuid = [0xd8, 0xfe, 0xc3, 0xd6, 0x1b, 0x0e, 0x48, 0x3c, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7e, 0xc4, 0x81];
  const claim = [...enc('jumb'), ...enc('c2pa'), ...enc('claim_generator'), 0x6b, ...enc('Test/1.0 ab')];
  const store = box('uuid', uuid, [0, 0, 0, 0], enc('manifest\0'), be64(0), claim);
  const info = await readFileInfo(iphone({ tail: store }));
  assert.equal(info.c2pa?.label, 'c2pa');
  assert.equal(info.c2pa?.generator, 'Test/1.0 ab');
  // Another uuid box is not C2PA.
  const other = box('uuid', new Array(16).fill(1), claim);
  assert.equal((await readFileInfo(iphone({ tail: other }))).c2pa, null);
});

test('HEIF orientation comes from irot; an EXIF orientation it lacks is shown as not applied', async () => {
  // IFD0 with Orientation 6 only, as sips writes it into an AVIF it leaves unturned.
  const ori6 = [...enc('MM'), ...be16(42), ...be32(8), ...be16(1), ...be16(0x0112), ...be16(3), ...be32(1), ...be16(6), 0, 0, ...be32(0)];
  const file = (brands, props) => heif({ brands, props, items: [{ id: 1, type: 'av01', data: IMAGE }, { id: 2, type: 'Exif', data: exifItem(ori6) }] });
  const rows = async (f) => Object.fromEntries(fileRows(await readFileInfo(f)));
  const avif = await rows(file(['avif', 'mif1'], []));
  assert.equal(avif.Orientation, undefined);
  assert.equal(avif['EXIF orientation'], 'Turned a quarter right (6), not applied in AVIF');
  const heic = await rows(file(['heic', 'mif1'], [box('irot', [3])]));
  assert.equal(heic.Orientation, 'Turned a quarter right (6)');
  assert.equal(heic['EXIF orientation'], undefined);
  // Plain HEIF (mif1 brand only) turns by irot as well: 90° counter-clockwise is EXIF 8.
  const plain = await rows(file(['mif1', 'miaf'], [box('irot', [1])]));
  assert.equal(plain.Orientation, orientationText(8));
  assert.equal(plain['EXIF orientation'], `${orientationText(6)}, not applied in HEIF`);
});

test('HEIF mirroring by imir maps to EXIF 2, 4, 5 and 7, in ipma order', async () => {
  // IFD0 with one Orientation.
  const ori = (n) => [...enc('MM'), ...be16(42), ...be32(8), ...be16(1), ...be16(0x0112), ...be16(3), ...be32(1), ...be16(n), 0, 0, ...be32(0)];
  const file = (props, n = 1) => heif({ props, items: [{ id: 1, type: 'hvc1', data: IMAGE }, { id: 2, type: 'Exif', data: exifItem(ori(n)) }] });
  const shown = async (props) => shownOrientation(await readFileInfo(file(props)));
  // imir axis 1 exchanges left and right (EXIF 2), axis 0 top and bottom
  // (EXIF 4), as ISO/IEC 23008-12:2022 says and sips writes for EXIF 2 and 4.
  // irot turns counter-clockwise by 90° per step.
  const irotFirst = { 1: [2, 7, 4, 5], 0: [4, 5, 2, 7] }; // MIAF order: irot, then imir
  const imirFirst = { 1: [2, 5, 4, 7], 0: [4, 7, 2, 5] };
  for (const axis of [0, 1]) {
    for (let a = 0; a < 4; a++) {
      assert.equal(await shown([box('irot', [a]), box('imir', [axis])]), irotFirst[axis][a], `irot ${a}, imir ${axis}`);
      assert.equal(await shown([box('imir', [axis]), box('irot', [a])]), imirFirst[axis][a], `imir ${axis}, irot ${a}`);
    }
    assert.equal(await shown([box('imir', [axis])]), irotFirst[axis][0]);
  }
  // A mirrored HEIC with an EXIF orientation it does not follow: the row says so.
  const rows = Object.fromEntries(fileRows(await readFileInfo(file([box('irot', [1]), box('imir', [0])], 6))));
  assert.equal(rows.Orientation, orientationText(5));
  assert.equal(rows['EXIF orientation'], `${orientationText(6)}, not applied in HEIC`);
  // sips -s format heic of a JPEG with EXIF 7 writes clap, irot 1, imir 1 and keeps EXIF 7.
  const sips = await readFileInfo(Buffer.from(SIPS_EXIF7, 'base64'));
  assert.equal(shownOrientation(sips), 7);
  assert.equal(sips.exif.orientation, 7);
  assert.equal(Object.fromEntries(fileRows(sips))['EXIF orientation'], undefined);
});

test('the EXIF size is read against the orientation HEIF is shown in', () => {
  const base = { generators: [], editors: [], text: [] };
  const size = (info, ctx) => fileFindings({ ...base, ...info }, ctx).filter((x) => /EXIF says/.test(x.text));
  // An iPhone HEIC whose EXIF Orientation was set to 1 by exiftool: irot still
  // turns it upright, so the sideways EXIF size is as stored, not a sign of re-saving.
  const heic = { format: 'heic', rotation: 270, mirror: null, exif: { orientation: 1, pixelX: 320, pixelY: 214 } };
  assert.equal(shownOrientation(heic), 6);
  assert.deepEqual(size(heic, { w: 214, h: 320 }), []);
  // sips: irot 0 with EXIF 6, shown as stored.
  const avif = { format: 'avif', rotation: 0, mirror: null, exif: { orientation: 6, pixelX: 320, pixelY: 214 } };
  assert.equal(shownOrientation(avif), 1);
  assert.deepEqual(size(avif, { w: 320, h: 214 }), []);
  assert.match(size(avif, { w: 214, h: 320 })[0].text, /turned on its side/);
  // JPEG keeps EXIF orientation.
  assert.equal(shownOrientation({ format: 'jpeg', exif: { orientation: 6 } }), 6);
});

// A 64-pixel JPEG with EXIF Orientation 7, turned into HEIC by sips on macOS.
const SIPS_EXIF7 =
  'AAAAGGZ0eXBoZWljAAAAAGhlaWNtaWYxAAAB6W1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAA' +
  'JGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAA' +
  'AAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAABDGlwcnAAAADqaXBj' +
  'bwAAABNjb2xybmNseAACAAIABoAAAAAUaXNwZQAAAAAAAABAAAAAIgAAAChjbGFwAAAAQAAAAAEAAAAhAAAAAQAAAAAAAAAB' +
  '/8AAAACAAAAAAAAJaXJvdAEAAAAJaW1pcgEAAAAQcGl4aQAAAAADCAgIAAAAcWh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAAL' +
  'A6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAI0IBAQNwAAADALAAAAMAAAMAHqAUIEHBjCGIe5FlU3AgIGAIogAB' +
  'AAlEAcBhcshAUyQAAAAaaXBtYQAAAAAAAAABAAEHgQIGh4OEhQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAI1AAACWwACAAAA' +
  'AQAAAhEAAAAkAAAAAW1kYXQAAAAAAAACjwAAAAZFeGlmAABNTQAqAAAACAABARIAAwAAAAEABwAAAAAAAAAAAlcoAa+hUYwa' +
  'to4yOlRcv/yvwWG03bqCposiTHoD0t9qE6NsmEi4fhbOFjQclQZPMVYzR9u7VqfgXxVN2joMGJ3xJLNJttsqIg2tLIMx/I+C' +
  'SzbqJp/w1AaMj/b7JIdTf/lZHPq7pewdouV4wy4VtnQbCFdrDQQgBXdVX+EYiyVV7DpxKuz+NYu9691I9hiwLVq2Mk4zyAFg' +
  'SfxxlipR9Sh/nAq9/1BmO+jvLjD6KUGG/S8YwvqxNERTx8bno1Tu8AjUhwE7BLNfgiH8FOtWV/ouRgD/pVGjcK+VvwOn2ikI' +
  'HWxZTy5h+zu/aB32pdYTa5U7RrSnk/dm+rdePmqWbJ0b0WOA8J6UTXKYvq6I8bkCvKeeU+8/lGJCuF+o8aAmE0jf8VT1NVN0' +
  'i0qjCZuRaeLboAsSkvmg7190ivJ/5TfiQpdlimrYn1zJUsw5FzfFyGfXI9/fMSpbmXfYiC+kN5K+ZwnRo+z1jQ64yKtpnKZd' +
  'f1Msv6W/H7me6RRwKrhFK0jF4zp+f5zXbOLqRdF2HIBevmsYsKZwHiqTV8YWSDkzimiINbJj4oMP7kH07FlqIfm6bG1s8gsc' +
  'UfW6dubyMntiYkFpKzpWUxDJ1cXS/CPbY+z+Ta4ITcV/lY3z8Hy3Ybfs/c7/Zu3q/rupljFgcr4wO2/EwxtAn5oqJK2Y1FeC' +
  'oHjVFStBz2oKc3G71XC7+WJz/9dPn/fCvNn+gfQBpOilQDh5uN////mfL1+ggQqVgOqob5boqIm6BiDLLsnchyC+gu6TI8OP' +
  '9/5ulfRnqtBE0CsY26fUqw==';
