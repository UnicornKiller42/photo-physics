// File check on the files people really open: rotated phone photos, photos
// turned upright by software, files whose metadata this tool does not read,
// PNGs from converters, and captions that happen to contain a product name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFileInfo, fileFindings, fileRows, compareThumb, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

// ---------- building files ----------

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];

/**
 * A little-endian TIFF block (as iPhones write it) with IFD0 and an EXIF IFD.
 * Entries are [tag, type, value]: type 2 takes a string, 3 and 4 a number.
 */
function tiffLE(ifd0, exif = []) {
  const all0 = [...ifd0, [0x8769, 4, null]].sort((a, b) => a[0] - b[0]);
  const size = (n) => 2 + n * 12 + 4;
  const exifAt = 8 + size(all0.length);
  let heap = exifAt + size(exif.length);
  const buf = new Uint8Array(heap + 1024);
  const dv = new DataView(buf.buffer);
  buf.set(enc('II'));
  dv.setUint16(2, 42, true);
  dv.setUint32(4, 8, true);
  const write = (at, list) => {
    dv.setUint16(at, list.length, true);
    list.forEach(([tag, type, v], i) => {
      const e = at + 2 + i * 12;
      dv.setUint16(e, tag, true);
      dv.setUint16(e + 2, type, true);
      if (type === 2) {
        const b = enc(`${v}\0`);
        dv.setUint32(e + 4, b.length, true);
        if (b.length <= 4) buf.set(b, e + 8);
        else { dv.setUint32(e + 8, heap, true); buf.set(b, heap); heap += b.length; }
      } else if (type === 3) {
        dv.setUint32(e + 4, 1, true);
        dv.setUint16(e + 8, v, true);
      } else {
        dv.setUint32(e + 4, 1, true);
        dv.setUint32(e + 8, v === null ? exifAt : v, true);
      }
    });
    dv.setUint32(at + 2 + list.length * 12, 0, true);
  };
  write(8, all0);
  write(exifAt, exif);
  return [...buf.subarray(0, heap)];
}

function dqt(q) {
  const zz = (t) => ZIGZAG.map((n) => t[n]);
  return seg(0xdb, [0x00, ...zz(ijgTable(IJG_LUMA, q)), 0x01, ...zz(ijgTable(IJG_CHROMA, q))]);
}
const sof = (w, h) => seg(0xc0, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const sos = () => seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);

/** A JPEG skeleton with an EXIF segment built from a TIFF block. */
function jpegWithExif(tiffBytes, w, h) {
  return Uint8Array.from([0xff, 0xd8, ...seg(0xe1, [...enc('Exif\0\0'), ...tiffBytes]), ...dqt(90), ...sof(w, h), ...sos(), 0, 0, 0xff, 0xd9]);
}

function crc32(bytes) {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const body = [...enc(type), ...data];
  return [...be32(data.length), ...body, ...be32(crc32(body))];
}
function png(chunks) {
  const ihdr = chunk('IHDR', [...be32(4), ...be32(4), 8, 2, 0, 0, 0]);
  const idat = chunk('IDAT', [...deflateSync(Buffer.alloc(4 * 13))]);
  return Uint8Array.from([0x89, ...enc('PNG\r\n\x1a\n'), ...ihdr, ...chunks.flat(), ...idat, ...chunk('IEND', [])]);
}

const keyed = (items) => items.map((x) => ({ ...x, key: fileKey(x.text) }));

// ---------- EXIF without camera fields ----------

test('EXIF with only an orientation and a size is not called "no EXIF"', async () => {
  // What many apps and converters leave behind: the camera fields are gone,
  // the orientation and the pixel size stay.
  const info = await readFileInfo(jpegWithExif(tiffLE([[0x0112, 3, 6]], [[0xa002, 4, 1600], [0xa003, 4, 1200]]), 1600, 1200));
  assert.equal(info.exif.orientation, 6);
  const items = fileFindings(info, { w: 1200, h: 1600 });
  const note = items.find((x) => /no camera metadata/.test(x.text));
  assert.ok(note, 'still the missing-metadata note');
  assert.doesNotMatch(note.text, /no EXIF/, 'the file has an EXIF block; the rows show its orientation');
  assert.ok(fileRows(info, { w: 1200, h: 1600 }).some(([k]) => k === 'Orientation'));
});

// ---------- EXIF size against the image ----------

