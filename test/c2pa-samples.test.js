// The C2PA check on two real AI images from Wikimedia Commons, signed by
// their makers' production certificates (see test/fixtures/c2pa/README.md):
//
// - openai-gpt-image-2.5-oktoberfest.png, signed by OpenAI Media Service,
//   chains to the Trufo C2PA Root CA on the official C2PA trust list:
//   'trusted', declared AI-generated, so a strong lead.
// - microsoft-shrimp-jesus.jpg (Bing Image Creator, 2024), signed by
//   Microsoft, chains to a root on the frozen interim trust list only, and
//   its DigiCert time stamp keeps it valid although the certificate expired
//   in 2024: 'interim'.
//
// The validator runs as in test/c2pa-real.test.js. c2pa-web has no setting
// for the verification time, so the stand-in worker below gets a clock of
// its own: the library's only time source is Date.now() inside its worker
// code, which here sees `Date` fixed at AT. That pins the OpenAI result,
// whose signing certificate expires on 2027-03-24 and whose time stamp comes
// from OpenAI's own time-stamp service, which is not on the C2PA TSA list.
// So after that date the real clock gives 'valid-untrusted' with
// signingCredential.expired; one test checks that reading at a pinned date
// after it, and one runs on the real clock and accepts either reading, so
// the suite never starts failing on a date.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { validate, describe } from '../src/c2pa.js';
import { readFileInfo, fileFindings, fileRows } from '../src/metadata.js';
import { plainCard } from '../src/cards.js';

const root = new URL('../', import.meta.url);
const bytes = (p) => new Uint8Array(readFileSync(new URL(p, root)));
const OPENAI = bytes('test/fixtures/c2pa/openai-gpt-image-2.5-oktoberfest.png');
const MICROSOFT = bytes('test/fixtures/c2pa/microsoft-shrimp-jesus.jpg');

const PINNED = Date.parse('2026-12-13T12:00:00Z');
const OPENAI_EXPIRES = Date.parse('2027-03-24T00:00:00Z');
let AT = PINNED; // null: the real clock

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
    this.terminate = () => {};
    inner.Blob = Blob;
    const FileReaderSync = class { readAsArrayBuffer(b) { return blobs.get(b).slice(0); } };
    const fetch = () => Promise.reject(new TypeError('no network'));
    const at = AT;
    const Clock = at === null ? Date : class extends Date {
      constructor(...a) { if (a.length) super(...a); else super(at); }
      static now() { return at; }
    };
    new Function('self', 'fetch', 'FileReaderSync', 'Date', decodeURIComponent(m[1]))(inner, fetch, FileReaderSync, Clock);
  }
}
const hadWorker = globalThis.Worker;
globalThis.Worker = FakeWorker;
after(() => { globalThis.Worker = hadWorker; });

const BASE = 'https://example.test/app/';
function deps() {
  const store = new Map();
  return {
    base: BASE,
    fresh: true,
    fetch: async (u) => new Response(readFileSync(new URL(u.slice(BASE.length), root))),
    caches: { open: async () => ({ match: async (u) => (store.has(u) ? new Response(store.get(u)) : undefined), put: async (u, r) => { store.set(u, new Uint8Array(await r.arrayBuffer())); }, delete: async (u) => store.delete(u) }) },
    importModule: () => import('../vendor/c2pa-web/c2pa-web.js'),
  };
}
async function at(when, fn) {
  const was = AT;
  AT = when;
  try { return await fn(); } finally { AT = was; }
}

test('the fixtures are the files the README names', () => {
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(OPENAI), 'a981a55b152c2f0e7a5d03e5bec7df0baed62d561d8b21644289255fc69136e0');
  assert.equal(sha(MICROSOFT), '79fee3b09fd15ea1267eb2b450d45e4c27c9019bfc1f296b0b40a1590a0f77c8');
  const readme = readFileSync(new URL('test/fixtures/c2pa/README.md', root), 'utf8');
  for (const s of [sha(OPENAI), sha(MICROSOFT)]) assert.ok(readme.includes(s), `README lists ${s}`);
});

