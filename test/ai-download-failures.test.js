// How the AI check's download and load fail: a connection that drops mid-file,
// a server answering 404, 500 or an HTML page, a wrong Content-Length, full
// storage, private browsing, a damaged file, a half-finished earlier run, a
// stalled download and a double tap on the data question. Fake fetch, Cache
// Storage, hashing, ONNX runtime, worker and clock: nothing is downloaded and
// no model runs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSession, modelCached, missingMB, runAiSignal, QUIET_LIMIT, MODEL, SECOND, AI_NOTES, CACHE_NAME } from '../src/detector.js';
import * as sgModule from '../src/siglip.js';
import { AI_ERRORS } from '../src/plain.js';

const unhandled = [];
const onUnhandled = (e) => unhandled.push(e);
process.on('unhandledRejection', onUnhandled);
after(() => {
  process.off('unhandledRejection', onUnhandled);
  assert.deepEqual(unhandled, [], 'no promise was left rejected without a handler');
});

const root = new URL('../', import.meta.url);
const BASE = 'https://example.test/app/';
const u = (p) => new URL(p, BASE).href;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const bytesOf = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 255);
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

// A tiny release: runtime, first model in two parts, second model in one, both probes.
function release() {
  const files = {};
  const add = (p, b) => { files[u(p)] = b; return b; };
  const wasm = add('r/w', bytesOf(4, 1));
  const a = add('m/a', bytesOf(5, 2));
  const b = add('m/b', bytesOf(3, 3));
  const c = add('s/a', bytesOf(6, 4));
  const p1 = add('m/p.json', readFileSync(new URL(MODEL.probe.path, root)));
  const p2 = add('s/p.json', readFileSync(new URL(SECOND.probe.path, root)));
  return {
    files,
    model: { parts: ['m/a', 'm/b'], sizes: [5, 3], bytes: 8, sha256: sha(new Uint8Array([...a, ...b])), probe: { path: 'm/p.json', bytes: p1.length, sha256: sha(p1) } },
    second: { parts: ['s/a'], sizes: [6], bytes: 6, sha256: sha(c), probe: { path: 's/p.json', bytes: p2.length, sha256: sha(p2) } },
    runtime: { module: 'r/m', wasm: 'r/w', bytes: 4, sha256: sha(wasm) },
  };
}

/** Cache Storage with one cache; `putFails(url)` refuses a put like a full disk. */
function fakeCaches({ putFails = () => false } = {}) {
  const store = new Map();
  let exists = false;
  const cache = {
    match: async (url) => (store.has(url) ? new Response(store.get(url).slice()) : undefined),
    put: async (url, res) => {
      const b = new Uint8Array(await res.arrayBuffer());
      if (putFails(url)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      store.set(url, b);
    },
    delete: async (url) => store.delete(url),
  };
  // One named cache: deleting an earlier release's cache leaves it alone.
  const drop = async (name) => { if (name !== CACHE_NAME) return false; exists = false; store.clear(); return true; };
  return { store, has: async (name) => exists && name === CACHE_NAME, open: async () => { exists = true; return cache; }, delete: drop };
}

// Private browsing: every Cache Storage call throws.
const refusing = () => {
  const no = async () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
  return { has: no, open: no, delete: no, keys: no, match: no };
};

/** A body that sends its first byte, then the connection drops. */
const dropping = (full) => {
  let sent = false;
  return new Response(new ReadableStream({
    pull(ctl) { if (!sent) { sent = true; ctl.enqueue(full.slice(0, 1)); } else ctl.error(new TypeError('The network connection was lost.')); },
  }));
};

/** fetch: `plan[url]` is 'drop', 'html', a status number, or bytes to serve instead. */
function fakeFetch(t, plan = {}) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const how = plan[url];
    const full = t.files[url];
    if (how === 'drop') return dropping(full);
    if (how === 'html') return new Response('<!doctype html><title>Not found</title><p>Sorry.</p>', { headers: { 'content-type': 'text/html' } });
    if (typeof how === 'number') return new Response('<h1>error</h1>', { status: how });
    // A wrong Content-Length header: the bytes are counted, the header is not trusted.
    return new Response((how || full).slice(), { headers: { 'content-length': '3' } });
  };
  fn.calls = calls;
  return fn;
}