test('a rotated, resized phone photo quotes the EXIF size as the EXIF gives it', async () => {
  // iPhone: stored 4032 × 3024 with Orientation 6, shown 3024 × 4032; then
  // resized to 1512 × 2016 by a platform.
  const info = await readFileInfo(jpegWithExif(tiffLE([[0x010f, 2, 'Apple'], [0x0110, 2, 'iPhone 14'], [0x0112, 3, 6]], [[0xa002, 4, 4032], [0xa003, 4, 3024]]), 2016, 1512));
  const ctx = { w: 1512, h: 2016 };
  const row = fileRows(info, ctx).find(([k]) => k === 'EXIF size');
  assert.equal(row[1], '4032 × 3024');
  const note = fileFindings(info, ctx).find((x) => /EXIF says/.test(x.text));
  assert.ok(note);
  assert.match(note.text, /EXIF says 4032 × 3024 pixels/, 'the same numbers as the EXIF size row');
  assert.match(note.text, /same shape, so it was probably resized/);
});

test('EXIF size written upright under Orientation 6 and then resized is a resize, not a crop', async () => {
  // Some phones store PixelX/PixelY in display order even with Orientation 6.
  const info = await readFileInfo(jpegWithExif(tiffLE([[0x010f, 2, 'samsung'], [0x0112, 3, 6]], [[0xa002, 4, 3024], [0xa003, 4, 4032]]), 4032, 3024));
  const note = fileFindings(info, { w: 1512, h: 2016 }).find((x) => /EXIF says/.test(x.text));
  assert.ok(note);
  assert.match(note.text, /EXIF says 3024 × 4032 pixels; the image is 1512 × 2016, the same shape, so it was probably resized/);
});

test('a photo turned upright by software is not called cropped', async () => {
  // The pixels were turned and Orientation reset to 1, but the EXIF size was
  // left as the camera wrote it: 4032 × 3024 against a 3024 × 4032 image.
  const info = await readFileInfo(jpegWithExif(tiffLE([[0x010f, 2, 'Apple'], [0x0112, 3, 1]], [[0xa002, 4, 4032], [0xa003, 4, 3024]]), 3024, 4032));
  const exact = fileFindings(info, { w: 3024, h: 4032 }).find((x) => /EXIF says/.test(x.text));
  assert.ok(exact);
  assert.doesNotMatch(exact.text, /cropped/);
  assert.match(exact.text, /turned on its side/);
  assert.equal(fileKey(exact.text), 'resized');
  // Turned and made smaller.
  const smaller = fileFindings(info, { w: 1512, h: 2016 }).find((x) => /EXIF says/.test(x.text));
  assert.doesNotMatch(smaller.text, /cropped/);
  assert.match(smaller.text, /turned on its side and resized/);
  // A real crop still says so.
  const crop = fileFindings(info, { w: 3024, h: 3024 }).find((x) => /EXIF says/.test(x.text));
  assert.match(crop.text, /cropped/);
});

// ---------- thumbnail turned on its side ----------

function noise(w, h, seed) {
  const g = new Float32Array(w * h);
  let s = seed;
  for (let i = 0; i < g.length; i++) { s = (s * 1103515245 + 12345) >>> 0; g[i] = 40 + (s >>> 24) / 2; }
  return { gray: g, w, h };
}

test('a thumbnail that is the image turned on its side is routine, not a lead', () => {
  // Software turned the pixels upright and reset Orientation, but kept the
  // camera's landscape thumbnail.
  const tc = compareThumb(noise(64, 48, 1), noise(48, 64, 2));
  assert.equal(tc.differs, 'aspect');
  const items = fileFindings({ format: 'jpeg', exif: { make: 'Apple' }, text: [], generators: [], editors: [] }, { w: 48, h: 64, thumb: tc });
  assert.ok(!items.some((x) => x.status === 'lead'), items.map((x) => x.text).join('\n'));
  const note = items.find((x) => /thumbnail/.test(x.text));
  assert.ok(note);
  assert.match(note.text, /turned on its side/);
  assert.notEqual(plainCard('file', keyed(items)).summary, "The built-in preview doesn't match the photo.");
  // A thumbnail of another shape that is not a turn stays a lead.
  const other = compareThumb(noise(64, 48, 1), noise(60, 40, 2));
  const lead = fileFindings({ format: 'jpeg', exif: { make: 'Apple' }, text: [], generators: [], editors: [] }, { w: 60, h: 40, thumb: other });
  assert.ok(lead.some((x) => x.status === 'lead' && /different shape/.test(x.text)));
});

