// A saved analysis dropped with the user's own photo is applied after the
// automatic checks start, once its text and the photo's fingerprint are in.
// If the checks end first, the summary must not draw or say a result without
// the analysis's marks (a green "Nothing stood out" on a photo whose marks
// disagree): it stays at Checking until the marks are in, or until the file
// turns out not to apply. The real loadImage, loadAnalysisFile, startAuto,
// renderSummary, the summary hold and the summary's speech are lifted from
// src/app.js and run against a fake page and a fake clock.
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

// The code as it was before the analysis held the summary.
const UNFIXED = (code) => {
  const out = code
    .replace('|| !!summaryHold?.analysis', '')
    .replace('if (hold) holdSummary(hold);', '');
  assert.notEqual(out, code, 'the fix is there to take out');
  return out;
};

function kit({ unfixed = false } = {}) {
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
    loadReport: () => Promise.resolve({ parseAnalysis: parse, sha256: () => 'abc' }),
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
  let code = [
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
  ].join('\n');
  if (unfixed) code = UNFIXED(code);
  env.api = lift(code, 'renderSummary, loadImage, loadAnalysisFile, runAi', env);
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
  return { c, env, heard, hints, renders, title, drop, open, finishAuto, startAi, finishAi };
}

// A clean answer is said with its limit line in place of "doesn't prove".
const LIMIT = "That doesn't make it real: careful edits and many AI images pass these checks.";
const said = (o) => {
  if (o.status !== 'ok') return `${o.title}. ${o.sub}`;
  const rest = o.sub.replace("That doesn't prove the photo is genuine.", '').replace(/\s{2,}/g, ' ').trim();
  return `${o.title}. ${LIMIT}${rest ? ` ${rest}` : ''}`;
};

// A fast automatic pass, then the file's text: the window the fix closes.
// The photo's onload draws once before startAuto, in the same task as the
// Checking render that follows, so it is never painted: renders are counted
// from the end of that task.
async function race(k, text) {
  const f = k.drop(text);
  await k.open();
  assert.equal(k.title(), 'Checking the photo');
  k.renders.length = 0;
  await k.finishAuto();
  k.c.advance(1000);
  return f;
}

test('before the fix: a fast automatic pass draws and says an unmarked all-clear while the analysis is read', async () => {
  const k = kit({ unfixed: true });
  const f = await race(k, SAVED('abc'));
  assert.equal(k.title(), 'Nothing stood out', 'the unmarked result is drawn');
  assert.ok(k.heard.includes(said(OK)), 'and said');
  f.read.resolve(f.text);
  await tick();
  assert.equal(k.title(), BAD.title, 'then corrected once the marks are in');
});

test('a kept analysis holds the summary at Checking until its marks are in', async () => {
  const k = kit();
  const f = await race(k, SAVED('abc'));
  assert.equal(k.title(), 'Checking the photo', 'the checks are done, the marks are not in');
  assert.deepEqual(k.heard, [], 'nothing final is said while the hold is on');
  assert.ok(!k.renders.some((r) => r.title === OK.title), 'no all-clear was drawn once the photo opened');

  f.read.resolve(f.text);
  await tick();
  assert.equal(k.env.state.constraints.length, 2);
  assert.equal(k.title(), BAD.title);
  k.c.advance(1000);
  assert.deepEqual(k.heard, [said(BAD)]);
  assert.ok(k.hints.includes('Analysis loaded. The file matches.'));
});

test('an analysis made on another file still goes on, and lets the summary go', async () => {
  const k = kit();
  const f = await race(k, SAVED('not-this-photo'));
  assert.equal(k.title(), 'Checking the photo');
  f.read.resolve(f.text);
  await tick();
  assert.ok(k.hints.some((h) => /made on a different file/.test(h)), k.hints.join(' | '));
  assert.equal(k.title(), BAD.title);
  k.c.advance(1000);
  assert.deepEqual(k.heard, [said(BAD)]);
});

test('a file that does not parse lets the summary go and shows the real result', async () => {
  const k = kit();
  const f = await race(k, '{ not json');
  assert.equal(k.title(), 'Checking the photo');
  f.read.resolve(f.text);
  await tick();
  assert.ok(k.hints.includes('That file is not valid JSON.'));
  assert.equal(k.env.state.constraints.length, 0);
  assert.equal(k.title(), OK.title, 'the photo’s own result, now that no marks are coming');
  k.c.advance(1000);
  assert.deepEqual(k.heard, [said(OK)]);
});

