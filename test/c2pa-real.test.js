// The C2PA check end to end, in Node, with the vendored validator and a real
// signed file: test/fixtures/c2pa/C.jpg, from the c2pa-rs test fixtures
// (github.com/contentauth/c2pa-rs, sdk/tests/fixtures/C.jpg, MIT OR
// Apache-2.0). It is signed with the C2PA test certificates, which are on no
// trust list, so as shipped it reads 'valid-untrusted'; with its own test CA
// passed as an anchor it reads 'trusted' (or 'interim' through the second
// list). One byte changed in the picture gives 'changed', one in the claim
// 'broken'.
//
// Node has no Worker, so the library's inline worker runs in this thread
// through a small stand-in (FakeWorker below), with fetch replaced by one
// that records any call. FileReaderSync, which Safari and Chrome give
// workers, is stood in for the same way.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { validate, describe, LIB, TRUST } from '../src/c2pa.js';
import { readFileInfo, fileFindings, fileRows, verifyCredentials } from '../src/metadata.js';

const root = new URL('../', import.meta.url);
const bytes = (p) => new Uint8Array(readFileSync(new URL(p, root)));
const C = bytes('test/fixtures/c2pa/C.jpg');

const fetched = [];
class FakeWorker extends EventTarget {
  constructor(url) {
    super();
    const m = /^data:text\/javascript;charset=utf-8,(.*)$/s.exec(String(url));
    if (!m) throw new Error('the stand-in runs data: workers only');
    const inner = new EventTarget();
    const blobs = new Map();
    inner.postMessage = (data) => queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data })));
    this.postMessage = async (data) => {
      for (const a of data?.args || []) if (a instanceof Blob) blobs.set(a, await a.arrayBuffer());
      inner.dispatchEvent(new MessageEvent('message', { data }));
    };
    this.terminate = () => { this.terminated = true; };
    inner.Blob = Blob;
    const FileReaderSync = class { readAsArrayBuffer(b) { return blobs.get(b).slice(0); } };
    const fetch = (...a) => { fetched.push(a); return Promise.reject(new TypeError('no network')); };
    new Function('self', 'fetch', 'FileReaderSync', decodeURIComponent(m[1]))(inner, fetch, FileReaderSync);
  }
}
const hadWorker = globalThis.Worker;
globalThis.Worker = FakeWorker;
after(() => { globalThis.Worker = hadWorker; });

// The loader's browser pieces, served from the repository.
const BASE = 'https://example.test/app/';
function deps(extra = {}) {
  const store = new Map();
  return {
    base: BASE,
    fresh: true,
    fetch: async (u) => {
      fetched.push(['loader', u]);
      return new Response(readFileSync(new URL(u.slice(BASE.length), root)));
    },
    caches: { open: async () => ({ match: async (u) => (store.has(u) ? new Response(store.get(u)) : undefined), put: async (u, r) => { store.set(u, new Uint8Array(await r.arrayBuffer())); }, delete: async (u) => store.delete(u) }) },
    importModule: () => import('../vendor/c2pa-web/c2pa-web.js'),
    ...extra,
  };
}

/** The file's signing chain, read from its manifest: [signer, intermediate CA]. */
function chainOf(b) {
  const out = [];
  const buf = Buffer.from(b);
  for (let i = 0; i < buf.length - 4; i++) {
    if (buf[i] !== 0x30 || buf[i + 1] !== 0x82) continue;
    const len = buf.readUInt16BE(i + 2);
    if (len < 300 || i + 4 + len > buf.length) continue;
    try {
      const c = new X509Certificate(buf.subarray(i, i + 4 + len));
      out.push(c);
      i += 3 + len;
    } catch { /* not a certificate */ }
  }
  return out;
}

test('the shipped file reads as signed and intact, signer not on the trust list, with no network use', async () => {
  fetched.length = 0;
  const r = await validate(C, 'jpeg', deps());
  assert.equal(r.state, 'valid-untrusted');
  assert.deepEqual(r.codes, ['signingCredential.untrusted']);
  assert.equal(r.signer, 'C2PA Test Signing Cert');
  assert.match(r.generator, /^make_test_images/);
  // Only the loader's own three files, from this site; nothing from the worker.
  assert.deepEqual(fetched.map((f) => f[1]), [LIB.module, LIB.wasm, TRUST.path].map((p) => BASE + p));
  assert.ok(fetched.every((f) => f[0] === 'loader'), 'the validator itself fetched nothing');
  const d = describe(r);
  assert.equal(d.finding.status, 'info');
  assert.match(d.finding.text, /isn't on the C2PA trust list this app carries \(snapshot of \d+ \w{3} 20\d\d\)/);
});

test('one changed byte in the picture reads as changed after signing', async () => {
  const b = C.slice();
  b[b.length - 200] ^= 1;
  const r = await validate(b, 'jpeg', deps());
  assert.equal(r.state, 'changed');
  assert.ok(r.codes.includes('assertion.dataHash.mismatch'));
  assert.equal(describe(r).finding.status, 'lead');
});

test('one changed byte in the claim reads as a broken signature', async () => {
  const b = C.slice();
  const at = Buffer.from(b).indexOf('make_test_images/');
  assert.ok(at > 0);
  b[at + 2] ^= 0x20;
  const r = await validate(b, 'jpeg', deps());
  assert.equal(r.state, 'broken');
  assert.ok(r.codes.includes('claimSignature.mismatch'));
});

test('with its own test CA as an anchor it is trusted; on the interim list only, interim', async () => {
  const [, ca] = chainOf(C);
  assert.ok(ca?.ca, 'found the intermediate CA in the manifest');
  const real = JSON.parse(readFileSync(new URL(TRUST.path, root), 'utf8'));
  const withCa = (where) => {
    const lists = structuredClone(real.lists);
    lists[where].pem += ca.toString();
    const body = Buffer.from(JSON.stringify({ ...real, lists }));
    return body;
  };
  for (const [where, state] of [['official', 'trusted'], ['interim', 'interim']]) {
    const body = withCa(where);
    const d = deps({
      trust: { ...TRUST, bytes: body.length, sha256: null },
      digest: async () => null, // as without crypto.subtle: sizes only
      fetch: async (u) => new Response(u.endsWith(TRUST.path) ? body : readFileSync(new URL(u.slice(BASE.length), root))),
    });
    const r = await validate(C, 'jpeg', d);
    assert.equal(r.state, state, `${where}: ${JSON.stringify(r)}`);
  }
});

test('metadata.js runs the check for a file with credentials and words the finding from it', async () => {
  const info = await readFileInfo(C);
  assert.equal(info.c2pa.label, 'c2pa');
  assert.ok(info.c2pa.source, 'the bytes wait for the check');
  assert.ok(!Object.keys(info.c2pa).includes('source'), 'unlisted, so never walked or copied');
  assert.match(fileFindings(info).find((x) => /content credentials/.test(x.text)).text, /present, not verified/);
  // The real loader would fetch from this site; here the module is told where.
  const { checkCredentials } = await import('../src/c2pa.js');
  await checkCredentials(info.c2pa, info.format, deps());
  assert.equal(info.c2pa.source, null, 'the bytes are let go');
  const item = fileFindings(info).find((x) => /content credentials/.test(x.text));
  assert.equal(item.status, 'info');
  assert.match(item.text, /signed by “C2PA Test Signing Cert”; the signature is intact/);
  assert.equal(Object.fromEntries(fileRows(info)).Credentials, 'C2PA, signed by C2PA Test Signing Cert (not on the trust list)');
  assert.equal(verifyCredentials(info), null, 'checked once');
});