// ---------- formats whose metadata is not read ----------

test('a TIFF file is read, and a BigTIFF one too', async () => {
  // A classic TIFF is read now (see metadata-tiff-gif.test.js): an empty IFD0
  // gives the plain note, with the format named.
  const tif = Uint8Array.from([...enc('II*\0'), 8, 0, 0, 0, ...new Array(64).fill(0)]);
  const info = await readFileInfo(tif);
  assert.equal(info.format, 'tiff');
  assert.equal(info.truncated, false);
  assert.ok(fileFindings(info).some((x) => /^File: TIFF with no camera metadata/.test(x.text)));
  // BigTIFF is read the same way: an empty IFD0 gives the plain note.
  const big = await readFileInfo(Uint8Array.from([...enc('II+\0'), 8, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0, ...new Array(64).fill(0)]));
  assert.equal(big.format, 'tiff');
  assert.equal(big.big, true);
  const items = fileFindings(big, { w: 4032, h: 3024 });
  assert.ok(items.some((x) => /^File: BigTIFF with no camera metadata/.test(x.text)), items.map((x) => x.text).join('\n'));
  assert.ok(!items.some((x) => /not read/.test(x.text)));
  // A GIF holds no camera data at all: the plain note stays, without
  // suggesting that anything was stripped.
  const gif = await readFileInfo(Uint8Array.from(enc('GIF89a\x01\0\x01\0\0\0\0;')));
  const note = fileFindings(gif).find((x) => /no camera metadata/.test(x.text));
  assert.ok(note);
  assert.doesNotMatch(note.text, /strip/);
});

// ---------- PNG eXIf written with the JPEG header ----------

test('a PNG eXIf chunk that starts with "Exif\\0\\0" is still read', async () => {
  // Some converters copy the JPEG APP1 payload, header and all.
  const block = tiffLE([[0x010f, 2, 'Apple'], [0x0110, 2, 'iPhone 12']]);
  const info = await readFileInfo(png([chunk('eXIf', [...enc('Exif\0\0'), ...block])]));
  assert.ok(info.exif, 'EXIF found');
  assert.equal(info.exif.make, 'Apple');
  const plain = await readFileInfo(png([chunk('eXIf', block)]));
  assert.equal(plain.exif.make, 'Apple');
});

// ---------- captions that name a product by chance ----------

test('a caption with an everyday word that is also a generator name is not a lead', async () => {
  const caption = async (text) => fileFindings(await readFileInfo(jpegWithExif(tiffLE([[0x010e, 2, text], [0x010f, 2, 'Canon']]), 640, 480)), { w: 640, h: 480 });
  for (const text of ['Plane on the runway at dawn', 'Imagen de la playa', 'Gemini rising over the lake', 'Sora and her dog', 'Firefly in the garden', 'Lava flux near the vent']) {
    const items = await caption(text);
    assert.ok(!items.some((x) => /image generator/.test(x.text)), text);
  }
  // Unambiguous names and settings in a caption still count.
  assert.ok((await caption('Made with Midjourney v6')).some((x) => /image generator \(Midjourney\)/.test(x.text)));
  assert.ok((await caption('Adobe Firefly render')).some((x) => /image generator/.test(x.text)));
  assert.ok((await caption('FLUX.1 dev, seed 42')).some((x) => /image generator/.test(x.text)));
  // In a Software field the bare names still count: that field names tools.
  const sw = fileFindings(await readFileInfo(jpegWithExif(tiffLE([[0x0131, 2, 'Runway Gen-3']]), 640, 480)), { w: 640, h: 480 });
  assert.ok(sw.some((x) => /image generator \(Runway\)/.test(x.text)));
});

