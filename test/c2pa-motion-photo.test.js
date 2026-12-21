// A phone's motion photo (a JPEG with an MP4 appended, marked in its XMP)
// shared without the video. If the phone signed only a whole-file hash,
// c2pa-rs reports a dataHash mismatch, so the 'changed' words get one
// sentence saying why that may be harmless. If it also signed a multi-asset
// hash (c2pa.hash.multi-asset), c2pa-rs 0.92.8 and later check it part by
// part instead, so a missing optional video is no failure at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFileInfo, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';
import { mapResult, describe } from '../src/c2pa.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const dqt = () => { const zz = (t) => ZIGZAG.map((n) => t[n]); return seg(0xdb, [0, ...zz(ijgTable(IJG_LUMA, 85)), 1, ...zz(ijgTable(IJG_CHROMA, 85))]); };
const sof = () => seg(0xc0, [8, ...be16(480), ...be16(640), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const sos = () => seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);

/** One APP11 packet with a C2PA superbox. */
function c2pa() {
  const jumd = [...be32(8 + 16 + 1 + 5), ...enc('jumd'), ...Array(16).fill(0x11), 0x03, ...enc('c2pa'), 0];
  return seg(0xeb, [...enc('JP'), ...be16(1), ...be32(1), ...be32(8 + jumd.length), ...enc('jumb'), ...jumd]);
}
const xmp = (props) => seg(0xe1, enc(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description ${props}/></rdf:RDF></x:xmpmeta>`));
const mp4 = () => [...be32(24), ...enc('ftypmp42'), 0, 0, 0, 0, ...enc('isommp42'), ...be32(8), ...enc('mdat')];
const jpeg = (props, tail = []) => Uint8Array.from([0xff, 0xd8, ...xmp(props), ...c2pa(), ...dqt(), ...sof(), ...sos(), 0, 0, 0xff, 0xd9, ...tail]);

const PIXEL = 'xmlns:GCamera="http://ns.google.com/photos/1.0/camera/" GCamera:MotionPhoto="1" GCamera:MotionPhotoVersion="1" GCamera:MotionPhotoPresentationTimestampUs="0"';
const OLD_PIXEL = 'xmlns:GCamera="http://ns.google.com/photos/1.0/camera/" GCamera:MicroVideo="1" GCamera:MicroVideoOffset="2600000"';
const SAMSUNG = 'xmlns:Camera="http://ns.google.com/photos/1.0/camera/" Camera:MotionPhoto="1"';
const PLAIN = 'xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="Pixel Camera"';

test('a motion photo without its video is marked; with it, or a plain photo, is not', async () => {
  for (const props of [PIXEL, OLD_PIXEL, SAMSUNG]) {
    const info = await readFileInfo(jpeg(props));
    assert.equal(info.c2pa.label, 'c2pa');
    assert.equal(info.c2pa.still, true, props);
    assert.equal((await readFileInfo(jpeg(props, mp4()))).c2pa.still, false, `${props} with its video`);
  }
  assert.equal((await readFileInfo(jpeg(PLAIN))).c2pa.still, false);
});

test('a still with motion turned off is no motion photo', async () => {
  // Pixel writes MotionPhoto="0" on stills; the element form counts like the attribute.
  for (const off of ['GCamera:MotionPhoto="0"', 'GCamera:MicroVideo="0"']) {
    assert.equal((await readFileInfo(jpeg(`xmlns:GCamera="http://ns.google.com/photos/1.0/camera/" ${off}`))).c2pa.still, false, off);
  }
  const element = (v) => Uint8Array.from([0xff, 0xd8, ...seg(0xe1, enc(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:GCamera="http://ns.google.com/photos/1.0/camera/"><GCamera:MotionPhoto>${v}</GCamera:MotionPhoto></rdf:Description></rdf:RDF></x:xmpmeta>`)), ...c2pa(), ...dqt(), ...sof(), ...sos(), 0, 0, 0xff, 0xd9]);
  assert.equal((await readFileInfo(element(1))).c2pa.still, true);
  assert.equal((await readFileInfo(element(0))).c2pa.still, false);
  assert.equal((await readFileInfo(element(' 1 '))).c2pa.still, true);
});

