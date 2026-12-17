// Photo B opened while photo A is still busy: A's AI check, A's report, and
// the Restore pill A offered must not leak into B or vanish with a failed B.
// Pieces of app.js are lifted from its source and run with stubs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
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

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
// Before the fix the old run waits on the model forever: never hang on it.
const settle = (p) => Promise.race([p, new Promise((r) => setTimeout(r, 200))]);
const deferred = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };

// ---------- 1: the AI check of a photo no longer shown ----------

function aiKit({ slowDetector = false } = {}) {
  const els = {};
  const el = (id) => (els[id] ||= { id, hidden: false, disabled: false, textContent: '', style: {}, classList: { contains: () => false, toggle() {} }, setAttribute() {}, removeAttribute() {}, replaceChildren() {} });
  const ai = new Function(`${src.match(/^const ai = \{[^\n]*\};$/m)[0]}\nreturn ai;`)();
  const blob = deferred();
  const det = deferred();
  const runs = [];
  const verdicts = [];
  const detector = {
    modelCached: async () => false,
    missingMB: async () => 200,
    cancelAiSignal() {},
    runAiSignal: (b) => { const d = deferred(); runs.push({ b, d }); return d.p; },
  };
  let detectorAsks = 0;
  const env = {
    aiOk: true, ai, state: { img: null, src: 'blob:A', auto: { groups: [] } },
    document: { activeElement: null, querySelectorAll: () => [] },
    $: el,
    fetch: async () => ({ blob: () => blob.p }),
    // resetAi asks first; with slowDetector the run's own ask waits.
    loadDetector: () => (slowDetector && detectorAsks++ > 0 ? det.p : Promise.resolve(detector)),
    AI_ERRORS: { network: 'Offline.', failed: 'Failed.' },
    dataCost: () => '', announce() {}, setHint() {}, moveFocus() {}, holdSummary() {}, releaseSummary() {}, aiProgress() {},
    renderVerdict: () => verdicts.push(env.ai.running),
  };
  const api = lift([
    slice('function resetAi(img) {', '\n}\n'),
    slice('function maybeAutoAi() {', '\n}\n'),
    slice('function renderAiCard() {', '\n}\n'),
    slice('async function recountAi(img) {', '\n}\n'),
    slice('async function runAi() {', '\n}\n'),
  ].join('\n'), 'resetAi, runAi', env);
  return { env, api, els, ai, blob, det, detector, runs, verdicts };
}

test('a photo opened while the AI check fetches its blob: the old check never reaches the model, and Check now works on the new one', async () => {
  const k = aiKit();
  const A = { n: 'A' }, B = { n: 'B' };
  k.env.state.img = A; k.api.resetAi(A); await flush();
  const run = k.api.runAi();
  await flush();
  assert.equal(k.els.aiRun.disabled, true, 'disabled while it runs');
  k.env.state.img = B; k.env.state.src = 'blob:B'; k.api.resetAi(B); await flush();
  k.blob.resolve(new Blob(['a']));
  await settle(run); await flush();
  assert.equal(k.runs.length, 0, "A's check stopped before the model");
  assert.equal(k.ai.running, false);
  assert.equal(k.ai.img, B);
  assert.equal(k.ai.status, 'idle');
  assert.equal(k.els.aiRun.disabled, false, "B's Check now is usable");
  assert.equal(k.verdicts.at(-1), false, 'the summary card was redrawn with the check idle');
});

test('a photo opened while the detector loads: the old check stops there too', async () => {
  const k = aiKit({ slowDetector: true });
  const A = { n: 'A' }, B = { n: 'B' };
  k.env.state.img = A; k.api.resetAi(A); await flush();
  k.blob.resolve(new Blob(['a']));
  const run = k.api.runAi();
  await flush();
  k.env.state.img = B; k.env.state.src = 'blob:B'; k.api.resetAi(B); await flush();
  k.det.resolve(k.detector);
  await settle(run); await flush();
  assert.equal(k.runs.length, 0);
  assert.equal(k.els.aiRun.disabled, false);
  assert.equal(k.ai.status, 'idle');
});

test('an old check that ran to the end still redraws the new photo\'s card', async () => {
  const k = aiKit();
  const A = { n: 'A' }, B = { n: 'B' };
  k.env.state.img = A; k.api.resetAi(A); await flush();
  k.blob.resolve(new Blob(['a']));
  const run = k.api.runAi();
  await flush();
  assert.equal(k.runs.length, 1);
  k.env.state.img = B; k.api.resetAi(B); await flush();
  k.runs[0].d.resolve({ score: 0.1, threshold: 0.5, flagged: false, timings: { load: 0, infer: 10 } });
  await settle(run); await flush();
  assert.notEqual(k.ai.status, 'done', "A's result is not shown on B");
  assert.equal(k.ai.img, B);
  // The model is cached now, so B's own check starts on its own.
  assert.equal(k.runs.length, 2);
});

