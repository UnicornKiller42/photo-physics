// Fixes from the metadata bug hunt: unset camera clocks, EXIF 3.0 UTF-8 text,
// legacy Adobe "xap:" XMP prefixes and XML character references.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';

// ---------- building files in code ----------

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const str = (s) => [...Buffer.from(`${s}\0`, 'utf8')];

/** Big-endian TIFF: IFD0 entries [tag, type, bytes], optional EXIF IFD entries. */
function tiff(ifd0, exif = null) {
  const entries0 = [...ifd0];
  if (exif) entries0.push([0x8769, 4, null]);
  entries0.sort((a, b) => a[0] - b[0]);
  const size0 = 2 + 12 * entries0.length + 4;
  const exifAt = 8 + size0;
  let heap = exifAt + (exif ? 2 + 12 * exif.length + 4 : 0);
  const heapBytes = [];
  const ent = ([tag, type, v]) => {
    if (v == null) return [...be16(tag), ...be16(4), ...be32(1), ...be32(exifAt)];
    const count = type === 3 ? v.length / 2 : v.length;
    if (v.length <= 4) return [...be16(tag), ...be16(type), ...be32(count), ...v, ...Array(4 - v.length).fill(0)];
    const at = heap;
    heap += v.length;
    heapBytes.push(...v);
    return [...be16(tag), ...be16(type), ...be32(count), ...be32(at)];
  };
  const out = [...enc('MM'), ...be16(42), ...be32(8), ...be16(entries0.length), ...entries0.flatMap(ent), ...be32(0)];
  if (exif) out.push(...be16(exif.length), ...exif.flatMap(ent), ...be32(0));
  return [...out, ...heapBytes];
}