test('single quotes and spaces around = still mark a motion photo', async () => {
  const ns = (p, q = '"') => `xmlns:${p}=${q}http://ns.google.com/photos/1.0/camera/${q}`;
  for (const props of [
    `${ns('GCamera', "'")} GCamera:MotionPhoto='1'`,
    `${ns('Camera')} Camera:MotionPhoto = "1"`,
    `${ns('GCamera')} GCamera:MicroVideo =\n '1'`,
    `${ns('MyCam')} MyCam:MotionPhoto="1"`,
  ]) assert.equal((await readFileInfo(jpeg(props))).c2pa.still, true, props);
  for (const props of [
    `${ns('GCamera')} GCamera:MotionPhoto='0'`,
    `${ns('Camera')} Camera:MotionPhoto = "0"`,
    `${ns('GCamera')} GCamera:MotionPhotoVersion="1"`,
  ]) assert.equal((await readFileInfo(jpeg(props))).c2pa.still, false, props);
});

const changed = () => mapResult({
  active_manifest: 'm',
  manifests: { m: { claim_generator: 'Pixel Camera', signature_info: { issuer: 'Google LLC' } } },
  validation_state: 'Invalid',
  validation_results: { activeManifest: { failure: [{ code: 'assertion.dataHash.mismatch' }] } },
});

test('a changed motion photo keeps its outcome and gets one plain sentence', () => {
  const plain = describe(changed());
  const motion = describe(changed(), null, true);
  assert.equal(motion.row, plain.row);
  assert.equal(motion.finding.status, 'lead');
  assert.equal(motion.finding.card.summary, plain.finding.card.summary);
  const said = /motion photo is shared without its video, so the picture itself may not have been edited\./;
  assert.match(motion.finding.text, said);
  assert.match(motion.finding.card.body.join(' '), said);
  assert.doesNotMatch(plain.finding.text + plain.finding.card.body.join(' '), /motion photo/);
  // Only a fingerprint mismatch gets it.
  const trusted = describe(mapResult({ active_manifest: 'm', manifests: { m: {} }, validation_state: 'Trusted' }), null, true);
  assert.doesNotMatch(trusted.finding.text, /motion photo/);
});

test('the check passes the mark on to the words', () => {
  assert.match(readFileSync(new URL('../src/c2pa.js', import.meta.url), 'utf8'), /c2pa\.check = describe\(r, c2pa\.generator, c2pa\.still\);/);
});

const store = (state, failure = [], success = []) => mapResult({
  active_manifest: 'm',
  manifests: { m: { claim_generator: 'Pixel Camera', signature_info: { issuer: 'Google LLC' } } },
  validation_state: state,
  validation_results: { activeManifest: { failure: failure.map((code) => ({ code })), success: success.map((code) => ({ code })) } },
});

test('multi-asset hash: a mismatch or a missing required part is a change', () => {
  for (const code of ['assertion.multiAssetHash.mismatch', 'assertion.multiAssetHash.missingPart']) {
    assert.equal(store('Invalid', [code]).state, 'changed', code);
    assert.equal(mapResult({ active_manifest: 'm', manifests: { m: {} }, validation_state: 'Invalid', validation_results: { activeManifest: { failure: [{ code }] } } }, { truncated: true }).state, 'cut-off', code);
  }
  // A malformed assertion is the signer's fault, not an edit: not verified.
  const bad = store('Invalid', ['assertion.multiAssetHash.malformed']);
  assert.equal(bad.state, 'error');
  assert.equal(bad.reason, 'codes');
  // Look-alikes stay out.
  assert.equal(store('Invalid', ['assertion.multiAssetHash.mismatchx']).state, 'error');
  assert.equal(store('Invalid', ['xassertion.dataHash.mismatch']).state, 'error');
});

test('a motion photo without its video, checked part by part, is not changed', () => {
  // What c2pa-rs 0.92.9 answers when the signed multi-asset hash marks the
  // video optional: the still part matches and nothing fails.
  const r = store('Valid', [], ['assertion.multiAssetHash.match', 'claimSignature.validated']);
  assert.equal(r.state, 'valid-untrusted');
  assert.deepEqual(r.codes, []);
  const words = describe(r, null, true);
  assert.doesNotMatch(words.finding.text + words.finding.card.body.join(' '), /motion photo/);
});

test('the vendored validator knows the multi-asset hash codes the mapping uses', () => {
  const wasm = readFileSync(new URL('../vendor/c2pa-web/c2pa_bg.wasm', import.meta.url)).toString('latin1');
  for (const code of ['assertion.multiAssetHash.mismatch', 'assertion.multiAssetHash.missingPart', 'assertion.multiAssetHash.malformed', 'assertion.multiAssetHash.match']) {
    assert.ok(wasm.includes(code), code);
  }
});
