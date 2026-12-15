// Hostile content credentials: a photo's bytes are the attacker's. Damaged
// JUMBF boxes and CBOR, built from the real signed fixture
// (test/fixtures/c2pa/C.jpg), go through src/metadata.js and the vendored
// validator (run in this thread, as in test/c2pa-real.test.js). Every case
// must end within its time limit as a plain "not verified", never throw, and
// leave no unhandled rejection. The validator's failure codes reach the
// File finding's words, so they are cleaned like every file-supplied string.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validate, describe, mapResult } from '../src/c2pa.js';
import { readFileInfo, fileFindings, joinJumbf } from '../src/metadata.js';

const root = new URL('../', import.meta.url);
const C = new Uint8Array(readFileSync(new URL('test/fixtures/c2pa/C.jpg', root)));
const T = { timeout: 2000 };

const rejections = [];
const onRejection = (e) => rejections.push(e);
process.on('unhandledRejection', onRejection);

class FakeWorker extends EventTarget {
  constructor(url) {
    super();
    const m = /^data:text\/javascript;charset=utf-8,(.*)$/s.exec(String(url));
    const inner = new EventTarget();
    const blobs = new Map();
    inner.postMessage = (data) => queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data })));
    this.postMessage = async (data) => {
      for (const a of data?.args || []) if (a instanceof Blob) blobs.set(a, await a.arrayBuffer());
      inner.dispatchEvent(new MessageEvent('message', { data }));
    };
    this.terminate = () => {};
    inner.Blob = Blob;
    const FileReaderSync = class { readAsArrayBuffer(b) { return blobs.get(b).slice(0); } };
    new Function('self', 'fetch', 'FileReaderSync', decodeURIComponent(m[1]))(inner, () => Promise.reject(new TypeError('no network')), FileReaderSync);
  }
}
const hadWorker = globalThis.Worker;
globalThis.Worker = FakeWorker;
after(() => {
  globalThis.Worker = hadWorker;
  process.off('unhandledRejection', onRejection);
});

const BASE = 'https://example.test/app/';
const deps = {
  base: BASE,
  caches: undefined,
  fetch: async (u) => new Response(readFileSync(new URL(u.slice(BASE.length), root))),
  importModule: () => import('../vendor/c2pa-web/c2pa-web.js'),
  limit: 10,
};

// ---------- JUMBF in APP11, as a tree that can be damaged and written back ----------

function app11(u8) {
  const segs = [];
  let p = 2;
  while (p + 4 <= u8.length && u8[p] === 0xff && u8[p + 1] !== 0xda) {
    const len = (u8[p + 2] << 8) | u8[p + 3];
    if (u8[p + 1] === 0xeb) segs.push({ at: p, end: p + 2 + len, body: u8.subarray(p + 4, p + 2 + len) });
    p += 2 + len;
  }
  return segs;
}
const SEGS = app11(C);
const label = (b) => (b.kids?.[0]?.type === 'jumd' ? b.kids[0].body.subarray(17).toString('latin1').split('\0')[0] : null);
function parse(u8) {
  const out = [];
  for (let p = 0; p + 8 <= u8.length;) {
    const len = u8.readUInt32BE(p);
    const type = u8.toString('latin1', p + 4, p + 8);
    const body = u8.subarray(p + 8, p + len);
    out.push(type === 'jumb' ? { type, kids: parse(body) } : { type, body: Buffer.from(body) });
    p += len;
  }
  return out;
}
const tree = () => parse(Buffer.concat(SEGS.map((s, k) => s.body.subarray(k ? 16 : 8))));
const ser = (boxes) => Buffer.concat(boxes.map((b) => {
  const body = b.raw ?? (b.kids ? ser(b.kids) : b.body);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(b.len ?? body.length + 8);
  h.write(b.type, 4, 'latin1');
  return Buffer.concat([h, body]);
}));
const find = (boxes, name) => {
  for (const b of boxes) {
    if (label(b) === name) return b;
    const r = b.kids && find(b.kids, name);
    if (r) return r;
  }
  return null;
};
/** The JPEG with `jumbf` in place of its APP11 segments, cut into packets of `chunk` bytes. */
function rebuild(jumbf, { chunk = 65000, z = (k) => k + 1 } = {}) {
  const out = [C.subarray(0, SEGS[0].at)];
  for (let o = 0, k = 0; o < jumbf.length; o += chunk, k++) {
    const head = Buffer.alloc(8);
    head.write('JP', 0, 'latin1');
    head.writeUInt16BE((SEGS[0].body[2] << 8) | SEGS[0].body[3], 2);
    head.writeUInt32BE(z(k), 4);
    const body = Buffer.concat([head, ...(o ? [jumbf.subarray(0, 8)] : []), jumbf.subarray(o, o + chunk)]);
    const m = Buffer.from([0xff, 0xeb, 0, 0]);
    m.writeUInt16BE(body.length + 2, 2);
    out.push(m, body);
  }
  out.push(C.subarray(SEGS.at(-1).end));
  return new Uint8Array(Buffer.concat(out));
}
/** The fixture with one change made to its box tree. */
const damaged = (change, opts) => {
  const t = tree();
  change(t);
  return rebuild(ser(t), opts);
};
const claim = (t) => find(t, 'c2pa.claim').kids[1];
const cbor = (hex, n = 1) => Buffer.from(hex.repeat(n), 'hex');
/** `n` superboxes, each inside the last, all from one buffer. */
function nested(n, outerLabel = 'x') {
  const d = Buffer.concat([Buffer.from('6332706100110010800000aa00389b71', 'hex'), Buffer.from([3]), Buffer.from(`${outerLabel}\0`, 'latin1')]);
  const step = 8 + 8 + d.length;
  const all = Buffer.alloc(n * step);
  for (let i = 0; i < n; i++) {
    const o = i * step;
    all.writeUInt32BE(all.length - o, o);
    all.write('jumb', o + 4, 'latin1');
    all.writeUInt32BE(8 + d.length, o + 8);
    all.write('jumd', o + 12, 'latin1');
    d.copy(all, o + 16);
  }
  return all;
}

