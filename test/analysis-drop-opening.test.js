// A saved analysis dropped on the start page while the user's own photo is
// still opening (decoding, before state.img is set) waits for that photo and
// is applied to it, with the summary held at Checking until its marks are
// in: never read against no photo, never lost, never an unmarked all-clear
// drawn or said first. The real loadImage, loadAnalysisFile, startAuto, the
// summary hold and speech are lifted from src/app.js and run against a fake
// page and a fake clock, as in analysis-load-order.test.js.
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

// Runs `code` with every free name looked up in `env` first; names that
// neither env nor the global object has are no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

// A fake clock: timers run in order as time is advanced.
function clock() {
  const c = { now: 0, timers: [] };
  c.setTimeout = (f, ms = 0) => { const t = { at: c.now + ms, f }; c.timers.push(t); return t; };
  c.clearTimeout = (t) => { const i = c.timers.indexOf(t); if (i >= 0) c.timers.splice(i, 1); };
  c.advance = (ms) => {
    const end = c.now + ms;
    for (;;) {
      c.timers.sort((a, b) => a.at - b.at);
      const t = c.timers[0];
      if (!t || t.at > end) break;
      c.timers.shift();
      c.now = t.at;
      t.f();
    }
    c.now = end;
  };
  return c;
}

// Just enough of an element for renderSummary.
class El {
  constructor(tag = 'div') {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.attrs = {};
    this.classList = { add() {}, remove() {}, toggle() {} };
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...c) { this.children.push(...c); }
  replaceChildren(...c) { this.children = c; }
  contains() { return false; }
  addEventListener() {}
  querySelector(sel) {
    const cls = sel.replace(/^\./, '');
    for (const ch of this.children) {
      if (!ch) continue;
      if (String(ch.className).split(' ').includes(cls)) return ch;
      const deep = ch.querySelector?.(sel);
      if (deep) return deep;
    }
    return null;
  }
}

const tick = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const deferred = () => {
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  return { p, resolve };
};

const OK = { status: 'ok', title: 'Nothing stood out', sub: "That doesn't prove the photo is genuine." };
const BAD = { status: 'bad', title: "One thing doesn't add up", sub: 'Open Shadows below to see which marks disagree.' };
const S = (x) => ({ x, y: x });
// The AI's result changes the summary, as its item does in the app.
const withAi = (o, ai) => (ai?.status === 'done' ? { ...o, sub: `${o.sub} The AI check found no signs.` } : o);
const SAVED = (sha256) => JSON.stringify({
  image: { name: 'bollards.jpg', width: 400, height: 300, sha256 },
  shadows: [{ s: S(1), o: S(2), deg: 2 }, { s: S(3), o: S(4), deg: 2 }],
  groups: [],
  reflections: [],
});

