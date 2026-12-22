// File check on BigTIFF files (TIFF version 43: 8-byte offsets and counts,
// 20-byte IFD entries, types LONG8, SLONG8 and IFD8), read by the same TIFF
// path as classic TIFF: EXIF, XMP, C2PA, size, DNG SubIFDs and truncation.
// Offsets past the file or past 2^53 mean cut off, never a throw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, sniffFormat, parseExif } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const texts = (items) => items.map((x) => x.text).join('\n');

const XMP = (tool) =>
  `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="${tool}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

// ---------- building BigTIFF files ----------

const W = { 3: 2, 4: 4, 16: 8, 17: 8, 18: 8 };

/**
 * A BigTIFF file: 16-byte header, IFD0 at 16, then the EXIF IFD and SubIFDs,
 * then values, then the strip data. Entries are [tag, type, value]: type 2
 * takes a string, 1 and 7 bytes or a string, 3, 4, 16, 17 and 18 a number or
 * a list. The value 'EXIF' or 'SUB<n>' points at that IFD, 'STRIP' at the
 * strip data; { hi, lo } is a raw 8-byte value, { count, at } a value at
 * that offset. first overrides IFD0's offset, next0 IFD0's next.
 */
function bigtiff({ le = true, ifd0 = [], exif = null, subs = [], strip = 16, first = null, next0 = 0 } = {}) {
  const ifds = [ifd0, ...(exif ? [exif] : []), ...subs];
  const at = [];
  let o = 16;
  for (const list of ifds) { at.push(o); o += 8 + list.length * 20 + 8; }
  const heapStart = o;
  const w16 = (n) => (le ? [n & 255, (n >> 8) & 255] : [(n >> 8) & 255, n & 255]);
  const w32 = (n) => (le ? [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] : [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
  const w64 = (v) => {
    const hi = typeof v === 'object' ? v.hi : Math.floor(v / 2 ** 32);
    const lo = typeof v === 'object' ? v.lo : v >>> 0;
    return le ? [...w32(lo), ...w32(hi)] : [...w32(hi), ...w32(lo)];
  };
  const put = (type, v) => (type === 3 ? w16(v) : type === 4 ? w32(v) : w64(v));
  const resolve = (v, stripPos) => {
    if (v === 'EXIF') return at[1];
    if (v === 'STRIP') return stripPos;
    if (typeof v === 'string' && v.startsWith('SUB')) return at[(exif ? 2 : 1) + +v.slice(3)];
    return v;
  };
  const build = (stripPos) => {
    const heap = [];
    const out = [...(le ? enc('II') : enc('MM')), ...w16(43), ...w16(8), ...w16(0), ...w64(first ?? 16)];
    ifds.forEach((list, k) => {
      const sorted = [...list].sort((a, b) => a[0] - b[0]);
      out.push(...w64(sorted.length));
      for (const [tag, type, raw] of sorted) {
        let bytes;
        let count;
        if (raw && !Array.isArray(raw) && typeof raw === 'object' && 'at' in raw) {
          // A value placed by hand: { count, at } with at an offset or { hi, lo }.
          out.push(...w16(tag), ...w16(type), ...w64(raw.count), ...w64(raw.at));
          continue;
        }
        if (type === 2) { bytes = enc(`${raw}\0`); count = bytes.length; }
        else if (type === 1 || type === 7) { bytes = typeof raw === 'string' ? [...Buffer.from(raw, 'utf8')] : [...raw]; count = bytes.length; }
        else {
          const vals = (Array.isArray(raw) ? raw : [raw]).map((v) => resolve(v, stripPos));
          bytes = vals.flatMap((v) => put(type, v));
          count = vals.length;
        }
        out.push(...w16(tag), ...w16(type), ...w64(count));
        if (bytes.length <= 8) out.push(...bytes, ...new Array(8 - bytes.length).fill(0));
        else { out.push(...w64(heapStart + heap.length)); heap.push(...bytes); }
      }
      out.push(...w64(k === 0 ? next0 : 0));
    });
    return [...out, ...heap];
  };
  const head = build(build(0).length);
  return Uint8Array.from([...head, ...new Array(strip).fill(0x80)]);
}

const C2PA_BOX = [...enc('\0\0\0\x20jumb\0\0\0\x18jumdc2pa'), ...enc('claim_generator'), 0x6b, ...enc('Tool/1.0 ab')];

const cameraIfd0 = ({ w = 640, h = 480, wType = 3, stripType = 16, exifType = 18 } = {}) => [
  [256, wType, w],
  [257, wType, h],
  [273, stripType, 'STRIP'],
  [279, stripType, 16],
  [0x010f, 2, 'NIKON CORPORATION'],
  [0x0110, 2, 'NIKON D750'],
  [0x0131, 2, 'Ver.1.10'],
  [0x0132, 2, '2024:06:05 10:00:00'],
  [700, 7, XMP('Ver.1.10')],
  [0x8769, exifType, 'EXIF'],
];
const cameraExif = [[0x9003, 2, '2024:06:05 09:39:00']];

// ---------- reading ----------

test('little- and big-endian BigTIFF: camera, dates, XMP and size are read, named BigTIFF', async () => {
  for (const le of [true, false]) {
    for (const [wType, w, h] of [[3, 640, 480], [4, 70000, 50000], [16, 5e9, 3e9]]) {
      for (const [stripType, exifType] of [[16, 18], [4, 4], [16, 16]]) {
        const tag = JSON.stringify({ le, wType, stripType, exifType });
        const file = bigtiff({ le, ifd0: cameraIfd0({ w, h, wType, stripType, exifType }), exif: cameraExif });
        assert.equal(sniffFormat(file), 'tiff', tag);
        const info = await readFileInfo(file);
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
        assert.match(rows.Format, /^BigTIFF · /, tag);
        assert.equal(rows.Camera, 'NIKON D750', tag);
        const items = fileFindings(info, { w, h });
        assert.ok(!items.some((x) => /no camera metadata|not read|ends early/.test(x.text)), texts(items));
      }
    }
  }
});

test('parseExif reads a BigTIFF structure too', () => {
  const ex = parseExif(bigtiff({ ifd0: cameraIfd0(), exif: cameraExif }));
  assert.equal(ex.make, 'NIKON CORPORATION');
  assert.equal(ex.dateTimeOriginal, '2024:06:05 09:39:00');
});

test('a BigTIFF without camera tags gets the plain note, with BigTIFF named', async () => {
  const info = await readFileInfo(bigtiff({ ifd0: [[256, 3, 8], [257, 3, 8], [273, 16, 'STRIP'], [279, 16, 16]] }));
  assert.equal(info.format, 'tiff');
  assert.equal(info.truncated, false);
  const items = fileFindings(info);
  assert.ok(items.some((x) => /^File: BigTIFF with no camera metadata/.test(x.text)), texts(items));
  assert.ok(!items.some((x) => /not read/.test(x.text)), texts(items));
  // An empty IFD0 too.
  const empty = await readFileInfo(bigtiff({ ifd0: [] }));
  assert.equal(empty.format, 'tiff');
  assert.equal(empty.truncated, false);
  assert.ok(fileFindings(empty).some((x) => /^File: BigTIFF with no camera metadata/.test(x.text)));
});

test('C2PA (0xCD41) and an editor in a BigTIFF are found, as in a classic TIFF', async () => {
  const ifd0 = [...cameraIfd0().filter((e) => e[0] !== 0x0131), [0x0131, 2, 'Adobe Photoshop 25.0 (Macintosh)'], [0xcd41, 7, C2PA_BOX]];
  const info = await readFileInfo(bigtiff({ le: false, ifd0, exif: cameraExif }));
  assert.equal(info.c2pa?.label, 'c2pa');
  assert.equal(info.c2pa?.generator, 'Tool/1.0 ab');
  assert.ok(info.editors.some((e) => e.where === 'EXIF Software'));
  const items = fileFindings(info);
  assert.ok(items.some((x) => /content credentials \(C2PA\)/.test(x.text)), texts(items));
  assert.ok(items.some((x) => x.status === 'lead' && /names an editor/.test(x.text)), texts(items));
});

test('BigTIFF DNG: the size is the full picture in a SubIFD (IFD8 or LONG8 list)', async () => {
  for (const subType of [18, 16, 4]) {
    const ifd0 = [[254, 4, 1], [256, 3, 256], [257, 3, 171], [273, 16, 'STRIP'], [279, 16, 16], [0x010f, 2, 'Canon'], [330, subType, ['SUB0', 'SUB1']]];
    const subs = [
      [[254, 4, 0], [256, 4, 6000], [257, 4, 4000], [273, 16, 'STRIP'], [279, 16, 16]],
      [[254, 4, 1], [256, 3, 1024], [257, 3, 683], [273, 16, 'STRIP'], [279, 16, 16]],
    ];
    const info = await readFileInfo(bigtiff({ ifd0, subs }));
    assert.equal(info.width, 6000, `type ${subType}`);
    assert.equal(info.height, 4000, `type ${subType}`);
    assert.equal(info.truncated, false, `type ${subType}`);
  }
});

test('LONG8 and SLONG8 values read as numbers, two 32-bit halves', async () => {
  for (const le of [true, false]) {
    // ImageWidth as LONG8 past 2^32; a SLONG8 tag must not break anything.
    const info = await readFileInfo(bigtiff({ le, ifd0: [[256, 16, 2 ** 40 + 7], [257, 16, 3], [273, 16, 'STRIP'], [279, 16, 16], [0x9999, 17, { hi: 0xffffffff, lo: 0xfffffffe }]] }));
    assert.equal(info.width, 2 ** 40 + 7);
    assert.equal(info.height, 3);
    assert.equal(info.truncated, false);
  }
});

// ---------- truncation and hostile offsets ----------

test('a BigTIFF whose strip runs past the end is cut off', async () => {
  const good = bigtiff({ ifd0: cameraIfd0(), exif: cameraExif });
  assert.equal((await readFileInfo(good)).truncated, false);
  const short = good.slice(0, good.length - 4);
  const info = await readFileInfo(short);
  assert.equal(info.truncated, true);
  assert.match(fileRows(info)[0][1], /^BigTIFF · .* cut off/);
  assert.ok(fileFindings(info).some((x) => /BigTIFF file ends early/.test(x.text)), texts(fileFindings(info)));
  // Every cut inside the structure is cut off, and none throws.
  for (let n = 0; n < good.length - 16; n++) {
    const cut = await readFileInfo(good.slice(0, n));
    if (n >= 4) assert.equal(cut.truncated, true, `cut at ${n}`);
  }
});

test('offsets past the file or past 2^53 are cut off, never a throw', async () => {
  const huge = { hi: 0x00200000, lo: 0 }; // 2^53
  const giant = { hi: 0xffffffff, lo: 0xffffffff };
  const pastEnd = 1e9;
  for (const le of [true, false]) {
    for (const off of [huge, giant, pastEnd]) {
      const tag = JSON.stringify({ le, off });
      // IFD0 itself out of reach.
      const a = await readFileInfo(bigtiff({ le, ifd0: cameraIfd0(), first: off }));
      assert.equal(a.format, 'tiff', tag);
      assert.equal(a.truncated, true, tag);
      // A strip offset out of reach.
      const b = await readFileInfo(bigtiff({ le, ifd0: [[256, 3, 8], [257, 3, 8], [273, 16, off], [279, 16, 16]] }));
      assert.equal(b.truncated, true, tag);
      assert.equal(b.width, 8, tag);
      // XMP and C2PA values out of reach: cut off, not read, no throw.
      const c = await readFileInfo(bigtiff({ le, ifd0: [[256, 3, 8], [257, 3, 8], [273, 16, 'STRIP'], [279, 16, 16], [700, 7, { count: 64, at: off }], [0xcd41, 7, { count: 64, at: off }]] }));
      assert.equal(c.xmp, null, tag);
      assert.equal(c.c2pa, null, tag);
      // The next IFD out of reach.
      const d = await readFileInfo(bigtiff({ le, ifd0: [[256, 3, 8], [257, 3, 8], [273, 16, 'STRIP'], [279, 16, 16]], next0: off }));
      assert.equal(d.truncated, true, tag);
      // The EXIF IFD and SubIFDs out of reach.
      const e = await readFileInfo(bigtiff({ le, ifd0: [[256, 3, 8], [257, 3, 8], [273, 16, 'STRIP'], [279, 16, 16], [0x8769, 18, off], [330, 18, [off, off]]] }));
      assert.equal(e.truncated, true, tag);
      assert.equal(e.width, 8, tag);
      // Counts too big (of entries, or of a value) are skipped.
      const g = await readFileInfo(bigtiff({ le, ifd0: [[256, 3, 8], [257, 3, 8], [273, 16, 'STRIP'], [279, 16, 16], [700, 7, { count: off, at: 16 }]] }));
      assert.equal(g.format, 'tiff', tag);
      assert.equal(g.width, 8, tag);
      assert.equal(g.xmp, null, tag);
      const f = bigtiff({ le, ifd0: [[256, 3, 8], [257, 3, 8]] });
      new DataView(f.buffer).setUint32(le ? 20 : 16, 0x7fffffff, le);
      const h = await readFileInfo(f);
      assert.equal(h.format, 'tiff', tag);
      assert.equal(h.width, 0, tag);
    }
  }
});

test('BigTIFF headers: short is cut off, a wrong offset size is named, not read', async () => {
  for (const head of ['II+\0', 'MM\0+']) {
    const short = await readFileInfo(Uint8Array.from([...enc(head), 8, 0]));
    assert.equal(short.format, 'tiff');
    assert.equal(short.truncated, true);
    assert.doesNotThrow(() => fileFindings(short));
  }
  // Offset size 4 in a version-43 header: not BigTIFF as written down.
  const odd = await readFileInfo(Uint8Array.from([...enc('II+\0'), 4, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, ...new Array(32).fill(0)]));
  assert.equal(odd.format, 'other');
  assert.equal(odd.kind, 'tiff');
  assert.match(fileRows(odd)[0][1], /^BigTIFF · /);
  assert.ok(fileFindings(odd).some((x) => /could not be read/.test(x.text)));
});

test('IFD loops and random BigTIFF bytes never throw or hang', async () => {
  const t0 = Date.now();
  // IFD0 points to itself as next and as SubIFD.
  const loop = await readFileInfo(bigtiff({ ifd0: [[256, 3, 8], [257, 3, 8], [330, 18, [16, 16]]], next0: 16 }));
  assert.equal(loop.format, 'tiff');
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const base = bigtiff({ ifd0: cameraIfd0(), exif: cameraExif, subs: [[[256, 3, 4], [257, 3, 4]]] });
  for (let k = 0; k < 300; k++) {
    const f = base.slice();
    for (let j = 0; j < 12; j++) f[8 + Math.floor(rnd() * (f.length - 8))] = Math.floor(rnd() * 256);
    const info = await readFileInfo(f);
    assert.ok(info);
    fileFindings(info, { w: 640, h: 480 });
    fileRows(info);
  }
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
});
