// Metadata fixes, second round: an XMP or C2PA block over 1 MB in a TIFF is
// read, a '>' inside an XMP history attribute does not cut the item, GPS
// altitude refs 2 and 3 are over the ellipsoid (not sea level), and a 0/0
// minute or second counts as 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileRows, gpsText } from '../src/metadata.js';

/**
 * A little-endian TIFF: IFD0 with a 4x4 picture and one strip, the given
 * extra entries [tag, type, count, Buffer], and a GPS IFD when gps is given.
 * Values over 4 bytes go after the IFDs.
 */
function tiff({ ifd0 = [], gps = null }) {
  const base = [[256, 3, 1, u16(4)], [257, 3, 1, u16(4)], [273, 4, 1, 'strip'], [279, 4, 1, u32(1)], ...ifd0];
  if (gps) base.push([0x8825, 4, 1, 'gps']);
  base.sort((a, b) => a[0] - b[0]);
  const size = (list) => 2 + 12 * list.length + 4;
  const gpsAt = 8 + size(base);
  let heap = gpsAt + (gps ? size(gps) : 0);
  const stripAt = heap++;
  const tail = [Buffer.from([0])];
  const block = (list) => {
    const b = Buffer.alloc(size(list));
    b.writeUInt16LE(list.length, 0);
    list.forEach(([tag, type, count, raw], k) => {
      const e = 2 + 12 * k;
      b.writeUInt16LE(tag, e);
      b.writeUInt16LE(type, e + 2);
      b.writeUInt32LE(count, e + 4);
      const v = raw === 'gps' ? u32(gpsAt) : raw === 'strip' ? u32(stripAt) : raw;
      if (v.length <= 4) v.copy(b, e + 8);
      else {
        b.writeUInt32LE(heap, e + 8);
        tail.push(v);
        heap += v.length;
      }
    });
    return b;
  };
  const head = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0]);
  const parts = [head, block(base)];
  if (gps) parts.push(block(gps));
  return new Uint8Array(Buffer.concat([...parts, ...tail]));
}
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const rats = (pairs) => Buffer.concat(pairs.flatMap(([a, b]) => [u32(a), u32(b)]));
const ascii = (s) => Buffer.from(`${s}\0`, 'latin1');
const row = (info, name) => fileRows(info).find((r) => r[0] === name)?.[1];

const position = (lat, lon, extra = []) => [
  [1, 2, 2, ascii('N')],
  [2, 5, lat.length, rats(lat)],
  [3, 2, 2, ascii('E')],
  [4, 5, lon.length, rats(lon)],
  ...extra,
];

// ---------- #4: XMP and C2PA over 1 MB in a TIFF ----------