test('a newer photo while the analysis is read is not held, and the old file does not land on it', async () => {
  const k = kit();
  const f = await race(k, SAVED('abc'));
  assert.equal(k.title(), 'Checking the photo');

  // Another photo of the user's own, with no analysis.
  k.heard.length = 0;
  k.env.state.pendingAnalysis = null;
  k.env.api.loadImage('blob:other', 'other.jpg', null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
  await k.open();
  await k.finishAuto();
  assert.equal(k.title(), OK.title, 'the new photo’s result is not held by the old file');
  k.c.advance(1000);
  assert.deepEqual(k.heard, [said(OK)]);

  // The old file's text arrives at last: it is not applied to the new photo.
  f.read.resolve(f.text);
  await tick();
  assert.equal(k.env.state.constraints.length, 0);
  assert.ok(k.hints.some((h) => /photo changed while the analysis was read/.test(h)), k.hints.join(' | '));
  assert.equal(k.title(), OK.title);
  k.c.advance(1000);
  assert.deepEqual(k.heard, [said(OK)]);
});

// The AI check, its model cached, starts on its own while the analysis is
// read. Its hold waits behind the analysis's and holds on its own once the
// marks are in: the summary is said once, after the AI result, not when the
// analysis lets go and again when the AI ends.
test('an AI run that starts while the analysis is read: the summary is said once, after the AI result', async () => {
  const k = kit();
  const f = k.drop(SAVED('abc'));
  await k.open();
  await k.startAi();
  assert.equal(k.env.ai.running, true);
  await k.finishAuto();
  k.c.advance(1000);
  assert.equal(k.title(), 'Checking the photo');
  f.read.resolve(f.text);
  await tick();
  assert.equal(k.title(), BAD.title, 'the marks are in and drawn');
  k.c.advance(2000);
  assert.deepEqual(k.heard, [], 'the AI run holds the summary now');
  await k.finishAi();
  k.c.advance(1000);
  const final = said(withAi(BAD, k.env.ai));
  assert.equal(k.heard.filter((h) => h.startsWith(BAD.title)).length, 1, k.heard.join(' | '));
  assert.equal(k.heard[k.heard.length - 1], final);
  assert.ok(k.heard.findIndex((h) => h.startsWith('AI check:')) < k.heard.indexOf(final), k.heard.join(' | '));
});

test('an analysis dropped while an AI run holds the summary carries that hold along', async () => {
  const k = kit();
  k.env.state.pendingAnalysis = null;
  k.env.api.loadImage('blob:photo', 'bollards.jpg', null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
  await k.open();
  await k.startAi();
  const read = deferred();
  k.env.api.loadAnalysisFile({ size: 500, text: () => read.p });
  await k.finishAuto();
  k.c.advance(1000);
  assert.equal(k.title(), 'Checking the photo');
  read.resolve(SAVED('abc'));
  await tick();
  assert.equal(k.title(), BAD.title);
  k.c.advance(2000);
  assert.deepEqual(k.heard, [], 'the AI run still holds the summary');
  await k.finishAi();
  k.c.advance(1000);
  const final = said(withAi(BAD, k.env.ai));
  assert.equal(k.heard.filter((h) => h.startsWith(BAD.title)).length, 1, k.heard.join(' | '));
  assert.equal(k.heard[k.heard.length - 1], final);
});

test('an AI run that ended behind the analysis is not held again when the analysis lets go', async () => {
  const k = kit();
  const f = k.drop(SAVED('abc'));
  await k.open();
  await k.startAi();
  await k.finishAuto();
  await k.finishAi();
  assert.equal(k.env.ai.running, false);
  f.read.resolve(f.text);
  await tick();
  k.c.advance(1000);
  assert.deepEqual(k.heard.filter((h) => h.startsWith(BAD.title)), [said(withAi(BAD, k.env.ai))], k.heard.join(' | '));
});

// The findings cards and the items under them wait with the summary, and
// the 15 s cap draws them again when it lets an analysis go.
function gate() {
  const c = clock();
  const cards = new El('ul');
  const draws = [];
  const env = {
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout,
    $: (id) => (id === 'cards' ? cards : new El()),
    document: { activeElement: null, createElement: (t) => new El(t) },
    state: { fileRun: 1, img: {}, file: {}, auto: { running: false }, constraints: [], groups: [], reflections: [], groupResults: [] },
    ui: {},
    ai: { status: 'idle' },
    autoItems: () => [],
    aiItem: () => ({ check: 'ai', status: 'info', text: 'AI' }),
    metaMod: { fileFindings: () => [{ status: 'info', text: 'file' }] },
    renderVerdict: () => draws.push(env.state.fileRun),
  };
  const code = [
    slice("let summarySaid = '';", '\n}\n'),
    slice('function releaseSummary(', '\n}\n'),
    slice('const label = (n) =>', '\n'),
    slice('function joinList(', '\n}\n'),
    slice('function verdictItems() {', '\n}\n'),
    slice('function renderCards(cards) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'holdSummary, releaseSummary, verdictItems, renderCards, checking', env);
  const card = { id: 'shadows', title: 'Shadows', summary: '', status: 'ok', glyph: 'shadows', items: [] };
  const checks = () => api.verdictItems().map((x) => x.check);
  return { c, env, api, cards, draws, card, checks };
}

test('while an analysis holds the summary, the cards and the file and AI items wait too', () => {
  const g = gate();
  assert.deepEqual(g.checks(), ['file', 'ai']);
  g.api.renderCards([g.card]);
  assert.equal(g.cards.hidden, false);
  const hold = { analysis: 1 };
  g.api.holdSummary(hold);
  assert.equal(g.api.checking(), true);
  assert.deepEqual(g.checks(), [], 'no unmarked findings');
  g.api.renderCards([g.card]);
  assert.equal(g.cards.hidden, true);
  g.api.releaseSummary(hold);
  assert.equal(g.api.checking(), false);
  assert.deepEqual(g.checks(), ['file', 'ai']);
  g.api.renderCards([g.card]);
  assert.equal(g.cards.hidden, false);
});

test('the 15 s cap on an analysis hold draws the summary and cards again, for its own photo only', () => {
  const g = gate();
  g.api.holdSummary({ analysis: 1 });
  g.c.advance(14999);
  assert.deepEqual(g.draws, []);
  g.c.advance(1);
  assert.equal(g.api.checking(), false);
  assert.deepEqual(g.draws, [1], 'drawn once, unheld');

  // A photo that opened since: its own render is not the old hold's to make.
  g.api.holdSummary({ analysis: 1 });
  g.env.state.fileRun = 2;
  g.c.advance(15000);
  assert.equal(g.api.checking(), false);
  assert.deepEqual(g.draws, [1]);
});