// ---------- 2: a report built from a photo no longer shown ----------

function reportKit() {
  const A = {}, B = {};
  let encode;
  const names = [];
  const page = { toBlob: (cb) => { encode = () => cb(new Blob(['png'])); } };
  const env = {
    state: { img: A, name: 'holiday-A.jpg', fileRun: 1, hashPromise: Promise.resolve('hA'), w: 10, h: 10 },
    reportMod: { renderReport: (f, meta) => { names.push(meta.name); return page; }, figureChecks: () => [], baseName: (n) => n.replace(/\.[^.]*$/, '') },
    cardsModel: () => ({ items: [], cards: [] }), summaryOf: () => ({ title: 'x' }), reportKey: () => ({}),
    renderFigure: () => ({}), releaseCanvas() {}, currentIds: () => [], checking: () => false, APP_VERSION: 't',
  };
  const { buildReport } = lift(slice('async function buildReport() {', '\n}\n'), 'buildReport', env);
  return { env, buildReport, A, B, names, encode: () => encode() };
}

test('a report still encoding when another photo opens is not saved under the new photo\'s name', async () => {
  const k = reportKit();
  const p = k.buildReport();
  await flush();
  Object.assign(k.env.state, { img: k.B, name: 'contract-B.png', fileRun: 2 });
  k.encode();
  const r = await p;
  assert.ok(r === null || r.filename === 'holiday-A-photo-physics-report.png', `got ${r?.filename}`);
  assert.equal(r, null, 'the caller says it could not be made');
});

test('a report of the photo still shown keeps its name', async () => {
  const k = reportKit();
  const p = k.buildReport();
  await flush();
  k.encode();
  const r = await p;
  assert.equal(r.filename, 'holiday-A-photo-physics-report.png');
  assert.deepEqual(k.names, ['holiday-A.jpg']);
});

test('the report callers say so when buildReport gives nothing', () => {
  for (const f of ['async function exportReport() {', 'async function shareReport() {']) {
    assert.match(slice(f, '\n}\n'), /if \(!r\) \{ setHint\('The report could not be created\.'\); return; \}/);
  }
});

// ---------- 3: the Restore pill and a photo that fails to open ----------

function keepKit({ shown = true, touched = false } = {}) {
  const images = [];
  class Image { constructor() { images.push(this); } }
  const el = () => ({ hidden: false, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, removeAttribute() {}, replaceChildren() {}, append() {}, contains: () => false });
  const A = {};
  const offers = [];
  let pill = shown;
  const env = {
    Image,
    URL: { revokeObjectURL() {} },
    hints: [],
    loadSeq: 1,
    settledSeq: 1,
    ownedUrl: null,
    pendingTour: false,
    touched,
    keepMod: { shown: () => pill, hide: () => { pill = false; } },
    offerKept: (run) => { offers.push(run); pill = true; },
    state: { fileRun: 3, img: A, mode: 'lines' },
    ui: { view: 'home' },
    document: { body: el(), title: '' },
    $: () => el(),
    setHint: (t) => env.hints.push(t),
    loadPhotoModules: () => Promise.resolve(),
    loadReport: () => Promise.resolve({ sha256: () => 'hash' }),
    loadMetadata: () => Promise.resolve({ readFileInfo: () => null, sniffFormat: () => 'svg' }),
    openError: () => 'cannot open',
    cleanText: (t) => t,
  };
  const api = lift([
    slice("const NO_SIZE = '", '\n'),
    slice('function readPhotoBytes(', '\n}\n'),
    slice('function failLoad(', '\n}\n'),
    slice('function pageFocus(', '\n}\n'),
    slice('function loadImage(url', '\n}\n'),
  ].join('\n'), 'loadImage', env);
  const open = (url) => {
    api.loadImage(url, `${url}.jpg`, null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
    return images[images.length - 1];
  };
  return { env, open, offers, pillShown: () => pill };
}

test('a photo that fails to open gives the photo still shown its Restore pill back', async () => {
  const k = keepKit();
  const b = k.open('blob:b');
  assert.equal(k.pillShown(), false, 'hidden while B opens');
  await b.onerror();
  assert.deepEqual(k.offers, [3], "A's offer is back");
  assert.equal(k.env.state.fileRun, 3);
});

test('two failed photos in a row still give it back, once', async () => {
  const k = keepKit();
  const b = k.open('blob:b');
  const c = k.open('blob:c');
  await b.onerror();
  assert.deepEqual(k.offers, [], 'the older request is not the latest');
  await c.onerror();
  assert.deepEqual(k.offers, [3]);
});

test('a dismissed pill, or marks changed since, are not offered again', async () => {
  const k = keepKit({ shown: false });
  await k.open('blob:b').onerror();
  assert.deepEqual(k.offers, []);
  const t = keepKit({ touched: true });
  await t.open('blob:b').onerror();
  assert.deepEqual(t.offers, []);
});