test('a news caption that names an AI company or product is not a lead', async () => {
  const caps = ['OpenAI CEO Sam Altman speaks at a tech conference. (AP Photo)', 'A student uses ChatGPT on a laptop', 'Midjourney founder David Holz', 'OpenAI model shown on stage', 'Stability AI model release', 'Black Forest Labs model launch', 'ChatGPT version 5 announced', 'Gemini 3 launch event', 'Midjourney office in San Francisco', 'Adobe Firefly team at MAX 2026'];
  const exif = async (text) => fileFindings(await readFileInfo(jpegWithExif(tiffLE([[0x010e, 2, text], [0x010f, 2, 'Canon']]), 640, 480)), { w: 640, h: 480 });
  const com = async (text) => fileFindings(await readFileInfo(Uint8Array.from([0xff, 0xd8, ...seg(0xfe, enc(text)), ...dqt(85), ...sof(100, 100), ...sos(), 0, 0, 0xff, 0xd9])), { w: 100, h: 100 });
  for (const text of caps) {
    assert.ok(!(await exif(text)).some((x) => /image generator/.test(x.text)), `ImageDescription: ${text}`);
    assert.ok(!(await com(text)).some((x) => /image generator/.test(x.text)), `COM: ${text}`);
  }
  // A generation phrase or a settings token still makes it one.
  assert.ok((await com('Generated with ChatGPT')).some((x) => /image generator/.test(x.text)));
  for (const text of ['Generated with Midjourney v7', 'Image: DALL·E 3', 'Created using Adobe Firefly', 'Made with OpenAI', 'Stable Diffusion XL, seed 7']) {
    assert.ok((await exif(text)).some((x) => /image generator/.test(x.text)), text);
  }
  assert.ok((await com('Steps: 30, Sampler: Euler a, CFG scale: 7')).some((x) => /image generator/.test(x.text)));
});

// ---------- IPTC digital source type in XMP ----------

const xmpJpeg = (xmp) => Uint8Array.from([0xff, 0xd8, ...seg(0xe1, [...enc('http://ns.adobe.com/xap/1.0/\0'), ...Buffer.from(xmp, 'utf8')]), ...dqt(85), ...sof(100, 100), ...sos(), 0, 0, 0xff, 0xd9]);
const xmpDoc = (inner) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/">${inner}</rdf:Description></rdf:RDF></x:xmpmeta>`;
const IPTC = 'http://cv.iptc.org/newscodes/digitalsourcetype/';

test('a DigitalSourceType given as rdf:resource on a self-closing element is read', async () => {
  const info = await readFileInfo(xmpJpeg(xmpDoc(`<Iptc4xmpExt:DigitalSourceType rdf:resource="${IPTC}trainedAlgorithmicMedia"/>`)));
  assert.equal(info.xmp.digitalSourceType, `${IPTC}trainedAlgorithmicMedia`);
  assert.ok(info.generators.some((g) => g.name === 'trainedAlgorithmicMedia'));
});

test('only generated-media source types are a lead, not algorithmicallyEnhanced', async () => {
  const gen = async (v) => (await readFileInfo(xmpJpeg(xmpDoc(`<Iptc4xmpExt:DigitalSourceType>${IPTC}${v}</Iptc4xmpExt:DigitalSourceType>`)))).generators;
  for (const v of ['trainedAlgorithmicMedia', 'compositeWithTrainedAlgorithmicMedia', 'algorithmicMedia', 'compositeSynthetic']) assert.equal((await gen(v)).length, 1, v);
  for (const v of ['algorithmicallyEnhanced', 'digitalCapture', 'minorHumanEdits']) assert.equal((await gen(v)).length, 0, v);
});

// ---------- IPTC Credit Line in XMP ----------

test('Google\'s Credit "Made with Google AI" is read, shown and a generator', async () => {
  for (const x of ['<photoshop:Credit>Made with Google AI</photoshop:Credit>', '<rdf:Description photoshop:Credit="made with google ai"/>']) {
    const info = await readFileInfo(xmpJpeg(xmpDoc(x)));
    assert.match(info.xmp.credit, /^made with google ai$/i);
    assert.match(Object.fromEntries(fileRows(info)).Credit, /^made with google ai$/i);
    assert.deepEqual(info.generators.map((g) => [g.where, g.name.toLowerCase()]), [['XMP Credit', 'google ai']]);
    assert.ok(fileFindings(info).some((f) => /image generator/.test(f.text)), x);
  }
});

test('an ordinary Credit is shown but is no generator', async () => {
  for (const c of ['Reuters/Jane Doe', 'Google', 'Photo: Google AI team', 'Google AI Ultra launch, Google I/O 2026', 'New Google AI model shown on stage']) {
    const info = await readFileInfo(xmpJpeg(xmpDoc(`<photoshop:Credit>${c}</photoshop:Credit>`)));
    assert.equal(Object.fromEntries(fileRows(info)).Credit, c);
    assert.equal(info.generators.length, 0, c);
  }
});
