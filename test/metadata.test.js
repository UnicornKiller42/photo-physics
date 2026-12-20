import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import {
  readFileInfo, fileFindings, fileRows, estimateQuality, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG,
  compareThumb, trimBars, generatorIn, editorIn, ROW_MAX, sniffFormat,
} from '../src/metadata.js';
import { openError, OPEN_ERRORS, fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

// ---------- building files in code ----------

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];

function dqt(luma, chroma) {
  const zz = (t) => ZIGZAG.map((n) => t[n]);
  return seg(0xdb, [0x00, ...zz(luma), 0x01, ...zz(chroma)]);
}
const sof = (w, h) => seg(0xc0, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const sos = () => seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);

/** A tiny JPEG skeleton: tables, frame header, scan header, no real image data. */
function jpegSkeleton({ w, h, q = 85, luma, chroma, before = [] }) {
  return [0xff, 0xd8, ...before.flat(), ...dqt(luma || ijgTable(IJG_LUMA, q), chroma || ijgTable(IJG_CHROMA, q)), ...sof(w, h), ...sos(), 0, 0, 0xff, 0xd9];
}

/** Big-endian TIFF with IFD0, an EXIF IFD and IFD1 pointing at a thumbnail. */
function tiff({ make, model, software, modify, original, orientation, px, py, thumb }) {
  const ifd0 = [];
  const exif = [];
  if (make) ifd0.push([0x010f, 2, `${make}\0`]);
  if (model) ifd0.push([0x0110, 2, `${model}\0`]);
  if (orientation) ifd0.push([0x0112, 3, orientation]);
  if (software) ifd0.push([0x0131, 2, `${software}\0`]);
  if (modify) ifd0.push([0x0132, 2, `${modify}\0`]);
  ifd0.push([0x8769, 4, 'EXIF']);
  if (original) exif.push([0x9003, 2, `${original}\0`]);
  if (px) exif.push([0xa002, 4, px]);
  if (py) exif.push([0xa003, 4, py]);
  ifd0.sort((a, b) => a[0] - b[0]);

  const out = [...enc('MM'), ...be16(42), ...be32(8)];
  const size = (n) => 2 + n * 12 + 4;
  let heap = 8 + size(ifd0.length) + size(exif.length) + (thumb ? size(2) : 0);
  const exifAt = 8 + size(ifd0.length);
  const ifd1At = thumb ? exifAt + size(exif.length) : 0;
  const tail = [];
  const write = (entries, next) => {
    const b = [...be16(entries.length)];
    for (const [tag, type, v] of entries) {
      b.push(...be16(tag), ...be16(type));
      if (type === 2) {
        const bytes = enc(v);
        b.push(...be32(bytes.length));
        if (bytes.length <= 4) b.push(...bytes, ...new Array(4 - bytes.length).fill(0));
        else { b.push(...be32(heap)); tail.push(...bytes); heap += bytes.length; }
      } else if (type === 3) b.push(...be32(1), ...be16(v), 0, 0);
      else b.push(...be32(1), ...be32(v === 'EXIF' ? exifAt : v));
    }
    b.push(...be32(next));
    return b;
  };
  out.push(...write(ifd0, ifd1At));
  out.push(...write(exif, 0));
  if (thumb) {
    // offset is filled in after the strings
    const t = [...be16(2), ...be16(0x0201), ...be16(4), ...be32(1), 0, 0, 0, 0, ...be16(0x0202), ...be16(4), ...be32(1), ...be32(thumb.length), ...be32(0)];
    out.push(...t);
  }
  out.push(...tail);
  if (thumb) {
    const at = out.length;
    const pos = ifd1At + 2 + 8;
    out.splice(pos, 4, ...be32(at));
    out.push(...thumb);
  }
  return out;
}