/** Reads, finds and checks a hostile file: never throws, never better than not verified. */
async function check(b, { allow = ['error'] } = {}) {
  const info = await readFileInfo(b);
  assert.ok(fileFindings(info).length > 0);
  const r = await validate(b, 'jpeg', deps);
  assert.ok(allow.includes(r.state), `state ${r.state}: ${JSON.stringify(r)}`);
  const d = describe(r, info.c2pa?.generator);
  if (r.state === 'error') assert.equal(d.row, 'C2PA, not verified');
  return { info, r, d };
}

test('the untouched fixture still reads, so the damaged ones below test what they claim', T, async () => {
  const b = rebuild(ser(tree()));
  assert.deepEqual(b, C);
  assert.equal((await validate(b, 'jpeg', deps)).state, 'valid-untrusted');
});

const BOXES = {
  'a box of length 0 (to the end)': (t) => { claim(t).len = 0; },
  'a box shorter than its own header': (t) => { claim(t).len = 3; },
  'a box length past the end of the file': (t) => { claim(t).len = 0xfffffff0; },
  'an extended (XLBox) length of 2^63': (t) => { const b = claim(t); b.len = 1; b.raw = Buffer.concat([Buffer.from('7fffffffffffff00', 'hex'), b.body]); },
  'a manifest without its claim': (t) => { const m = t[0].kids[1]; m.kids = m.kids.filter((k) => label(k) !== 'c2pa.claim'); },
  'a manifest without its signature': (t) => { const m = t[0].kids[1]; m.kids = m.kids.filter((k) => label(k) !== 'c2pa.signature'); },
  'a store with no manifest': (t) => { t[0].kids = [t[0].kids[0]]; },
  'superboxes 20,000 deep among the assertions': (t) => { find(t, 'c2pa.assertions').kids.push({ type: 'jumb', raw: nested(20000).subarray(8) }); },
};
for (const [name, change] of Object.entries(BOXES)) {
  test(`JUMBF: ${name} is not verified`, T, () => check(damaged(change)));
}

test('JUMBF: a store that is only superboxes 20,000 deep is not verified', T, () => check(rebuild(nested(20000, 'c2pa'))));

const CLAIMS = {
  'a byte string claiming 2^64 bytes': cbor('a1617a5bffffffffffffff00'),
  'an array claiming 2^64 items': cbor('a1617a9bffffffffffffff00'),
  'an array claiming 2^32 items': cbor('a1617a9affffffff'),
  'arrays nested 200,000 deep': Buffer.concat([cbor('81', 200000), cbor('00')]),
  'maps nested 100,000 deep': Buffer.concat([cbor('a16161', 100000), cbor('00')]),
};
for (const [name, body] of Object.entries(CLAIMS)) {
  test(`CBOR claim: ${name} is not verified`, T, () => check(damaged((t) => { claim(t).body = body; })));
}

const ASSERTIONS = {
  'indefinite arrays nested 200,000 deep': Buffer.concat([cbor('9f', 200000), cbor('00')]),
  'tags nested 200,000 deep': Buffer.concat([cbor('c1', 200000), cbor('00')]),
  // {_ "actions": [_ {_ "action": 1(half-float infinity), (_ "a") } ] }
  'indefinite lengths, a tag and a half-float': cbor('bf67616374696f6e739fbf66616374696f6ec1f97c00ff7f6161ffffff'),
};
for (const [name, body] of Object.entries(ASSERTIONS)) {
  test(`CBOR actions: ${name} is not verified, and reads no AI or camera source`, T, async () => {
    const { r } = await check(damaged((t) => { find(t, 'c2pa.actions').kids[1].body = body; }));
    assert.equal(!!r.ai || !!r.capture, false);
  });
}