test('OpenAI GPT Image 2.5 PNG: trusted, AI-generated, a strong lead (clock pinned before the certificate expires)', async () => {
  const r = await validate(OPENAI, 'png', deps());
  assert.deepEqual(
    { state: r.state, signer: r.signer, generator: r.generator, codes: r.codes, ai: r.ai, partAi: r.partAi, capture: r.capture },
    { state: 'trusted', signer: 'OpenAI OpCo, LLC', generator: 'OpenAI Media Service API', codes: [], ai: true, partAi: false, capture: false },
  );
  const d = describe(r);
  assert.equal(d.finding.status, 'lead');
  assert.ok(d.covers);
  assert.equal(d.finding.card.summary, 'Signed by OpenAI OpCo, LLC as AI-generated; the signature checks out.');
  assert.match(d.finding.text, /^Lead: the file's content credentials say it was made by AI and are signed by “OpenAI OpCo, LLC”, a signer on the C2PA trust list \(snapshot of \d+ \w{3} 20\d\d\)\./);
  assert.match(d.finding.text, /They name “OpenAI Media Service API”\./);
  assert.match(d.finding.text, /the strongest sign of AI the file itself can give/);
  assert.equal(d.row, 'C2PA, signed by OpenAI OpCo, LLC, says AI-generated, signature checks out');
});

test('OpenAI PNG through metadata.js: the File card leads with the signed AI claim', async () => {
  const info = await readFileInfo(OPENAI);
  assert.equal(info.format, 'png');
  assert.ok(info.c2pa?.source, 'the C2PA box is found and the bytes wait for the check');
  const { checkCredentials } = await import('../src/c2pa.js');
  await checkCredentials(info.c2pa, info.format, deps());
  const items = fileFindings(info);
  const lead = items.find((x) => /content credentials/.test(x.text));
  assert.equal(lead.status, 'lead');
  assert.equal(items.filter((x) => x.status === 'lead' && /C2PA|credentials/i.test(x.text)).length, 1, 'one lead, from the check');
  assert.equal(plainCard('file', [{ check: 'file', ...lead }]).summary, 'Signed by OpenAI OpCo, LLC as AI-generated; the signature checks out.');
  assert.equal(Object.fromEntries(fileRows(info)).Credentials, 'C2PA, signed by OpenAI OpCo, LLC, says AI-generated, signature checks out');
});

test('Microsoft Bing Image Creator JPEG: interim list only, AI-generated, a note', async () => {
  const r = await validate(MICROSOFT, 'jpeg', deps());
  assert.deepEqual(
    { state: r.state, signer: r.signer, generator: r.generator, codes: r.codes, ai: r.ai },
    { state: 'interim', signer: 'Microsoft Corporation', generator: 'Microsoft Responsible AI Image Provenance 1.0', codes: [], ai: true },
  );
  const d = describe(r);
  assert.equal(d.finding.status, 'info');
  assert.ok(!d.covers);
  assert.equal(d.finding.card.summary, 'Signed by Microsoft Corporation; trusted only through the older interim list.');
  assert.match(d.finding.text, /signed by “Microsoft Corporation”; the signature is intact and the file has not changed since signing\./);
  assert.match(d.finding.text, /They say it was made by AI\./);
  assert.match(d.finding.text, /older interim trust list, frozen at the start of 2026, not the current C2PA trust list/);
  assert.equal(d.row, 'C2PA, signed by Microsoft Corporation (interim trust list only)');
  // Its DigiCert time stamp is trusted, so the expired certificate never matters.
  assert.equal((await at(Date.parse('2035-01-01T00:00:00Z'), () => validate(MICROSOFT, 'jpeg', deps()))).state, 'interim');
});

test('OpenAI PNG after its certificate expired: intact, but the signer cannot be confirmed (and is not called off the list)', async () => {
  const r = await at(Date.parse('2027-06-01T12:00:00Z'), () => validate(OPENAI, 'png', deps()));
  assert.equal(r.state, 'valid-untrusted');
  assert.deepEqual([...r.codes].sort(), ['signingCredential.expired', 'signingCredential.untrusted']);
  assert.equal(r.signer, 'OpenAI OpCo, LLC');
  assert.ok(r.ai);
  const d = describe(r);
  assert.equal(d.finding.status, 'info');
  assert.equal(d.finding.card.summary, "Signed and intact, but the certificate has expired, so the signer can't be confirmed.");
  assert.doesNotMatch(d.finding.text + d.finding.card.body.join(' '), /isn't on the C2PA trust list/);
  assert.match(d.finding.text, /whether the signer is on the C2PA trust list \(snapshot of [^)]+\) can't be confirmed/);
  assert.equal(d.row, 'C2PA, signed by OpenAI OpCo, LLC (certificate expired, signer not confirmed)');
});

test('OpenAI PNG on the real clock: trusted until 2027-03-24, then valid-untrusted with signingCredential.expired', async () => {
  // Accepts either reading so the suite doesn't start failing on that date.
  const r = await at(null, () => validate(OPENAI, 'png', deps()));
  assert.equal(r.signer, 'OpenAI OpCo, LLC');
  if (r.state === 'trusted') {
    assert.ok(Date.now() < OPENAI_EXPIRES + 86400e3, 'trusted only while the certificate is current');
    assert.deepEqual(r.codes, []);
  } else {
    assert.ok(Date.now() > OPENAI_EXPIRES - 86400e3, `${JSON.stringify(r)} before the certificate expired`);
    assert.equal(r.state, 'valid-untrusted');
    assert.ok(r.codes.includes('signingCredential.expired'), JSON.stringify(r.codes));
  }
});

test('one flipped byte in the OpenAI picture data reads as changed', async () => {
  const b = OPENAI.slice();
  const view = Buffer.from(b.buffer);
  const idat = view.indexOf('IDAT', 8, 'latin1');
  assert.ok(idat > 0, 'found the first IDAT chunk');
  b[idat + 4 + 1000] ^= 0x01;
  const r = await validate(b, 'png', deps());
  assert.equal(r.state, 'changed', JSON.stringify(r));
  assert.ok(r.codes.includes('assertion.dataHash.mismatch'), JSON.stringify(r.codes));
  const d = describe(r);
  assert.equal(d.finding.status, 'lead');
  assert.equal(d.finding.card.summary, 'The file was changed after its credentials were signed.');
  assert.match(d.finding.text, /The credentials say it was made by AI, but as they no longer match the file, that is only a hint\./);
});