function kit() {
  const c = clock();
  const heard = [];
  const hints = [];
  const summary = new El('section');
  const region = { set textContent(v) { if (v) heard.push(v); }, get textContent() { return ''; } };
  const images = [];
  class Image { constructor() { this.naturalWidth = 400; this.naturalHeight = 300; images.push(this); } }
  const runs = [];
  const scores = [];
  const renders = [];
  const parse = (d) => d;
  const env = {
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout,
    Image,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    loadReport: () => Promise.resolve({ parseAnalysis: parse, sha256: () => env.hashWait || 'abc' }),
    reportMod: { parseAnalysis: parse },
    loadMetadata: () => Promise.resolve({ readFileInfo: () => null }),
    loadPhotoModules: () => Promise.resolve(),
    autoMod: { runAuto: () => { const d = deferred(); runs.push(d); return d.p; } },
    $: (id) => (id === 'summary' ? summary : id === 'announce' ? region : new El()),
    document: { body: new El('body'), title: '', activeElement: null, createElement: (t) => new El(t) },
    stage: new El(),
    sheet: null,
    state: { fileRun: 0, anaRun: 0, img: null, mode: 'shadow', autoRun: 0, constraints: [], groups: [], reflections: [] },
    ui: { view: 'home', mark: false, progress: 0 },
    drag: null, sliding: false, quickRun: false, markQuiet: false, tickMissed: 0,
    loadSeq: 0, settledSeq: 0, pendingTour: false, pendingTourFocus: null,
    STEPS: [{ id: 'edges', label: 'Straight edges' }],
    REFL_DEG: 2,
    GROUP_COLORS: [],
    perspMod: { LINE_DEG: 1 },
    marksKey: () => JSON.stringify([env.state.constraints]),
    takeMarks: () => null,
    cleanText: (t) => t,
    clipText: (t) => t,
    isolate: (t) => t,
    setHint: (t) => hints.push(t),
    layout: () => false,
    listFocus: () => () => {},
    stepState: () => 'done',
    statusTile: () => new El('span'),
    summaryStep: () => null,
    // The verdict follows the marks in state: two shadows that disagree.
    summaryOf: () => withAi(env.state.constraints.length ? BAD : OK, env.ai),
    // A cached model: the detector is there at once, the score takes a while.
    ai: { auto: false, running: false, status: 'idle', img: null },
    aiOk: true,
    AI_THRESHOLD: 0.5,
    AI_ERRORS: {},
    fmtScore: (x) => String(x),
    fetch: async () => ({ blob: async () => ({}) }),
    loadDetector: async () => ({ runAiSignal: () => { const d = deferred(); scores.push(d); return d.p; } }),
  };
  const render = () => {
    env.api.renderSummary([]);
    renders.push({ marks: env.state.constraints.length, title: title() });
  };
  env.analyze = render;
  env.renderVerdict = render;
  env.setMode = (m) => { env.state.mode = m; render(); };
  const code = [
    slice('let sayQueue = [];', '\n}\n'),
    slice("let summarySaid = '';", '\n}\n'), // the summary's memory, up to holdSummary
    slice('function releaseSummary(', '\n}\n'),
    slice('function sayResult(', '\n}\n'),
    slice('function speakSummary(', '\n}\n'),
    slice('function renderSummary(items)', '\n}\n'),
    slice('function startAuto(', '\n}\n'),
    slice('function applyMarks(preset)', '\n}\n'),
    slice('function readPhotoBytes(', '\n}\n'),
    slice('function failLoad(', '\n}\n'),
    slice('function pageFocus(', '\n}\n'),
    slice('function loadImage(url', '\n}\n'),
    slice('async function loadAnalysisFile(file)', '\n}\n'),
    slice('async function runAi()', '\n}\n'),
    slice('async function openCase(c)', '\n}\n'),
    slice('function dropNotes(', '\n}\n'),
    // The real drop handler, caught by a fake window.
    slice("window.addEventListener('drop', (e) => {", '\n});\n'),
  ].join('\n');
  env.window = { addEventListener: (t, f) => { env.on[t] = f; } };
  env.on = {};
  env.api = lift(code, 'renderSummary, loadImage, loadAnalysisFile, runAi, openCase', env);
  const title = () => summary.querySelector('.sum-title')?.textContent || '';
  // A photo of the user's own, with a saved analysis dropped beside it whose
  // text is read slowly.
  const drop = (text) => {
    const read = deferred();
    env.state.pendingAnalysis = { size: 500, text: () => read.p };
    env.api.loadImage('blob:photo', 'bollards.jpg', null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
    return { read, text };
  };
  const open = async () => { images[images.length - 1].onload(); await tick(); };
  const finishAuto = async () => {
    runs[runs.length - 1].resolve({ groups: [], horizon: { flagged: [] } });
    await tick();
  };
  // An AI run that starts on its own, as resetAi starts it with the model cached.
  const startAi = async () => { env.ai.auto = true; env.api.runAi(); await tick(); };
  const finishAi = async () => { scores[scores.length - 1].resolve({ score: 0.1, timings: { load: 0, infer: 100 } }); await tick(); };
  return { c, env, heard, hints, renders, title, drop, open, finishAuto, startAi, finishAi, images };
}

const said = (o) => `${o.title}. ${o.sub}`;

// The user's own photo starts opening with nothing dropped beside it.
const startPhoto = (k) => {
  k.env.state.pendingAnalysis = null;
  k.env.api.loadImage('blob:photo', 'bollards.jpg', null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
};

test('an analysis dropped while the photo opens waits for it, then holds the summary until its marks are in', async () => {
  const k = kit();
  startPhoto(k);
  assert.equal(k.env.state.img, null, 'the photo is still opening');
  const read = deferred();
  const file = { size: 500, text: () => read.p };
  k.env.api.loadAnalysisFile(file);
  await tick();
  assert.equal(k.env.state.pendingAnalysis, file, 'kept for the photo on its way');
  assert.deepEqual(k.hints, [], 'nothing asks for a photo that is already opening');

  await k.open();
  assert.equal(k.env.state.pendingAnalysis, null, 'handed back once the photo opened');
  assert.equal(k.title(), 'Checking the photo');
  k.renders.length = 0;
  await k.finishAuto();
  k.c.advance(1000);
  assert.equal(k.title(), 'Checking the photo', 'the checks are done, the marks are not in');
  assert.deepEqual(k.heard, [], 'no unmarked result is said');
  assert.ok(!k.renders.some((r) => r.title === OK.title), 'no unmarked all-clear is drawn');

  read.resolve(SAVED('abc'));
  await tick();
  assert.equal(k.env.state.constraints.length, 2, 'the marks went on the photo that opened');
  assert.equal(k.title(), BAD.title);
  k.c.advance(1000);
  assert.deepEqual(k.heard, [said(BAD)]);
  assert.ok(k.hints.includes('Analysis loaded. The file matches.'), k.hints.join(' | '));
});

test('a photo that opens while a start-page analysis is read takes it, with the summary held', async () => {
  const k = kit();
  // Dropped first, with no photo on its way: it is read to name its photo.
  const read = deferred();
  const p = k.env.api.loadAnalysisFile({ size: 500, text: () => read.p });
  await tick();
  // The photo is opened and its checks start before the text is in; its
  // fingerprint takes a while.
  const hash = deferred();
  k.env.hashWait = hash.p;
  startPhoto(k);
  await k.open();
  read.resolve(SAVED('abc'));
  await tick();
  await k.finishAuto();
  k.c.advance(1000);
  assert.equal(k.title(), 'Checking the photo', 'held until the marks are in');
  assert.deepEqual(k.heard, []);
  hash.resolve('abc');
  await p;
  await tick();
  assert.equal(k.env.state.constraints.length, 2);
  assert.equal(k.title(), BAD.title);
  k.c.advance(1000);
  assert.deepEqual(k.heard, [said(BAD)]);
});

test('the newest analysis dropped before the photo opens is the one applied', async () => {
  const k = kit();
  const older = { size: 500, text: async () => SAVED('old') };
  await k.env.api.loadAnalysisFile(older);
  await tick();
  assert.equal(k.env.state.pendingAnalysis, older);
  // A second file is still being read when the photo opens.
  const read = deferred();
  const p = k.env.api.loadAnalysisFile({ size: 500, text: () => read.p });
  k.env.api.loadImage('blob:photo', 'bollards.jpg', null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
  await k.open();
  read.resolve(SAVED('abc'));
  await p;
  await tick();
  assert.equal(k.env.state.constraints.length, 2);
  assert.ok(k.hints.includes('Analysis loaded. The file matches.'), k.hints.join(' | '));
});

// An example that is still fetching is not the user's own photo, even when
// the user's own photo failed to open just before: an analysis dropped on
// the start page meanwhile is kept, and the user is asked for its photo.
test('an analysis dropped while an example fetches, after an own photo failed, is kept and said', async () => {
  const k = kit();
  startPhoto(k);
  await k.images[0].onerror();
  await tick();
  assert.equal(k.env.state.img, null, 'the own photo did not open');
  assert.equal(k.env.state.loadingOwn, false, 'nothing of the user\'s is on its way');
  // The example's files never arrive during the test.
  k.env.fetch = () => new Promise(() => {});
  k.env.api.openCase({ id: 'case', title: 'An example', note: {} });
  const file = { size: 500, text: async () => SAVED('abc') };
  await k.env.api.loadAnalysisFile(file);
  await tick();
  assert.equal(k.env.state.pendingAnalysis, file, 'kept for the next photo of the user');
  assert.ok(k.hints.some((h) => String(h).startsWith('Analysis kept. Now open the photo')), k.hints.join(' | '));
});

// A photo dropped together with its analysis: an older analysis, dropped
// alone and still being read, never takes the newer one's place.
test('an older lone analysis read does not replace one dropped together with a photo', async () => {
  const k = kit();
  const oldRead = deferred();
  const older = { name: 'old.json', type: 'application/json', size: 500, text: () => oldRead.p };
  const p = k.env.api.loadAnalysisFile(older);
  await tick();
  k.env.dragsFiles = () => true;
  k.env.endDrag = () => {};
  k.env.mayReplace = () => true;
  k.env.isJson = (f) => /\.json$/.test(f.name);
  k.env.isPhoto = (f) => /\.jpg$/.test(f.name);
  k.env.loadFile = (f) => k.env.api.loadImage('blob:photo', f.name, null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
  const newRead = deferred();
  const newer = { name: 'new.json', type: 'application/json', size: 500, text: () => newRead.p };
  const photo = { name: 'bollards.jpg', type: 'image/jpeg', size: 4 };
  k.env.on.drop({ preventDefault() {}, target: null, dataTransfer: { types: ['Files'], files: [photo, newer] } });
  assert.equal(k.env.state.pendingAnalysis, newer, 'queued with its photo');
  // The older file's text comes in before the photo has opened.
  oldRead.resolve(SAVED('old'));
  await p;
  await tick();
  assert.equal(k.env.state.pendingAnalysis, newer, 'the older read did not take its place');
  assert.ok(!k.hints.some((h) => String(h).startsWith('Analysis kept')), k.hints.join(' | '));
  await k.open();
  newRead.resolve(SAVED('abc'));
  await tick();
  assert.equal(k.env.state.constraints.length, 2);
  assert.ok(k.hints.includes('Analysis loaded. The file matches.'), k.hints.join(' | '));
});