function jpeg(segments) {
  const dqt = seg(0xdb, [0, ...Array(64).fill(1)]);
  const sof = seg(0xc0, [8, ...be16(16), ...be16(16), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  const sos = seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
  return new Uint8Array([0xff, 0xd8, ...segments.flat(), ...dqt, ...sof, ...sos, 1, 2, 3, 0xff, 0xd9]);
}
const app1Exif = (t) => seg(0xe1, [...enc('Exif\0\0'), ...t]);
const app1Xmp = (x) => seg(0xe1, [...enc('http://ns.adobe.com/xap/1.0/\0'), ...Buffer.from(x, 'utf8')]);
const wrap = (d) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${d}</rdf:RDF></x:xmpmeta>`;

// ---------- unset camera clock ----------

test('a zero or out-of-range DateTimeOriginal is no date, not a resave 2000 years on', async () => {
  for (const original of ['0000:00:00 00:00:00', '2023:13:40 09:39:00', '2023:01:00 09:39:00', '2023:01:05 25:00:00']) {
    const info = await readFileInfo(jpeg([app1Exif(tiff(
      [[0x010f, 2, str('Canon')], [0x0132, 2, str('2024:06:05 09:39:00')]],
      [[0x9003, 2, str(original)]],
    ))]));
    const text = fileFindings(info).map((f) => f.text).join('\n');
    assert.doesNotMatch(text, /saved again/, original);
    assert.doesNotMatch(text, /\d{4,} days/, original);
  }
});

test('a real DateTimeOriginal still measures the resave gap', async () => {
  const info = await readFileInfo(jpeg([app1Exif(tiff(
    [[0x010f, 2, str('Canon')], [0x0132, 2, str('2024:06:05 09:39:00')]],
    [[0x9003, 2, str('2024:06:01 09:39:00')]],
  ))]));
  assert.match(fileFindings(info).map((f) => f.text).join('\n'), /saved again 4 days after/);
});

// ---------- EXIF 3.0 UTF-8 ----------

test('EXIF 3.0 UTF-8 text (type 129) reads like ASCII text', async () => {
  const info = await readFileInfo(jpeg([app1Exif(tiff([
    [0x010f, 129, str('Canon')], [0x0110, 129, str('Canon EOS R')], [0x0131, 129, str('Adobe Photoshop 25.0')],
  ]))]));
  assert.equal(info.exif.make, 'Canon');
  assert.equal(info.exif.model, 'Canon EOS R');
  assert.equal(info.exif.software, 'Adobe Photoshop 25.0');
  assert.ok(info.editors.some((e) => e.name === 'Photoshop'));
  const rows = Object.fromEntries(fileRows(info));
  assert.equal(rows.Software, 'Adobe Photoshop 25.0');
});

test('EXIF 3.0 UTF-8 text keeps non-ASCII characters', async () => {
  const info = await readFileInfo(jpeg([app1Exif(tiff([[0x0110, 129, str('Kamera für Café')]]))]));
  assert.equal(info.exif.model, 'Kamera für Café');
});

// ---------- legacy xap: prefixes ----------

test('legacy Adobe xap:/xapMM: prefixes are read through their xmlns binding', async () => {
  const x = wrap(`<rdf:Description xmlns:xap="http://ns.adobe.com/xap/1.0/" xmlns:xapMM="http://ns.adobe.com/xap/1.0/mm/"
    xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#"
    xap:CreatorTool="Adobe Photoshop CS2 Windows" xap:CreateDate="2005-03-01T10:00:00" xap:ModifyDate="2005-03-02T10:00:00">
    <xapMM:History><rdf:Seq><rdf:li stEvt:action="saved" stEvt:softwareAgent="Adobe Photoshop CS2 Windows" stEvt:when="2005-03-02T10:00:00"/></rdf:Seq></xapMM:History>
  </rdf:Description>`);
  const info = await readFileInfo(jpeg([app1Xmp(x)]));
  assert.equal(info.xmp.creatorTool, 'Adobe Photoshop CS2 Windows');
  assert.equal(info.xmp.createDate, '2005-03-01T10:00:00');
  assert.equal(info.xmp.modifyDate, '2005-03-02T10:00:00');
  assert.equal(info.xmp.history.length, 1);
  assert.equal(info.xmp.history[0].action, 'saved');
  assert.ok(info.editors.some((e) => e.name === 'Photoshop'));
});

test('xap: text without the legacy namespace declared is not read', async () => {
  const x = wrap('<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xap:CreatorTool="Adobe Photoshop CS2"/>');
  const info = await readFileInfo(jpeg([app1Xmp(x)]));
  assert.equal(info.xmp.creatorTool, null);
});

test('the modern xmp: prefix still reads, declared or not', async () => {
  for (const decl of ['xmlns:xmp="http://ns.adobe.com/xap/1.0/"', '']) {
    const info = await readFileInfo(jpeg([app1Xmp(wrap(`<rdf:Description ${decl} xmp:CreatorTool="GIMP 2.10"/>`))]));
    assert.equal(info.xmp.creatorTool, 'GIMP 2.10');
  }
});

// ---------- XML character references ----------

test('XMP character references decode once: hex, decimal and astral', async () => {
  const cases = [
    ['Caf&#xE9; Studio', 'Café Studio'],
    ['Caf&#XE9; Studio', 'Caf&#XE9; Studio'], // XML hex refs are lower-case x only
    ['Caf&#233; Studio', 'Café Studio'],
    ['Cam &#128247; 2', 'Cam 📷 2'],
    ['Cam &#x1F4F7; 2', 'Cam 📷 2'],
    ['A &#38;amp; B', 'A &amp; B'],
    ['A &amp;lt; B', 'A &lt; B'],
    ['A &lt;b&gt; &quot;q&quot; &apos;s&apos;', 'A <b> "q" \'s\''],
    ['Big &#x110000; ref', 'Big &#x110000; ref'],
    ['Big &#99999999; ref', 'Big &#99999999; ref'],
  ];
  for (const [raw, want] of cases) {
    const info = await readFileInfo(jpeg([app1Xmp(wrap(`<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="${raw}"/>`))]));
    assert.equal(info.xmp.creatorTool, want, raw);
  }
});
