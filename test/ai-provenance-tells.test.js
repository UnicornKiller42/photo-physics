// File-level AI provenance tells: China's AIGC label in XMP (GB 45438-2025,
// matched by namespace URI under any prefix) and the EXIF that Black Forest
// Labs' FLUX code writes. Tiny files are built here byte by byte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';
import { fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const enc = (s) => [...Buffer.from(s, 'utf8')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];

/** A JPEG with no real image data: one table, a frame and a scan header. */
function jpeg(before = []) {
  const dqt = seg(0xdb, [0, ...new Array(64).fill(4)]);
  const sof = seg(0xc0, [8, ...be16(600), ...be16(800), 1, 1, 0x11, 0]);
  const sos = seg(0xda, [1, 1, 0, 0, 63, 0]);
  return Uint8Array.from([0xff, 0xd8, ...before.flat(), ...dqt, ...sof, ...sos, 0, 0, 0xff, 0xd9]);
}

const xmpSeg = (xml) => seg(0xe1, [...enc('http://ns.adobe.com/xap/1.0/\0'), ...enc(xml)]);

/** Big-endian EXIF with ASCII tags in IFD0 only. */
function exifSeg(tags) {
  const entries = Object.entries(tags).map(([t, v]) => [Number(t), enc(`${v}\0`)]).sort((a, b) => a[0] - b[0]);
  const out = [...enc('MM'), ...be16(42), ...be32(8), ...be16(entries.length)];
  let heap = 8 + 2 + entries.length * 12 + 4;
  const tail = [];
  for (const [tag, bytes] of entries) {
    out.push(...be16(tag), ...be16(2), ...be32(bytes.length));
    if (bytes.length <= 4) out.push(...bytes, ...new Array(4 - bytes.length).fill(0));
    else { out.push(...be32(heap)); tail.push(...bytes); heap += bytes.length; }
  }
  out.push(...be32(0), ...tail);
  return seg(0xe1, [...enc('Exif\0\0'), ...out]);
}
const MAKE = 0x010f;
const MODEL = 0x0110;
const SOFTWARE = 0x0131;

function png(xml) {
  const out = [0x89, ...enc('PNG\r\n'), 0x1a, 0x0a];
  const chunk = (type, data) => out.push(...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0);
  chunk('IHDR', [...be32(64), ...be32(64), 8, 2, 0, 0, 0]);
  chunk('iTXt', [...enc('XML:com.adobe.xmp\0'), 0, 0, 0, 0, ...enc(xml)]);
  chunk('IEND', []);
  return Uint8Array.from(out);
}

const NS = 'http://www.tc260.org.cn/ns/AIGC/1.0/';
const packet = (decl, body) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" ${decl}>${body}</rdf:Description></rdf:RDF></x:xmpmeta>`;

const generatorLead = (items) => items.find((x) => fileKey(x.text) === 'generator');

async function read(bytes) {
  const info = await readFileInfo(bytes);
  return { info, items: fileFindings(info, { w: 800, h: 600 }) };
}

test('an AIGC label is found under an arbitrary prefix, in attribute form', async () => {
  const xml = packet(`xmlns:zq9="${NS}" zq9:Label="1" zq9:ContentProducer="001191110108MA01KP2T5U00000"`, '');
  const { info, items } = await read(jpeg([xmpSeg(xml)]));
  assert.deepEqual(info.xmp.aigc, { label: '1', producer: '001191110108MA01KP2T5U00000' });
  const lead = generatorLead(items);
  assert.ok(lead, 'a generator lead');
  assert.equal(lead.status, 'lead');
  assert.match(lead.text, /^Lead: the file's metadata points to an image generator\. Its XMP holds China's label for AI-generated content \(GB 45438-2025\), set to 1, AI-generated/);
  assert.match(lead.text, /names “001191110108MA01KP2T5U00000” as the producer/);
  assert.match(lead.text, /strong hint but not proof/);
  const card = plainCard('file', items);
  assert.equal(card.status, 'lead');
  assert.equal(card.summary, 'The file is labelled as AI-generated.');
  assert.ok(fileRows(info).some(([k, v]) => k === 'AIGC label' && v === '1 (AI-generated) · producer 001191110108MA01KP2T5U00000'));
});

test('an AIGC label in element form is read, in a PNG too', async () => {
  const body = '<TC260:Label>2</TC260:Label><TC260:ContentProducer>Example Model Co.</TC260:ContentProducer>';
  const { info, items } = await read(png(packet(`xmlns:TC260="${NS}"`, body)));
  assert.deepEqual(info.xmp.aigc, { label: '2', producer: 'Example Model Co.' });
  const lead = generatorLead(items);
  assert.equal(lead.status, 'lead');
  assert.match(lead.text, /^Lead: the file's metadata may point to an image generator\./);
  assert.match(lead.text, /set to 2, possibly AI-generated, and it names “Example Model Co\.” as the producer/);
  assert.match(lead.text, /weaker hint/);
  assert.doesNotMatch(lead.text, /strong hint/);
  assert.equal(plainCard('file', items).summary, 'The file carries a label saying it may be AI-generated.');
});

test('label 3 is told as suspected, and a JSON value under the namespace is read', async () => {
  const json = '{&quot;Label&quot;:&quot;3&quot;,&quot;ContentProducer&quot;:&quot;Some Platform&quot;}';
  const { info, items } = await read(jpeg([xmpSeg(packet(`xmlns:aigc="${NS}" aigc:AIGC="${json}"`, ''))]));
  assert.deepEqual(info.xmp.aigc, { label: '3', producer: 'Some Platform' });
  assert.match(generatorLead(items).text, /set to 3, suspected to be AI-generated/);
});

test('the label is matched by namespace URI, not by a prefix name', async () => {
  // The usual prefix bound to another namespace says nothing.
  const xml = packet('xmlns:TC260="http://example.com/ns/other/1.0/" TC260:Label="1"', '');
  const { info, items } = await read(jpeg([xmpSeg(xml)]));
  assert.equal(info.xmp.aigc, null);
  assert.equal(generatorLead(items), undefined);
});

test('an unrelated XMP namespace gives no AI hint', async () => {
  const xml = packet('xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="Canon EOS R5 Firmware 1.8.1" xmp:Label="1"', '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Harbour at dusk</rdf:li></rdf:Alt></dc:title>');
  const { info, items } = await read(jpeg([xmpSeg(xml)]));
  assert.equal(info.xmp.aigc, null);
  assert.equal(info.generators.length, 0);
  assert.equal(generatorLead(items), undefined);
});

test('a label value outside 1 to 3 is not a hint', async () => {
  const { info, items } = await read(jpeg([xmpSeg(packet(`xmlns:a="${NS}" a:Label="0"`, ''))]));
  assert.equal(info.xmp.aigc, null);
  assert.equal(generatorLead(items), undefined);
});

test('Black Forest Labs EXIF is an AI generator, not an editor', async () => {
  for (const software of ['AI generated;txt2img;flux', 'AI generated;img2img;flux', 'AI generated;flux2']) {
    const { info, items } = await read(jpeg([exifSeg({ [MAKE]: 'Black Forest Labs', [MODEL]: 'flux-dev', [SOFTWARE]: software })]));
    assert.deepEqual(info.generators.map((g) => g.where), ['EXIF Make', 'EXIF Software'], software);
    assert.equal(info.generators[1].name, 'FLUX (Black Forest Labs)');
    assert.equal(info.editors.length, 0, software);
    const lead = generatorLead(items);
    assert.match(lead.text, /^Lead: the file's metadata points to an image generator \(Black Forest Labs\), in EXIF Make \(and 1 more place\)\./);
    assert.ok(!items.some((x) => fileKey(x.text) === 'editor'));
    assert.equal(plainCard('file', items).summary, 'The file says an image generator made it.');
  }
});

test('the FLUX Software field alone, without the Make, is still a generator', async () => {
  const { info } = await read(jpeg([exifSeg({ [SOFTWARE]: 'AI Generated; FLUX2' })]));
  assert.deepEqual(info.generators.map((g) => [g.where, g.name]), [['EXIF Software', 'FLUX (Black Forest Labs)']]);
});

test('a normal camera Make and an editor in Software give no AI hint', async () => {
  const camera = await read(jpeg([exifSeg({ [MAKE]: 'NIKON CORPORATION', [MODEL]: 'NIKON Z 6_2', [SOFTWARE]: 'Ver.01.60' })]));
  assert.equal(camera.info.generators.length, 0);
  assert.equal(generatorLead(camera.items), undefined);

  const edited = await read(jpeg([exifSeg({ [MAKE]: 'Canon', [SOFTWARE]: 'Adobe Photoshop' })]));
  assert.equal(edited.info.generators.length, 0);
  assert.equal(generatorLead(edited.items), undefined);
  assert.equal(edited.info.editors[0]?.name, 'Photoshop');
});
