// The C2PA check (src/c2pa.js): how the validator's status codes become a
// result, the words for each result, the loader's size and hash checks and
// its cache, the rule that nothing loads for a file without credentials, and
// the vendored files themselves. The validator runs for real in
// test/c2pa-real.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { mapResult, describe, loadValidator, validatorCached, settingsFor, listDate, LIB, TRUST, CACHE_NAME } from '../src/c2pa.js';
import { fileFindings, fileRows, verifyCredentials } from '../src/metadata.js';
import { plainCard } from '../src/cards.js';
import { fileKey } from '../src/plain.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ---------- status codes to a result ----------

const AI = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia';
const CAMERA = 'http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture';
/** A manifest store as Reader.manifestStore() gives it. */
function store({ state = 'Valid', failure = [], source = null, issuer = 'OpenAI', gen = 'ChatGPT', legacy = false } = {}) {
  const m = {
    claim_generator_info: [{ name: gen }],
    signature_info: { issuer, common_name: 'Signer' },
    assertions: source ? [{ label: 'c2pa.actions.v2', data: { actions: [{ action: 'c2pa.created', digitalSourceType: source }] } }] : [],
  };
  const codes = failure.map((code) => ({ code, url: 'self#jumbf=/c2pa/x/c2pa.signature' }));
  return {
    active_manifest: 'urn:x',
    manifests: { 'urn:x': m },
    validation_state: state,
    ...(legacy ? { validation_status: codes } : { validation_results: { activeManifest: { success: [], informational: [], failure: codes } } }),
  };
}

test('the validation state and failure codes map to the six results', () => {
  const cases = [
    [store({ state: 'Trusted' }), 'trusted'],
    [store({ state: 'Valid', failure: ['signingCredential.untrusted'] }), 'valid-untrusted'],
    [store({ state: 'Invalid', failure: ['signingCredential.expired'] }), 'valid-untrusted'],
    [store({ state: 'Invalid', failure: ['assertion.dataHash.mismatch'] }), 'changed'],
    [store({ state: 'Invalid', failure: ['signingCredential.untrusted', 'assertion.bmffHash.mismatch'] }), 'changed'],
    [store({ state: 'Invalid', failure: ['assertion.boxesHash.mismatch'] }), 'changed'],
    [store({ state: 'Invalid', failure: ['claimSignature.mismatch'] }), 'broken'],
    [store({ state: 'Invalid', failure: ['assertion.hashedURI.mismatch'] }), 'broken'],
    [store({ state: 'Invalid', failure: ['assertion.dataHash.mismatch'], legacy: true }), 'changed'],
    [store({ state: 'Invalid', failure: ['general.error'] }), 'error'],
    [store({ state: 'Invalid', failure: ['algorithm.unsupported'] }), 'error'],
    [store({ state: 'Invalid', failure: ['claim.malformed'] }), 'error'],
    [{ manifests: {}, validation_state: 'Invalid' }, 'error'],
    [null, 'error'],
  ];
  for (const [s, want] of cases) assert.equal(mapResult(s).state, want, JSON.stringify(s?.validation_results ?? s));
});

