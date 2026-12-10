// PNG and WebP containers: where their metadata can sit besides the usual
// chunk, and how a cut-off file is told apart. Files are built in code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, fileFindings, fileRows, parseExif } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const utf = (s) => [...Buffer.from(s, 'utf8')];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

function png(chunks) {
  const out = [Buffer.from([0x89, ...enc('PNG\r\n\x1a\n')])];
  const chunk = (type, data) => out.push(Buffer.from([...be32(data.length), ...enc(type)]), Buffer.from(data), Buffer.alloc(4));
  chunk('IHDR', [...be32(64), ...be32(48), 8, 2, 0, 0, 0]);
  for (const [t, d] of chunks) chunk(t, d);
  chunk('IEND', []);
  return new Uint8Array(Buffer.concat(out));
}

function webp(chunks) {
  const body = [...enc('WEBP')];
  for (const [type, data] of chunks) {
    body.push(...enc(type), data.length & 255, (data.length >> 8) & 255, (data.length >> 16) & 255, data.length >>> 24, ...data);
    if (data.length & 1) body.push(0);
  }
  const n = body.length;
  return Uint8Array.from([...enc('RIFF'), n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24, ...body]);
}

/** A minimal TIFF: Make, Model, Software and an EXIF IFD with
 * DateTimeOriginal, little- or big-endian; the EXIF pointer of the given type. */
function tiff({ le = false, ptrType = 4 } = {}) {
  const w16 = (n) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
  const w32 = (n) => (le ? be32(n).reverse() : be32(n));
  const strs = ['Apple\0', 'iPhone 15 Pro\0', '17.1\0', '2024:06:05 09:39:00\0'];
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + 4 * 12 + 4;
  let heap = exifAt + 2 + 12 + 4;
  const at = strs.map((s) => { const a = heap; heap += s.length; return a; });
  const ent = (tag, type, count, v) => [...w16(tag), ...w16(type), ...w32(count), ...w32(v)];
  return [
    ...enc(le ? 'II' : 'MM'), ...w16(42), ...w32(ifd0At),
    ...w16(4),
    ...ent(0x010f, 2, strs[0].length, at[0]),
    ...ent(0x0110, 2, strs[1].length, at[1]),
    ...ent(0x0131, 2, strs[2].length, at[2]),
    ...ent(0x8769, ptrType, 1, exifAt),
    ...w32(0),
    ...w16(1), ...ent(0x9003, 2, strs[3].length, at[3]), ...w32(0),
    ...strs.flatMap(enc),
  ];
}

const XMP = (extra = '') => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description xmp:CreatorTool="Adobe Photoshop 25.0 (Macintosh)">${extra}
<xmpMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:softwareAgent="Adobe Photoshop 25.0 (Macintosh)"/></rdf:Seq></xmpMM:History>
</rdf:Description></rdf:RDF></x:xmpmeta>`;

test('PNG eXIf is read in either byte order, with or without the Exif header', async () => {
  for (const le of [false, true]) {
    for (const head of [[], enc('Exif\0\0')]) {
      const info = await readFileInfo(png([['eXIf', [...head, ...tiff({ le })]]]));
      assert.equal(info.exif.make, 'Apple');
      assert.equal(info.exif.model, 'iPhone 15 Pro');
      assert.equal(info.exif.dateTimeOriginal, '2024:06:05 09:39:00');
    }
  }
});

test('an EXIF IFD pointer of type IFD (13) is followed like a LONG', () => {
  for (const le of [false, true]) {
    const ex = parseExif(Uint8Array.from(tiff({ le, ptrType: 13 })));
    assert.equal(ex.dateTimeOriginal, '2024:06:05 09:39:00');
  }
});

test('XMP in a PNG tEXt or zTXt chunk is read as XMP, not as a text chunk', async () => {
  const xml = utf(XMP());
  for (const chunk of [['tEXt', [...enc('XML:com.adobe.xmp\0'), ...xml]], ['zTXt', [...enc('XML:com.adobe.xmp\0'), 0, ...deflateSync(Buffer.from(xml))]]]) {
    const info = await readFileInfo(png([chunk]));
    assert.equal(info.xmp?.creatorTool, 'Adobe Photoshop 25.0 (Macintosh)', chunk[0]);
    assert.equal(info.xmp.history.length, 1);
    assert.deepEqual(info.text, [], 'not listed as a text chunk');
    assert.ok(info.editors.some((e) => e.where === 'XMP CreatorTool'));
  }
});

test('XMP in a tEXt chunk is decoded as UTF-8', async () => {
  const xml = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmp:CreatorTool="Pixelmator Pro – 3.5"/></rdf:RDF></x:xmpmeta>`;
  const info = await readFileInfo(png([['tEXt', [...enc('XML:com.adobe.xmp\0'), ...utf(xml)]]]));
  assert.equal(info.xmp.creatorTool, 'Pixelmator Pro – 3.5');
});

test('a large PNG iTXt XMP packet is read as far as a JPEG one', async () => {
  // Photoshop lists every placed file under DocumentAncestors, before the history.
  const ancestors = `<photoshop:DocumentAncestors><rdf:Bag>${'<rdf:li>xmp.did:0123456789abcdef0123456789abcdef</rdf:li>\n'.repeat(5000)}</rdf:Bag></photoshop:DocumentAncestors>`;
  const xml = utf(XMP(ancestors));
  assert.ok(xml.length > 250_000 && xml.length < 500_000);
  for (const compressed of [0, 1]) {
    const body = compressed ? deflateSync(Buffer.from(xml)) : Buffer.from(xml);
    const info = await readFileInfo(png([['iTXt', Buffer.concat([Buffer.from([...enc('XML:com.adobe.xmp\0'), compressed, 0, 0, 0]), body])]]));
    assert.equal(info.xmp.documentAncestors, 5000);
    assert.equal(info.xmp.history.length, 1, `compressed ${compressed}`);
  }
});

