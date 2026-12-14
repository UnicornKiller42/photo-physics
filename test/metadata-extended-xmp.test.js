// Extended XMP in JPEG: APP1 segments with the xmp/extension namespace, a
// GUID, the full length and an offset, joined and read like the main packet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows, XMP_EXT_LIMIT, joinXmpExtension } from '../src/metadata.js';

const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const bytes = (s) => [...Buffer.from(s, 'utf8')];
const GUID = '0123456789ABCDEF0123456789ABCDEF';
const OTHER = 'FEDCBA9876543210FEDCBA9876543210';

const mainXmp = (extra = '', guid = GUID) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmpNote:HasExtendedXMP="${guid}" ${extra}/></rdf:RDF></x:xmpmeta>`;
const extXmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmp:CreatorTool="Ignored Tool" GDepth:Data="QUJD" GImage:Data="REVG">
<xmpMM:History><rdf:Seq>
<rdf:li stEvt:action="created" stEvt:softwareAgent="Adobe Photoshop 25.0 (Macintosh)"/>
<rdf:li stEvt:action="saved" stEvt:softwareAgent="Adobe Photoshop 25.0 (Macintosh)"/>
</rdf:Seq></xmpMM:History>
<photoshop:DocumentAncestors><rdf:Bag><rdf:li>xmp.did:a</rdf:li><rdf:li>xmp.did:b</rdf:li></rdf:Bag></photoshop:DocumentAncestors>
<photoshop:History>File IMG_1.CR3 opened&#10;Crop&#10;Save</photoshop:History>
</rdf:Description></rdf:RDF></x:xmpmeta>`;

const mainSeg = (xml) => seg(0xe1, [...bytes('http://ns.adobe.com/xap/1.0/\0'), ...bytes(xml)]);
const extSeg = (guid, full, offset, data) => seg(0xe1, [...bytes('http://ns.adobe.com/xmp/extension/\0'), ...bytes(guid), ...be32(full), ...be32(offset), ...data]);

/** Split `data` into n pieces: [[offset, bytes], ...]. */
function split(data, n) {
  const size = Math.ceil(data.length / n);
  return Array.from({ length: n }, (_, i) => [i * size, data.slice(i * size, (i + 1) * size)]);
}
const sof = (w, h) => seg(0xc0, [8, ...be16(h), ...be16(w), 1, 1, 0x11, 0]);
const sos = () => seg(0xda, [1, 1, 0, 0, 63, 0]);
const jpeg = (segs) => new Uint8Array([0xff, 0xd8, ...segs.flat(), ...sof(8, 8), ...sos(), 0, 0xff, 0xd9]);

test('extended XMP in three out-of-order chunks is joined and merged, main packet wins', async () => {
  const data = bytes(extXmp);
  const [a, b, c] = split(data, 3);
  const file = jpeg([mainSeg(mainXmp('xmp:CreatorTool="Main Tool"')), extSeg(GUID, data.length, ...c), extSeg(GUID, data.length, ...a), extSeg(GUID, data.length, ...b)]);
  const info = await readFileInfo(file);
  assert.equal(info.xmp.creatorTool, 'Main Tool'); // conflict: main wins
  assert.equal(info.xmp.history.length, 2);
  assert.equal(info.xmp.documentAncestors, 2);
  assert.match(info.xmp.historyLog, /Crop/);
  assert.deepEqual(info.xmp.embedded, { depth: true, image: true });
  assert.deepEqual(info.xmpExtended, { status: 'ok', chunks: 3, bytes: data.length });
  assert.ok(info.editors.some((e) => e.where === 'Extended XMP history'));
  const items = fileFindings(info, { w: 8, h: 8 });
  const lead = items.find((x) => /names an editor/.test(x.text));
  assert.ok(lead && /extended XMP history records 2 steps/.test(lead.text), lead?.text);
  const note = items.find((x) => /photoshop:History/.test(x.text));
  assert.equal(note.status, 'info');
  assert.match(note.text, /extended XMP carries an edit log/);
  assert.match(note.text, /not proof of manipulation/);
  const rows = Object.fromEntries(fileRows(info, { w: 8, h: 8 }));
  assert.match(rows['Extended XMP'], /3 chunks, .* read/);
  assert.match(rows.Embedded, /embedded depth map and image \(not decoded\)/);
  assert.equal(rows.Ancestors, '2 documents');
});

test('extension chunks with another GUID are ignored', async () => {
  const data = bytes(extXmp);
  const file = jpeg([mainSeg(mainXmp()), ...split(data, 2).map(([o, d]) => extSeg(OTHER, data.length, o, d))]);
  const info = await readFileInfo(file);
  assert.equal(info.xmp.history.length, 0);
  assert.equal(info.xmp.historyLog, null);
  assert.equal(info.xmpExtended.status, 'none');
  assert.equal(info.editors.length, 0);
  assert.match(Object.fromEntries(fileRows(info, {}))['Extended XMP'] ?? '', /does not name, ignored/);
});

test('a missing chunk skips the extension without throwing', async () => {
  const data = bytes(extXmp);
  const [a, , c] = split(data, 3);
  const info = await readFileInfo(jpeg([mainSeg(mainXmp('xmp:CreatorTool="Main Tool"')), extSeg(GUID, data.length, ...a), extSeg(GUID, data.length, ...c)]));
  assert.equal(info.xmp.creatorTool, 'Main Tool');
  assert.equal(info.xmp.history.length, 0);
  assert.equal(info.xmpExtended.status, 'missing');
  assert.match(Object.fromEntries(fileRows(info, {}))['Extended XMP'], /chunks missing, not read/);
  assert.ok(!fileFindings(info, {}).some((x) => /photoshop:History/.test(x.text)));
});

test('an oversize extension is capped at XMP_EXT_LIMIT', () => {
  const full = XMP_EXT_LIMIT + 5_000_000;
  const head = new Uint8Array(Buffer.from(extXmp.replace('</x:xmpmeta>', '')));
  const piece = 60_000;
  const chunks = [];
  for (let off = 0; off < full; off += piece) {
    const data = off === 0 ? new Uint8Array(piece).fill(32).map((v, i) => (i < head.length ? head[i] : v)) : new Uint8Array(Math.min(piece, full - off)).fill(32);
    chunks.push({ guid: GUID, full, offset: off, data });
  }
  chunks.reverse();
  const j = joinXmpExtension(chunks, GUID.toLowerCase());
  assert.equal(j.status, 'capped');
  assert.equal(j.text.length, XMP_EXT_LIMIT);
  assert.match(j.text, /Adobe Photoshop 25/);
});

test('an oversize extension in a real JPEG reads its start', async () => {
  const full = XMP_EXT_LIMIT + 1000;
  const data = bytes(extXmp);
  const segs = [mainSeg(mainXmp())];
  const piece = 65_000;
  for (let off = 0; off < XMP_EXT_LIMIT; off += piece) {
    const n = Math.min(piece, full - off);
    const d = new Array(n).fill(32);
    if (off === 0) for (let i = 0; i < data.length; i++) d[i] = data[i];
    segs.push(extSeg(GUID, full, off, d));
  }
  const info = await readFileInfo(jpeg(segs));
  assert.equal(info.xmpExtended.status, 'capped');
  assert.equal(info.xmp.history.length, 2);
  assert.match(Object.fromEntries(fileRows(info, {}))['Extended XMP'], /only the first 8 MB read/);
});
