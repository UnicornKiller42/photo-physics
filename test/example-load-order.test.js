// Switching examples: the summary never shows, or says, an all-clear for the
// new example before its marks are in. The real openCase, loadImage,
// applyMarks, startAuto, renderSummary and the summary's speech are lifted
// from src/app.js and run against a fake page, fake fetches and a fake clock.
//
// It also pins what a poll sees while the new example's files are fetched:
// the previous photo's own summary, untouched, beside the previous photo.
// A poll that stops at the first text that is not "Checking the photo" reads
// that summary (here the lakeside city's "Nothing stood out") before the new
// load has begun; it is not a result for the new example.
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
  append(...c) { this.children.push(...c); }
  replaceChildren(...c) { this.children = c; }
  contains() { return false; }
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

const tick = () => new Promise((r) => setTimeout(r, 0));
const deferred = () => {
  let resolve;
  const p = new Promise((r) => { resolve = r; });
  return { p, resolve };
};

const OK = { status: 'ok', title: 'Nothing stood out', sub: "That doesn't prove the photo is genuine." };
const BAD = { status: 'bad', title: "One thing doesn't add up", sub: 'Open Shadows below to see which marks disagree.' };
const S = (x) => ({ x, y: x });
const LAKESIDE = { shadows: [], groups: [], reflections: [] };
const BOLLARDS = { shadows: [{ s: S(1), o: S(2), deg: 2 }, { s: S(3), o: S(4), deg: 2 }], groups: [], reflections: [] };

function kit() {
  const c = clock();
  const heard = [];
  const summary = new El('section');
  const region = { set textContent(v) { if (v) heard.push(v); }, get textContent() { return ''; } };
  const images = [];
  class Image { constructor() { this.naturalWidth = 400; this.naturalHeight = 300; images.push(this); } }
  const runs = [];
  const renders = [];
  const fetches = [];
  const env = {
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout,
    Image,
    URL: { createObjectURL: (b) => `blob:${b.name}`, revokeObjectURL() {} },
    fetch: (u) => { const d = deferred(); fetches.push({ u, d }); return d.p; },
    imageUrl: (k) => `${k.id}.jpg`,
    analysisUrl: (k) => `${k.id}.json`,
    loadReport: () => Promise.resolve({ parseAnalysis: (d) => d, sha256: () => 'hash' }),
    loadMetadata: () => Promise.resolve({ readFileInfo: () => null }),
    loadPhotoModules: () => Promise.resolve(),
    autoMod: { runAuto: () => { const d = deferred(); runs.push(d); return d.p; } },
    $: (id) => (id === 'summary' ? summary : id === 'announce' ? region : new El()),
    document: { body: new El('body'), title: '', activeElement: null, createElement: (t) => new El(t) },
    stage: new El(),
    sheet: null,
    state: { fileRun: 0, img: null, mode: 'shadow', autoRun: 0, constraints: [], groups: [], reflections: [] },
    ui: { view: 'home', mark: false, progress: 0 },
    drag: null, sliding: false, quickRun: false,
    loadSeq: 0, settledSeq: 0, pendingTour: false, pendingTourFocus: null,
    STEPS: [{ id: 'edges', label: 'Straight edges' }],
    REFL_DEG: 2,
    perspMod: { LINE_DEG: 1 },
    marksKey: () => JSON.stringify([env.state.constraints]),
    cleanText: (t) => t,
    layout: () => false,
    listFocus: () => () => {},
    stepState: () => 'active',
    statusTile: () => new El('span'),
    summaryStep: () => null,
    // The verdict follows the marks in state: two shadows that disagree.
    summaryOf: () => (env.state.constraints.length ? BAD : OK),
    hideGallery: () => null,
  };
  const render = () => {
    env.api.renderSummary([]);
    renders.push({ running: !!env.state.auto?.running, marks: env.state.constraints.length, title: title() });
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
    slice('async function openCase(c)', '\n}\n'),
  ].join('\n');
  env.api = lift(code, 'renderSummary, sayResult, startAuto, loadImage, openCase', env);
  const title = () => summary.querySelector('.sum-title')?.textContent || '';
  // The photo decodes, then the automatic pass ends with nothing found.
  const open = async () => { images[images.length - 1].onload(); await tick(); };
  const finishAuto = async () => {
    runs[runs.length - 1].resolve({ groups: [], horizon: { flagged: [] } });
    await tick();
  };
  const serve = async (preset) => {
    for (const f of fetches.splice(0)) {
      f.d.resolve(/\.json$/.test(f.u) ? { ok: true, json: () => Promise.resolve(preset) }
        : { ok: true, blob: () => Promise.resolve({ name: f.u, arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) }) });
    }
    await tick();
  };
  return { c, env, heard, renders, title, open, finishAuto, serve };
}

const CASE = (id) => ({ id, title: id, note: { mode: 'shadow', title: '', text: '' }, credit: null });

test('switching to a doctored example never shows or says an all-clear before its marks are in', async () => {
  const k = kit();
  // The previous example: the generated lakeside city, no marks, nothing found.
  k.env.api.openCase(CASE('lakeside'));
  await k.serve(LAKESIDE);
  await k.open();
  assert.equal(k.title(), 'Checking the photo');
  await k.finishAuto();
  assert.equal(k.title(), 'Nothing stood out');
  k.c.advance(1000);
  // The summary's "doesn't prove" sentence gives way to the limit line.
  assert.deepEqual(k.heard, ["Nothing stood out. That doesn't make it real: careful edits and many AI images pass these checks."]);

  // Pick the doctored bollards. While its photo and analysis are fetched, the
  // previous photo and its own summary stay on screen, untouched and unsaid.
  k.heard.length = 0;
  k.renders.length = 0;
  k.env.api.openCase(CASE('bollards-doctored'));
  await tick();
  assert.equal(k.title(), 'Nothing stood out', 'the lakeside summary is what a poll reads before the load begins');
  assert.equal(k.renders.length, 0, 'nothing is rendered for the new example before its files are in');
  k.c.advance(1000);
  assert.deepEqual(k.heard, [], 'and nothing is said');

  // The files arrive and the photo opens.
  await k.serve(BOLLARDS);
  await k.open();
  // Every summary drawn for the new photo had its marks in state.
  assert.ok(k.renders.length > 0);
  for (const r of k.renders) assert.equal(r.marks, 2, `render "${r.title}" had the example's marks`);
  // No result is drawn for it until the automatic checks end: once the
  // photo has opened, the summary reads Checking.
  assert.equal(k.title(), 'Checking the photo');
  k.c.advance(1000);
  assert.deepEqual(k.heard, ['Checking the photo.']);

  await k.finishAuto();
  assert.equal(k.title(), "One thing doesn't add up");
  k.c.advance(1000);
  assert.deepEqual(k.heard, ['Checking the photo.', `${BAD.title}. ${BAD.sub}`]);
  assert.ok(!k.renders.some((r) => r.title === 'Nothing stood out'), 'no all-clear was ever drawn for the doctored example');
});
