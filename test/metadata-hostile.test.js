// Hostile files: readFileInfo runs on the main thread, so a crafted file must
// not freeze the tab (quadratic regexes) or fill memory (decompression bombs).
// Inputs are small; each case was slow or huge before and is fast now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, parseXmp, parseExif, parseJpeg, joinJumbf, joinXmpExtension, generatorIn, fileFindings, fileRows, inflate, XMP_LIMIT, XMP_EXT_NS, GEN_SCAN, ROW_MAX } from '../src/metadata.js';

const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

function png(chunks) {
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  const chunk = (type, data) => parts.push(Buffer.from(be32(data.length)), Buffer.from(type, 'latin1'), Buffer.from(data), Buffer.alloc(4));
  chunk('IHDR', [...be32(16), ...be32(16), 8, 2, 0, 0, 0]);
  for (const [t, d] of chunks) chunk(t, d);
  chunk('IEND', []);
  return new Uint8Array(Buffer.concat(parts));
}

function webp(type, data) {
  const c = Buffer.alloc(8);
  c.write(type, 0, 'latin1');
  c.writeUInt32LE(data.length, 4);
  const body = Buffer.concat([Buffer.from('WEBP'), c, data, Buffer.alloc(data.length & 1)]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF');
  riff.writeUInt32LE(body.length, 4);
  return new Uint8Array(Buffer.concat([riff, body]));
}

const ms = async (f) => { const t = performance.now(); const r = await f(); return { r, ms: performance.now() - t }; };

// 8 MB of zeros packs into about 8 KB.
const BOMB = deflateSync(Buffer.alloc(8 * 1024 * 1024));

test('a zTXt decompression bomb yields bounded text', async () => {
  assert.ok(BOMB.length < 20_000);
  const file = png([['zTXt', Buffer.concat([Buffer.from('Comment\0\0'), BOMB])]]);
  const { r: info, ms: t } = await ms(() => readFileInfo(file));
  assert.ok(t < 500, `took ${t} ms`);
  const total = info.text.reduce((n, x) => n + x.value.length, 0);
  assert.ok(total <= 200_000, `text ${total}`);
});

test('inflate stops at its limit and still reads small data whole', async () => {
  const out = await inflate(BOMB, 50_000);
  assert.equal(out.length, 50_000);
  const small = await inflate(deflateSync(Buffer.from('parameters: Steps: 20, Sampler: Euler')));
  assert.equal(Buffer.from(small).toString(), 'parameters: Steps: 20, Sampler: Euler');
  assert.equal(await inflate(new Uint8Array([1, 2, 3, 4])), null);
});

test('a compressed iTXt bomb yields bounded text', async () => {
  const body = Buffer.concat([Buffer.from('Comment\0\x01\x00\0\0'), BOMB]);
  const info = await readFileInfo(png([['iTXt', body]]));
  const total = info.text.reduce((n, x) => n + x.value.length, 0);
  assert.ok(total <= 200_000, `text ${total}`);
});

test('many small bomb chunks share one text budget', async () => {
  const one = deflateSync(Buffer.alloc(200_000, 0x41));
  const chunks = Array.from({ length: 30 }, () => ['zTXt', Buffer.concat([Buffer.from('Comment\0\0'), one])]);
  const { r: info, ms: t } = await ms(() => readFileInfo(png(chunks)));
  const total = info.text.reduce((n, x) => n + x.value.length, 0);
  assert.ok(total <= 2_000_000, `text ${total}`);
  // About 200 ms on a quiet laptop; a busy one can be several times slower.
  assert.ok(t < 2500, `took ${t} ms`);
});

test('generatorIn on repeated "Steps: N" without a sampler is fast', () => {
  const s = 'Steps: 1 '.repeat(22_000); // ~200 KB
  const t = performance.now();
  assert.equal(generatorIn(s), null);
  const d = performance.now() - t;
  assert.ok(d < 200, `took ${d} ms`);
});

test('generatorIn still finds settings and reads only the start', () => {
  assert.equal(generatorIn('a cat\nSteps: 20, Sampler: Euler a, CFG: 7'), 'Stable Diffusion settings');
  assert.equal(generatorIn('Steps: 20\nnegative\nSampler: DPM++'), 'Stable Diffusion settings');
  assert.equal(generatorIn('Steps: 20, XSampler: x'), null);
  assert.equal(generatorIn('Sampler: Euler, Steps: 20'), null);
  assert.equal(generatorIn(`${'x '.repeat(GEN_SCAN)} midjourney`), null);
});

test('a PNG full of "Steps:" text reads fast', async () => {
  const txt = Buffer.from(`Comment\0${'Steps: 1 '.repeat(22_000)}`);
  const { ms: t } = await ms(() => readFileInfo(png([['tEXt', txt], ['tEXt', txt]])));
  assert.ok(t < 500, `took ${t} ms`);
});

test('parseXmp on unclosed tags, attributes and history items is fast', () => {
  const cases = [
    `<x:xmpmeta>${'<xmp:CreatorTool>'.repeat(12_000)}`,
    `<x:xmpmeta>${"xmp:CreatorTool='".repeat(12_000)}`,
    `<x:xmpmeta><xmpMM:History>${'<rdf:li>'.repeat(25_000)}</xmpMM:History>`,
    `<x:xmpmeta>${'<xmpMM:History>'.repeat(12_000)}`,
    `<x:xmpmeta><xmp:CreatorTool>${'<'.repeat(200_000)}</xmp:CreatorTool>`,
    `<x:xmpmeta><xmp:CreatorTool><rdf:Alt>${'<rdf:li>'.repeat(25_000)}</xmp:CreatorTool>`,
  ];
  for (const xml of cases) {
    const t = performance.now();
    parseXmp(xml);
    const d = performance.now() - t;
    assert.ok(d < 200, `${xml.slice(0, 40)}: ${d} ms`);
  }
});

test('parseXmp still reads attributes, elements, rdf:Alt and history', () => {
  const xml = `<x:xmpmeta><rdf:RDF><rdf:Description xmp:CreatorTool = 'GIMP 2.10' xmp:ModifyDate="2025-01-02">
<xmp:CreateDate>2024-12-31</xmp:CreateDate>
<photoshop:DateCreated><rdf:Alt><rdf:li xml:lang="x-default">2024-<b>12</b>-30</rdf:li></rdf:Alt></photoshop:DateCreated>
<xmpMM:History><rdf:Seq>
<rdf:li stEvt:action="created" stEvt:softwareAgent="Adobe Photoshop"/>
<rdf:li><stEvt:action>saved</stEvt:action><stEvt:softwareAgent>Lightroom &amp; co</stEvt:softwareAgent></rdf:li>
<rdf:li stEvt:when="x"/>
</rdf:Seq></xmpMM:History>
<photoshop:DocumentAncestors><rdf:Bag><rdf:li>a</rdf:li><rdf:li>b</rdf:li></rdf:Bag></photoshop:DocumentAncestors>
</rdf:Description></rdf:RDF></x:xmpmeta>`;
  const x = parseXmp(xml);
  assert.equal(x.creatorTool, 'GIMP 2.10');
  assert.equal(x.modifyDate, '2025-01-02');
  assert.equal(x.createDate, '2024-12-31');
  assert.equal(x.dateCreated, '2024-12-30');
  assert.deepEqual(x.history.map((h) => [h.action, h.agent]), [['created', 'Adobe Photoshop'], ['saved', 'Lightroom & co']]);
  assert.equal(x.documentAncestors, 2);
});

test('WebP XMP is capped and parsed fast', async () => {
  const xmp = Buffer.from(`<x:xmpmeta>${'<xmp:CreatorTool>'.repeat(40_000)}`); // ~680 KB
  assert.ok(xmp.length > XMP_LIMIT);
  const { r: info, ms: t } = await ms(() => readFileInfo(webp('XMP ', xmp)));
  assert.ok(t < 500, `took ${t} ms`);
  assert.equal(info.xmp.creatorTool, null);
});

test('a long run of trailing whitespace or NULs in text is cleaned fast', async () => {
  const xml = `<x:xmpmeta xmp:CreatorTool="Tool${' '.repeat(200_000)}x"/>`;
  let t = performance.now();
  assert.equal(parseXmp(xml).creatorTool, `Tool${' '.repeat(200_000)}x`);
  assert.ok(performance.now() - t < 200);
  const txt = Buffer.concat([Buffer.from('Comment\0a'), Buffer.alloc(60_000, 0x20), Buffer.from('b')]);
  t = performance.now();
  await readFileInfo(png([['tEXt', txt]]));
  assert.ok(performance.now() - t < 300);
});

test('file text in finding sentences is bidi-isolated', () => {
  const rtl = 'مرحبا';
  const info = {
    format: 'jpeg', text: [], c2pa: null, xmp: null,
    exif: { make: 'Canon', dateTimeOriginal: `2024:06:05 09:39:00 ${rtl}`, modifyDate: `2024:06:09 09:39:00 ${rtl}` },
    generators: [{ where: `PNG text “${rtl}”`, name: `${rtl} gen`, text: 'midjourney v6' }],
    editors: [
      { where: `“${rtl}”`, name: 'GIMP', text: 'GIMP 2.10' },
      { where: `PNG text “${rtl}2”`, name: 'GIMP', text: 'GIMP 2.10' },
    ],
  };
  const text = fileFindings(info).map((x) => x.text).join('\n');
  assert.ok(text.includes(`(⁨${rtl} gen⁩)`), 'generator name');
  assert.ok(text.includes(`in ⁨PNG text “${rtl}”⁩`), 'generator place');
  assert.ok(text.includes(`Lead: ⁨“${rtl}”⁩ names`), 'editor place');
  assert.ok(text.includes(`so does ⁨PNG text “${rtl}2”⁩`), 'other places');
  assert.ok(text.includes(`DateTimeOriginal ⁨2024:06:05 09:39:00 ${rtl}⁩`), 'date');
});

test('the EXIF thumbnail is a copy, not a view of the whole file', async () => {
  // Little-endian TIFF: IFD0 with one entry (ExifIFD -> 0), IFD1 with the thumbnail.
  const thumb = [0xff, 0xd8, 0xff, 0xd9];
  const t = [];
  const le16 = (n) => [n & 255, (n >> 8) & 255];
  const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  t.push(0x49, 0x49, ...le16(42), ...le32(8));
  const ifd1 = 8 + 2 + 12 + 4;
  t.push(...le16(1), ...le16(0x0131), ...le16(2), ...le32(2), 0x41, 0, 0, 0, ...le32(ifd1));
  const thumbAt = ifd1 + 2 + 24 + 4;
  t.push(...le16(2), ...le16(0x0201), ...le16(4), ...le32(1), ...le32(thumbAt), ...le16(0x0202), ...le16(4), ...le32(1), ...le32(thumb.length), ...le32(0));
  t.push(...thumb);
  const app1 = [...Buffer.from('Exif\0\0'), ...t];
  const file = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, ...new Array(4096).fill(0), 0xff, 0xd9]);
  const info = await readFileInfo(file);
  assert.ok(info.exif?.thumb, 'thumbnail found');
  assert.notEqual(info.exif.thumb.bytes.buffer, file.buffer);
  assert.equal(info.exif.thumb.bytes.buffer.byteLength, thumb.length);
});

