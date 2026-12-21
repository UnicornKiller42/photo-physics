// The IPTC Extension namespace may be bound to any prefix. Exiv2 (and so
// digiKam, gThumb, darktable and pyexiv2 scripts) writes it as "iptcExt",
// not "Iptc4xmpExt", so a DigitalSourceType of trainedAlgorithmicMedia
// written that way was not read, and no generator lead came of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseXmp, readFileInfo } from '../src/metadata.js';

const NS = 'http://iptc.org/std/Iptc4xmpExt/2008-02-29/';
const IPTC = 'http://cv.iptc.org/newscodes/digitalsourcetype/';
const doc = (prefix, inner) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:${prefix}="${NS}" ${inner}</rdf:Description></rdf:RDF></x:xmpmeta>`;

const be16 = (n) => [(n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const jpeg = (xmp) => Uint8Array.from([0xff, 0xd8, ...seg(0xe1, [...Buffer.from(`http://ns.adobe.com/xap/1.0/\0${xmp}`, 'utf8')]), 0xff, 0xd9]);

test('bug: a DigitalSourceType under Exiv2\'s iptcExt prefix is read', async () => {
  const forms = [
    `iptcExt:DigitalSourceType="${IPTC}trainedAlgorithmicMedia">`,
    `><iptcExt:DigitalSourceType>${IPTC}trainedAlgorithmicMedia</iptcExt:DigitalSourceType>`,
    `><iptcExt:DigitalSourceType rdf:resource="${IPTC}trainedAlgorithmicMedia"/>`,
  ];
  for (const f of forms) assert.equal(parseXmp(doc('iptcExt', f)).digitalSourceType, `${IPTC}trainedAlgorithmicMedia`, f);
  const info = await readFileInfo(jpeg(doc('iptcExt', forms[0])));
  assert.ok(info.generators.some((g) => g.where === 'XMP DigitalSourceType' && g.name === 'trainedAlgorithmicMedia'), JSON.stringify(info.generators));
});

test('the usual Iptc4xmpExt prefix, and one left unbound, still read', () => {
  assert.equal(parseXmp(doc('Iptc4xmpExt', `Iptc4xmpExt:DigitalSourceType="${IPTC}digitalCapture">`)).digitalSourceType, `${IPTC}digitalCapture`);
  const unbound = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description Iptc4xmpExt:DigitalSourceType="${IPTC}digitalCapture"/></rdf:RDF></x:xmpmeta>`;
  assert.equal(parseXmp(unbound).digitalSourceType, `${IPTC}digitalCapture`);
  // Another namespace's DigitalSourceType under the bound prefix's name is not read.
  assert.equal(parseXmp(doc('iptcExt', `xmlns:x2="urn:other" x2:DigitalSourceType="${IPTC}trainedAlgorithmicMedia">`)).digitalSourceType, null);
});