/** ImageMagick's hex "Raw profile" text: newline, name, length, hex lines. */
function rawProfile(name, bytes) {
  const hex = Buffer.from(bytes).toString('hex').replace(/(.{72})/g, '$1\n');
  return `\n${name}\n${String(bytes.length).padStart(8)}\n${hex}\n`;
}

test('ImageMagick raw EXIF and XMP profiles in zTXt are read', async () => {
  const exifText = rawProfile('exif', [...enc('Exif\0\0'), ...tiff({ le: true })]);
  const xmpText = rawProfile('xmp', utf(XMP()));
  const info = await readFileInfo(png([
    ['zTXt', [...enc('Raw profile type exif\0'), 0, ...deflateSync(Buffer.from(exifText, 'latin1'))]],
    ['tEXt', [...enc('Raw profile type xmp\0'), ...enc(xmpText)]],
  ]));
  assert.equal(info.exif?.make, 'Apple');
  assert.equal(info.exif.dateTimeOriginal, '2024:06:05 09:39:00');
  assert.equal(info.xmp?.creatorTool, 'Adobe Photoshop 25.0 (Macintosh)');
  assert.deepEqual(info.text, [], 'hex dumps are not listed as text');
  // APP1 (EXIF as written in JPEG) is the same block.
  const app1 = await readFileInfo(png([['tEXt', [...enc('Raw profile type APP1\0'), ...enc(rawProfile('APP1', [...enc('Exif\0\0'), ...tiff()]))]]]));
  assert.equal(app1.exif?.model, 'iPhone 15 Pro');
});

test('a damaged raw profile is skipped quietly', async () => {
  for (const t of ['\nexif\n  99999\nzz', '', '\nexif\n', `\nexif\n 4\n${'4'.repeat(9)}`]) {
    const info = await readFileInfo(png([['tEXt', [...enc('Raw profile type exif\0'), ...enc(t)]]]));
    assert.equal(info.exif, null, JSON.stringify(t));
  }
});

// ---------- WebP ----------

const vp8l = (w, h) => {
  const b = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return [0x2f, b & 255, (b >> 8) & 255, (b >> 16) & 255, (b >>> 24) & 255, ...new Array(40).fill(7)];
};
const vp8x = (w, h, flags = 0x08) => [flags, 0, 0, 0, (w - 1) & 255, ((w - 1) >> 8) & 255, 0, (h - 1) & 255, ((h - 1) >> 8) & 255, 0];

test('WebP EXIF (either byte order) and XMP chunks are read', async () => {
  for (const le of [false, true]) {
    const info = await readFileInfo(webp([['VP8X', vp8x(64, 48, 0x0c)], ['VP8L', vp8l(64, 48)], ['EXIF', tiff({ le })], ['XMP ', utf(XMP())]]));
    assert.equal(info.width, 64);
    assert.equal(info.height, 48);
    assert.equal(info.exif.make, 'Apple');
    assert.equal(info.xmp.creatorTool, 'Adobe Photoshop 25.0 (Macintosh)');
    assert.ok(!info.truncated);
  }
});

test('a WebP cut off inside its image is flagged; one cut off after it is not', async () => {
  const whole = webp([['VP8X', vp8x(64, 48)], ['VP8L', vp8l(64, 48)], ['EXIF', tiff()]]);
  assert.ok(!(await readFileInfo(whole)).truncated);
  // Cut inside the VP8L chunk.
  const cut = await readFileInfo(whole.slice(0, 12 + 18 + 8 + 20));
  assert.equal(cut.truncated, true);
  assert.match(fileRows(cut)[0][1], /cut off/);
  assert.ok(fileFindings(cut).some((x) => /WebP file ends early/.test(x.text)));
  // A simple WebP with only its image chunk, cut short.
  const simple = webp([['VP8L', vp8l(64, 48)]]);
  assert.ok(!(await readFileInfo(simple)).truncated);
  assert.equal((await readFileInfo(simple.slice(0, simple.length - 10))).truncated, true);
  // Alpha arrived, its colour chunk did not.
  const alpha = webp([['VP8X', vp8x(64, 48, 0x10)], ['ALPH', [0, 1, 2, 3]], ['VP8L', vp8l(64, 48)]]);
  assert.equal((await readFileInfo(alpha.slice(0, 12 + 18 + 12))).truncated, true);
  // Cut inside the EXIF chunk after a complete image: the picture is whole.
  assert.ok(!(await readFileInfo(whole.slice(0, whole.length - 5))).truncated);
});

// ---------- hostile chunks ----------

test('hostile PNG and WebP chunk sizes end the walk without throwing', async () => {
  const head = [0x89, ...enc('PNG\r\n\x1a\n')];
  for (const len of [0xffffffff, 0x7fffffff, 13]) {
    const info = await readFileInfo(Uint8Array.from([...head, ...be32(len), ...enc('tEXt'), ...enc('a\0b')]));
    assert.equal(info.truncated, true);
  }
  const w = webp([['EXIF', [1, 2, 3]]]);
  w[16] = 0xff; w[17] = 0xff; w[18] = 0xff; w[19] = 0xff; // chunk size past the end
  const info = await readFileInfo(w);
  assert.equal(info.exif, null);
  // Zero-size chunks everywhere still advance.
  const zeros = webp(Array.from({ length: 1000 }, () => ['JUNK', []]));
  assert.equal((await readFileInfo(zeros)).format, 'webp');
});