const fakeOrt = () => ({ env: { wasm: {} }, InferenceSession: { create: async () => ({ inputNames: ['x'], release: async () => {} }) } });

function deps(t, over = {}) {
  const ort = fakeOrt();
  return {
    fetch: fakeFetch(t), caches: fakeCaches(), importRuntime: async () => ort, importSecond: async () => sgModule,
    digest: async (b) => sha(b), threads: 1, model: t.model, second: t.second, runtime: t.runtime, ...over,
  };
}

// Loads, keeping every progress message.
async function load(d) {
  const seen = [];
  try {
    return { r: await loadSession(BASE, (p) => seen.push(p), d), seen };
  } catch (err) {
    return { err, seen };
  }
}

const files = (t) => ({ model: t.model, runtime: t.runtime, second: t.second });

/** The download bar never goes back and never past its end. */
function assertBar(seen, what) {
  const bar = seen.filter((p) => p.stage === 'model');
  let last = 0;
  for (const p of bar) {
    assert.ok(p.loaded <= p.total, `${what}: ${p.loaded} of ${p.total} is past the end`);
    assert.ok(p.loaded >= last, `${what}: the bar went back from ${last} to ${p.loaded}`);
    last = p.loaded;
  }
  return bar;
}

// ---------- the bug: a bar that started half full ----------

test('when the second model is not downloaded, the bar starts at zero and counts the first model alone', async () => {
  // Private browsing on an iPhone (nowhere to keep it, short of memory), a page
  // told to skip it after a crash, and a second model whose weights are damaged.
  const cases = [
    ['private browsing, short of memory', (t) => ({ caches: undefined, tight: true })],
    ['told to skip it', (t) => ({ skip: 'memory' })],
    ['its weights damaged', (t) => ({ fetch: fakeFetch(t, { [u('s/p.json')]: new Uint8Array(t.second.probe.bytes) }) })],
  ];
  for (const [what, over] of cases) {
    const t = release();
    const { r, seen } = await load(deps(t, over(t)));
    assert.ok(r, what);
    assert.ok(r.second.failed, `${what}: the first model runs alone`);
    const bar = assertBar(seen, what);
    assert.ok(bar.length > 0, what);
    assert.ok(bar.every((p) => p.total === t.model.bytes), `${what}: the total is the first model's size`);
    assert.ok(bar[0].loaded < t.model.bytes, `${what}: it starts below full`);
    assert.equal(bar.at(-1).loaded, t.model.bytes, `${what}: it ends full`);
  }
});

test('with both models the bar runs from zero to the sum of both, once', async () => {
  const t = release();
  const { r, seen } = await load(deps(t));
  assert.equal(r.second.failed, '');
  const bar = assertBar(seen, 'both');
  assert.ok(bar.every((p) => p.total === t.model.bytes + t.second.bytes));
  assert.equal(bar[0].loaded, t.second.bytes, 'the second model, read first, in one chunk');
  assert.equal(bar.at(-1).loaded, t.model.bytes + t.second.bytes);
  // A second model that breaks after part of its download still never sends the bar back.
  const t2 = release();
  const half = await load(deps(t2, { fetch: fakeFetch(t2, { [u('s/a')]: bytesOf(6, 99) }) }));
  assert.equal(half.r.second.failed, 'runtime');
  assertBar(half.seen, 'second damaged');
  assert.equal(assertBar(half.seen, 'second damaged').at(-1).loaded, t2.model.bytes + t2.second.bytes);
});

// ---------- already handled: each failure, its words, and the retry ----------

