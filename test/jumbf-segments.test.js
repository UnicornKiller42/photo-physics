// JUMBF boxes split across several JPEG APP11 segments (JPEG XT packets):
// the repeated per-packet headers must not end up inside the payload.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileInfo, joinJumbf, ijgTable, IJG_LUMA, IJG_CHROMA, ZIGZAG } from '../src/metadata.js';

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const seg = (marker, payload) => [0xff, marker, ...be16(payload.length + 2), ...payload];
const dqt = () => { const zz = (t) => ZIGZAG.map((n) => t[n]); return seg(0xdb, [0, ...zz(ijgTable(IJG_LUMA, 85)), 1, ...zz(ijgTable(IJG_CHROMA, 85))]); };
const sof = (w, h) => seg(0xc0, [8, ...be16(h), ...be16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const sos = () => seg(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
const jpeg = (before) => Uint8Array.from([0xff, 0xd8, ...before.flat(), ...dqt(), ...sof(640, 480), ...sos(), 0, 0, 0xff, 0xd9]);

/** A C2PA superbox: jumb > jumd(c2pa) and a CBOR claim_generator. */
function superbox(generator, { xl = false, pad = 0 } = {}) {
  const g = enc(generator);
  const cbor = [...Array(pad).fill(0x20), ...enc('claim_generator'), ...(g.length < 24 ? [0x60 + g.length] : [0x78, g.length]), ...g, ...Array(pad).fill(0x20)];
  const jumd = [...be32(8 + 16 + 1 + 5), ...enc('jumd'), ...Array(16).fill(0x11), 0x03, ...enc('c2pa'), 0];
  const body = [...jumd, ...cbor];
  // LBox 1 means the size is in an 8-byte XLBox after TBox.
  const header = xl ? [...be32(1), ...enc('jumb'), 0, 0, 0, 0, ...be32(16 + body.length)] : [...be32(8 + body.length), ...enc('jumb')];
  return { header, body };
}

/**
 * Split a superbox into APP11 packets at the given body offsets. Every packet
 * carries 'JP', En, Z and the superbox header again, as JPEG XT requires.
 */
function packets(box, en, cuts) {
  const edges = [0, ...cuts, box.body.length];
  const out = [];
  for (let k = 0; k + 1 < edges.length; k++) {
    out.push({ z: k + 1, payload: [...enc('JP'), ...be16(en), ...be32(k + 1), ...box.header, ...box.body.slice(edges[k], edges[k + 1])] });
  }
  return out;
}

const cutInside = (box, text, at) => {
  const i = Buffer.from(box.body).indexOf(Buffer.from(text, 'latin1'));
  assert.ok(i >= 0);
  return i + at;
};

test('a claim_generator split across two APP11 segments reads whole', async () => {
  const gen = 'Adobe_Photoshop/26.1 c2pa-rs/0.49';
  const box = superbox(gen);
  const ps = packets(box, 1, [cutInside(box, gen, 10)]);
  assert.equal(ps.length, 2);
  const info = await readFileInfo(jpeg(ps.map((p) => seg(0xeb, p.payload))));
  assert.equal(info.c2pa.label, 'c2pa');
  assert.equal(info.c2pa.generator, gen);
});

test('three packets, split inside the key and the value, sent out of order', async () => {
  const gen = 'OpenAI-API c2pa-rs/0.51.1 with a long tail';
  const box = superbox(gen);
  const ps = packets(box, 7, [cutInside(box, 'claim_generator', 6), cutInside(box, gen, 20)]);
  assert.equal(ps.length, 3);
  const order = [ps[2], ps[0], ps[1]];
  const info = await readFileInfo(jpeg(order.map((p) => seg(0xeb, p.payload))));
  assert.equal(info.c2pa.generator, gen);
  // The joined box is the original superbox, byte for byte.
  const joined = joinJumbf(order.map((p) => Uint8Array.from(p.payload)));
  assert.deepEqual([...joined], [...box.header, ...box.body]);
});

test('two box instances are kept apart and each reassembled', () => {
  const a = superbox('First/1.0 generator');
  const b = superbox('Second/2.0 generator');
  const pa = packets(a, 1, [cutInside(a, 'First/1.0', 4)]);
  const pb = packets(b, 2, [cutInside(b, 'Second/2.0', 3), cutInside(b, '2.0 generator', 6)]);
  // Interleaved and partly reversed.
  const mixed = [pb[1], pa[1], pb[0], pa[0], pb[2]].map((p) => Uint8Array.from(p.payload));
  const joined = joinJumbf(mixed);
  // Instances follow their first appearance: En 2 came first.
  assert.deepEqual([...joined], [...b.header, ...b.body, ...a.header, ...a.body]);
});

test('an XLBox header is kept once and stripped from continuations', async () => {
  const gen = 'Big/3.0 c2pa-rs/0.50';
  const box = superbox(gen, { xl: true, pad: 40 });
  const ps = packets(box, 3, [cutInside(box, gen, 2), cutInside(box, gen, 12)]);
  const joined = joinJumbf(ps.map((p) => Uint8Array.from(p.payload)));
  assert.deepEqual([...joined], [...box.header, ...box.body]);
  const info = await readFileInfo(jpeg(ps.map((p) => seg(0xeb, p.payload))));
  assert.equal(info.c2pa.generator, gen);
});

test('a repeated packet counts once, and a single-segment box is unchanged', () => {
  const box = superbox('Solo/1.0');
  const [only] = packets(box, 1, []);
  assert.deepEqual([...joinJumbf([Uint8Array.from(only.payload)])], [...box.header, ...box.body]);
  const two = packets(superbox('Twice/1.0 here'), 1, [5]);
  const joined = joinJumbf([two[0], two[1], two[1]].map((p) => Uint8Array.from(p.payload)));
  const whole = superbox('Twice/1.0 here');
  assert.deepEqual([...joined], [...whole.header, ...whole.body]);
});

test('short or header-only segments do not throw', () => {
  assert.equal(joinJumbf([Uint8Array.from(enc('JP'))]).length, 0);
  const box = superbox('X/1');
  const head = Uint8Array.from([...enc('JP'), 0, 1, ...be32(2), ...box.header]);
  const [first] = packets(box, 1, []);
  assert.deepEqual([...joinJumbf([head, Uint8Array.from(first.payload)])], [...box.header, ...box.body]);
});
