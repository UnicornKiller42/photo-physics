// src/app.js runs against the page, so these pieces are lifted from its source
// and run against stand-ins: opening a photo (object URLs, a newer pick, a
// picture with no pixel size), the file picker's reset, drops beside the
// photo, analysis files and saves while the photo changes, the Clear all
// pill's timeout, and Delete after a keyboard placement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearedText } from '../src/plain.js';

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

const tick = () => new Promise((r) => setTimeout(r, 0));
const el = () => ({ hidden: false, textContent: '', classList: { add() {}, remove() {} }, focus() {} });

// ---------- loadImage ----------

function loadKit() {
  const images = [];
  class Image {
    constructor() { this.naturalWidth = 400; this.naturalHeight = 300; images.push(this); }
  }
  const env = {
    Image,
    URL: { revokeObjectURL: (u) => env.revoked.push(u) },
    revoked: [],
    hints: [],
    hintWaits: false,
    loadSeq: 0,
    settledSeq: 0,
    ownedUrl: null,
    pendingTour: false,
    summaryTimer: 0,
    summarySaid: '',
    framedBox: null,
    tourStep: -1,
    tourApplied: false,
    MODULE_ERROR: 'modules',
    state: { fileRun: 0, img: null, mode: 'lines' },
    ui: { view: 'home' },
    stage: el(),
    sheet: null,
    document: { body: el(), title: '' },
    $: () => el(),
    setHint: (t) => env.hints.push(t),
    loadPhotoModules: () => Promise.resolve(),
    loadReport: () => Promise.resolve({ sha256: () => 'hash' }),
    loadMetadata: () => Promise.resolve({ readFileInfo: () => null, sniffFormat: () => 'svg' }),
    openError: (head) => `cannot open (${head})`,
    marksKey: () => '[]',
    cleanText: (t) => t,
    layout: () => false,
  };
  // loadImage and the helpers placed before it.
  const code = [
    slice("const NO_SIZE = '", '\n'),
    slice('function readPhotoBytes(', '\n}\n'),
    slice('function failLoad(', '\n}\n'),
    slice('function pageFocus(', '\n}\n'),
    slice('function loadImage(url', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'loadImage, NO_SIZE', env);
  const open = (url) => {
    api.loadImage(url, `${url}.jpg`, null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
    return images[images.length - 1];
  };
  return { env, api, open, images };
}

test('opening a second photo revokes the first one\'s object URL, never the one on screen', async () => {
  const { env, open } = loadKit();
  const a = open('blob:a');
  a.onload();
  await tick();
  assert.equal(env.state.img, a);
  assert.deepEqual(env.revoked, []);
  const b = open('blob:b');
  b.onload();
  await tick();
  assert.equal(env.state.img, b);
  assert.equal(env.state.src, 'blob:b');
  assert.deepEqual(env.revoked, ['blob:a']);
  assert.equal(env.settledSeq, env.loadSeq);
});

test('a photo overtaken while it decodes is revoked and never shown', async () => {
  const { env, open } = loadKit();
  const a = open('blob:a');
  const b = open('blob:b');
  assert.notEqual(env.settledSeq, env.loadSeq, 'a request is on its way');
  a.onload();
  await tick();
  assert.equal(env.state.img, null);
  assert.deepEqual(env.revoked, ['blob:a']);
  b.onload();
  await tick();
  assert.equal(env.state.img, b);
  assert.deepEqual(env.revoked, ['blob:a']);
});

test('a picture with no pixel size (a size-less SVG) fails like a broken file', async () => {
  const { env, api, open } = loadKit();
  const a = open('blob:a');
  a.onload();
  await tick();
  const svg = open('blob:svg');
  svg.naturalWidth = 0;
  svg.naturalHeight = 0;
  svg.onload();
  await tick();
  assert.equal(env.state.img, a, 'the photo on screen stays');
  assert.equal(env.state.w, 400);
  assert.deepEqual(env.revoked, ['blob:svg']);
  assert.deepEqual(env.hints, [api.NO_SIZE]);
  assert.equal(env.settledSeq, env.loadSeq);
});

test('a file that fails to decode is revoked and settles the request', async () => {
  const { env, open } = loadKit();
  const a = open('blob:bad');
  await a.onerror();
  assert.deepEqual(env.revoked, ['blob:bad']);
  assert.deepEqual(env.hints, ['cannot open (svg)']);
  assert.equal(env.settledSeq, env.loadSeq);
  assert.equal(env.state.img, null);
});

// A file that can't be read (moved or changed since it was picked, a cloud
// copy that never arrived, or too large to read) is not "not a picture".
test('a file whose bytes cannot be read fails as unread, not as not a picture', async () => {
  const { env, api, images } = loadKit();
  const gone = Promise.reject(new DOMException('gone', 'NotReadableError'));
  api.loadImage('blob:gone', 'IMG_0001.JPG', null, gone, null, { owned: true });
  await images[0].onerror();
  assert.deepEqual(env.hints, ['cannot open (unread)']);
  assert.deepEqual(env.revoked, ['blob:gone']);
});

// ---------- the file picker ----------

function pickerKit() {
  const env = { loaded: [], listeners: {} };
  const code = slice("$('file').addEventListener('change'", '\n});');
  lift(code, '', Object.assign(env, {
    $: () => ({ addEventListener: (t, f) => { env.listeners[t] = f; } }),
    loadFile: (f) => env.loaded.push(f),
  }));
  return env;
}

test('the photo picker is cleared after each pick, so the same file can be picked again', () => {
  const env = pickerKit();
  const file = { name: 'IMG_1.jpg' };
  const input = { files: [file], value: 'C:\\fakepath\\IMG_1.jpg' };
  env.listeners.change({ target: input });
  assert.equal(input.value, '');
  input.value = 'C:\\fakepath\\IMG_1.jpg';
  env.listeners.change({ target: input });
  assert.deepEqual(env.loaded, [file, file]);
  // A change with no file (a cancelled picker in some browsers) says nothing.
  env.listeners.change({ target: { files: [], value: '' } });
  assert.equal(env.loaded.length, 2);
});

// ---------- drag and drop ----------

function dropKit() {
  const env = { listeners: {}, loaded: [], analyses: [], state: {}, IMAGE_EXT: /\.(jpe?g|png)$/i, RAW_EXT: /\.dng$/i, mayReplace: () => true };
  const inStage = { id: 'canvas' };
  const code = slice('const dragsFiles = ', "window.addEventListener('paste'");
  lift(code.slice(0, code.lastIndexOf('window.addEventListener')), '', Object.assign(env, {
    window: { addEventListener: (t, f) => { env.listeners[t] = f; } },
    stage: { classList: { remove() {} }, contains: (t) => t === inStage },
    loadFile: (f) => env.loaded.push(f),
    loadAnalysisFile: (f) => env.analyses.push(f),
  }));
  const event = (target, types, files = []) => {
    const e = { target, dataTransfer: { types, files }, prevented: false, preventDefault() { e.prevented = true; } };
    return e;
  };
  return { env, inStage, event };
}

test('a photo dropped beside the photo is opened, not left to the browser', () => {
  const { env, event } = dropKit();
  const photo = { name: 'a.jpg', type: 'image/jpeg' };
  const panel = { id: 'panel' };
  const over = event(panel, ['Files']);
  env.listeners.dragover(over);
  assert.ok(over.prevented, 'dragover allows the drop');
  const drop = event(panel, ['Files'], [photo]);
  env.listeners.drop(drop);
  assert.ok(drop.prevented, 'the browser does not open the file in the tab');
  assert.deepEqual(env.loaded, [photo]);
  const json = { name: 'a-analysis.json', type: '' };
  env.listeners.drop(event(panel, ['Files'], [json]));
  assert.deepEqual(env.analyses, [json]);
});

test('text dragged outside the photo is left alone; on the photo it gets the hint', () => {
  const { env, inStage, event } = dropKit();
  const over = event({}, ['text/plain']);
  env.listeners.dragover(over);
  assert.equal(over.prevented, false);
  const drop = event({}, ['text/plain']);
  env.listeners.drop(drop);
  assert.equal(drop.prevented, false);
  assert.deepEqual(env.loaded, []);
  const onPhoto = event(inStage, ['text/plain']);
  env.listeners.drop(onPhoto);
  assert.ok(onPhoto.prevented);
  assert.deepEqual(env.loaded, [undefined]);
});

// ---------- analysis files ----------

function analysisKit() {
  const env = {
    hints: [],
    applied: [],
    loadSeq: 1,
    settledSeq: 1,
    state: { img: {}, fileRun: 1, anaRun: 0, hashPromise: Promise.resolve(null), w: 10, h: 10 },
    reportMod: { parseAnalysis: (d) => ({ image: {}, tag: d.tag }) },
    setHint: (t) => env.hints.push(t),
    applyMarks: (p) => env.applied.push(p.tag),
    marksKey: () => '[]',
  };
  const api = lift(slice('async function loadAnalysisFile(file) {', '\n}\n'), 'loadAnalysisFile', env);
  return { env, api };
}

function deferred(text) {
  let open;
  const p = new Promise((r) => { open = () => r(text); });
  return { file: { text: () => p }, open };
}

test('an analysis read while another photo opens is not put on that photo', async () => {
  const { env, api } = analysisKit();
  const d = deferred('{"tag":"a"}');
  const done = api.loadAnalysisFile(d.file);
  env.state.fileRun = 2; // the next photo took over meanwhile
  d.open();
  await done;
  assert.deepEqual(env.applied, []);
  assert.match(env.hints.at(-1), /photo changed/);
});

test('an analysis picked while a photo is still on its way is not applied to the old one', async () => {
  const { env, api } = analysisKit();
  env.loadSeq = 2; // a photo request has not opened or failed yet
  await api.loadAnalysisFile({ text: async () => '{"tag":"a"}' });
  assert.deepEqual(env.applied, []);
  assert.match(env.hints.at(-1), /photo changed/);
});

test('of two analysis files picked in a row, only the newer one is applied', async () => {
  const { env, api } = analysisKit();
  const first = deferred('{"tag":"first"}');
  const a = api.loadAnalysisFile(first.file);
  const b = api.loadAnalysisFile({ text: async () => '{"tag":"second"}' });
  await b;
  first.open();
  await a;
  assert.deepEqual(env.applied, ['second']);
  // The stub names no image, so nothing was compared and no match is claimed.
  assert.deepEqual(env.hints, ['Analysis loaded. It does not say which photo it was made on. Check that the marks line up.']);
});

test('saving an analysis while another photo opens saves nothing under the wrong fingerprint', async () => {
  let release;
  const env = {
    downloads: [],
    state: { img: {}, fileRun: 1, name: 'a.jpg', w: 1, h: 1, constraints: [], groups: [], reflections: [], baseMarks: 'old',
      hashPromise: new Promise((r) => { release = r; }) },
    reportMod: { serialize: (d) => d, download: (b, name) => env.downloads.push(name), baseName: (n) => n },
    marksKey: () => 'new',
    Blob: class { constructor(parts) { this.parts = parts; } },
  };
  const api = lift(slice('async function exportAnalysis() {', '\n}\n'), 'exportAnalysis', env);
  const saving = api.exportAnalysis();
  env.state.fileRun = 2;
  env.state.name = 'b.jpg';
  release('hash-of-a');
  await saving;
  assert.deepEqual(env.downloads, []);
  assert.equal(env.state.baseMarks, 'old');
  // On the same photo it saves.
  env.state.hashPromise = Promise.resolve('hash-of-b');
  await api.exportAnalysis();
  assert.deepEqual(env.downloads, ['b.jpg-analysis.json']);
  assert.equal(env.state.baseMarks, 'new');
});

// ---------- the Clear all pill ----------

test('the Clear all pill hides after its timeout, but waits while its button has focus', () => {
  const timers = [];
  const focused = [];
  const button = { id: 'undo-btn' };
  const pill = {
    hidden: true, style: {},
    querySelector: () => ({ textContent: '' }),
    contains: (x) => x === button,
  };
  const env = {
    undoPill: pill,
    undoTimer: 0,
    UNDO_MS: 6000,
    cleared: { marks: { constraints: [1, 2], reflections: [], groups: [] } },
    said: [],
    announce: (t) => env.said.push(t),
    $: () => ({ hidden: true }),
    document: { activeElement: button, createElement: () => ({}) },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: () => {},
    focusAfterUndoPill: () => focused.push('moved'),
    clearedText,
  };
  const code = [slice('function showUndo() {', '\n}\n'), slice('function hideUndo() {', '\n}\n')].join('\n');
  const api = lift(code, 'showUndo', env);
  api.showUndo();
  assert.equal(pill.hidden, false);
  assert.match(env.said[0], /^2 shadows cleared\. Undo/);
  assert.equal(timers.at(-1).ms, 6000);
  timers.at(-1).f();
  // Focused, it stays and looks again later.
  assert.equal(pill.hidden, false);
  assert.equal(timers.at(-1).ms, 6000);
  // Once focus is elsewhere it hides, and that focus stays where it is.
  env.document.activeElement = { id: 'other' };
  timers.at(-1).f();
  assert.equal(pill.hidden, true);
  assert.deepEqual(focused, []);
});

// ---------- Delete after a keyboard placement ----------

test('a mark placed from the keyboard is selected, so Delete removes it', () => {
  const env = {
    hints: [],
    ui: { mark: true },
    drag: null,
    state: {
      mode: 'lines', shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 },
      constraints: [], reflections: [], groups: [{ name: 'A', segments: [] }], activeGroup: 0,
    },
    $: () => ({ disabled: true }),
    setHint: (t) => env.hints.push(t),
    takeMarks: () => JSON.stringify([env.state.constraints, env.state.groups, env.state.reflections]),
    commits: [],
    commit: (before, label) => env.commits.push(label),
    label: (i) => `S${i + 1}`,
    perspMod: { LINE_DEG: 1 },
    REFL_DEG: 1,
  };
  const code = [
    slice('function placePoint(p) {', '\n}\n'),
    slice('function markId(sel) {', '\n}\n'),
    slice('function removeSelected(sel = state.selected) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'placePoint, removeSelected', env);
  assert.deepEqual(api.placePoint({ x: 10, y: 10 }), { first: true });
  const done = api.placePoint({ x: 50, y: 10 });
  assert.equal(env.state.groups[0].segments.length, 1);
  assert.deepEqual(env.state.selected, { kind: 'line', g: 0, i: 0 });
  // The window's Delete handler removes state.selected when the photo has focus.
  assert.equal(api.removeSelected(), `${done.id} removed.`);
  assert.equal(env.state.groups[0].segments.length, 0);
  assert.equal(env.state.selected, null);
  // The canvas's own key handler lets Delete through to the window's.
  const canvasKeys = slice("canvas.addEventListener('keydown', (e) => {", '\n});');
  assert.match(canvasKeys, /if \(!dir && !place\) return;/);
});

// ---------- the drawn sample ----------

function demoKit() {
  let finish;
  const env = {
    hints: [],
    opened: [],
    loadSeq: 0,
    settledSeq: 0,
    pendingTour: false,
    MODULE_ERROR: 'modules',
    setHint: (t) => env.hints.push(t),
    loadDemo: () => new Promise((resolve, reject) => { finish = (ok) => (ok ? resolve({ renderDemo: () => ({ url: 'data:sample', name: 'sample' }) }) : reject(new Error('offline'))); }),
    fetch: () => new Promise(() => {}),
    loadImage: (url) => { env.loadSeq += 1; env.opened.push(url); },
  };
  const api = lift(slice('async function demo() {', '\n}\n'), 'demo', env);
  return { env, api, finish: (ok) => finish(ok) };
}

test('the sample counts as a photo on its way from the start, so an analysis waits for it', async () => {
  const { env, api, finish } = demoKit();
  const done = api.demo();
  assert.equal(env.loadSeq, 1);
  assert.notEqual(env.settledSeq, env.loadSeq, 'loadAnalysisFile sees a photo opening');
  finish(true);
  await done;
  assert.deepEqual(env.opened, ['data:sample']);
});

test('a sample overtaken while its module loads stays quiet, and a failed newest one settles', async () => {
  const kit = demoKit();
  const done = kit.api.demo();
  kit.env.loadSeq += 1; // a file picked meanwhile
  kit.finish(false);
  await done;
  assert.deepEqual(kit.env.hints, []);
  assert.equal(kit.env.settledSeq, 0, 'the newer request settles itself');
  const own = demoKit();
  const failed = own.api.demo();
  own.finish(false);
  await failed;
  assert.deepEqual(own.env.hints, ['modules']);
  assert.equal(own.env.settledSeq, own.env.loadSeq);
  assert.deepEqual(own.env.opened, []);
});

// ---------- notes while a file opens ----------

test('a file that fails to open leaves the notes on the photo; one that opens closes them', async () => {
  const closed = [];
  const env = {
    hidden: 0,
    loaded: [],
    URL: { createObjectURL: () => 'blob:f' },
    IMAGE_EXT: /\.(jpe?g|png)$/i,
    hideGallery: () => { env.hidden += 1; },
    closeTour: () => closed.push('file'),
    loadImage: (url) => env.loaded.push(url),
  };
  const api = lift(slice('function loadFile(file) {', '\n}\n'), 'loadFile', env);
  api.loadFile({ name: 'a.jpg', type: 'image/jpeg', arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) });
  assert.deepEqual(env.loaded, ['blob:f']);
  assert.equal(env.hidden, 1, 'the gallery goes, so the hint is seen');
  assert.deepEqual(closed, [], 'the notes wait for the photo to open');

  const kit = loadKit();
  kit.env.closeTour = () => closed.push('open');
  const bad = kit.open('blob:bad');
  await bad.onerror();
  assert.deepEqual(closed, []);
  const good = kit.open('blob:good');
  good.onload();
  await tick();
  assert.equal(kit.env.state.img, good);
  assert.deepEqual(closed, ['open']);
});

// ---------- the drag highlight ----------

function dragKit() {
  const env = { listeners: {}, stageListeners: {}, classes: new Set() };
  const on = (map) => (t, f) => { (map[t] ||= []).push(f); };
  const code = slice("stage.addEventListener('dragenter', warmPhotoModules);", "window.addEventListener('paste'");
  lift(code.slice(0, code.lastIndexOf('window.addEventListener')), '', Object.assign(env, {
    window: { addEventListener: on(env.listeners) },
    stage: {
      addEventListener: on(env.stageListeners),
      classList: { add: (c) => env.classes.add(c), remove: (c) => env.classes.delete(c), toggle: (c, on) => (on ? env.classes.add(c) : env.classes.delete(c)) },
      contains: () => true,
    },
    loadFile: () => {},
    loadAnalysisFile: () => {},
  }));
  const fire = (map, t) => {
    const e = { target: {}, dataTransfer: { types: ['Files'], files: [] }, preventDefault() {} };
    for (const f of map[t] || []) f(e);
  };
  return { env, stage: (t) => fire(env.stageListeners, t), win: (t) => fire(env.listeners, t) };
}

test('the drag highlight holds over the photo\'s own parts and goes on leave, drop or dragend', () => {
  const { env, stage, win } = dragKit();
  stage('dragenter');
  stage('dragover');
  assert.ok(env.classes.has('drag'));
  // Onto a child: it is entered before the stage is left.
  stage('dragenter');
  stage('dragleave');
  stage('dragover');
  assert.ok(env.classes.has('drag'), 'no flicker over a child');
  stage('dragleave');
  assert.equal(env.classes.has('drag'), false, 'gone once off the stage');

  // Dropped on a child: no leave follows, so the drop clears it and the count.
  stage('dragenter');
  stage('dragenter');
  stage('dragover');
  win('drop');
  assert.equal(env.classes.has('drag'), false);
  stage('dragenter');
  stage('dragover');
  stage('dragleave');
  assert.equal(env.classes.has('drag'), false, 'the count started again from zero');

  // A drag from the page that ends elsewhere (Escape, a drop outside).
  stage('dragenter');
  stage('dragover');
  win('dragend');
  assert.equal(env.classes.has('drag'), false);
});
