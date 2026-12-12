// File check on TIFF (and DNG) files, read as the TIFF structure they are,
// and on GIF files, which carry no EXIF but may carry XMP in an Application
// Extension. Damaged and hostile files must never throw or hang.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, sniffFormat } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const keyed = (items) => items.map((x) => ({ ...x, key: fileKey(x.text) }));
const texts = (items) => items.map((x) => x.text).join('\n');

const XMP = (tool = 'Adobe Photoshop 25.0 (Macintosh)') =>
  `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="${tool}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

// ---------- building TIFF files ----------

const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 7: 1 };

/**
 * A TIFF file: IFD0 at 8, then the EXIF IFD and SubIFDs, then values, then
 * the strip data. Entries are [tag, type, value]: type 2 takes a string, 1
 * and 7 bytes or a string, 3 and 4 a number or a list. The value 'EXIF' or
 * 'SUB<n>' points at that IFD; 'STRIP' at the strip data.
 */
function tiff({ le = true, ifd0 = [], exif = null, subs = [], strip = 16 } = {}) {
  const ifds = [ifd0, ...(exif ? [exif] : []), ...subs];
  const size = (list) => 2 + list.length * 12 + 4;
  const at = [];
  let o = 8;
  for (const list of ifds) { at.push(o); o += size(list); }
  const heapStart = o;
  // Values first into a heap, then strip data.
  const heap = [];
  const out = [];
  const stripAt = () => heapStart + heapLen();
  let heapLenCache = 0;
  function heapLen() { return heapLenCache; }
  const w16 = (n) => (le ? [n & 255, (n >> 8) & 255] : [(n >> 8) & 255, n & 255]);
  const w32 = (n) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  // Resolve symbolic values once the strip position is known: lay out the heap twice.
  const resolve = (v, stripPos) => {
    if (v === 'EXIF') return at[1];
    if (v === 'STRIP') return stripPos;
    if (typeof v === 'string' && v.startsWith('SUB')) return at[(exif ? 2 : 1) + +v.slice(3)];
    return v;
  };
  const build = (stripPos) => {
    heap.length = 0;
    out.length = 0;
    out.push(...(le ? enc('II') : enc('MM')), ...w16(42), ...w32(8));
    ifds.forEach((list) => {
      const sorted = [...list].sort((a, b) => a[0] - b[0]);
      out.push(...w16(sorted.length));
      for (const [tag, type, raw] of sorted) {
        let bytes;
        let count;
        if (type === 2) { bytes = enc(`${raw}\0`); count = bytes.length; }
        else if (type === 1 || type === 7) { bytes = typeof raw === 'string' ? [...Buffer.from(raw, 'utf8')] : [...raw]; count = bytes.length; }
        else {
          const list2 = (Array.isArray(raw) ? raw : [raw]).map((v) => resolve(v, stripPos));
          bytes = list2.flatMap((v) => (type === 3 ? w16(v) : w32(v)));
          count = list2.length;
        }
        out.push(...w16(tag), ...w16(type), ...w32(count));
        if (bytes.length <= 4) out.push(...bytes, ...new Array(4 - bytes.length).fill(0));
        else { out.push(...w32(heapStart + heap.length)); heap.push(...bytes); }
      }
      out.push(...w32(0));
    });
    heapLenCache = heap.length;
    return [...out, ...heap];
  };
  build(0);
  const head = build(stripAt());
  return Uint8Array.from([...head, ...new Array(strip).fill(0x80)]);
}

/** IFD0 of an ordinary camera TIFF with one strip. */
const cameraIfd0 = ({ w = 640, h = 480, wType = 3, xmpType = 7, stripLen = 16 } = {}) => [
  [256, wType, w],
  [257, wType, h],
  [273, 4, 'STRIP'],
  [279, 4, stripLen],
  [0x010f, 2, 'NIKON CORPORATION'],
  [0x0110, 2, 'NIKON D750'],
  [0x0131, 2, 'Ver.1.10'],
  [0x0132, 2, '2024:06:05 10:00:00'],
  [700, xmpType, XMP('Ver.1.10')],
  [0x8769, 4, 'EXIF'],
];
const cameraExif = [[0x9003, 2, '2024:06:05 09:39:00']];

// ---------- TIFF ----------

test('little- and big-endian TIFF: camera, software, dates, XMP and size are read', async () => {
  for (const le of [true, false]) {
    for (const [wType, w, h] of [[3, 640, 480], [4, 70000, 50000]]) {
      for (const xmpType of [1, 7]) {
        const file = tiff({ le, ifd0: cameraIfd0({ w, h, wType, xmpType }), exif: cameraExif });
        assert.equal(sniffFormat(file), 'tiff');
        const info = await readFileInfo(file);
        const tag = JSON.stringify({ le, wType, xmpType });
        assert.equal(info.format, 'tiff', tag);
        assert.equal(info.width, w, tag);
        assert.equal(info.height, h, tag);
        assert.equal(info.truncated, false, tag);
        assert.equal(info.exif.make, 'NIKON CORPORATION', tag);
        assert.equal(info.exif.model, 'NIKON D750', tag);
        assert.equal(info.exif.software, 'Ver.1.10', tag);
        assert.equal(info.exif.dateTimeOriginal, '2024:06:05 09:39:00', tag);
        assert.equal(info.xmp?.creatorTool, 'Ver.1.10', tag);
        const rows = Object.fromEntries(fileRows(info));
        assert.match(rows.Format, /^TIFF · /);
        assert.equal(rows.Camera, 'NIKON D750');
        assert.ok(rows.Taken);
        const items = fileFindings(info, { w, h });
        assert.ok(!items.some((x) => /no camera metadata|not read|ends early/.test(x.text)), texts(items));
      }
    }
  }
});

test('an editor named in a TIFF is a lead, as in a JPEG', async () => {
  const ifd0 = cameraIfd0().map((e) => (e[0] === 0x0131 ? [0x0131, 2, 'Adobe Photoshop 25.0 (Macintosh)'] : e[0] === 700 ? [700, 7, XMP()] : e));
  const info = await readFileInfo(tiff({ ifd0, exif: cameraExif }));
  assert.ok(info.editors.some((e) => e.where === 'EXIF Software'));
  assert.ok(fileFindings(info).some((x) => x.status === 'lead' && /names an editor/.test(x.text)));
});

test('a TIFF without camera tags gets the plain note, with its format named', async () => {
  const info = await readFileInfo(tiff({ ifd0: [[256, 3, 8], [257, 3, 8], [273, 4, 'STRIP'], [279, 4, 16]] }));
  assert.equal(info.format, 'tiff');
  assert.equal(info.truncated, false);
  const items = fileFindings(info);
  assert.ok(items.some((x) => /^File: TIFF with no camera metadata/.test(x.text)), texts(items));
  assert.ok(!items.some((x) => /not read/.test(x.text)));
});

test('DNG: the size is the full picture in a SubIFD, not the preview in IFD0', async () => {
  const file = tiff({
    ifd0: [[254, 4, 1], [256, 3, 256], [257, 3, 171], [273, 4, 'STRIP'], [279, 4, 16], [0x010f, 2, 'Canon'], [0x0110, 2, 'Canon EOS R5'], [330, 4, ['SUB0']]],
    subs: [[[254, 4, 0], [256, 4, 8192], [257, 4, 5464], [273, 4, 'STRIP'], [279, 4, 16]]],
  });
  const info = await readFileInfo(file);
  assert.equal(info.width, 8192);
  assert.equal(info.height, 5464);
  assert.equal(info.truncated, false);
  assert.equal(info.exif.model, 'Canon EOS R5');
});

test('a TIFF whose strip or tile runs past the end is cut off', async () => {
  // One strip 16 bytes long, with only 10 of them in the file.
  const short = tiff({ ifd0: cameraIfd0(), exif: cameraExif, strip: 10 });
  const info = await readFileInfo(short);
  assert.equal(info.truncated, true);
  assert.equal(info.exif.make, 'NIKON CORPORATION', 'the tags before the cut are still read');
  assert.ok(fileFindings(info).some((x) => /TIFF file ends early/.test(x.text)));
  assert.match(fileRows(info)[0][1], /cut off/);
  // Tiles, the same way.
  const tiles = tiff({ ifd0: [[256, 3, 16], [257, 3, 16], [322, 3, 16], [323, 3, 16], [324, 4, ['STRIP', 'STRIP']], [325, 4, [8, 20]]], strip: 16 });
  assert.equal((await readFileInfo(tiles)).truncated, true);
  const tilesOk = tiff({ ifd0: [[256, 3, 16], [257, 3, 16], [322, 3, 16], [323, 3, 16], [324, 4, ['STRIP', 'STRIP']], [325, 4, [8, 16]]], strip: 16 });
  assert.equal((await readFileInfo(tilesOk)).truncated, false);
  // A strip list stored past the end, and IFD0 itself past the end.
  const good = tiff({ ifd0: [[256, 3, 8], [257, 3, 8], [273, 4, ['STRIP', 'STRIP', 'STRIP']], [279, 4, [4, 4, 4]], [0x010f, 2, 'Canon']], strip: 12 });
  assert.equal((await readFileInfo(good)).truncated, false);
  const listAt = 8 + 2 + 5 * 12 + 4 + 6; // after IFD0 and the Make string
  assert.equal((await readFileInfo(good.slice(0, listAt + 4))).truncated, true);
  const lost = Uint8Array.from([...enc('MM\0*'), 0, 0, 1, 0, ...new Array(32).fill(0)]);
  assert.equal((await readFileInfo(lost)).truncated, true);
  // Every cut of a good file reads without throwing.
  const whole = tiff({ le: false, ifd0: cameraIfd0(), exif: cameraExif });
  for (let n = 0; n < whole.length; n += 7) {
    const cut = await readFileInfo(whole.slice(0, n));
    if (n >= 4) assert.equal(cut.format, 'tiff', `cut at ${n}`);
    if (n >= 4 && n < whole.length - 16) assert.equal(cut.truncated, true, `cut at ${n}`);
  }
});

test('hostile TIFF: IFD loops and huge counts end quickly and never throw', async () => {
  const t0 = Date.now();
  for (const le of [true, false]) {
    const w16 = (n) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
    const w32 = (n) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
    const head = [...(le ? enc('II') : enc('MM')), ...w16(42), ...w32(8)];
    const entry = (tag, type, count, v) => [...w16(tag), ...w16(type), ...w32(count), ...w32(v)];
    // IFD0 whose next IFD, EXIF IFD and SubIFD are IFD0 itself.
    const loop = Uint8Array.from([...head, ...w16(4), ...entry(256, 4, 1, 8), ...entry(257, 4, 1, 8), ...entry(330, 4, 1, 8), ...entry(0x8769, 4, 1, 8), ...w32(8), ...new Array(8).fill(0)]);
    const a = await readFileInfo(loop);
    assert.equal(a.format, 'tiff');
    assert.equal(a.width, 8);
    assert.equal(a.truncated, false);
    // Two IFDs pointing at each other.
    const two = Uint8Array.from([...head, ...w16(1), ...entry(256, 3, 1, 4), ...w32(26), ...w16(1), ...entry(257, 3, 1, 4), ...w32(8)]);
    assert.equal((await readFileInfo(two)).format, 'tiff');
    // Huge counts: a strip list, a Make and an XMP of 4 billion values, a
    // SubIFD list of 999 999 entries, and 65 535 entries in an IFD.
    const huge = Uint8Array.from([...head, ...w16(6),
      ...entry(256, 3, 1, 8),
      ...entry(273, 4, 0xffffffff, 8), ...entry(279, 4, 0xffffffff, 8),
      ...entry(0x010f, 2, 0xffffffff, 8),
      ...entry(330, 4, 999_999, 8),
      ...entry(700, 7, 0xffffffff, 8),
      ...w32(0), ...new Array(16).fill(0)]);
    const h = await readFileInfo(huge);
    assert.equal(h.format, 'tiff');
    assert.equal(h.exif.make, null);
    assert.equal(h.xmp, null);
    const wide = Uint8Array.from([...head, ...w16(0xffff), ...entry(256, 3, 1, 8), ...new Array(64).fill(0)]);
    assert.equal((await readFileInfo(wide)).format, 'tiff');
    // A strip list as long as the reader allows, all in the file.
    const n = 100_000;
    const many = new Uint8Array(8 + 2 + 2 * 12 + 4 + 8 * n);
    many.set([...head, ...w16(2), ...entry(273, 4, n, 38), ...entry(279, 4, n, 38 + 4 * n), ...w32(0)]);
    const m = await readFileInfo(many);
    assert.equal(m.truncated, false);
  }
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});

test('BigTIFF is named and read', async () => {
  const big = Uint8Array.from([...enc('MM\0+'), 0, 8, 0, 0, 0, 0, 0, 0, 0, 16, ...new Array(32).fill(0)]);
  assert.equal(sniffFormat(big), 'tiff');
  const info = await readFileInfo(big);
  assert.equal(info.format, 'tiff');
  assert.equal(info.big, true);
  assert.match(fileRows(info)[0][1], /^BigTIFF/);
  assert.ok(!fileFindings(info).some((x) => fileKey(x.text) === 'unread'));
  assert.ok(fileFindings(info).some((x) => /^File: BigTIFF with no camera metadata/.test(x.text)));
});

// ---------- building GIF files ----------

const le16 = (n) => [n & 255, (n >> 8) & 255];
const RAMP = [0x01, ...Array.from({ length: 256 }, (_, i) => 255 - i)];
const gifXmp = (xmp, { trailer = true } = {}) => [0x21, 0xff, 11, ...enc('XMP DataXMP'), ...Buffer.from(xmp, 'utf8'), ...(trailer ? RAMP : []), 0];
const gifImage = (w, h, data = [0x4c, 0x01]) => [0x2c, 0, 0, 0, 0, ...le16(w), ...le16(h), 0, 2, data.length, ...data, 0];
const gifControl = () => [0x21, 0xf9, 4, 0, 10, 0, 0, 0];
const gifComment = (s) => [0x21, 0xfe, s.length, ...enc(s), 0];

function gif({ w = 32, h = 24, blocks = null, end = true } = {}) {
  const body = blocks || [...gifControl(), ...gifImage(w, h)];
  return Uint8Array.from([...enc('GIF89a'), ...le16(w), ...le16(h), 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...body, ...(end ? [0x3b] : [])]);
}

// ---------- GIF ----------

test('a GIF without XMP: size read, and no claim that anything was stripped', async () => {
  const info = await readFileInfo(gif({ w: 320, h: 200 }));
  assert.equal(info.format, 'gif');
  assert.equal(info.width, 320);
  assert.equal(info.height, 200);
  assert.equal(info.truncated, false);
  assert.equal(info.xmp, null);
  const rows = fileRows(info);
  assert.match(rows[0][1], /^GIF · /);
  assert.ok(!rows.some(([k]) => k === 'EXIF'), 'GIF has no EXIF to be missing');
  const items = fileFindings(info);
  const note = items.find((x) => /no camera metadata/.test(x.text));
  assert.ok(note, texts(items));
  assert.match(note.text, /^File: GIF with no camera metadata/);
  assert.doesNotMatch(texts(items), /strip|re-?saved|edited|ends early/);
  assert.equal(fileKey(note.text), 'nometa');
  assert.equal(plainCard('file', keyed(items)).summary, 'No camera data. Common, and harmless on its own.');
});

test('a GIF with XMP in an Application Extension: the XMP is read, the magic trailer left out', async () => {
  const xmp = XMP('Adobe Photoshop 25.0 (Windows)');
  const file = gif({ blocks: [...gifXmp(xmp), ...gifControl(), ...gifImage(32, 24), ...gifControl(), ...gifImage(32, 24)] });
  const info = await readFileInfo(file);
  assert.equal(info.format, 'gif');
  assert.equal(info.truncated, false, 'the blocks after the XMP are walked to the trailer');
  assert.equal(info.xmp?.creatorTool, 'Adobe Photoshop 25.0 (Windows)');
  assert.ok(info.editors.some((e) => e.where === 'XMP CreatorTool'));
  const items = fileFindings(info);
  assert.ok(items.some((x) => /names an editor/.test(x.text)), texts(items));
  assert.ok(!items.some((x) => /no camera metadata/.test(x.text)), 'no EXIF note for a GIF');
  // Without the xpacket end, the XMP stops before the ramp.
  const bare = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="GIMP 2.10"/></rdf:RDF></x:xmpmeta>';
  const b = await readFileInfo(gif({ blocks: [...gifComment('hi'), ...gifXmp(bare), ...gifImage(32, 24)] }));
  assert.equal(b.truncated, false);
  assert.equal(b.xmp?.creatorTool, 'GIMP 2.10');
  // An AI tool named in GIF XMP is a lead.
  const ai = await readFileInfo(gif({ blocks: [...gifXmp(XMP('Midjourney')), ...gifImage(32, 24)] }));
  assert.ok(fileFindings(ai).some((x) => /image generator/.test(x.text)));
});

test('a GIF cut in a block is cut off; one missing only its trailer is not', async () => {
  // Every frame whole, only the closing 0x3B missing: not cut off (see
  // metadata-gif-trailer.test.js).
  const noEnd = await readFileInfo(gif({ end: false }));
  assert.equal(noEnd.format, 'gif');
  assert.equal(noEnd.truncated, false);
  assert.equal(noEnd.noTrailer, true);
  assert.ok(!fileFindings(noEnd).some((x) => /GIF file ends early/.test(x.text)));
  const whole = gif({ blocks: [...gifXmp(XMP()), ...gifControl(), ...gifImage(32, 24, new Array(200).fill(7))] });
  // Up to the last frame's end: the trailer is the only byte after it.
  for (let n = 13; n < whole.length - 1; n += 5) {
    const cut = await readFileInfo(whole.slice(0, n));
    assert.equal(cut.format, 'gif', `cut at ${n}`);
    assert.equal(cut.truncated, true, `cut at ${n}`);
  }
  assert.equal((await readFileInfo(whole)).truncated, false);
  // Shorter than its screen descriptor: named, not read.
  const tiny = await readFileInfo(Uint8Array.from(enc('GIF89a\x01\0\x01\0')));
  assert.equal(tiny.format, 'other');
  assert.match(fileRows(tiny)[0][1], /^GIF/);
});

test('hostile GIF: lying sub-block lengths and odd blocks never throw or hang', async () => {
  const t0 = Date.now();
  // A sub-block that says 255 bytes with 3 left.
  const over = await readFileInfo(gif({ blocks: [...gifImage(32, 24).slice(0, 11), 255, 1, 2, 3], end: false }));
  assert.equal(over.truncated, true);
  // An XMP extension with no trailer and no end, running to the file's end.
  const runaway = await readFileInfo(gif({ blocks: [0x21, 0xff, 11, ...enc('XMP DataXMP'), ...enc('<x:xmpmeta>'.repeat(5000))], end: false }));
  assert.equal(runaway.format, 'gif');
  assert.equal(runaway.truncated, true);
  // A local colour table larger than the file.
  const table = await readFileInfo(gif({ blocks: [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x87, 2, 1, 0, 0] }));
  assert.equal(table.truncated, true);
  // A byte that starts no block: damaged, not cut off.
  const junk = await readFileInfo(gif({ blocks: [...gifImage(32, 24), 0x99, 0x3b] }));
  assert.equal(junk.format, 'gif');
  assert.equal(junk.truncated, false);
  // An extension introducer as the last byte.
  assert.equal((await readFileInfo(gif({ blocks: [0x21], end: false }))).truncated, true);
  // A megabyte of empty extensions.
  const many = [];
  for (let i = 0; i < 300_000; i++) many.push(0x21, 0x01, 0);
  const lots = await readFileInfo(gif({ blocks: many }));
  assert.equal(lots.truncated, false);
  // A global colour table flag on a file too short for it.
  const g = Uint8Array.from([...enc('GIF89a'), 1, 0, 1, 0, 0x87, 0, 0]);
  assert.equal((await readFileInfo(g)).truncated, true);
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});