// ---------- crafted structures: loops, huge counts, cut-off files ----------
// Every case runs through the public entry point and the File section's own
// functions, must not throw, and must finish in well under a second. A damaged
// field may be dropped; text shown must stay short and free of control characters.


const enc = (s) => [...Buffer.from(s, 'latin1')];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‪-‮⁦-⁩]/;

/**
 * A little-endian TIFF block. ifds: lists of [tag, type, value]: a number
 * array is the value's bytes, { ifd: k } points at IFD k, { blob } puts the
 * bytes after the IFDs and stores their offset. next[k] is IFD k's next IFD.
 */
function tiffLE(ifds, next = []) {
  const at = [];
  let o = 8;
  for (const list of ifds) { at.push(o); o += 2 + list.length * 12 + 4; }
  const heap = [];
  const out = [...enc('II'), ...le16(42), ...le32(8)];
  ifds.forEach((list, k) => {
    out.push(...le16(list.length));
    for (const [tag, type, v, count] of list) {
      let bytes;
      let n;
      if (v && v.ifd != null) { bytes = le32(at[v.ifd]); n = 1; }
      else if (v && v.blob) { bytes = le32(o + heap.length); heap.push(...v.blob); n = 1; }
      else { bytes = v; n = count ?? (type === 3 ? v.length / 2 : type === 4 ? v.length / 4 : v.length); }
      if (bytes.length > 4) { const p = o + heap.length; heap.push(...bytes); bytes = le32(p); }
      out.push(...le16(tag), ...le16(type), ...le32(n), ...bytes, ...new Array(4 - bytes.length).fill(0));
    }
    out.push(...le32(next[k] != null ? at[next[k]] : 0));
  });
  return [...out, ...heap];
}

