// Many Android phones write the plain libjpeg (IJG) tables straight from the
// camera. An untouched phone photo with its EXIF intact must not read as
// "re-saved": at most a plain note that the tables say little on their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG, ijgPhone } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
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

function jpeg({ w, h, q = 95, luma, chroma, before = [] }) {
  return [0xff, 0xd8, ...before.flat(), ...dqt(luma || ijgTable(IJG_LUMA, q), chroma || ijgTable(IJG_CHROMA, q)), ...sof(w, h), ...sos(), 0, 0, 0xff, 0xd9];
}

/** Big-endian TIFF: IFD0 (Make, Model, Software, ModifyDate), an EXIF IFD
 * (DateTimeOriginal, pixel size) and optionally IFD1 with a thumbnail. */
function tiff({ make, model, software, modify, original, px, py, thumb }) {
  const ifd0 = [];
  const exif = [];
  if (make) ifd0.push([0x010f, `${make}\0`]);
  if (model) ifd0.push([0x0110, `${model}\0`]);
  if (software) ifd0.push([0x0131, `${software}\0`]);
  if (modify) ifd0.push([0x0132, `${modify}\0`]);
  ifd0.push([0x8769, 'EXIF']);
  if (original) exif.push([0x9003, `${original}\0`]);
  if (px) exif.push([0xa002, px]);
  if (py) exif.push([0xa003, py]);

  const size = (n) => 2 + n * 12 + 4;
  const exifAt = 8 + size(ifd0.length);
  const ifd1At = thumb ? exifAt + size(exif.length) : 0;
  let heap = exifAt + size(exif.length) + (thumb ? size(2) : 0);
  const tail = [];
  const write = (entries, next) => {
    const b = [...be16(entries.length)];
    for (const [tag, v] of entries) {
      if (typeof v === 'string' && v !== 'EXIF') {
        const bytes = enc(v);
        b.push(...be16(tag), ...be16(2), ...be32(bytes.length));
        if (bytes.length <= 4) b.push(...bytes, ...new Array(4 - bytes.length).fill(0));
        else { b.push(...be32(heap)); tail.push(...bytes); heap += bytes.length; }
      } else {
        b.push(...be16(tag), ...be16(4), ...be32(1), ...be32(v === 'EXIF' ? exifAt : v));
      }
    }
    b.push(...be32(next));
    return b;
  };
  const out = [...enc('MM'), ...be16(42), ...be32(8), ...write(ifd0, ifd1At), ...write(exif, 0)];
  if (thumb) {
    const thumbAt = heap;
    out.push(...be16(2), ...be16(0x0201), ...be16(4), ...be32(1), ...be32(thumbAt), ...be16(0x0202), ...be16(4), ...be32(1), ...be32(thumb.length), ...be32(0));
  }
  out.push(...tail);
  if (thumb) out.push(...thumb);
  return out;
}

const PHONES = [
  { make: 'samsung', model: 'SM-S918B', software: 'S918BXXU3BWK5' },
  { make: 'Google', model: 'Pixel 8 Pro', software: 'HDR+ 1.0.585331745zd' },
  { make: 'Xiaomi', model: '23078PND5G', software: null },
  { make: 'OnePlus', model: 'CPH2581', software: 'MediaTek Camera Application' },
];

/** An untouched phone photo: full EXIF, IJG tables at quality 95. */
function phoneJpeg({ make, model, software, q = 95, exif = true, original = '2026:11:02 14:31:07', thumb = null }) {
  const before = exif
    ? [seg(0xe1, [...enc('Exif\0\0'), ...tiff({ make, model, software, modify: original, original, px: 4000, py: 3000, thumb })])]
    : [];
  return Uint8Array.from(jpeg({ w: 4000, h: 3000, q, before }));
}

const findings = async (bytes) => fileFindings(await readFileInfo(bytes), { w: 4000, h: 3000 });
const card = (items) => plainCard('file', items);

// ---------- what an untouched Android photo produces ----------

for (const p of PHONES) {
  test(`${p.make} ${p.model}: IJG tables at q95 with full EXIF are no lead and no re-save note`, async () => {
    const info = await readFileInfo(phoneJpeg(p));
    assert.equal(info.quality.quality, 95);
    assert.equal(info.quality.standard, true);
    const items = fileFindings(info, { w: 4000, h: 3000 });
    assert.equal(items.filter((x) => x.status === 'lead').length, 0, 'no lead');
    assert.ok(!items.some((x) => /re-saved|saved again|standard library tables/.test(x.text)), 'no re-save wording');
    assert.ok(!items.map((x) => fileKey(x.text)).includes('resaved'));
    const note = items.find((x) => /common JPEG tables \(quality 95\)/.test(x.text));
    assert.ok(note, 'a plain note about the tables');
    assert.equal(note.status, 'info');
    assert.match(note.text, /Many phones save their photos with these tables/);
    assert.match(note.text, /says little on its own/);
    const c = card(items);
    assert.equal(c.status, 'info');
    assert.equal(c.summary, 'Nothing unusual in the file. Metadata is easy to fake.');
  });
}

