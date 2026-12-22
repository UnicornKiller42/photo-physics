// A file whose EXIF holds a GPS position but no camera, date or software
// fields still has EXIF: the no-camera-data note says the EXIF lacks those
// fields, never that there is no EXIF. Files built here from bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];

/** Big-endian TIFF: IFD0 with only a GPS pointer, GPS IFD with N 52.5, E 13.4. */
function gpsOnlyTiff() {
  const gpsAt = 8 + 2 + 12 + 4;
  const heap = gpsAt + 2 + 4 * 12 + 4;
  const ent = (tag, type, count, v) => [...be16(tag), ...be16(type), ...be32(count), ...v];
  const rat3 = (d) => [...be32(d), ...be32(1), ...be32(0), ...be32(1), ...be32(0), ...be32(1)];
  return [
    ...enc('MM'), ...be16(42), ...be32(8),
    ...be16(1), ...ent(0x8825, 4, 1, be32(gpsAt)), ...be32(0),
    ...be16(4),
    ...ent(0x0001, 2, 2, [0x4e, 0, 0, 0]), ...ent(0x0002, 5, 3, be32(heap)),
    ...ent(0x0003, 2, 2, [0x45, 0, 0, 0]), ...ent(0x0004, 5, 3, be32(heap + 24)),
    ...be32(0), ...rat3(52), ...rat3(13),
  ];
}

const xmp = seg(0xe1, enc('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Harbour</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta>'));
const jpeg = (...segs) => Uint8Array.from([0xff, 0xd8, ...segs.flat(), 0xff, 0xd9]);

for (const [what, file] of [['no XMP', jpeg(seg(0xe1, [...enc('Exif\0\0'), ...gpsOnlyTiff()]))], ['with XMP', jpeg(seg(0xe1, [...enc('Exif\0\0'), ...gpsOnlyTiff()]), xmp)]]) {
  test(`GPS-only EXIF, ${what}: the note does not say the EXIF is missing`, async () => {
    const info = await readFileInfo(file);
    assert.ok(info.exif && Number.isFinite(info.exif.gps?.lat), 'the GPS position is read');
    const n = fileFindings(info, {}).find((f) => /no camera metadata/.test(f.text));
    assert.ok(n, 'still the no-camera-data note');
    assert.doesNotMatch(n.text, /no camera metadata \(EXIF\)|no EXIF/);
    assert.match(n.text, /EXIF has no camera, date or software fields/);
  });
}