const seg = (m, body) => [0xff, m, ...be16(body.length + 2), ...body];
const DQT = seg(0xdb, [0, ...Array.from({ length: 64 }, (_, i) => 1 + (i % 50))]);
const THUMB = [0xff, 0xd8, ...DQT, ...seg(0xc0, [8, 0, 8, 0, 8, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 0x12, 0x34, 0xff, 0xd9];
const str = (s) => enc(`${s}\0`);

const EXIF_TIFF = tiffLE([
  [
    [0x010f, 2, str('Canon')], [0x0110, 2, str('Canon EOS R5')], [0x0131, 2, str('Adobe Photoshop 25.0')],
    [0x0132, 2, str('2024:06:09 09:39:00')], [0x0112, 3, le16(6)], [0x8769, 4, { ifd: 1 }],
  ],
  [[0x9003, 2, str('2024:06:05 09:39:00')], [0xa002, 4, le32(16)], [0xa003, 4, le32(16)], [0x9286, 7, enc('ASCII\0\0\0hello world')]],
  [[0x0201, 4, { blob: THUMB }], [0x0202, 4, le32(THUMB.length)]],
], [2]);

const XMP_TEXT = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmp:CreatorTool="GIMP 2.10"><xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:softwareAgent="Lightroom"/></rdf:Seq></xmpMM:History></rdf:Description></rdf:RDF></x:xmpmeta>';

/** A small whole JPEG: JFIF, EXIF (with a thumbnail), XMP, ICC, JUMBF, a comment, tables, frame, scan. */
function jpeg(exif = EXIF_TIFF, extra = []) {
  return Uint8Array.from([
    0xff, 0xd8,
    ...seg(0xe0, [...enc('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...seg(0xe1, [...enc('Exif\0\0'), ...exif]),
    ...seg(0xe1, [...enc('http://ns.adobe.com/xap/1.0/\0'), ...enc(XMP_TEXT)]),
    ...seg(0xe2, [...enc('ICC_PROFILE\0'), 1, 1, ...enc('....desc....')]),
    ...seg(0xeb, [...enc('JP'), 0, 0, ...enc('jumbc2pa claim_generator'), 0x6a, ...enc('Midjourney')]),
    ...seg(0xfe, enc('a comment')),
    ...extra,
    ...DQT,
    ...seg(0xc0, [8, 0, 16, 0, 16, 3, 1, 0x22, 0, 2, 0x11, 0, 3, 0x11, 0]),
    ...seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]),
    1, 2, 3, 4, 0xff, 0, 5, 6,
    0xff, 0xd9,
  ]);
}

/** A PNG with the given chunks (a type and its data bytes), IEND unless end is false. */
function pngOf(chunks, { end = true, w = 16, h = 16 } = {}) {
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  const chunk = (type, data) => parts.push(Buffer.from(be32(data.length)), Buffer.from(type, 'latin1'), Buffer.from(data), Buffer.alloc(4));
  chunk('IHDR', [...be32(w), ...be32(h), 8, 2, 0, 0, 0]);
  for (const [t, d] of chunks) chunk(t, d);
  if (end) chunk('IEND', []);
  return new Uint8Array(Buffer.concat(parts));
}

const box = (type, ...payload) => { const p = payload.flat(); return [...be32(8 + p.length), ...enc(type), ...p]; };
const full = (type, v, ...payload) => box(type, [v, 0, 0, 0], ...payload);

/** A small HEIC: an hvc1 image item and an Exif item, both in mdat. */
function heicOf() {
  const exif = [...be32(0), ...EXIF_TIFF];
  const image = new Array(32).fill(0x5a);
  const build = (mdat) => full('meta', 0,
    full('hdlr', 0, be32(0), enc('pict'), be32(0), be32(0), be32(0), [0]),
    full('pitm', 0, be16(1)),
    full('iinf', 0, be16(3),
      full('infe', 2, be16(1), be16(0), enc('hvc1'), [0]),
      full('infe', 2, be16(2), be16(0), enc('Exif'), [0]),
      full('infe', 2, be16(3), be16(0), enc('mime'), [0], enc('application/rdf+xml'), [0])),
    full('iloc', 0, [0x44, 0], be16(3),
      be16(1), be16(0), be16(1), be32(mdat + 8), be32(image.length),
      be16(2), be16(0), be16(1), be32(mdat + 8 + image.length), be32(exif.length),
      be16(3), be16(0), be16(1), be32(mdat + 8 + image.length + exif.length), be32(XMP_TEXT.length)),
    box('iprp', box('ipco', full('ispe', 0, be32(64), be32(48)), full('irot', 0, [1])), full('ipma', 0, be32(1), be16(1), [2], [0x81, 0x82])));
  const ftyp = box('ftyp', enc('heic'), be32(0), enc('mif1'), enc('heic'));
  const meta = build(ftyp.length + build(0).length);
  return Uint8Array.from([...ftyp, ...meta, ...box('mdat', image, exif, enc(XMP_TEXT))]);
}

function webpOf() {
  const chunk = (t, d) => [...enc(t), ...le32(d.length), ...d, ...(d.length & 1 ? [0] : [])];
  const body = [...enc('WEBP'), ...chunk('VP8X', [0x0c, 0, 0, 0, 15, 0, 0, 15, 0, 0]), ...chunk('VP8 ', new Array(20).fill(0)),
    ...chunk('EXIF', EXIF_TIFF), ...chunk('XMP ', enc(XMP_TEXT)), ...chunk('C2PA', enc('c2pa claim_generator\x65Hello'))];
  return Uint8Array.from([...enc('RIFF'), ...le32(body.length), ...body]);
}

function gifOf() {
  const xmp = [0x21, 0xff, 11, ...enc('XMP DataXMP'), ...enc(XMP_TEXT), 1, ...Array.from({ length: 256 }, (_, i) => 255 - i), 0];
  return Uint8Array.from([...enc('GIF89a'), ...le16(4), ...le16(4), 0x80, 0, 0, 0, 0, 0, 255, 255, 255, ...xmp,
    0x2c, 0, 0, 0, 0, 4, 0, 4, 0, 0, 2, 2, 0x44, 0x01, 0, 0x3b]);
}

/** Processor time of this process, ms: a pause or another program doesn't count. */
const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

/** Read a file the way the page does; check time, shown text and Object.prototype. */
async function check(bytes, label, limit = 1000) {
  const t = cpu();
  let info;
  try {
    info = await readFileInfo(bytes);
    const rows = fileRows(info, { w: 16, h: 16 });
    const items = fileFindings(info, { w: 16, h: 16 });
    for (const [, v] of rows) {
      assert.equal(typeof v, 'string', `${label}: row value`);
      assert.ok([...v].length <= ROW_MAX, `${label}: row of ${v.length}`);
      assert.ok(!CONTROL.test(v), `${label}: control character in a row`);
      assert.ok(!/\bNaN\b|\bInfinity\b/.test(v), `${label}: ${v}`);
    }
    for (const k of ['width', 'height', 'bytes']) assert.ok(info[k] == null || Number.isFinite(info[k]), `${label}: ${k} ${info[k]}`);
    for (const x of items) assert.ok(!CONTROL.test(x.text) && !/\bNaN\b|\bInfinity\b/.test(x.text), `${label}: finding ${x.text}`);
    for (const x of info.text) assert.ok(typeof x.value !== 'string' || !CONTROL.test(x.value), `${label}: control character in text`);
  } catch (e) {
    assert.fail(`${label}: threw ${e && e.stack}`);
  }
  const d = cpu() - t;
  assert.ok(d < limit, `${label}: took ${Math.round(d)} ms`);
  assert.equal(({}).polluted, undefined, `${label}: Object.prototype changed`);
  return info;
}

/** A fixed-seed generator (mulberry32), so failures repeat. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('the hostile-test files are read whole when undamaged', async () => {
  const j = await check(jpeg(), 'jpeg');
  assert.equal(j.truncated, false);
  assert.equal(j.exif.make, 'Canon');
  assert.equal(j.exif.dateTimeOriginal, '2024:06:05 09:39:00');
  assert.equal(j.exif.userComment, 'hello world');
  assert.equal(j.exif.thumb.width, 8);
  assert.equal(j.xmp.creatorTool, 'GIMP 2.10');
  assert.equal(j.c2pa.generator, 'Midjourney');
  const h = await check(heicOf(), 'heic');
  assert.equal(h.width, 64);
  assert.equal(h.exif.make, 'Canon');
  assert.equal(h.xmp.creatorTool, 'GIMP 2.10');
  const w = await check(webpOf(), 'webp');
  assert.equal(w.exif.model, 'Canon EOS R5');
  const g = await check(gifOf(), 'gif');
  assert.equal(g.xmp.creatorTool, 'GIMP 2.10');
  const t = await check(Uint8Array.from(EXIF_TIFF), 'tiff');
  assert.equal(t.exif.software, 'Adobe Photoshop 25.0');
});

test('IFD loops end: an IFD pointing at itself or back at an earlier one', async () => {
  const ifd0 = [[0x010f, 2, str('Canon')], [0x8769, 4, { ifd: 1 }]];
  const cases = {
    'next is itself': tiffLE([ifd0, [[0x9003, 2, str('2024:06:05 09:39:00')]]], [0]),
    'EXIF IFD is IFD0': tiffLE([[[0x010f, 2, str('Canon')], [0x8769, 4, { ifd: 0 }]]], [0]),
    'EXIF IFD points back': tiffLE([ifd0, [[0x8769, 4, { ifd: 0 }]]], [1, 0]),
    'chain of two': tiffLE([ifd0, [[0x0100, 4, le32(8)], [0x0101, 4, le32(8)]]], [1, 0]),
    'SubIFDs at IFD0 a million times': tiffLE([[[0x0100, 4, le32(8)], [0x0101, 4, le32(8)], [0x014a, 4, le32(8), 1_000_000]]], [0]),
  };
  for (const [name, t] of Object.entries(cases)) {
    await check(Uint8Array.from(t), `TIFF ${name}`);
    await check(jpeg(t), `JPEG ${name}`);
  }
  // A SubIFDs list of many offsets, all to IFD0.
  const many = tiffLE([[[0x0100, 4, le32(8)], [0x0101, 4, le32(8)], [0x014a, 4, new Array(4000).fill(0).flatMap(() => le32(8))]]], [0]);
  await check(Uint8Array.from(many), 'SubIFDs list to IFD0');
});

test('huge declared counts and lengths are refused, not allocated', async () => {
  const base = tiffLE([[[0x010f, 2, str('Canon')], [0x0110, 2, str('EOS')]]]);
  const patch = (bytes, at, vals) => { const b = bytes.slice(); vals.forEach((v, i) => { b[at + i] = v; }); return b; };
  const cases = {
    'IFD of 65535 entries': patch(base, 8, le16(0xffff)),
    'string of 4 billion chars': patch(base, 10 + 4, le32(0xffffffff)),
    'string of 2 GB at offset 8': patch(patch(base, 10 + 4, le32(0x80000000)), 10 + 8, le32(8)),
    'value offset past the end': patch(base, 10 + 8, le32(0xfffffff0)),
    'type 0 and huge count': patch(patch(base, 10 + 2, le16(0)), 10 + 4, le32(0xffffffff)),
    'IFD0 offset past the end': patch(base, 4, le32(0xfffffff0)),
    'IFD0 offset at the last byte': patch(base, 4, le32(base.length - 1)),
  };
  // A BigTIFF whose IFD claims 2^40 entries.
  const big = [...enc('II'), ...le16(43), ...le16(8), ...le16(0), ...le32(16), ...le32(0), 0, 0, 0, 0, 0, 1, 0, 0, ...new Array(40).fill(0)];
  cases['BigTIFF IFD of 2^40 entries'] = big;
  for (const [name, t] of Object.entries(cases)) {
    await check(Uint8Array.from(t), `TIFF ${name}`);
    await check(jpeg(t), `JPEG ${name}`);
  }
  // A JPEG segment longer than the file, and one of length 0 or 1.
  await check(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, ...enc('Exif\0\0'), 0xff, 0xd9]), 'segment past the end');
  for (const n of [0, 1]) await check(Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, n, 0xff, 0xe1, 0, n, 0xff, 0xd9]), `segment length ${n}`);
  // PNG and WebP chunks whose lengths are near 2^32 (they must not wrap).
  await check(pngOf([['tEXt', []]]).map((b, i, a) => (i >= 33 && i < 37 ? 0xff : b)), 'PNG chunk of 4 GB');
  const w = webpOf();
  w.set(le32(0xfffffff8), 16);
  await check(w, 'WebP chunk of 4 GB');
  // HEIF: a box of 2^64 bytes, a box of size 0 inside meta, an iloc of 2^32 items.
  const ftyp = box('ftyp', enc('heic'), be32(0), enc('mif1'));
  await check(Uint8Array.from([...ftyp, ...be32(1), ...enc('meta'), 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0]), 'HEIF box of 2^64 bytes');
  await check(Uint8Array.from([...ftyp, ...full('meta', 0, full('iloc', 2, [0x44, 0], be32(0xffffffff), be32(1), be16(0), be16(0xffff)), be32(0), enc('iinf'))]), 'HEIF iloc of 2^32 items');
  await check(Uint8Array.from([...ftyp, ...full('meta', 0, box('iprp', full('ipma', 0, be32(0xffffffff), be16(1), [255])))]), 'HEIF ipma of 2^32 entries');
});

test('deep nesting and many boxes stay bounded', async () => {
  const ftyp = box('ftyp', enc('heic'), be32(0), enc('mif1'));
  let inner = full('hdlr', 0, be32(0), enc('pict'));
  for (let i = 0; i < 1000; i++) inner = box(i % 2 ? 'iprp' : 'ipco', inner);
  await check(Uint8Array.from([...ftyp, ...full('meta', 0, inner)]), 'HEIF nested 1000 deep');
  const many = [];
  for (let i = 0; i < 60_000; i++) many.push(0, 0, 0, 8, ...enc('free'));
  await check(Uint8Array.from([...ftyp, ...many]), 'HEIF of 60000 boxes');
  // JUMBF boxes nested inside one another in APP11.
  let j = enc('c2pa');
  for (let i = 0; i < 400; i++) j = box('jumb', box('jumd', enc('c2pa')), j);
  await check(jpeg(EXIF_TIFF, seg(0xeb, [...enc('JP'), 0, 0, ...j.slice(0, 60_000)])), 'nested JUMBF');
  // GIF: thousands of extension blocks, each with empty sub-blocks.
  const ext = [];
  for (let i = 0; i < 50_000; i++) ext.push(0x21, 0xfe, 0);
  await check(Uint8Array.from([...enc('GIF89a'), 4, 0, 4, 0, 0, 0, 0, ...ext, 0x3b]), 'GIF of 50000 extensions');
});

test('many text chunks or comments read fast and stay few', async () => {
  // The broken zTXt case is the slowest; under a niced full run it nears a
  // second, so it gets two. A quadratic slip would still take far longer.
  const z = await check(pngOf(Array.from({ length: 20_000 }, () => ['zTXt', Buffer.from('k\0\0xx')])), '20000 broken zTXt chunks', 2000);
  assert.equal(z.text.length, 0);
  const t = await check(pngOf(Array.from({ length: 50_000 }, (_, i) => ['tEXt', Buffer.from(`k${i}\0midjourney`)])), '50000 tEXt chunks');
  // The File section compares every text line with every generator: both must stay few.
  assert.ok(t.text.length <= 1000 && t.generators.length <= 1000, `${t.text.length} texts, ${t.generators.length} generators`);
  const com = [];
  for (let i = 0; i < 100_000; i++) com.push(0xff, 0xfe, 0, 3, 0x41);
  const c = await check(Uint8Array.from([0xff, 0xd8, ...com, 0xff, 0xd9]), '100000 comments');
  assert.ok(c.text.length <= 1000, `${c.text.length} texts`);
  const app = [];
  for (let i = 0; i < 200_000; i++) app.push(0xff, 0xe5, 0, 2);
  await check(Uint8Array.from([0xff, 0xd8, ...app, 0xff, 0xd9]), '200000 empty segments');
});

test('a PNG without IEND claiming a huge picture is not inflated in full', async () => {
  const bomb = deflateSync(Buffer.alloc(128 * 1024 * 1024));
  const info = await check(pngOf([['IDAT', bomb]], { end: false, w: 100_000, h: 100_000 }), 'IDAT bomb');
  assert.equal(info.truncated, true);
});

test('__proto__ and other Object keys from the file pollute nothing', async () => {
  const keys = ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__'];
  const chunks = keys.map((k) => ['tEXt', Buffer.from(`${k}\0{"polluted": 1}`)]);
  chunks.push(['iTXt', Buffer.from('__proto__\0\0\0\0\0x')]);
  const info = await check(pngOf(chunks), 'PNG keys');
  assert.deepEqual(info.generators, [], 'a key naming an Object property is not a generator key');
  assert.equal(info.text.length, keys.length + 1);
  for (const x of info.text) assert.equal(typeof x.value, 'string');
  const xmp = '<x:xmpmeta><rdf:RDF><rdf:Description __proto__="x" constructor="y"><__proto__><polluted>1</polluted></__proto__><xmp:CreatorTool>__proto__</xmp:CreatorTool></rdf:Description></rdf:RDF></x:xmpmeta>';
  const x = parseXmp(xmp);
  assert.equal(x.creatorTool, '__proto__');
  assert.equal(Object.getPrototypeOf(x), Object.prototype);
  assert.equal(({}).polluted, undefined);
});

test('binary junk and control characters in text fields do not reach the page', async () => {
  const junk = Array.from({ length: 300 }, (_, i) => (i * 37) & 255).filter((b) => b);
  const longText = enc(`Nikon ${'\u0007\u001b[31m‮'.repeat(20)}${'x'.repeat(100_000)}`);
  const t = tiffLE([
    [[0x010f, 2, [...longText, 0]], [0x0110, 2, [...junk, 0]], [0x0131, 7, junk], [0x010e, 2, [...junk, 0]], [0x8769, 4, { ifd: 1 }]],
    [[0x9003, 2, [...junk, 0]], [0x9286, 7, [...enc('UNICODE\0'), ...junk]]],
  ]);
  const info = await check(jpeg(t, seg(0xfe, [...junk, 0x1b, 0x9b, 0x07])), 'junk text');
  for (const x of info.text) assert.ok(x.value.length <= 200_000);
});

test('a JPEG with EXIF cut at every byte reads without throwing', async () => {
  const file = jpeg();
  for (let i = 0; i <= file.length; i++) await check(file.subarray(0, i), `JPEG cut at ${i}`);
  const tiff = Uint8Array.from(EXIF_TIFF);
  for (let i = 0; i <= tiff.length; i++) await check(tiff.subarray(0, i), `TIFF cut at ${i}`);
});

test('other formats cut at every byte read without throwing', async () => {
  const files = {
    png: pngOf([['tEXt', Buffer.from('Comment\0hi')], ['zTXt', Buffer.concat([Buffer.from('k\0\0'), deflateSync(Buffer.from('parameters'))])], ['eXIf', Buffer.from(EXIF_TIFF)], ['IDAT', deflateSync(Buffer.alloc(16 * 49))]]),
    webp: webpOf(), heic: heicOf(), gif: gifOf(),
  };
  for (const [name, f] of Object.entries(files)) for (let i = 0; i <= f.length; i++) await check(f.subarray(0, i), `${name} cut at ${i}`);
});

test('random byte flips (fixed seed) never throw or hang', async () => {
  const next = rng(0x5eed);
  const files = { jpeg: jpeg(), tiff: Uint8Array.from(EXIF_TIFF), png: pngOf([['tEXt', Buffer.from('Software\0GIMP')], ['eXIf', Buffer.from(EXIF_TIFF)]]), webp: webpOf(), heic: heicOf(), gif: gifOf() };
  const runs = { jpeg: 300, tiff: 150, png: 60, webp: 60, heic: 100, gif: 60 };
  for (const [name, f] of Object.entries(files)) {
    for (let r = 0; r < runs[name]; r++) {
      const b = f.slice();
      const flips = 1 + Math.floor(next() * 8);
      for (let k = 0; k < flips; k++) {
        const at = Math.floor(next() * b.length);
        // Mostly extreme values: they make lengths, counts and offsets huge or zero.
        const pick = next();
        b[at] = pick < 0.3 ? 0xff : pick < 0.5 ? 0 : Math.floor(next() * 256);
      }
      await check(b, `${name} flip run ${r}`);
    }
  }
});

// ---------- hand-built broken segments, one per kind of damage ----------
// Each byte array is written out by hand, so a failure names one structure.
// The parser must return what it could read: no throw, no hang, no huge buffer.

/** Run a synchronous parser function; fail on a throw or on a slow return. */
function quick(f, label, limit = 250) {
  const t = cpu();
  let r;
  try { r = f(); } catch (e) { assert.fail(`${label}: threw ${e && e.stack}`); }
  const d = cpu() - t;
  assert.ok(d < limit, `${label}: took ${Math.round(d)} ms`);
  return r;
}

const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
const XAP = 'http://ns.adobe.com/xap/1.0/\0';
const jpegOf = (...segs) => Uint8Array.from([...SOI, ...segs.flat(), ...EOI]);
/** An APP1 with a raw two-byte length, whatever the body really is. */
const rawSeg = (m, len, body = []) => [0xff, m, ...be16(len), ...body];

test('zero-length, empty and cut APP1 segments', async () => {
  const cases = {
    'APP1 length 2 (empty body)': jpegOf(rawSeg(0xe1, 2)),
    'APP1 length 0': jpegOf(rawSeg(0xe1, 0)),
    'APP1 length 1': jpegOf(rawSeg(0xe1, 1)),
    'APP1 "Exif\\0\\0" and nothing else': jpegOf(seg(0xe1, enc('Exif\0\0'))),
    'APP1 "Exif" cut inside the header': jpegOf(seg(0xe1, enc('Exi'))),
    'APP1 "Exif\\0\\0" then a TIFF header only': jpegOf(seg(0xe1, [...enc('Exif\0\0'), ...enc('II'), ...le16(42)])),
    'APP1 XMP namespace without a packet': jpegOf(seg(0xe1, enc(XAP))),
    'APP1 extended XMP namespace only': jpegOf(seg(0xe1, enc(XMP_EXT_NS))),
    'APP1 length past the end of the file': Uint8Array.from([...SOI, ...rawSeg(0xe1, 0xffff, enc('Exif\0\0II*\0'))]),
    'APP1 length one past the end': Uint8Array.from([...SOI, ...rawSeg(0xe1, 9, enc('Exif\0\0'))]),
    'SOI only': Uint8Array.from(SOI),
    'SOI and a lone FF': Uint8Array.from([...SOI, 0xff]),
    'SOI and FF E1': Uint8Array.from([...SOI, 0xff, 0xe1]),
    'SOI and FF E1 00': Uint8Array.from([...SOI, 0xff, 0xe1, 0]),
    'thousands of FF fill bytes': Uint8Array.from([...SOI, ...new Array(100_000).fill(0xff)]),
  };
  for (const [name, b] of Object.entries(cases)) {
    const info = await check(b, name);
    assert.equal(info.format, 'jpeg', name);
    quick(() => parseJpeg(b), `parseJpeg ${name}`);
  }
  // A good EXIF block after an empty APP1 is still read.
  const info = await check(jpegOf(rawSeg(0xe1, 2), seg(0xe1, [...enc('Exif\0\0'), ...EXIF_TIFF])), 'empty APP1 then EXIF');
  assert.equal(info.exif?.make, 'Canon');
});

test('IFD offsets that loop, point past the end or into the header', async () => {
  // IFD0 at 8 with one entry, then IFD-pointer tags aimed at each target.
  const ifdAt = (tag, target, next = 0) => [...enc('II'), ...le16(42), ...le32(8), ...le16(2),
    ...le16(0x010f), ...le16(2), ...le32(4), ...enc('Sny\0'),
    ...le16(tag), ...le16(4), ...le32(1), ...le32(target),
    ...le32(next)];
  const targets = { itself: 8, 'the header': 0, 'byte 1': 1, 'the last byte': 37, 'one past the end': 38, 'far past': 0xfffffff0, 'max': 0xffffffff };
  for (const tag of [0x8769, 0x8825, 0xa005]) {
    for (const [what, off] of Object.entries(targets)) {
      const t = Uint8Array.from(ifdAt(tag, off, off));
      const label = `tag ${tag.toString(16)} and next IFD at ${what}`;
      const ex = quick(() => parseExif(t), `parseExif ${label}`);
      assert.equal(ex?.make, 'Sny', label);
      await check(jpeg(Array.from(t)), `JPEG ${label}`);
    }
  }
  // EXIF -> GPS -> EXIF and IFD1 -> IFD0: a ring of pointers through every IFD kind.
  const ring = tiffLE([
    [[0x010f, 2, str('Ring')], [0x8769, 4, { ifd: 1 }], [0x8825, 4, { ifd: 2 }]],
    [[0x8825, 4, { ifd: 2 }], [0x8769, 4, { ifd: 0 }]],
    [[0x0000, 1, [2, 2, 0, 0]], [0x8769, 4, { ifd: 1 }]],
  ], [1, 2, 0]);
  const r = quick(() => parseExif(Uint8Array.from(ring)), 'parseExif ring');
  assert.equal(r.make, 'Ring');
  await check(jpeg(ring), 'JPEG ring');
  // A chain of 5000 IFDs, each pointing at the next.
  const chain = tiffLE(Array.from({ length: 5000 }, () => [[0x0100, 3, le16(1)]]), Array.from({ length: 5000 }, (_, k) => (k + 1) % 5000));
  quick(() => parseExif(Uint8Array.from(chain)), 'parseExif chain of 5000');
  await check(Uint8Array.from(chain), 'TIFF chain of 5000');
});

test('huge component counts on every type are capped', async () => {
  for (const type of [0, 1, 2, 3, 4, 5, 7, 9, 10, 12, 13, 16, 17, 18, 99, 0xffff]) {
    for (const count of [0, 0x10000, 999_999, 1_000_001, 0x7fffffff, 0xffffffff]) {
      // Value offset 8 (IFD0 itself): small offsets with big counts run past the end.
      const t = Uint8Array.from([...enc('II'), ...le16(42), ...le32(8), ...le16(2),
        ...le16(0x010f), ...le16(2), ...le32(4), ...enc('Sny\0'),
        ...le16(0x0110), ...le16(type), ...le32(count), ...le32(8),
        ...le32(0), ...new Array(64).fill(0x41)]);
      const label = `type ${type} count ${count}`;
      const ex = quick(() => parseExif(t), `parseExif ${label}`);
      assert.equal(ex.make, 'Sny', label);
      assert.ok(ex.model == null || ex.model.length <= t.length, `${label}: model of ${ex.model?.length}`);
    }
  }
  // A big but in-file string: read, not refused, and no longer than the file.
  const long = tiffLE([[[0x010f, 2, [...new Array(60_000).fill(0x41), 0]]]]);
  const ex = quick(() => parseExif(Uint8Array.from(long)), 'parseExif 60 KB string');
  assert.ok(ex.make.length <= 60_000);
});

test('malformed XMP packets', async () => {
  const packets = {
    empty: '',
    'only the xpacket start': '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    unterminated: '<x:xmpmeta><rdf:RDF><rdf:Description xmp:CreatorTool="GIM',
    'unterminated element': '<x:xmpmeta><xmp:CreatorTool>GIMP',
    'close tags only': '</rdf:li></xmpMM:History></rdf:Description>'.repeat(5000),
    'attribute without quotes': '<x:xmpmeta xmp:CreatorTool=GIMP xmp:CreateDate=>',
    'nested 20000 deep': `${'<rdf:Description>'.repeat(20_000)}${'</rdf:Description>'.repeat(20_000)}`,
    'NULs and control bytes': `<x:xmpmeta xmp:CreatorTool="\0\u0001\u001b[2J\0">`,
    'lone surrogates': '<x:xmpmeta xmp:CreatorTool="𐏿\uDC00x"/>',
    'entity storm': `<x:xmpmeta xmp:CreatorTool="${'&amp;'.repeat(50_000)}"/>`,
    'bad entities': '<x:xmpmeta xmp:CreatorTool="&#xFFFFFFFF;&#99999999;&#;&#x;&bogus;"/>',
    'HasExtendedXMP with no GUID': '<x:xmpmeta xmpNote:HasExtendedXMP=""/>',
  };
  for (const [name, xml] of Object.entries(packets)) {
    quick(() => parseXmp(xml), `parseXmp ${name}`);
    await check(jpegOf(seg(0xe1, enc(XAP + xml).slice(0, 65_000))), `JPEG XMP ${name}`);
  }
  // Invalid UTF-8 and random binary as the packet's bytes.
  const junk = Array.from({ length: 4000 }, (_, i) => (i * 131 + 7) & 255);
  await check(jpegOf(seg(0xe1, [...enc(XAP), 0xc3, 0x28, 0xe2, 0x82, 0xf0, 0x9f, 0x92, ...junk])), 'JPEG XMP binary junk');
  // A packet split over many APP1 segments that together pass the limit.
  const head = seg(0xe1, enc(`${XAP}<x:xmpmeta xmp:CreatorTool="GIMP"/>`));
  const part = seg(0xe1, enc(XAP + '<xmp:CreatorTool>'.repeat(3800)));
  const parts = [head, ...Array.from({ length: 12 }, () => part)];
  const info = await check(jpegOf(...parts), 'XMP over 12 segments');
  assert.equal(info.xmp?.creatorTool, 'GIMP', 'the start is still read');
});

test('extended XMP chunks with lying lengths and offsets', async () => {
  const GUID = 'ABCDEF0123456789ABCDEF0123456789';
  const main = seg(0xe1, enc(`${XAP}<x:xmpmeta xmpNote:HasExtendedXMP="${GUID}"/>`));
  const ext = (full, offset, data) => seg(0xe1, [...enc(XMP_EXT_NS), ...enc(GUID), ...be32(full), ...be32(offset), ...data]);
  const body = enc('<x:xmpmeta xmp:CreatorTool="Ext"/>');
  const cases = {
    'full 4 GB, one small chunk': [ext(0xffffffff, 0, body)],
    'full 0': [ext(0, 0, body)],
    'offset past full': [ext(10, 0xfffffff0, body)],
    'offset 4 GB - 1': [ext(0xffffffff, 0xffffffff, body)],
    'chunk header cut (no offset)': [seg(0xe1, [...enc(XMP_EXT_NS), ...enc(GUID), 0, 0])],
    'GUID not hex': [seg(0xe1, [...enc(XMP_EXT_NS), ...enc('Z'.repeat(32)), ...be32(4), ...be32(0), 1, 2, 3, 4])],
    'full 8 MB from 2000 tiny chunks': Array.from({ length: 2000 }, (_, k) => ext(8 * 1024 * 1024, k * 4, [0x41, 0x41, 0x41, 0x41])),
    'same offset 2000 times': Array.from({ length: 2000 }, () => ext(1000, 0, body)),
  };
  for (const [name, chunks] of Object.entries(cases)) {
    const info = await check(jpegOf(main, ...chunks), `extended XMP ${name}`);
    assert.notEqual(info.xmpExtended?.status, 'ok', name);
  }
  // The joiner on its own: a 4 GB claim allocates nothing.
  const j = quick(() => joinXmpExtension([{ guid: GUID, full: 0xffffffff, offset: 0, data: new Uint8Array(16) }], GUID), 'joinXmpExtension 4 GB');
  assert.equal(j.text, null);
  assert.equal(j.status, 'missing');
});

test('JUMBF boxes with length 0, 1, or longer than the file', async () => {
  // APP11 payload: 'JP', En, Z, then LBox, TBox ('jumb'), and maybe XLBox.
  const app11 = (en, z, lbox, rest = [], xl = null) => seg(0xeb, [...enc('JP'), ...be16(en), ...be32(z), ...be32(lbox), ...enc('jumb'), ...(xl || []), ...rest]);
  const desc = [...be32(17), ...enc('jumd'), ...enc('c2pa'), 0, 0, 0, 0, 0];
  const cases = {
    'LBox 0 (to the end)': [app11(1, 1, 0, desc)],
    'LBox 1 and no XLBox': [app11(1, 1, 1)],
    'LBox 1 and XLBox 2^64-1': [app11(1, 1, 1, desc, new Array(8).fill(0xff))],
    'LBox 4 GB': [app11(1, 1, 0xffffffff, desc)],
    'LBox 7 (shorter than its header)': [app11(1, 1, 7, desc)],
    'segment of 7 bytes': [seg(0xeb, enc('JP\0\x01\0\0\0'))],
    'segment of just JP': [seg(0xeb, enc('JP'))],
    'continuations shorter than their header': [app11(1, 1, 64, desc), seg(0xeb, [...enc('JP'), 0, 1, 0, 0, 0, 2, 0, 0])],
    'continuation with XLBox and nothing after': [app11(1, 1, 1, desc, be32(0).concat(be32(64))), app11(1, 2, 1, [], new Array(8).fill(0xff))],
    '3000 instances': Array.from({ length: 3000 }, (_, k) => app11(k, 1, 0xffffffff, [0x63, 0x32])),
    'same Z 3000 times': Array.from({ length: 3000 }, () => app11(1, 7, 0, desc)),
    'Z 4 GB - 1 and Z 0': [app11(1, 0xffffffff, 0, desc), app11(1, 0, 0, desc)],
  };
  for (const [name, segs] of Object.entries(cases)) {
    const b = jpegOf(...segs);
    await check(b, `JUMBF ${name}`);
    const pj = quick(() => parseJpeg(b), `parseJpeg JUMBF ${name}`);
    const joined = quick(() => joinJumbf(pj.jumbf), `joinJumbf ${name}`);
    assert.ok(joined.length <= b.length, `${name}: joined ${joined.length} of a ${b.length}-byte file`);
  }
  // The same boxes in PNG caBX, WebP C2PA and HEIF uuid carriers.
  const lying = [...be32(0xffffffff), ...enc('jumb'), ...desc];
  await check(pngOf([['caBX', lying], ['caBX', [...be32(0), ...enc('jumb')]], ['caBX', []]]), 'PNG caBX lying lengths');
  const ftyp = box('ftyp', enc('heic'), be32(0), enc('mif1'));
  const uuid = [...be32(8 + 16 + lying.length), ...enc('uuid'), ...Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex'), ...lying];
  await check(Uint8Array.from([...ftyp, ...uuid]), 'HEIF uuid lying JUMBF');
  await check(Uint8Array.from([...ftyp, ...be32(0), ...enc('uuid'), ...Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex')]), 'HEIF uuid of size 0');
});

test('seeded mutations of a small JPEG (300 at most, a few seconds at most)', async () => {
  const CAP_MS = 4000;
  const RUNS = 300;
  const next = rng(0xc0ffee);
  const base = jpeg();
  const int = (n) => Math.floor(next() * n);
  const EXTREMES = [[0, 0, 0, 0], [0xff, 0xff, 0xff, 0xff], [0, 0, 0, 8], [8, 0, 0, 0], [0x7f, 0xff, 0xff, 0xff], [0, 0, 0, 1], [0, 2, 0, 0]];
  const mutate = (src) => {
    let b = Array.from(src);
    const kind = int(6);
    if (kind === 0) {
      // Flip a few bytes, mostly to 0x00 or 0xFF.
      for (let k = 1 + int(6); k > 0; k--) b[int(b.length)] = next() < 0.6 ? (next() < 0.5 ? 0 : 0xff) : int(256);
    } else if (kind === 1) {
      // Overwrite 4 bytes with an extreme length, count or offset (either byte order).
      const v = EXTREMES[int(EXTREMES.length)];
      const at = int(b.length - 4);
      (next() < 0.5 ? v : [...v].reverse()).forEach((x, i) => { b[at + i] = x; });
    } else if (kind === 2) {
      b = b.slice(0, int(b.length)); // cut off
    } else if (kind === 3) {
      // Repeat a slice in place (duplicated segments, IFDs, boxes).
      const a = int(b.length);
      const n = 1 + int(64);
      b.splice(a, 0, ...b.slice(a, a + n));
    } else if (kind === 4) {
      // Delete a slice: every later offset now points somewhere else.
      b.splice(int(b.length), 1 + int(32));
    } else {
      // Set a segment length (the two bytes after an FF xx marker) to 0, 1, 2 or 0xFFFF.
      const marks = [];
      for (let i = 2; i + 3 < b.length; i++) if (b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] !== 0xff && b[i + 1] !== 0xd8 && b[i + 1] !== 0xd9) marks.push(i);
      if (marks.length) {
        const at = marks[int(marks.length)];
        const len = [0, 1, 2, 0xffff, 3][int(5)];
        b[at + 2] = len >> 8;
        b[at + 3] = len & 255;
      }
    }
    return Uint8Array.from(b);
  };
  const start = cpu();
  let done = 0;
  for (let r = 0; r < RUNS; r++) {
    if (cpu() - start > CAP_MS) break;
    const b = mutate(next() < 0.3 ? mutate(base) : base);
    await check(b, `mutation ${r}`, 500);
    quick(() => parseJpeg(b), `parseJpeg mutation ${r}`);
    done++;
  }
  const d = cpu() - start;
  assert.equal(done, RUNS, `only ${done} of ${RUNS} mutations ran in ${Math.round(d)} ms`);
});

// ---------- signed values, odd rationals, sizes and thumbnails out of range ----------
// Every row must read as a number a person can use: no NaN, no Infinity, no
// negative read as about 4 billion. Each case gets 2 s at most.

const rows = (info) => fileRows(info, { w: 16, h: 16 });
const rat = (n, d) => [...le32(n), ...le32(d)];

test('SLONG and SRATIONAL read signed; a negative EXIF size gives no size row', { timeout: 2000 }, async () => {
  const cases = {
    SLONG: [[0xa002, 9, le32(-5 >>> 0), 1], [0xa003, 9, le32(-7 >>> 0), 1]],
    SRATIONAL: [[0xa002, 10, rat(-10 >>> 0, 1), 1], [0xa003, 10, rat(10, -1 >>> 0), 1]],
  };
  for (const [name, list] of Object.entries(cases)) {
    const info = await check(jpeg(tiffLE([[[0x010f, 2, str('Canon')], [0x8769, 4, { ifd: 1 }]], list])), name);
    assert.equal(info.exif.pixelX, null, name);
    assert.equal(info.exif.pixelY, null, name);
    assert.ok(!rows(info).some(([k]) => k === 'EXIF size'), `${name}: no EXIF size row`);
  }
  // A positive SLONG is still a size.
  const ok = await check(jpeg(tiffLE([[[0x8769, 4, { ifd: 1 }]], [[0xa002, 9, le32(4000), 1], [0xa003, 9, le32(3000), 1]]])), 'SLONG 4000');
  assert.deepEqual([ok.exif.pixelX, ok.exif.pixelY], [4000, 3000]);
});

test('a TIFF size of 2^63 (LONG8), 0/0 or 1/3 is not taken as the picture size', { timeout: 2000 }, async () => {
  const le64 = (hi, lo) => [...le32(lo), ...le32(hi)];
  const big = Uint8Array.from([...enc('II'), ...le16(43), ...le16(8), ...le16(0), ...le64(0, 16), ...le64(0, 2),
    ...le16(256), ...le16(16), ...le64(0, 1), ...le64(0x80000000, 0),
    ...le16(257), ...le16(16), ...le64(0, 1), ...le64(0xffffffff, 0xfffffff0), ...le64(0, 0)]);
  const b = await check(big, 'BigTIFF LONG8 size');
  assert.equal(b.width, 0);
  assert.equal(b.height, 0);
  for (const [w, h] of [[rat(0, 0), rat(1, 0)], [rat(1, 3), rat(7, 2)]]) {
    const t = await check(Uint8Array.from(tiffLE([[[256, 5, w, 1], [257, 5, h, 1]]])), 'RATIONAL size');
    assert.ok(Number.isSafeInteger(t.width) && Number.isSafeInteger(t.height), `${t.width} × ${t.height}`);
  }
});

test('GPS rationals of 0/0, x/0 and 2^32-1 give "present", never NaN', { timeout: 2000 }, async () => {
  const gps = (dms, alt) => tiffLE([[[0x8825, 4, { ifd: 1 }]],
    [[1, 2, str('N')], [2, 5, dms, 3], [3, 2, str('E')], [4, 5, dms, 3], [5, 1, [0, 0, 0, 0], 1], [6, 5, alt, 1]]]);
  const cases = {
    '0/0': gps([...rat(0, 0), ...rat(0, 0), ...rat(0, 0)], rat(0, 0)),
    'x/0': gps([...rat(5, 0), ...rat(1, 0), ...rat(1, 1)], rat(7, 0)),
    'huge': gps([...rat(0xffffffff, 1), ...rat(1, 0xffffffff), ...rat(1, 1)], rat(0xffffffff, 1)),
  };
  for (const [name, t] of Object.entries(cases)) {
    const info = await check(jpeg(t), `GPS ${name}`);
    assert.deepEqual(rows(info).find(([k]) => k === 'GPS'), ['GPS', 'present'], name);
  }
  // A good position with an altitude of 5/2 still reads.
  const ok = await check(jpeg(gps([...rat(52, 1), ...rat(30, 1), ...rat(0, 1)], rat(5, 2))), 'GPS good');
  assert.equal(rows(ok).find(([k]) => k === 'GPS')[1], '52.5000° N, 52.5000° E · 3 m');
});

test('thumbnails pointing past the end, wrapping or at the header are not read', { timeout: 2000 }, async () => {
  const thumbAt = (off, len) => tiffLE([[[0x010f, 2, str('Canon')]], [[0x0201, 4, le32(off)], [0x0202, 4, le32(len)]]], [1]);
  for (const [off, len] of [[0xfffffff0, 32], [0xffffffff, 2], [8, 0xffffffff], [0, 40], [8, 0]]) {
    const info = await check(jpeg(thumbAt(off, len)), `thumb ${off} + ${len}`);
    assert.equal(info.exif.thumb, null, `thumb ${off} + ${len}`);
    assert.ok(!rows(info).some(([k]) => k === 'Thumbnail'));
  }
});

test('ISO-BMFF boxes of size 0, 1 (with a tiny or huge 64-bit size) and 4', { timeout: 2000 }, async () => {
  const ftyp = box('ftyp', enc('heic'), be32(0), enc('mif1'));
  const cases = {
    'meta of size 0': [...ftyp, ...be32(0), ...enc('meta'), 0, 0, 0, 0, ...box('hdlr', be32(0), enc('pict'))],
    'size 1, 64-bit size 0': [...ftyp, ...be32(1), ...enc('meta'), ...be32(0), ...be32(0)],
    'size 1, 64-bit size 9': [...ftyp, ...be32(1), ...enc('meta'), ...be32(0), ...be32(9), 0, 0, 0, 0],
    'size 1, 64-bit size 2^63': [...ftyp, ...be32(1), ...enc('meta'), ...be32(0x80000000), ...be32(0), 0, 0, 0, 0],
    'size 4': [...ftyp, ...be32(4), ...enc('meta'), 0, 0, 0, 0],
    'ftyp of size 0': [...be32(0), ...enc('ftyp'), ...enc('heic'), 0, 0, 0, 0, ...enc('mif1')],
    'ftyp of 4 GB': [...be32(0xffffffff), ...enc('ftyp'), ...enc('avif'), 0, 0, 0, 0, ...enc('mif1')],
    'ispe of 4 billion': [...ftyp, ...full('meta', 0, full('pitm', 0, be16(1)),
      box('iprp', box('ipco', full('ispe', 0, be32(0xffffffff), be32(0xffffffff))), full('ipma', 0, be32(1), be16(1), [1], [0x81])))],
  };
  for (const [name, b] of Object.entries(cases)) {
    const info = await check(Uint8Array.from(b), `BMFF ${name}`);
    assert.ok(Number.isFinite(info.width) && Number.isFinite(info.height), name);
  }
});

test('XMP character references to control and direction characters are cleaned', { timeout: 2000 }, async () => {
  for (const v of ['&#27;[31mGIMP', '&#8238;GIMP&#8236;', '&#0;&#0;', '&#55296;x', '&#65279;&#8203;', '&#1114112;&#4294967296;w']) {
    const xml = `<x:xmpmeta><rdf:RDF><rdf:Description xmp:CreatorTool="${v}"/></rdf:RDF></x:xmpmeta>`;
    const info = await check(jpegOf(seg(0xe1, enc(XAP + xml))), `XMP ${v}`);
    const c = info.xmp.creatorTool;
    assert.ok(c == null || !CONTROL.test(c), `${v}: ${JSON.stringify(c)}`);
  }
});

test('5000 extended XMP parts and a 4 GB claim stay bounded', { timeout: 2000 }, async () => {
  const GUID = 'ABCDEF0123456789ABCDEF0123456789';
  const main = seg(0xe1, enc(`${XAP}<x:xmpmeta xmpNote:HasExtendedXMP="${GUID}"/>`));
  const ext = (full, offset, data) => seg(0xe1, [...enc(XMP_EXT_NS), ...enc(GUID), ...be32(full), ...be32(offset), ...data]);
  const many = await check(jpegOf(main, ...Array.from({ length: 5000 }, (_, k) => ext(20_000, k * 4, [0x41, 0x41, 0x41, 0x41]))), '5000 parts');
  assert.ok(many.xmpExtended.chunks <= 1024, `${many.xmpExtended.chunks} chunks kept`);
  const claim = await check(jpegOf(main, ...Array.from({ length: 3 }, (_, k) => ext(0xffffffff, k * 60_000, new Array(60_000).fill(0x41)))), '4 GB claim');
  assert.equal(claim.xmpExtended.status, 'missing');
});