test('a checker failure never reads as tampering: only hash and signature mismatches do', () => {
  const others = ['general.error', 'algorithm.unsupported', 'claim.malformed', 'claimSignature.missing', 'signingCredential.invalid',
    'signingCredential.revoked', 'assertion.missing', 'manifest.inaccessible', 'hardBindings.missing', 'timeStamp.malformed', 'made.up.code'];
  for (const code of others) {
    const r = mapResult(store({ state: 'Invalid', failure: [code] }));
    assert.equal(r.state, 'error', code);
    const d = describe(r);
    assert.equal(d.finding.status, 'info', code);
    assert.match(d.finding.text, /present, not verified/, code);
    assert.match(d.finding.text, /isn't counted against the file/, code);
    assert.ok(!d.finding.card, 'the File card keeps its usual words');
  }
});

test('AI and camera source types, the signer and the generator are read, and cleaned', () => {
  const ai = mapResult(store({ state: 'Trusted', source: AI }));
  assert.deepEqual([ai.ai, ai.capture, ai.signer, ai.generator], [true, false, 'OpenAI', 'ChatGPT']);
  const cam = mapResult(store({ state: 'Trusted', source: CAMERA, issuer: 'Google LLC', gen: 'Pixel Camera' }));
  assert.deepEqual([cam.ai, cam.capture], [false, true]);
  const nasty = mapResult(store({ issuer: 'Evil‮Corp\u0000', gen: 'x'.repeat(500) }));
  assert.equal(nasty.signer, 'EvilCorp', 'direction and control characters are removed');
  assert.ok(nasty.generator.length <= 60);
});

// ---------- words ----------

const keyOf = (d) => fileKey(d.finding.text);

test('a trusted AI manifest is a strong lead, and its card says so in plain words', () => {
  const d = describe(mapResult(store({ state: 'Trusted', source: AI })));
  assert.equal(d.finding.status, 'lead');
  assert.equal(d.finding.card.summary, 'Signed by OpenAI as AI-generated; the signature checks out.');
  assert.match(d.finding.text, /signed by “OpenAI”, a signer on the C2PA trust list \(snapshot of 26 Nov 2026\)/);
  assert.match(d.finding.text, /has not changed since it was signed/);
  assert.equal(keyOf(d), 'c2pa');
  assert.ok(d.covers);
  const card = plainCard('file', [{ check: 'file', ...d.finding }]);
  assert.equal(card.status, 'lead');
  assert.equal(card.summary, d.finding.card.summary);
});

test('a composite AI source type is worded as partly AI-generated', () => {
  const r = mapResult(store({ state: 'Trusted', source: 'http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia', issuer: 'Adobe Inc.', gen: 'Adobe Photoshop' }));
  assert.deepEqual([r.ai, r.partAi], [true, true]);
  const d = describe(r);
  assert.equal(d.finding.card.summary, 'Signed by Adobe Inc. as partly AI-generated; the signature checks out.');
  assert.match(d.finding.text, /say AI made part of it/);
  assert.equal(mapResult(store({ state: 'Trusted', source: AI })).partAi, false);
});

test('a trusted camera manifest is a note that says where the file came from, not that the scene is real', () => {
  const d = describe(mapResult(store({ state: 'Trusted', source: CAMERA, issuer: 'Google LLC', gen: 'Pixel Camera' })));
  assert.equal(d.finding.status, 'info');
  assert.equal(d.finding.card.summary, 'Signed by Google LLC as a camera photo; the signature checks out.');
  assert.match(d.finding.text, /doesn't prove the scene was real/);
  assert.match(d.finding.card.body.join(' '), /doesn't prove the scene was real/);
  assert.equal(keyOf(d), 'c2pa');
  // Alone it heads the File card; after an editor lead it is one more line.
  assert.equal(plainCard('file', [{ check: 'file', ...d.finding }]).summary, d.finding.card.summary);
  const editor = { check: 'file', status: 'lead', text: 'Lead: XMP CreatorTool names an editor, "Adobe Photoshop".' };
  const both = plainCard('file', [editor, { check: 'file', ...d.finding }]);
  assert.equal(both.summary, 'The file names an editing app.');
  assert.equal(both.body.at(-1), 'Its content credentials are signed by “Google LLC” and check out.');
});

test('a checked manifest that names no generator does not borrow the raw-file name as its own', () => {
  // The hint is the store's first claim generator, read from the raw box; in
  // an edited file that is an earlier manifest's, not the signed one's.
  const bare = (s) => { delete s.manifests['urn:x'].claim_generator_info; return s; };
  for (const st of [
    store({ state: 'Trusted' }),
    store({ state: 'Trusted', source: AI }),
    store({ state: 'Trusted', source: CAMERA }),
    store({ state: 'Valid', failure: ['signingCredential.untrusted'] }),
    store({ state: 'Invalid', failure: ['assertion.dataHash.mismatch'] }),
  ]) {
    const r = mapResult(bare(st));
    assert.equal(r.generator, null);
    const d = describe(r, 'Leica M11');
    const all = [d.finding.text, ...(d.finding.card?.body || []), d.finding.card?.also || ''].join(' ');
    assert.doesNotMatch(all, /Leica M11/, `${r.state}: ${all}`);
  }
  // The signed manifest's own name is still given.
  assert.match(describe(mapResult(store({ state: 'Trusted', gen: 'Adobe Photoshop' })), 'Leica M11').finding.text, /They name “Adobe Photoshop”\./);
});

test('changed after signing and a broken signature are leads that do not accuse', () => {
  const ch = describe(mapResult(store({ state: 'Invalid', failure: ['assertion.dataHash.mismatch'] })));
  assert.equal(ch.finding.status, 'lead');
  assert.equal(ch.finding.card.summary, 'The file was changed after its credentials were signed.');
  assert.match(ch.finding.text, /copied from another file/);
  assert.match(ch.finding.card.body.join(' '), /not proof of a fake/);
  const br = describe(mapResult(store({ state: 'Invalid', failure: ['claimSignature.mismatch'] })));
  assert.equal(br.finding.status, 'lead');
  assert.match(br.finding.text, /doesn't say the picture was edited/);
  for (const d of [ch, br]) {
    assert.equal(keyOf(d), 'c2pa');
    assert.doesNotMatch(d.finding.text + d.finding.card.body.join(' '), /tamper|forged/i);
  }
});

test('an unknown signer and interim trust are notes with clear words', () => {
  const un = describe(mapResult(store({ state: 'Valid', failure: ['signingCredential.untrusted'], issuer: 'Some Lab' })));
  assert.equal(un.finding.status, 'info');
  assert.equal(un.finding.card.summary, "Signed, but the signer can't be confirmed.");
  assert.match(un.finding.text, /isn't on the C2PA trust list this app carries/);
  assert.match(un.finding.text, /a claim, not a fact/);
  assert.ok(!un.covers, 'the generator hint stays a lead of its own');
  const it = describe({ ...mapResult(store({ state: 'Trusted', issuer: 'Microsoft' })), state: 'interim' });
  assert.equal(it.finding.status, 'info');
  assert.match(it.finding.text, /older interim trust list, frozen at the start of 2026, not the current C2PA trust list/);
  assert.equal(it.row, 'C2PA, signed by Microsoft (interim trust list only)');
  const exp = describe(mapResult(store({ state: 'Invalid', failure: ['signingCredential.expired'] })));
  assert.match(exp.finding.text, /dates can't be confirmed/);
  for (const d of [un, it, exp]) assert.equal(keyOf(d), 'c2pa');
});

test('when the check cannot run, the unverified reading stays, with the reason', () => {
  for (const reason of ['offline', 'unsupported', 'failed', 'none']) {
    const d = describe({ state: 'error', reason, codes: [] }, 'Adobe Photoshop');
    assert.equal(d.finding.status, 'info');
    assert.match(d.finding.text, /^File: content credentials \(C2PA\) present, not verified\./);
    assert.match(d.finding.text, /The claim names “Adobe Photoshop”\./);
    assert.equal(d.row, 'C2PA, not verified');
  }
  assert.match(describe({ state: 'error', reason: 'offline', codes: [] }).finding.text, /one-time download of about 3.4 MB from this site/);
});

test('a checked manifest replaces the generator hint read from the same box', () => {
  const info = {
    format: 'jpeg', exif: { make: 'X' }, xmp: null, text: [], editors: [],
    generators: [{ where: 'C2PA claim generator', name: 'ChatGPT', text: 'ChatGPT' }],
    c2pa: { label: 'c2pa', generator: 'ChatGPT', check: describe(mapResult(store({ state: 'Trusted', source: AI }))) },
  };
  const items = fileFindings(info);
  assert.equal(items.filter((x) => x.status === 'lead').length, 1, 'one lead, from the check');
  assert.match(items.find((x) => x.status === 'lead').text, /made by AI and are signed by “OpenAI”/);
  assert.match(Object.fromEntries(fileRows(info)).Credentials, /^C2PA, signed by OpenAI, says AI-generated, signature checks out$/);
  // An unknown signer does not: the hint keeps its own lead.
  info.c2pa.check = describe(mapResult(store({ state: 'Valid', failure: ['signingCredential.untrusted'] })));
  assert.ok(fileFindings(info).some((x) => x.status === 'lead' && /points to an image generator/.test(x.text)));
});

test('the trust list date is written out in words', () => {
  assert.equal(listDate('2026-11-26'), '26 Nov 2026');
  assert.equal(listDate(''), 'unknown date');
});

// ---------- loading only when a file has credentials ----------

test('nothing is loaded for a file without a C2PA box', () => {
  assert.equal(verifyCredentials(null), null);
  assert.equal(verifyCredentials({ format: 'jpeg', c2pa: null }), null);
  // A JUMBF box that is not C2PA never gets the file's bytes, so no check.
  assert.equal(verifyCredentials({ format: 'jpeg', c2pa: { label: 'jumbf' } }), null);
  // The module is named in one place only: verifyCredentials, in src/metadata.js.
  const meta = read('src/metadata.js');
  const hits = [...meta.matchAll(/import\('\.\/c2pa\.js'\)/g)];
  assert.equal(hits.length, 1);
  const fn = meta.slice(meta.indexOf('export function verifyCredentials'), meta.indexOf('\n}\n', meta.indexOf('export function verifyCredentials')));
  assert.match(fn, /import\('\.\/c2pa\.js'\)/);
  assert.match(fn, /if \(!c\?\.source/);
  assert.match(meta, /if \(info\.c2pa\?\.label === 'c2pa'\) Object\.defineProperty\(info\.c2pa, 'source'/);
  for (const f of readdirSync(new URL('src/', root)).filter((x) => x.endsWith('.js') && x !== 'c2pa.js' && x !== 'metadata.js')) {
    assert.doesNotMatch(read(`src/${f}`), /c2pa\.js'|vendor\/c2pa/, `src/${f} must not load the C2PA check`);
  }
  assert.doesNotMatch(read('index.html'), /c2pa/i, 'not preloaded');
});

// ---------- the loader ----------

const BASE = 'https://example.test/app/';
const u = (p) => new URL(p, BASE).href;
const MOD = new TextEncoder().encode('export const ok = 1;');
const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const TR = new TextEncoder().encode(JSON.stringify({ lists: { official: { pem: 'A' }, tsa: { pem: 'B' }, interim: { pem: 'C' } } }));
const TINY = {
  lib: { module: 'v/m.js', moduleBytes: MOD.length, moduleSha256: sha(MOD), wasm: 'v/w.wasm', wasmBytes: WASM.length, wasmSha256: sha(WASM) },
  trust: { path: 'v/t.json', bytes: TR.length, sha256: sha(TR) },
};

function fakeCaches(seed = {}) {
  const store = new Map(Object.entries(seed));
  const cache = {
    match: async (url) => (store.has(url) ? new Response(store.get(url).slice()) : undefined),
    put: async (url, res) => { store.set(url, new Uint8Array(await res.arrayBuffer())); },
    delete: async (url) => store.delete(url),
  };
  return { store, has: async (n) => n === CACHE_NAME && store.size > 0, open: async (n) => { assert.equal(n, CACHE_NAME); return cache; } };
}

function setup({ files = {}, cached = {} } = {}) {
  const calls = [];
  const served = { [u('v/m.js')]: MOD, [u('v/w.wasm')]: WASM, [u('v/t.json')]: TR, ...files };
  const caches = fakeCaches(cached);
  const out = { calls, caches, imported: 0, compiled: null };
  out.deps = {
    fetch: async (url) => { calls.push(url); return new Response(served[url].slice()); },
    caches,
    digest: async (b) => sha(b),
    importModule: async () => { out.imported++; return { lib: true }; },
    compile: async (b) => { out.compiled = [...b]; return { module: true }; },
    ...TINY,
  };
  return out;
}

test('a first load downloads the three files from this site, checks them and keeps them', async () => {
  const s = setup();
  const v = await loadValidator(BASE, s.deps);
  assert.deepEqual(s.calls, [u('v/m.js'), u('v/w.wasm'), u('v/t.json')]);
  assert.equal(v.cached, false);
  assert.deepEqual(s.compiled, [...WASM]);
  assert.equal(v.trust.official.pem, 'A');
  for (const p of ['v/m.js', 'v/w.wasm', 'v/t.json']) assert.ok(s.caches.store.has(u(p)), `${p} kept`);
  // The second load needs no network.
  const again = setup({ cached: Object.fromEntries(s.caches.store) });
  const v2 = await loadValidator(BASE, again.deps);
  assert.deepEqual(again.calls, []);
  assert.equal(v2.cached, true);
});

test('a download of the wrong size or with the wrong hash is refused, never run and not kept', async () => {
  const short = setup({ files: { [u('v/w.wasm')]: WASM.slice(0, 5) } });
  await assert.rejects(loadValidator(BASE, short.deps), (e) => e.reason === 'offline');
  assert.equal(short.compiled, null);
  assert.ok(!short.caches.store.has(u('v/w.wasm')));
  const bad = WASM.slice();
  bad[7] = 9;
  const wrong = setup({ files: { [u('v/w.wasm')]: bad } });
  await assert.rejects(loadValidator(BASE, wrong.deps), (e) => e.reason === 'failed');
  assert.equal(wrong.compiled, null);
  assert.ok(!wrong.caches.store.has(u('v/w.wasm')));
  const evil = new TextEncoder().encode('export const ok = 2;');
  const mod = setup({ files: { [u('v/m.js')]: evil } });
  await assert.rejects(loadValidator(BASE, mod.deps), (e) => e.reason === 'failed');
  assert.equal(mod.imported, 0, 'a module with the wrong hash is never imported');
});

test('a damaged cached copy is dropped and downloaded again; offline, the reason is offline', async () => {
  const bad = WASM.slice();
  bad[0] = 1;
  const s = setup({ cached: { [u('v/w.wasm')]: bad, [u('v/m.js')]: MOD, [u('v/t.json')]: TR } });
  await loadValidator(BASE, s.deps);
  assert.deepEqual(s.calls, [u('v/w.wasm')]);
  assert.deepEqual([...s.caches.store.get(u('v/w.wasm'))], [...WASM]);
  const off = setup();
  off.deps.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(loadValidator(BASE, off.deps), (e) => e.reason === 'offline');
});

test('validatorCached says whether the shipped files are already kept', async () => {
  assert.equal(await validatorCached(BASE, { caches: fakeCaches() }), false);
  const note = `${LIB.moduleSha256} ${LIB.wasmSha256} ${TRUST.sha256}`;
  assert.equal(await validatorCached(BASE, { caches: fakeCaches({ [u('vendor/c2pa-checked')]: new TextEncoder().encode(note) }) }), true);
  assert.equal(await validatorCached(BASE, {}), false);
});

// ---------- settings and the vendored files ----------

test('the validator is told never to fetch: no remote manifests, no OCSP', () => {
  const s = settingsFor('PEM1', 'PEM2');
  assert.equal(s.verify.remote_manifest_fetch, false);
  assert.equal(s.verify.ocsp_fetch, false);
  assert.equal(s.verify.verify_trust, true);
  assert.equal(s.verify.verify_timestamp_trust, true);
  assert.deepEqual(s.trust.anchors.map((a) => [a.trust_kind, a.trust_anchors]), [['manifest', 'PEM1'], ['tsa', 'PEM2']]);
  const lib = read('vendor/c2pa-web/c2pa-web.js');
  assert.match(lib, /self\.fetch=function\(\)\{return Promise\.reject\(new TypeError\("no network in the C2PA worker"\)\)\}/, 'the worker cannot fetch');
  assert.match(lib, /"remote_manifest_fetch":false,"ocsp_fetch":false/, 'a context without settings is safe too');
  assert.doesNotMatch(lib, /^\s*import\s|\bfrom\s+"[^".]/m, 'no imports left: no import map needed on iOS 16.0');
  assert.doesNotMatch(lib, /https?:\/\/(?!www\.w3\.org)[^\s'"`]*["'`]\s*[,)]/, 'no hard-coded address to load from');
});

test('the pinned sizes and hashes match the vendored files and their manifest', () => {
  const m = JSON.parse(read('vendor/c2pa-web/manifest.json'));
  assert.equal(m.version, LIB.version);
  const mod = readFileSync(new URL(LIB.module, root));
  const wasm = readFileSync(new URL(LIB.wasm, root));
  assert.deepEqual([mod.length, sha(mod)], [LIB.moduleBytes, LIB.moduleSha256]);
  assert.deepEqual([wasm.length, sha(wasm)], [LIB.wasmBytes, LIB.wasmSha256]);
  assert.deepEqual(m.files['c2pa-web.js'], { bytes: LIB.moduleBytes, sha256: LIB.moduleSha256 });
  assert.equal(m.files['c2pa_bg.wasm'].sha256, LIB.wasmSha256);
  // Under GitHub's 100 MB file limit, so no split is needed.
  assert.ok(wasm.length < 50e6);
  assert.match(read('vendor/c2pa-web/LICENSE'), /MIT License[\s\S]*ISC licence/);
});

test('the WebAssembly file needs nothing iOS Safari 16.0 lacks (no SIMD, threads or exceptions)', () => {
  const mod = new WebAssembly.Module(readFileSync(new URL(LIB.wasm, root)));
  const [sec] = WebAssembly.Module.customSections(mod, 'target_features');
  assert.ok(sec, 'the file lists its features');
  const b = new Uint8Array(sec);
  const feats = [];
  for (let i = 1, n = 0; n < b[0]; n++) {
    const prefix = String.fromCharCode(b[i++]);
    const len = b[i++];
    feats.push(prefix + new TextDecoder().decode(b.subarray(i, i + len)));
    i += len;
  }
  // All in Safari 15 or earlier.
  const OK = new Set(['+mutable-globals', '+nontrapping-fptoint', '+bulk-memory', '+bulk-memory-opt', '+sign-ext', '+reference-types', '+multivalue', '+call-indirect-overlong']);
  for (const f of feats) assert.ok(OK.has(f), `the wasm uses ${f}`);
});