test('a connection that drops mid-file, a 404 or 500, and an HTML page each give their plain words, store nothing broken, and a retry fetches only what is missing', async () => {
  for (const file of ['r/w', 'm/a', 'm/b', 's/a', 'm/p.json']) {
    for (const [how, code] of [['drop', 'network'], [404, 'http'], [500, 'http'], ['html', 'incomplete']]) {
      const t = release();
      const d = deps(t, { fetch: fakeFetch(t, { [u(file)]: how }) });
      const { err, seen } = await load(d);
      const what = `${file} ${how}`;
      if (file === 's/a' && how === 'html') {
        // A second model of the wrong size is not a failed check: the first runs alone.
        continue;
      }
      assert.equal(err?.code, code, what);
      assert.equal(err.message, AI_ERRORS[code], what);
      assert.ok(!d.caches.store.has(u(file)), `${what}: nothing kept of the broken file`);
      assert.ok(!d.caches.store.has(u('models/checked')), `${what}: not recorded as checked`);
      assertBar(seen, what);
      assert.equal(await modelCached(BASE, { caches: d.caches }, files(t)), false, what);
      // Try again with the server fixed: what was kept is not fetched again.
      const kept = new Set(d.caches.store.keys());
      const f = fakeFetch(t);
      const again = await load({ ...d, fetch: f });
      assert.ok(again.r, `${what}: the retry works`);
      assert.ok(f.calls.includes(u(file)), `${what}: the broken file is fetched again`);
      assert.ok(!f.calls.some((c) => kept.has(c)), `${what}: kept files are read from this device`);
      assert.equal(await modelCached(BASE, { caches: d.caches }, files(t)), true, what);
    }
  }
});

test('a damaged download is thrown away, not cached, and the next try downloads it again', async () => {
  const t = release();
  const d = deps(t, { fetch: fakeFetch(t, { [u('m/b')]: bytesOf(3, 77) }) });
  const { err } = await load(d);
  assert.equal(err?.code, 'incomplete');
  assert.equal(err.message, AI_ERRORS.incomplete);
  assert.ok(!d.caches.store.has(u('m/a')) && !d.caches.store.has(u('m/b')), 'neither part of the damaged model stays');
  const f = fakeFetch(t);
  const { r } = await load({ ...d, fetch: f });
  assert.ok(r);
  assert.ok(f.calls.includes(u('m/a')) && f.calls.includes(u('m/b')), 'both parts fetched again');
});

test('a set half cached by an interrupted run reports the rest, fetches only the rest, and is not taken for cached', async () => {
  const t = release();
  const d = deps(t);
  // The earlier run stored the second model, then the page was closed.
  for (const p of ['r/w', 'm/p.json', 's/p.json', 's/a']) d.caches.store.set(u(p), t.files[u(p)].slice());
  await d.caches.open();
  assert.equal(await modelCached(BASE, { caches: d.caches }, files(t)), false);
  assert.equal(await missingMB(BASE, { caches: d.caches }, files(t)), 1, 'what is missing, at least 1 MB');
  const { r, seen } = await load(d);
  assert.ok(r);
  assert.deepEqual(d.fetch.calls.filter((c) => c !== u('r/m')).sort(), [u('m/a'), u('m/b')]);
  assertBar(seen, 'half cached');
  assert.equal(await modelCached(BASE, { caches: d.caches }, files(t)), true);
});

test('full storage and private browsing still run the check, say why it downloads again, and keep no half-saved model', async () => {
  for (const [what, caches, note] of [
    ['full after the first file', fakeCaches({ putFails: (url) => url !== u('r/w') }), AI_NOTES.quota],
    ['full for the second model only', fakeCaches({ putFails: (url) => url === u('s/a') }), AI_NOTES.quota],
    ['private browsing', refusing(), AI_NOTES.nocache],
  ]) {
    const t = release();
    const { r, err, seen } = await load(deps(t, { caches, tight: false }));
    assert.equal(err, undefined, what);
    assert.deepEqual({ saved: r.saved, note: r.note }, { saved: false, note }, what);
    assertBar(seen, what);
    if (caches.store) assert.equal(caches.store.size, 0, `${what}: what did fit is freed`);
    assert.equal(await modelCached(BASE, { caches }, files(t)), false, what);
    assert.equal(await missingMB(BASE, { caches }, files(t)), 0, what);
  }
});

