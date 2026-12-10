// Hostile files: readFileInfo runs on the main thread, so a crafted file must
// not freeze the tab (quadratic regexes) or fill memory (decompression bombs).
// Inputs are small; each case was slow or huge before and is fast now.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, parseXmp, generatorIn, fileFindings, inflate, XMP_LIMIT, GEN_SCAN } from '../src/metadata.js';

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
  assert.ok(t < 1000, `took ${t} ms`);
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