test('CBOR signature: arrays nested 200,000 deep are not verified', T, () => check(damaged((t) => { find(t, 'c2pa.signature').kids[1].body = Buffer.concat([cbor('81', 200000), cbor('00')]); })));

test('a duplicated manifest never reads as signed and intact', T, async () => {
  const { r } = await check(damaged((t) => { t[0].kids.push(structuredClone(t[0].kids[1])); }), { allow: ['error', 'changed', 'broken'] });
  assert.notEqual(r.state, 'trusted');
});

test('APP11 packets that all carry one sequence number keep one, and are not verified', T, async () => {
  const { info } = await check(rebuild(ser(tree()), { chunk: 1000, z: () => 7 }));
  assert.equal(info.c2pa.label, 'c2pa');
});

test('APP11 packets in reverse order, or cut 16 bytes at a time, never read as signed and intact', T, async () => {
  // More segments move the picture's bytes, so the fingerprint may not match.
  const j = ser(tree());
  await check(rebuild(j, { chunk: 4000, z: (k) => 1000 - k }), { allow: ['error', 'changed'] });
  await check(rebuild(j, { chunk: 16 }), { allow: ['error', 'changed'] });
});

// ---------- src/metadata.js alone, at sizes the validator never sees ----------

test('200,000 tiny APP11 packets, one per box instance, join quickly', T, () => {
  const segs = [];
  for (let i = 0; i < 200_000; i++) segs.push(Uint8Array.from([0x4a, 0x50, (i >> 8) & 255, i & 255, 0xff - (i >> 16), 0, 0, i & 255, 0, 0, 0, 1, ...Buffer.from('jumbc2pa')]));
  assert.ok(joinJumbf(segs).length > 0);
});

test('a JPEG of 700,000 header-only APP11 segments reads quickly', T, async () => {
  const parts = [Buffer.from([0xff, 0xd8])];
  for (let i = 0; i < 700_000; i++) parts.push(Buffer.from([0xff, 0xeb, 0, 10, 0x4a, 0x50, (i >> 8) & 255, i & 255, 0, 0, 0, 1]));
  parts.push(Buffer.from([0xff, 0xd9]));
  const info = await readFileInfo(new Uint8Array(Buffer.concat(parts)));
  assert.equal(info.c2pa.label, 'jumbf');
  assert.equal(info.c2pa.source, undefined, 'no "c2pa" in it: nothing to verify');
});

test('10 MB of "claim_generator" with broken string headers reads quickly and names no generator', T, async () => {
  const pat = Buffer.from('c2pa claim_generator\x7f', 'latin1');
  const big = Buffer.alloc(10_000_000);
  for (let o = 0; o + pat.length <= big.length; o += pat.length) pat.copy(big, o);
  const parts = [Buffer.from([0xff, 0xd8])];
  for (let o = 0, z = 1; o < big.length; o += 65000, z++) {
    // Later packets repeat the superbox header (LBox, TBox), as JPEG XT asks.
    const body = Buffer.concat([Buffer.from([0x4a, 0x50, 0, 1, 0, 0, z >> 8, z & 255]), Buffer.from(o ? [0, 0, 0, 0, 0x6a, 0x75, 0x6d, 0x62] : []), big.subarray(o, o + 65000)]);
    parts.push(Buffer.from([0xff, 0xeb, (body.length + 2) >> 8, (body.length + 2) & 255]), body);
  }
  parts.push(Buffer.from([0xff, 0xd9]));
  const info = await readFileInfo(new Uint8Array(Buffer.concat(parts)));
  assert.equal(info.c2pa.label, 'c2pa');
  assert.equal(info.c2pa.generator, null);
});

// ---------- strings that reach the words ----------

test('a generator hint with control and direction characters is cleaned before it shows', T, async () => {
  const t = tree();
  const c = claim(t).body;
  const at = c.indexOf('make_test_images/');
  c.write('\u202eevil\u0007', at, 'utf8'); // 8 bytes over 8: the string header still fits
  const info = await readFileInfo(rebuild(ser(t)));
  assert.ok(info.c2pa.generator);
  assert.doesNotMatch(info.c2pa.generator, /[\u0000-\u001f‮]/);
});

test('bug: failure codes from the validator are cleaned and clipped before they reach the words', () => {
  const code = `bad‮\u0007${'x'.repeat(5000)}`;
  const r = mapResult({
    active_manifest: 'm',
    manifests: { m: { assertions: [] } },
    validation_state: 'Invalid',
    validation_results: { activeManifest: { failure: [{ code }, { code: '​' }] } },
  });
  assert.equal(r.state, 'error');
  assert.equal(r.codes.length, 2, 'a code that cleans to nothing still counts as a failure');
  const text = describe(r).finding.text;
  assert.doesNotMatch(text, /[\u0000-\u001f‮​]/);
  assert.ok(text.length < 600, `${text.length} characters`);
});

test('no unhandled rejection was left by any case', async () => {
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(rejections, []);
});