const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description xmp:CreatorTool="Adobe Photoshop 25.0 (Macintosh)" xmp:ModifyDate="2025-01-02T10:00:00">
<xmpMM:History><rdf:Seq>
<rdf:li stEvt:action="created" stEvt:softwareAgent="Adobe Photoshop 25.0 (Macintosh)" stEvt:when="2025-01-02T09:00:00"/>
<rdf:li><rdf:Description><stEvt:action>saved</stEvt:action><stEvt:softwareAgent>Adobe Photoshop 25.0 (Macintosh)</stEvt:softwareAgent></rdf:Description></rdf:li>
</rdf:Seq></xmpMM:History></rdf:Description></rdf:RDF></x:xmpmeta>`;

function jumbf(generator) {
  const g = enc(generator);
  const cbor = [...enc('claim_generator'), ...(g.length < 24 ? [0x60 + g.length] : [0x78, g.length]), ...g];
  const box = [...be32(8 + 4 + 4 + cbor.length), ...enc('jumb'), ...enc('jumd'), ...enc('c2pa'), ...cbor];
  return seg(0xeb, [...enc('JP'), 0, 1, 0, 0, 0, 1, ...box]);
}

function cameraJpeg(opts = {}) {
  const thumbBytes = jpegSkeleton({ w: 160, h: 120, luma: IJG_LUMA.map((v) => Math.max(1, Math.round(v * 0.21))), chroma: IJG_CHROMA.map((v) => Math.max(1, Math.round(v * 0.23))) });
  const exif = tiff({
    make: 'Canon', model: 'Canon EOS R3', software: opts.software ?? 'Firmware Version 1.0.0', modify: '2024:06:05 22:53:23',
    original: '2024:06:05 09:39:00', orientation: 1, px: 4000, py: 3000, thumb: thumbBytes,
  });
  const before = [seg(0xe1, [...enc('Exif\0\0'), ...exif])];
  if (opts.xmp) before.push(seg(0xe1, [...enc('http://ns.adobe.com/xap/1.0/\0'), ...[...Buffer.from(XMP, 'utf8')]]));
  if (opts.c2pa) before.push(jumbf(opts.c2pa));
  if (opts.comment) before.push(seg(0xfe, enc(opts.comment)));
  return Uint8Array.from(jpegSkeleton({ w: opts.w ?? 4000, h: opts.h ?? 3000, q: opts.q ?? 85, luma: opts.luma, chroma: opts.chroma, before }));
}

function png(chunks) {
  const out = [0x89, ...enc('PNG\r\n\x1a\n')];
  const chunk = (type, data) => out.push(...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0);
  chunk('IHDR', [...be32(512), ...be32(512), 8, 2, 0, 0, 0]);
  for (const [t, d] of chunks) chunk(t, d);
  chunk('IEND', []);
  return Uint8Array.from(out);
}

const noBad = (items) => assert.ok(items.every((x) => x.status === 'lead' || x.status === 'info'), 'only leads and notes');

// ---------- quantization ----------

test('IJG tables are recognised at every quality, and custom tables are not', () => {
  for (const q of [10, 50, 75, 85, 92, 97]) {
    const r = estimateQuality(ijgTable(IJG_LUMA, q), ijgTable(IJG_CHROMA, q));
    assert.equal(r.quality, q);
    assert.equal(r.standard, true);
  }
  const custom = ijgTable(IJG_LUMA, 90).map((v, i) => v + (i % 3 === 0 ? 1 : 0));
  const r = estimateQuality(custom, ijgTable(IJG_CHROMA, 90));
  assert.equal(r.standard, false);
  assert.ok(Math.abs(r.quality - 90) <= 2, `close to 90, got ${r.quality}`);
  // At 98+ nearly all entries are 1 or 2: the match is flagged as ambiguous.
  assert.equal(estimateQuality(new Array(64).fill(1)).ambiguous, true);
});

// ---------- JPEG metadata ----------

test('a camera JPEG built in code: EXIF, thumbnail tables, XMP and C2PA are read', async () => {
  const info = await readFileInfo(cameraJpeg({ xmp: true, c2pa: 'Adobe_Lightroom/7.0 c2pa-rs/0.32' }));
  assert.equal(info.format, 'jpeg');
  assert.equal(info.width, 4000);
  assert.equal(info.height, 3000);
  assert.equal(info.subsampling, '4:2:0');
  assert.deepEqual([info.quality.quality, info.quality.standard], [85, true]);
  assert.equal(info.exif.make, 'Canon');
  assert.equal(info.exif.model, 'Canon EOS R3');
  assert.equal(info.exif.dateTimeOriginal, '2024:06:05 09:39:00');
  assert.equal(info.exif.pixelX, 4000);
  assert.equal(info.exif.thumb.width, 160);
  assert.equal(info.exif.thumb.quality.standard, false);
  assert.equal(info.xmp.creatorTool, 'Adobe Photoshop 25.0 (Macintosh)');
  assert.equal(info.xmp.history.length, 2);
  assert.equal(info.xmp.history[1].action, 'saved');
  assert.equal(info.c2pa.label, 'c2pa');
  assert.equal(info.c2pa.generator, 'Adobe_Lightroom/7.0 c2pa-rs/0.32');

  const items = fileFindings(info, { w: 4000, h: 3000 });
  noBad(items);
  const leads = items.filter((x) => x.status === 'lead');
  assert.equal(leads.length, 1, 'one editor lead');
  assert.match(leads[0].text, /XMP CreatorTool names an editor/);
  assert.ok(items.some((x) => /content credentials \(C2PA\) present, not verified/.test(x.text)));
  assert.ok(items.some((x) => /saved again 13 hours after/.test(x.text)));
  assert.ok(items.some((x) => /standard library tables \(quality 85\)/.test(x.text)), 're-save note from the tables');
  const rows = Object.fromEntries(fileRows(info, { w: 4000, h: 3000 }));
  assert.equal(rows.Camera, 'Canon EOS R3');
  assert.equal(rows.Quality, '85, standard tables');
  assert.equal(rows.Credentials, 'C2PA, not verified');
});

test('a Software field naming an editor is a lead; camera firmware is not', async () => {
  const ed = fileFindings(await readFileInfo(cameraJpeg({ software: 'Adobe Photoshop Lightroom Classic 12.5 (Macintosh)' })), { w: 4000, h: 3000 });
  assert.ok(ed.some((x) => x.status === 'lead' && /EXIF Software names an editor/.test(x.text)));
  const fw = fileFindings(await readFileInfo(cameraJpeg()), { w: 4000, h: 3000 });
  assert.equal(fw.filter((x) => x.status === 'lead').length, 0);
});

test('EXIF size that differs from the image is noted, with the shape change', async () => {
  const items = fileFindings(await readFileInfo(cameraJpeg({ w: 3000, h: 3000 })), { w: 3000, h: 3000 });
  assert.ok(items.some((x) => x.status === 'info' && /EXIF says 4000 × 3000.*different shape/.test(x.text)));
});

test('a stripped JPEG gives a note only', async () => {
  const info = await readFileInfo(Uint8Array.from(jpegSkeleton({ w: 640, h: 480, q: 75 })));
  const items = fileFindings(info, { w: 640, h: 480 });
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'info');
  assert.match(items[0].text, /no camera metadata/);
});

test('generator text in a JPEG comment is a lead', async () => {
  const items = fileFindings(await readFileInfo(cameraJpeg({ comment: 'Made with Midjourney' })), { w: 4000, h: 3000 });
  assert.ok(items.some((x) => x.status === 'lead' && /image generator \(Midjourney\)/.test(x.text)));
});

test('damaged files do not throw', async () => {
  const good = cameraJpeg({ xmp: true });
  for (const cut of [3, 20, 60, 200, good.length - 10]) {
    const info = await readFileInfo(good.slice(0, cut));
    noBad(fileFindings(info, { w: 10, h: 10 }));
  }
  const info = await readFileInfo(Uint8Array.from([1, 2, 3, 4]));
  assert.equal(info.format, 'other');
});

test('a JPEG cut off in its image data is flagged; a complete one is not', async () => {
  const good = cameraJpeg();
  const whole = await readFileInfo(good);
  assert.equal(whole.truncated, false);
  assert.ok(!fileFindings(whole).some((x) => /ends early/.test(x.text)));
  // Drop the end marker: the scan data stops without FF D9.
  const cut = await readFileInfo(good.slice(0, good.length - 2));
  assert.equal(cut.truncated, true);
  const items = fileFindings(cut, { w: 4000, h: 3000 });
  const t = items.find((x) => /ends early/.test(x.text));
  assert.equal(t?.status, 'info');
  assert.equal(fileKey(t.text), 'truncated');
  assert.match(fileRows(cut).find(([k]) => k === 'Format')[1], /cut off/);
  assert.match(plainCard('file', items.map((x) => ({ ...x, key: fileKey(x.text) }))).summary, /cut off/);
  // Trailing bytes after the end marker (some phones append data) are fine.
  const tail = await readFileInfo(Uint8Array.from([...good, 1, 2, 3, 4]));
  assert.equal(tail.truncated, false);
});

test('an APP1 segment whose length runs past the file stops the walk without throwing', async () => {
  const good = [...cameraJpeg()];
  const at = good.findIndex((v, i) => v === 0xff && good[i + 1] === 0xe1);
  const bad = Uint8Array.from(good);
  bad[at + 2] = 0xff; bad[at + 3] = 0xf0; // 65,520 bytes, far past the end
  const info = await readFileInfo(bad);
  assert.equal(info.exif, null);
  assert.equal(info.width, 0); // the frame header after it is not reached
  assert.equal(info.truncated, false, 'the file still ends with FF D9');
  noBad(fileFindings(info, { w: 4000, h: 3000 }));
});

test('an APP1 segment that is too short does not read the thumbnail as the photo', async () => {
  const good = [...cameraJpeg()];
  const at = good.findIndex((v, i) => v === 0xff && good[i + 1] === 0xe1);
  const bad = Uint8Array.from(good);
  bad[at + 2] = 0; bad[at + 3] = 12; // the walk resumes inside the EXIF data
  const info = await readFileInfo(bad);
  assert.equal(info.exif, null);
  // The walk must not take the embedded thumbnail (160 x 120, its own
  // tables) for the photo.
  assert.notEqual(info.width, 160);
  assert.equal(info.quality, null);
  noBad(fileFindings(info, { w: 4000, h: 3000 }));
});

test('damaged length fields in DQT and SOF stay inside their segment', async () => {
  // A DQT that claims 16-bit precision but holds only 8-bit values, and a
  // SOF that claims 200 components in a 17-byte segment.
  const bad = Uint8Array.from([0xff, 0xd8, ...seg(0xdb, [0x10, ...new Array(64).fill(1)]),
    ...seg(0xc0, [8, ...be16(10), ...be16(20), 200, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), ...sos(), 0, 0xff, 0xd9]);
  const info = await readFileInfo(bad);
  assert.equal(info.tables.length, 0);
  assert.equal(info.width, 20);
  assert.equal(info.subsampling, '4:2:0');
});

test('a PNG without IEND is flagged as cut off', async () => {
  const whole = png([]);
  assert.equal((await readFileInfo(whole)).truncated, false);
  assert.equal((await readFileInfo(whole.slice(0, whole.length - 12))).truncated, true);
});

test('sniffFormat names files by their bytes, not their name', () => {
  const b = (s) => Uint8Array.from(Buffer.from(s, 'latin1'));
  const ftyp = (brands) => b(`\0\0\0\x18ftyp${brands}`);
  assert.equal(sniffFormat(new Uint8Array(0)), 'empty');
  assert.equal(sniffFormat(cameraJpeg()), 'jpeg');
  assert.equal(sniffFormat(png([])), 'png');
  assert.equal(sniffFormat(b('RIFF\0\0\0\0WEBPVP8 ')), 'webp');
  assert.equal(sniffFormat(b('GIF89a')), 'gif');
  assert.equal(sniffFormat(b('BM\0\0')), 'bmp');
  assert.equal(sniffFormat(b('II*\0')), 'tiff');
  assert.equal(sniffFormat(b('MM\0*')), 'tiff');
  assert.equal(sniffFormat(ftyp('heic\0\0\0\0mif1heic')), 'heic');
  assert.equal(sniffFormat(ftyp('mif1\0\0\0\0mif1miaf')), 'heic');
  assert.equal(sniffFormat(ftyp('avif\0\0\0\0avifmif1')), 'avif');
  assert.equal(sniffFormat(ftyp('isom\0\0\0\0isomavc1')), null, 'an MP4 is not a picture');
  assert.equal(sniffFormat(b('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>')), 'svg');
  assert.equal(sniffFormat(b('\ufeff<svg width="1"></svg>')), null, 'a BOM read as latin1 is not UTF-8');
  assert.equal(sniffFormat(Uint8Array.from([0xef, 0xbb, 0xbf, ...b('<svg width="1"></svg>')])), 'svg');
  assert.equal(sniffFormat(b('hello, this is not a picture\n')), null);
  assert.equal(sniffFormat(b('<html><body><svg></svg></body></html>')), null, 'HTML with an inline SVG');
  assert.equal(sniffFormat(b('%PDF-1.7')), null);
  // A huge ftyp size never reads the whole file.
  assert.equal(sniffFormat(Uint8Array.from([0xff, 0xff, 0xff, 0xff, ...b('ftypheic')])), 'heic');
});

test('openError says why a file did not open, in plain words', () => {
  assert.equal(openError('empty', 'a.jpg'), OPEN_ERRORS.empty);
  assert.equal(openError(null, 'notes.jpg'), OPEN_ERRORS.notImage);
  assert.equal(openError('jpeg', 'a.jpg'), OPEN_ERRORS.damaged);
  assert.equal(openError('heic', 'IMG_1.jpg'), OPEN_ERRORS.heic, 'by bytes, whatever the name');
  assert.equal(openError(null, 'IMG_1.HEIC'), OPEN_ERRORS.heic, 'by name when the bytes are unknown');
  assert.equal(openError('tiff'), OPEN_ERRORS.tiff);
  assert.equal(openError('avif'), OPEN_ERRORS.avif);
  assert.equal(openError('jpeg', 'scan.jpg', { w: 30000, h: 20000 }), OPEN_ERRORS.tooBig);
  assert.equal(openError('jpeg', 'a.jpg', { w: 0, h: 0 }), OPEN_ERRORS.damaged);
  for (const t of Object.values(OPEN_ERRORS)) assert.ok(t.length < 100 && /[.]$/.test(t), t);
});

test('GIF and SVG files are named in the File rows; an SVG is noted as a drawing', async () => {
  const gif = await readFileInfo(Uint8Array.from(Buffer.from('GIF89a\x01\0\x01\0', 'latin1')));
  assert.equal(gif.format, 'other');
  assert.match(fileRows(gif)[0][1], /^GIF/);
  const svg = await readFileInfo(Uint8Array.from(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>')));
  assert.match(fileRows(svg)[0][1], /^SVG/);
  const items = fileFindings(svg);
  assert.ok(items.some((x) => fileKey(x.text) === 'svg'));
  assert.equal(plainCard('file', items).summary, 'A drawing, not a photo.');
});

// ---------- PNG ----------

test('PNG text chunks: Stable Diffusion parameters, zTXt and iTXt are read', async () => {
  const params = 'a photo of a lighthouse\nNegative prompt: blurry\nSteps: 30, Sampler: DPM++ 2M, CFG scale: 7, Seed: 1';
  const file = png([
    ['tEXt', [...enc('parameters\0'), ...enc(params)]],
    ['zTXt', [...enc('Comment\0'), 0, ...deflateSync(Buffer.from('hello from zTXt'))]],
    ['iTXt', [...enc('Description\0'), 1, 0, 0, 0, ...deflateSync(Buffer.from('üñí text'))]],
  ]);
  const info = await readFileInfo(file);
  assert.equal(info.format, 'png');
  assert.equal(info.width, 512);
  assert.deepEqual(info.text.map((t) => t.key), ['parameters', 'Comment', 'Description']);
  assert.equal(info.text[1].value, 'hello from zTXt');
  assert.equal(info.text[2].value, 'üñí text');
  const items = fileFindings(info, { w: 512, h: 512 });
  noBad(items);
  assert.ok(items.some((x) => x.status === 'lead' && /Stable Diffusion WebUI settings/.test(x.text)));
});

test('a plain PNG gives a note only', async () => {
  const items = fileFindings(await readFileInfo(png([])), { w: 512, h: 512 });
  assert.deepEqual(items.map((x) => x.status), ['info']);
});

test('generator and editor names', () => {
  assert.equal(generatorIn('Steps: 20, Sampler: Euler a, CFG scale: 7'), 'Stable Diffusion settings');
  assert.match(generatorIn('DALL·E 3'), /DALL/);
  assert.equal(generatorIn('Canon EOS R3'), null);
  assert.equal(editorIn('GIMP 2.10.30'), 'GIMP');
});

test('newer generator names: GPT Image and Microsoft Designer credentials', () => {
  // The softwareAgent and claim generator strings in test/fixtures/c2pa.
  assert.equal(generatorIn('gpt-image'), 'gpt-image');
  assert.equal(generatorIn('gpt-image-1'), 'gpt-image');
  assert.equal(generatorIn('Image Creator from Designer'), 'Image Creator from Designer');
  assert.equal(generatorIn('Microsoft_Responsible_AI/1.0'), 'Microsoft_Responsible_AI');
  assert.equal(generatorIn('Microsoft Responsible AI Image Provenance 1.0'), 'Microsoft Responsible AI');
  // In prose a name needs a version or a generation phrase.
  assert.equal(generatorIn('made with gpt-image-1', { prose: true }), 'gpt-image');
  assert.equal(generatorIn('a GPT image prompt guide', { prose: true }), null);
  // Ordinary Microsoft and imaging software stays unnamed.
  for (const s of ['Microsoft Windows Photo Viewer 6.1', 'Microsoft Office', 'Microsoft Designer', 'ImageMagick 7.1.1', 'Image Capture']) {
    assert.equal(generatorIn(s), null, s);
  }
  assert.equal(editorIn('HDR+ 1.0.773153310zd'), null);
  assert.equal(editorIn('Ver.1.00'), null);
});

// ---------- thumbnail comparison ----------

function scene(w, h, patch = null) {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 120 + 60 * Math.sin(x / (w / 7)) * Math.cos(y / (h / 5)) + (y > h * 0.6 ? 40 : 0);
      if (patch && x >= patch.x0 * w && x < patch.x1 * w && y >= patch.y0 * h && y < patch.y1 * h) v = 30;
      g[y * w + x] = v;
    }
  }
  return { gray: g, w, h };
}

test('a matching thumbnail scores low; a local edit or a crop is a lead', () => {
  const main = scene(384, 256);
  const thumb = scene(160, 107);
  const same = compareThumb(thumb, main);
  assert.equal(same.differs, null);
  assert.ok(same.score < 0.1, `score ${same.score}`);

  const edited = compareThumb(thumb, scene(384, 256, { x0: 0.6, x1: 0.85, y0: 0.2, y1: 0.5 }));
  assert.ok(edited.differs === 'content' || edited.differs === 'local', `differs ${edited.differs}`);

  const cropped = compareThumb(thumb, scene(256, 256));
  assert.equal(cropped.differs, 'aspect');
  const items = fileFindings({ format: 'jpeg', exif: null, text: [], generators: [], editors: [], xmp: null, c2pa: null }, { w: 256, h: 256, thumb: cropped });
  assert.ok(items.some((x) => x.status === 'lead' && /different shape \(3:2\) from the image \(1:1\)/.test(x.text)));
});

test('black bars around a 3:2 picture in a 4:3 thumbnail are not a shape change', () => {
  const inner = scene(160, 107);
  const g = new Float32Array(160 * 120);
  for (let y = 0; y < 107; y++) for (let x = 0; x < 160; x++) g[(y + 6) * 160 + x] = inner.gray[y * 160 + x];
  const rect = trimBars(g, 160, 120);
  assert.deepEqual([rect.y, rect.h], [6, 107]);
  const r = compareThumb({ gray: g, w: 160, h: 120 }, scene(384, 256));
  assert.equal(r.bars, true);
  assert.equal(r.differs, null);
  // A plain sky at the top is not a bar.
  const sky = scene(160, 107);
  for (let i = 0; i < 160 * 20; i++) sky.gray[i] = 200;
  assert.equal(trimBars(sky.gray, 160, 107).h, 107);
});

// ---------- real files ----------

const ROOT = new URL('../', import.meta.url).pathname;
// Optional local photo sets, outside the repo: set PHOTO_SETS to their folder.
const HOME = process.env.PHOTO_SETS ? `${process.env.PHOTO_SETS.replace(/\/$/, '')}/` : '/nonexistent/';
const listImages = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f) || /^(ai|real)-/.test(f)).map((f) => `${dir}/${f}`) : []);

test('examples: re-encoded JPEGs with standard tables and no camera metadata', async () => {
  const files = listImages(`${ROOT}examples`);
  assert.ok(files.length >= 7);
  for (const f of files) {
    const info = await readFileInfo(readFileSync(f));
    assert.equal(info.format, 'jpeg', f);
    assert.equal(info.quality.standard, true, f);
    const items = fileFindings(info, { w: info.width, h: info.height });
    noBad(items);
    assert.equal(items.filter((x) => x.status === 'lead').length, 0, f);
    assert.ok(items.some((x) => /no camera metadata/.test(x.text)), f);
  }
});

test('photos-raw and texture-raw: editors and generators are found where present', { skip: !existsSync(`${HOME}texture-raw`) }, async () => {
  const leadsOf = async (f) => {
    const info = await readFileInfo(readFileSync(f));
    const items = fileFindings(info, { w: info.width, h: info.height });
    noBad(items);
    return items.filter((x) => x.status === 'lead').map((x) => x.text).join(' ');
  };
  for (const f of listImages(`${HOME}photos-raw`)) assert.equal(await leadsOf(f), '', f);
  const t = `${HOME}texture-raw/`;
  assert.match(await leadsOf(`${t}real-f16-a.jpg`), /names an editor.*Lightroom/);
  assert.match(await leadsOf(`${t}real-f35.jpg`), /names an editor.*Photoshop/);
  assert.match(await leadsOf(`${t}ai-flux.png`), /ComfyUI/);
  assert.match(await leadsOf(`${t}ai-lake.png`), /trainedAlgorithmicMedia/);
  assert.equal(await leadsOf(`${t}ai-midjourney.png`), '', 'stripped: nothing to find');
  const c = await readFileInfo(readFileSync(`${t}real-f16-c.jpg`));
  assert.equal(c.c2pa?.label, 'c2pa');
  assert.equal(c.exif.thumb.width, 256);
});

test('evalset2: no generator lead on any genuine photo, and never a verdict', { skip: !existsSync(`${HOME}research/evalset2/raw`) }, async () => {
  const files = listImages(`${HOME}research/evalset2/raw`);
  const tally = { ai: 0, aiGen: 0, real: 0, realGen: 0, realLead: 0 };
  for (const f of files) {
    const info = await readFileInfo(readFileSync(f));
    const items = fileFindings(info, { w: info.width, h: info.height });
    noBad(items);
    const ai = /\/ai-/.test(f);
    const gen = items.some((x) => x.status === 'lead' && /image generator/.test(x.text));
    tally[ai ? 'ai' : 'real']++;
    if (gen) tally[ai ? 'aiGen' : 'realGen']++;
    if (!ai && items.some((x) => x.status === 'lead')) tally.realLead++;
  }
  assert.equal(tally.realGen, 0, JSON.stringify(tally));
  assert.ok(tally.aiGen >= 40, JSON.stringify(tally));
});

// ---------- hostile metadata ----------

const CONTROL_OR_BIDI = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

test('control characters in EXIF strings never reach the screen, and rows stay short', async () => {
  const software = `Adobe Photoshop V2\x07\x1b[31m <img src=x onerror=alert(1)> ${'ABCDEFGHIJ'.repeat(40)}`;
  const info = await readFileInfo(cameraJpeg({ software }));
  assert.doesNotMatch(info.exif.software, CONTROL_OR_BIDI);
  assert.match(info.exif.software, /<img src=x onerror=alert\(1\)>/, 'markup stays text, to be shown as text');
  const rows = fileRows(info, { w: 4000, h: 3000 });
  for (const [, v] of rows) {
    assert.doesNotMatch(v, CONTROL_OR_BIDI);
    assert.ok([...v].length <= ROW_MAX, `row of ${v.length}`);
  }
  assert.ok(rows.find(([k]) => k === 'Software')[1].endsWith('…'));
  for (const it of fileFindings(info, { w: 4000, h: 3000 })) assert.doesNotMatch(it.text, CONTROL_OR_BIDI);
});

test('a right-to-left override in metadata cannot reverse the finding text', async () => {
  const value = 'Photoshop \u202Egpj.exe مرحبا';
  const file = png([['iTXt', [...enc('Software\0'), 0, 0, 0, 0, ...Buffer.from(value, 'utf8')]]]);
  const info = await readFileInfo(file);
  assert.equal(info.text[0].value, 'Photoshop gpj.exe مرحبا');
  const lead = fileFindings(info, { w: 512, h: 512 }).find((x) => x.status === 'lead');
  assert.ok(lead, 'the editor is still found');
  assert.ok(!lead.text.includes('\u202E'));
  // The Arabic quote is isolated, so the sentence around it keeps its order.
  assert.match(lead.text, /“\u2068Photoshop gpj\.exe مرحبا\u2069”/);
});

test('broken text chunk keys and empty values do not break the file check', async () => {
  const file = png([
    ['tEXt', [1, 2, 3, 0, ...enc('some value')]],
    ['tEXt', [...enc('Empty\0'), 7, 7]],
    ['tEXt', [...enc(`${'K'.repeat(300)}\0`), ...enc('long key')]],
  ]);
  const info = await readFileInfo(file);
  assert.deepEqual(info.text.map((t) => t.key.length <= 79), [true, true]);
  assert.equal(info.text[0].key, 'Text');
  assert.equal(info.text[0].value, 'some value');
  assert.ok(Array.isArray(fileFindings(info, { w: 512, h: 512 })));
  assert.ok(fileRows(info, { w: 512, h: 512 }).length > 0);
});