// ---------- the page side: a stalled download, and a double tap ----------

test('a download that goes quiet is given up with the connection words, and the next check starts afresh', async () => {
  const saved = { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, Worker: globalThis.Worker, document: globalThis.document };
  const ticks = [];
  const made = [];
  globalThis.setInterval = (f) => { const t = { f }; ticks.push(t); return t; };
  globalThis.clearInterval = (t) => { const i = ticks.indexOf(t); if (i >= 0) ticks.splice(i, 1); };
  globalThis.document = { hidden: false };
  let reply = () => {};
  globalThis.Worker = class {
    constructor() { made.push(this); this.dead = false; }
    postMessage(m) { reply(this, m); }
    terminate() { this.dead = true; }
  };
  const pass = (secs) => { for (let s = 0; s < secs; s += 5) for (const t of [...ticks]) t.f(); };
  try {
    for (const [stage, code] of [['runtime', 'network'], ['model', 'network'], ['prepare', 'failed']]) {
      let w = null;
      let id = 0;
      reply = (wk, m) => { w = wk; id = m.id; };
      let err = null;
      const seen = [];
      runAiSignal(new Blob([]), (p) => seen.push(p)).catch((e) => { err = e; });
      w.onmessage({ data: { id, type: 'progress', stage, loaded: 2, total: 10 } });
      pass(QUIET_LIMIT[stage]);
      await flush();
      assert.equal(err?.code, code, stage);
      assert.equal(err.message, AI_ERRORS[code], stage);
      assert.ok(w.dead, `${stage}: the quiet worker is ended`);
      assert.equal(ticks.length, 0);
    }
    reply = (wk, m) => queueMicrotask(() => wk.onmessage({ data: { id: m.id, type: 'result', score: 0.2 } }));
    assert.equal((await runAiSignal(new Blob([]))).score, 0.2, 'try again works');
  } finally {
    Object.assign(globalThis, saved);
  }
});

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  assert.equal(src.indexOf(from, a + 1), -1, `${from} is in src/app.js once`);
  const b = src.indexOf(to, a);
  return src.slice(a, b + to.length);
}
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

test('on mobile data a double tap on Check now asks once and downloads nothing; a separate tap goes ahead', async () => {
  const els = {};
  const el = (id) => (els[id] ||= { id, hidden: false, disabled: false, textContent: '', replaceChildren() {}, append() {}, setAttribute() {}, removeAttribute() {} });
  const env = {
    $: el,
    document: { createElement: () => el(`new${Object.keys(els).length}`), activeElement: null },
    navigator: { connection: { type: 'cellular' } },
    aiOk: true,
    ai: new Function(`${src.match(/^const ai = \{[^\n]*\};$/m)[0]}\nreturn ai;`)(),
    state: { img: { n: 1 }, src: 'blob:x' },
    AI_ERRORS,
    clock: 5000,
    Date: { now: () => env.clock },
    downloads: 0,
    fetch: async () => ({ blob: async () => ({}) }),
    loadDetector: async () => ({ runAiSignal: async () => { env.downloads++; return { score: 0.1, threshold: 0.5, flagged: false, timings: { load: 0, infer: 10 } }; } }),
  };
  const code = [src.match(/^const aiSize = [^\n]*$/m)[0], src.match(/^const dataCost = [^\n]*$/m)[0], slice('function renderAiCard() {', '\n}\n'), slice('async function runAi() {', '\n}\n')].join('\n');
  const { runAi } = lift(code, 'runAi', env);
  await runAi();
  env.clock += 150;
  await runAi();
  assert.equal(env.downloads, 0, 'the second tap of a double tap is not a yes');
  assert.equal(els.aiRun.textContent, 'Download about 200 MB on mobile data?', 'the question still stands');
  env.clock += 1500;
  await runAi();
  assert.equal(env.downloads, 1);
  assert.equal(env.ai.status, 'done');
});