test('the phone note quotes nothing from the file but the quality number', async () => {
  const items = await findings(phoneJpeg({ make: 'samsung InjectedWords', model: 'SM-S918B' }));
  const note = items.find((x) => /common JPEG tables/.test(x.text));
  assert.ok(note);
  assert.ok(!/InjectedWords|samsung/.test(note.text));
});

// ---------- the lead and the note stay where they mean something ----------

test('a phone photo whose Software names an editor keeps the editor lead', async () => {
  const items = await findings(phoneJpeg({ make: 'samsung', model: 'SM-S918B', software: 'Snapseed 2.0' }));
  const lead = items.find((x) => x.status === 'lead');
  assert.ok(lead && /EXIF Software names an editor/.test(lead.text));
  assert.ok(!items.some((x) => /common JPEG tables/.test(x.text)), 'no phone note beside an editor');
  assert.equal(card(items).summary, 'The file names an editing app.');
});

test('a phone-sized JPEG with no EXIF at all still gets the missing-metadata note', async () => {
  const items = await findings(phoneJpeg({ exif: false }));
  assert.ok(items.some((x) => /no camera metadata/.test(x.text)));
  assert.ok(!items.some((x) => /common JPEG tables/.test(x.text)));
});

test('a camera maker not known for IJG tables keeps the re-save note', async () => {
  const items = await findings(phoneJpeg({ make: 'Canon', model: 'Canon EOS R5', software: 'Firmware Version 1.1.0' }));
  const note = items.find((x) => /EXIF names a camera, but the image uses standard library tables \(quality 95\)/.test(x.text));
  assert.ok(note);
  assert.equal(note.status, 'info');
  assert.equal(fileKey(note.text), 'resaved');
});

test('a bare phone Make with no model or capture date is not trusted as intact EXIF', async () => {
  const items = await findings(phoneJpeg({ make: 'Google', model: null, software: null, original: null }));
  assert.ok(items.some((x) => /EXIF names a camera, but the image uses standard library tables/.test(x.text)));
  assert.ok(!items.some((x) => /common JPEG tables/.test(x.text)));
});

test('a phone photo whose thumbnail has custom tables keeps the thumbnail re-save note', async () => {
  const thumb = jpeg({ w: 160, h: 120, luma: IJG_LUMA.map((v) => Math.max(1, Math.round(v * 0.21))), chroma: IJG_CHROMA.map((v) => Math.max(1, Math.round(v * 0.23))) });
  const items = await findings(phoneJpeg({ make: 'samsung', model: 'SM-S918B', thumb }));
  assert.ok(items.some((x) => /EXIF thumbnail has different, non-standard tables/.test(x.text)));
  assert.ok(!items.some((x) => /common JPEG tables/.test(x.text)));
});

test('custom tables on a phone photo get no table note at all', async () => {
  const luma = IJG_LUMA.map((v) => Math.max(1, Math.round(v * 0.13)));
  const chroma = IJG_CHROMA.map((v) => Math.max(1, Math.round(v * 0.11)));
  const exif = tiff({ make: 'samsung', model: 'SM-S918B', original: '2026:11:02 14:31:07', px: 4000, py: 3000 });
  const bytes = Uint8Array.from(jpeg({ w: 4000, h: 3000, luma, chroma, before: [seg(0xe1, [...enc('Exif\0\0'), ...exif])] }));
  const items = await findings(bytes);
  assert.ok(!items.some((x) => /tables/.test(x.text)));
});

test('ijgPhone matches on the first word of Make, any case, and needs model or date', () => {
  assert.equal(ijgPhone({ make: 'samsung', model: 'SM-G991B' }), true);
  assert.equal(ijgPhone({ make: 'SAMSUNG', dateTimeOriginal: '2026:01:01 00:00:00' }), true);
  assert.equal(ijgPhone({ make: ' Google ', model: 'Pixel 7' }), true);
  assert.equal(ijgPhone({ make: 'HMD Global', model: 'Nokia G21' }), true);
  assert.equal(ijgPhone({ make: 'samsung' }), false);
  assert.equal(ijgPhone({ make: 'Canon', model: 'Canon EOS R5' }), false);
  assert.equal(ijgPhone({ make: 'Googleplex', model: 'x' }), false);
  assert.equal(ijgPhone({ make: 42, model: 'x' }), false);
  assert.equal(ijgPhone(null), false);
});

// LG's phones write Make "LG Electronics" (the Nexus models "LGE"), so the
// first word is "LG": a G4 photo read as a camera's re-saved by software.
test('ijgPhone counts LG phones that write Make "LG Electronics"', () => {
  assert.equal(ijgPhone({ make: 'LG Electronics', model: 'LG-H815' }), true);
  assert.equal(ijgPhone({ make: 'LGE', model: 'Nexus 5' }), true);
  assert.equal(ijgPhone({ make: 'LGX', model: 'x' }), false);
});