test('an XMP packet over 1 MB in TIFF tag 700 is still read', async () => {
  const xmp = Buffer.from(
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="Adobe Photoshop 25.0 (Macintosh)"/></rdf:RDF></x:xmpmeta>${' '.repeat(1_100_000)}`,
    'utf8',
  );
  assert.ok(xmp.length > 1e6);
  const info = await readFileInfo(tiff({ ifd0: [[700, 7, xmp.length, xmp]] }));
  assert.equal(info.xmp?.creatorTool, 'Adobe Photoshop 25.0 (Macintosh)');
  assert.ok((info.editors || []).some((e) => e.name === 'Photoshop'));
});

test('a C2PA manifest store over 1 MB in TIFF tag 0xCD41 is still found', async () => {
  const jumd = Buffer.concat([Buffer.alloc(8), Buffer.from('c2pa'), Buffer.alloc(12), Buffer.from([3]), Buffer.from('c2pa\0')]);
  jumd.writeUInt32BE(jumd.length, 0);
  jumd.write('jumd', 4, 'latin1');
  const body = Buffer.concat([jumd, Buffer.alloc(1_100_000)]);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(body.length + 8);
  h.write('jumb', 4, 'latin1');
  const store = Buffer.concat([h, body]);
  assert.ok(store.length > 1e6);
  const info = await readFileInfo(tiff({ ifd0: [[0xcd41, 7, store.length, store]] }));
  assert.equal(info.c2pa?.label, 'c2pa');
});

// ---------- #3: '>' inside an XMP history attribute ----------

const history = (li) => Buffer.from(
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#"><xmpMM:History><rdf:Seq>${li}</rdf:Seq></xmpMM:History></rdf:Description></rdf:RDF></x:xmpmeta>`,
  'utf8',
);

for (const changed of ['/>', 'a>b']) {
  test(`a history item with changed="${changed}" before softwareAgent still names Photoshop`, async () => {
    const x = history(`<rdf:li stEvt:action="saved" stEvt:changed="${changed}" stEvt:softwareAgent="Adobe Photoshop 25.0 (Macintosh)"/>`);
    const info = await readFileInfo(tiff({ ifd0: [[700, 7, x.length, x]] }));
    assert.equal(info.xmp.history.length, 1);
    assert.equal(info.xmp.history[0].agent, 'Adobe Photoshop 25.0 (Macintosh)');
    assert.equal(info.xmp.history[0].changed, changed);
    assert.ok((info.editors || []).some((e) => e.name === 'Photoshop'));
  });
}

test('a history item with a ">" in its action still names the generator', async () => {
  const x = history('<rdf:li stEvt:action="/>" stEvt:softwareAgent="Adobe Firefly"/>');
  const info = await readFileInfo(tiff({ ifd0: [[700, 7, x.length, x]] }));
  assert.equal(info.xmp.history[0]?.agent, 'Adobe Firefly');
  assert.ok((info.generators || []).some((g) => g.name === 'Adobe Firefly'));
});

test('an element-form history item with ">" in its text still reads', async () => {
  const x = history('<rdf:li stEvt:changed="x>y" rdf:parseType="Resource"><stEvt:action>saved</stEvt:action><stEvt:softwareAgent>Adobe Photoshop 25.0 (Macintosh)</stEvt:softwareAgent></rdf:li>');
  const info = await readFileInfo(tiff({ ifd0: [[700, 7, x.length, x]] }));
  assert.equal(info.xmp.history[0]?.agent, 'Adobe Photoshop 25.0 (Macintosh)');
});

// ---------- #2: altitude over the ellipsoid ----------

const berlin = { lat: [[52, 1], [31, 1], [0, 1]], lon: [[13, 1], [22, 1], [0, 1]] };
const withAlt = (ref, m) => position(berlin.lat, berlin.lon, [[5, 1, 1, Buffer.from([ref])], [6, 5, 1, rats([[m, 1]])]]);

test('GPS altitude ref 3 reads as below the GPS ellipsoid, not sea level', async () => {
  const info = await readFileInfo(tiff({ gps: withAlt(3, 12) }));
  assert.equal(info.exif.gps.alt, -12);
  assert.equal(row(info, 'GPS'), '52.5167° N, 13.3667° E · 12 m below the GPS ellipsoid (not sea level)');
});

test('GPS altitude ref 2 reads as above the GPS ellipsoid', async () => {
  const info = await readFileInfo(tiff({ gps: withAlt(2, 80) }));
  assert.equal(row(info, 'GPS'), '52.5167° N, 13.3667° E · 80 m above the GPS ellipsoid (not sea level)');
});

test('GPS altitude refs 0 and 1 keep their sea-level wording', async () => {
  assert.equal(row(await readFileInfo(tiff({ gps: withAlt(0, 34) })), 'GPS'), '52.5167° N, 13.3667° E · 34 m');
  assert.equal(row(await readFileInfo(tiff({ gps: withAlt(1, 12) })), 'GPS'), '52.5167° N, 13.3667° E · 12 m below sea level');
  assert.equal(gpsText({ lat: 1, lon: 2, alt: -3 }), '1.0000° N, 2.0000° E · 3 m below sea level');
});

// ---------- #1: 0/0 minutes or seconds ----------

test('seconds written 0/0 count as 0 and give a position', async () => {
  const info = await readFileInfo(tiff({ gps: position([[52, 1], [3098, 100], [0, 0]], [[13, 1], [2266, 100], [0, 0]]) }));
  assert.equal(row(info, 'GPS'), '52.5163° N, 13.3777° E');
});

test('minutes and seconds written 0/0 count as 0', async () => {
  const info = await readFileInfo(tiff({ gps: position([[525163, 10000], [0, 0], [0, 0]], [[133777, 10000], [0, 0], [0, 0]]) }));
  assert.equal(row(info, 'GPS'), '52.5163° N, 13.3777° E');
});

test('a non-zero x/0 minute or second, or 0/0 degrees, stays damage', async () => {
  for (const lat of [[[52, 1], [31, 0], [0, 1]], [[52, 1], [31, 1], [5, 0]], [[0, 0], [31, 1], [0, 1]]]) {
    const info = await readFileInfo(tiff({ gps: position(lat, berlin.lon) }));
    assert.equal(info.exif.gps.lat, null, JSON.stringify(lat));
    assert.equal(row(info, 'GPS'), 'present');
  }
});

test('fewer than three rationals are still not padded', async () => {
  const info = await readFileInfo(tiff({ gps: position([[52, 1], [30, 1]], [[13, 1], [22, 1]]) }));
  assert.equal(info.exif.gps.lat, null);
  assert.equal(row(info, 'GPS'), 'present');
});
