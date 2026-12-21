// Desktop opening and viewing: a photo and its analysis dropped together, an
// analysis dropped before its photo, changed marks held when another photo
// would replace them, the trackpad's scroll and pinch, and the drop label.
// src/app.js runs against the page, so these pieces are lifted from its
// source and run against stand-ins, as in load-photo.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isolate } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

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
const el = () => ({ hidden: false, textContent: '', classList: { add() {}, remove() {}, toggle() {} }, focus() {} });

// ---------- dropping a photo and its analysis ----------

function dropKit({ replace = true } = {}) {
  const env = {
    listeners: {}, loaded: [], analyses: [], hints: [], held: [],
    state: { pendingAnalysis: null },
    IMAGE_EXT: /\.(jpe?g|png)$/i,
    RAW_EXT: /\.dng$/i,
    setHint: (t) => env.hints.push(t),
    mayReplace: (again) => { env.held.push(again); return replace; },
  };
  const inStage = { id: 'canvas' };
  const code = slice('const dragsFiles = ', "window.addEventListener('paste'");
  lift(code.slice(0, code.lastIndexOf('window.addEventListener')), '', Object.assign(env, {
    window: { addEventListener: (t, f) => { env.listeners[t] = f; } },
    stage: { classList: { remove() {} }, contains: (t) => t === inStage },
    loadFile: (f) => env.loaded.push(f),
    loadAnalysisFile: (f) => env.analyses.push(f),
  }));
  const drop = (files, types = ['Files'], target = inStage) => {
    const e = { target, dataTransfer: { types, files }, prevented: false, preventDefault() { e.prevented = true; } };
    env.listeners.drop(e);
    return e;
  };
  return { env, drop };
}

const photo = { name: 'IMG_1.jpg', type: 'image/jpeg' };
const json = { name: 'IMG_1-analysis.json', type: 'application/json' };

test('a photo and its analysis dropped together: the photo opens and the analysis waits for it', () => {
  for (const files of [[photo, json], [json, photo]]) {
    const { env, drop } = dropKit();
    drop(files);
    assert.deepEqual(env.loaded, [photo]);
    assert.deepEqual(env.analyses, [], 'not applied to the photo still on screen');
    assert.equal(env.state.pendingAnalysis, json);
    assert.deepEqual(env.hints, []);
  }
});

test('an analysis dropped alone goes to loadAnalysisFile; a refused file keeps no analysis', () => {
  const { env, drop } = dropKit();
  drop([json]);
  assert.deepEqual(env.analyses, [json]);
  assert.deepEqual(env.held, [], 'an analysis is one undoable step: no hold');
  const pdf = { name: 'a.pdf', type: 'application/pdf' };
  drop([pdf, json]);
  assert.deepEqual(env.loaded, [pdf], 'loadFile says why it is refused');
  assert.equal(env.state.pendingAnalysis, null);
});

test('a picture dragged from a web page, with no file, says to save it first', () => {
  const { env, drop } = dropKit();
  drop([], ['text/uri-list', 'text/html']);
  assert.deepEqual(env.loaded, []);
  assert.deepEqual(env.hints, ['That picture came from a web page. Save it to your computer first, then drop the file here.']);
  // Plain text keeps the old answer.
  drop([], ['text/plain']);
  assert.deepEqual(env.loaded, [undefined]);
});

test('a drop that would replace changed marks is held first', () => {
  const { env, drop } = dropKit({ replace: false });
  const e = drop([photo, json]);
  assert.ok(e.prevented, 'the browser does not open it either');
  assert.deepEqual(env.loaded, []);
  assert.equal(env.state.pendingAnalysis, null);
  assert.deepEqual(env.held, ['Drop it again']);
});

// ---------- an analysis before its photo ----------

function analysisKit(img) {
  const env = {
    hints: [], applied: [], loadSeq: 1, settledSeq: 1,
    state: { img, fileRun: 1, anaRun: 0, hashPromise: Promise.resolve(null), w: 10, h: 10, pendingAnalysis: null },
    reportMod: null,
    loadReport: async () => ({ parseAnalysis: (d) => ({ image: d.image || {}, tag: d.tag }) }),
    cleanText: (t) => t,
    clipText: (t) => t,
    isolate,
    setHint: (t) => env.hints.push(t),
    applyMarks: (p) => env.applied.push(p.tag),
    marksKey: () => '[]',
  };
  const api = lift(slice('async function loadAnalysisFile(file) {', '\n}\n'), 'loadAnalysisFile', env);
  return { env, api };
}
const file = (data) => ({ text: async () => JSON.stringify(data) });

test('an analysis with no photo open is kept, and names the photo it was made on', async () => {
  const { env, api } = analysisKit(null);
  const f = file({ tag: 'a', image: { name: 'IMG_4021.jpg' } });
  await api.loadAnalysisFile(f);
  assert.equal(env.state.pendingAnalysis, f);
  assert.deepEqual(env.applied, []);
  assert.deepEqual(env.hints, ['Analysis kept. Now open the photo it was made on: IMG_4021.jpg.']);
  const g = file({ tag: 'b' });
  await api.loadAnalysisFile(g);
  assert.equal(env.state.pendingAnalysis, g, 'the newer one wins');
  assert.equal(env.hints.at(-1), 'Analysis kept. Now open the photo it was made on.');
});

test('an analysis kept while the first photo opens says nothing yet; a broken one is not kept', async () => {
  const { env, api } = analysisKit(null);
  env.loadSeq = 2;
  env.state.loadingOwn = true;
  const f = file({ tag: 'a' });
  await api.loadAnalysisFile(f);
  assert.equal(env.state.pendingAnalysis, f);
  assert.deepEqual(env.hints, []);
  env.state.pendingAnalysis = null;
  await api.loadAnalysisFile({ text: async () => 'not json' });
  assert.equal(env.state.pendingAnalysis, null);
  assert.deepEqual(env.hints, ['That file is not valid JSON.']);
  // While an example loads instead, the file is kept for a photo of the
  // user's own, and the hint says so.
  env.hints.length = 0;
  env.state.loadingOwn = false;
  await api.loadAnalysisFile(f);
  assert.equal(env.state.pendingAnalysis, f);
  assert.deepEqual(env.hints, ['Analysis kept. Now open the photo it was made on.']);
});

test('with a photo open, the analysis is applied as before and nothing is kept', async () => {
  const { env, api } = analysisKit({});
  env.reportMod = await env.loadReport();
  env.state.pendingAnalysis = { stale: true };
  await api.loadAnalysisFile(file({ tag: 'a' }));
  assert.deepEqual(env.applied, ['a']);
  assert.equal(env.state.pendingAnalysis, null);
});

// The kept analysis goes on the next photo that opens, through loadAnalysisFile.
function loadKit() {
  const images = [];
  class Image {
    constructor() { this.naturalWidth = 400; this.naturalHeight = 300; images.push(this); }
  }
  const env = {
    Image, URL: { revokeObjectURL() {} }, hints: [], analyses: [],
    loadSeq: 0, settledSeq: 0, ownedUrl: null, pendingTour: false, summaryTimer: 0, summarySaid: '',
    framedBox: null, tourStep: -1, tourApplied: false, MODULE_ERROR: 'modules',
    state: { fileRun: 0, img: null, mode: 'lines', pendingAnalysis: null },
    ui: { view: 'home' }, stage: el(), sheet: null, document: { body: el(), title: '' }, $: () => el(),
    setHint: (t) => env.hints.push(t),
    loadPhotoModules: () => Promise.resolve(),
    loadReport: () => Promise.resolve({ sha256: () => 'hash' }),
    loadMetadata: () => Promise.resolve({ readFileInfo: () => null, sniffFormat: () => 'svg' }),
    openError: () => 'cannot open',
    marksKey: () => '[]', cleanText: (t) => t, layout: () => false,
    loadAnalysisFile: (f) => env.analyses.push([f, env.state.img, env.settledSeq === env.loadSeq]),
  };
  const code = [
    slice("const NO_SIZE = '", '\n'),
    slice('function readPhotoBytes(', '\n}\n'),
    slice('function failLoad(', '\n}\n'),
    slice('function pageFocus(', '\n}\n'),
    slice('function loadImage(url', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'loadImage', env);
  const open = (url) => {
    api.loadImage(url, `${url}.jpg`, null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
    return images[images.length - 1];
  };
  open.example = (url) => {
    api.loadImage(url, 'Example', { marks: [] }, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
    return images[images.length - 1];
  };
  return { env, open };
}

test('a kept analysis is applied once the next photo has opened, not on one that fails', async () => {
  const { env, open } = loadKit();
  const f = { name: 'a.json' };
  env.state.pendingAnalysis = f;
  const bad = open('blob:bad');
  await bad.onerror();
  assert.deepEqual(env.analyses, []);
  assert.equal(env.state.pendingAnalysis, f, 'kept for the next photo');
  const good = open('blob:good');
  good.onload();
  await tick();
  assert.deepEqual(env.analyses, [[f, good, true]], 'on the new photo, settled');
  assert.equal(env.state.pendingAnalysis, null);
});

test('a kept analysis waits through an example and goes on the user\'s own photo', async () => {
  const { env, open } = loadKit();
  const f = { name: 'a.json' };
  env.state.pendingAnalysis = f;
  // An example comes with its own preset marks.
  const ex = open.example('blob:example');
  ex.onload();
  await tick();
  assert.deepEqual(env.analyses, [], 'never on the example');
  assert.equal(env.state.pendingAnalysis, f);
  assert.equal(env.state.loadingOwn, false);
  const mine = open('blob:mine');
  assert.equal(env.state.loadingOwn, true);
  mine.onload();
  await tick();
  assert.deepEqual(env.analyses, [[f, mine, true]]);
});

test('opening an example or the sample drops an analysis held for the user\'s photo', () => {
  for (const [start, name] of [['async function openCase(c) {', 'openCase'], ['async function demo() {', 'demo']]) {
    const i = src.indexOf(start);
    const head = src.slice(i, src.indexOf('const seq = ++loadSeq;', i));
    assert.match(head, /state\.pendingAnalysis = null;/, `${name} clears it before loading`);
  }
});

// ---------- changed marks and another photo ----------

function guardKit() {
  const env = { changed: false, hints: [], now: 1000, galleryHidden: true, note: el(), timers: [] };
  const code = slice('let replaceUntil = 0;', '\n}\n');
  const api = new Function('env', `
    const marksChanged = () => env.changed;
    const setHint = (t) => env.hints.push(t);
    const announce = () => {};
    const Date = { now: () => env.now };
    const setTimeout = (f, ms) => env.timers.push({ f, ms }), clearTimeout = () => {};
    const $ = (id) => (id === 'gallery' ? { hidden: env.galleryHidden } : env.note);
    ${code}
    return { mayReplace };`)(env);
  return { env, api };
}

test('opening another photo over changed marks needs a second try within 5 s', () => {
  const { env, api } = guardKit();
  assert.equal(api.mayReplace('Drop it again'), true, 'unchanged marks (or no photo): no hold');
  env.changed = true;
  assert.equal(api.mayReplace('Drop it again'), false);
  assert.equal(env.hints[0], 'Opening another photo drops the marks you changed. Save analysis keeps them. Drop it again to go ahead.');
  env.now += 2000;
  assert.equal(api.mayReplace('Paste it again'), true, 'the second try goes ahead');
  assert.equal(api.mayReplace('Paste it again'), false, 'and the next one asks again');
  env.now += 6000;
  assert.equal(api.mayReplace('Open it again'), false, 'much later, it asks again');
  // Over the examples the hint pill is hidden: the note in the gallery says it.
  env.now += 6000;
  env.galleryHidden = false;
  assert.equal(api.mayReplace('Choose it again'), false);
  assert.equal(env.hints.length, 3);
  // The status note stays on the page: emptied first, its text a moment
  // later, so a screen reader hears it; emptied again after 5 s.
  assert.equal(env.note.textContent, '');
  assert.notEqual(env.note.hidden, true);
  const t = env.timers.shift();
  assert.ok(t.ms > 0 && t.ms < 500);
  t.f();
  assert.match(env.note.textContent, /Choose it again to go ahead\.$/);
  const end = env.timers.shift();
  assert.equal(end.ms, 5000);
  end.f();
  assert.equal(env.note.textContent, '');
  assert.notEqual(env.note.hidden, true);
});

test('every way to open another photo goes through the hold, and the picker is held before it opens', () => {
  assert.match(slice("window.addEventListener('paste'", '\n});'), /mayReplace\('Paste it again'\)/);
  // The Open label's click reaches the input: cancelling it keeps the picker shut.
  assert.match(src, /\$\('file'\)\.addEventListener\('click', \(e\) => \{ if \(!mayReplace\('Open it again'\)\) e\.preventDefault\(\); \}\);/);
  assert.match(src, /b\.addEventListener\('click', \(\) => \{ if \(mayReplace\('Choose it again'\)\) openCase\(c\); \}\);/);
  assert.match(src, /querySelectorAll\('\[data-tour\]'\)\) b\.addEventListener\('click', \(\) => \{ if \(mayReplace\('Press it again'\)\) demo\(\); \}\);/);
  // Not the first photo, not the boot's ?demo, not the analysis file.
  assert.match(src, /if \(params\.has\('demo'\)\) demo\(\);/);
  assert.doesNotMatch(slice('function loadFile(file) {', '\n}\n'), /mayReplace/);
});

test('leaving the page with changed marks asks the browser to confirm, unless already confirmed', () => {
  const code = slice("window.addEventListener('beforeunload'", '\n});');
  const env = { changed: false, now: 1000, leaveUntil: 0, reloadUntil: 0 };
  new Function('env', `
    const window = { addEventListener: (t, f) => { env.type = t; env.listen = f; } };
    const marksChanged = () => env.changed;
    const Date = { now: () => env.now };
    with (env) { ${code} }`)(env);
  const leave = () => {
    const e = { prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } };
    env.listen(e);
    return e;
  };
  assert.equal(env.type, 'beforeunload');
  assert.equal(leave().prevented, false);
  env.changed = true;
  const e = leave();
  assert.equal(e.prevented, true);
  assert.equal(e.returnValue, '', 'older Safari needs returnValue');
  // The wordmark or the update pill pressed twice: confirmed already.
  env.leaveUntil = env.now + 3000;
  assert.equal(leave().prevented, false);
});

// ---------- trackpad and wheel ----------

const wheel = slice('function wheelZooms(', '\n}\n');
const wheelPx = slice('function wheelPx(', '\n}\n');
const keep = slice('function keepInView(', '\n}\n');
const api = new Function(`${wheel}\n${wheelPx}\n${keep}\nreturn { wheelZooms, wheelPx, keepInView };`)();
const ev = (o) => ({ ctrlKey: false, metaKey: false, deltaMode: 0, deltaX: 0, deltaY: 0, ...o });

test('pinch and ⌘/Ctrl + scroll zoom; two-finger scroll pans; a mouse wheel zooms', () => {
  assert.equal(api.wheelZooms(ev({ ctrlKey: true, deltaY: 1.5 })), true, 'a pinch arrives with ctrlKey');
  assert.equal(api.wheelZooms(ev({ metaKey: true, deltaY: 4 })), true);
  assert.equal(api.wheelZooms(ev({ deltaY: 4.2 })), false, 'a trackpad scroll');
  assert.equal(api.wheelZooms(ev({ deltaX: 3, deltaY: 0 })), false);
  assert.equal(api.wheelZooms(ev({ deltaX: 2, deltaY: 120 })), false, 'two axes at once is a trackpad');
  assert.equal(api.wheelZooms(ev({ deltaY: 30 })), false, 'small whole steps could be either: pan');
  assert.equal(api.wheelZooms(ev({ deltaY: 100 })), true, 'a mouse notch in Chrome');
  assert.equal(api.wheelZooms(ev({ deltaY: -120 })), true);
  // 133.33 at a whole devicePixelRatio: nothing scaled it, so not a notch.
  assert.equal(api.wheelZooms(ev({ deltaY: 133.33 })), false, 'not whole: a trackpad');
  assert.equal(api.wheelZooms(ev({ deltaY: 133.33 }), false, 2), false, 'not whole on Retina either');
  assert.equal(api.wheelZooms(ev({ deltaMode: 1, deltaY: 3 })), true, 'lines: a mouse wheel in Firefox');
  // A fast flick in the middle of a trackpad scroll keeps panning.
  assert.equal(api.wheelZooms(ev({ deltaY: 100 }), true), false);
  assert.equal(api.wheelZooms(ev({ ctrlKey: true, deltaY: 100 }), true), true, 'a pinch still zooms');
});

test('a mouse notch still zooms with the browser zoomed or the display scaled', () => {
  // Chrome divides the notch by the page zoom; devicePixelRatio carries it.
  assert.equal(api.wheelZooms(ev({ deltaY: 100 / 1.1 }), false, 1.1), true, '110%: 90.91');
  assert.equal(api.wheelZooms(ev({ deltaY: -100 / 0.9 }), false, 0.9), true, '90%: 111.11');
  assert.equal(api.wheelZooms(ev({ deltaY: 100 / 1.1 }), false, 2.2), true, '110% on Retina');
  assert.equal(api.wheelZooms(ev({ deltaY: 120 / 1.25 }), false, 1.25), true, 'whole already: 96');
  assert.equal(api.wheelZooms(ev({ deltaY: 100 / 1.5 }), false, 1.5), true, 'Windows at 150%: 66.67');
  assert.equal(api.wheelZooms(ev({ deltaY: 133.33 }), false, 0.75), true, '75%, rounded to 133.33');
  // A trackpad stays a pan, scaled or not.
  assert.equal(api.wheelZooms(ev({ deltaY: 73.4 }), false, 1.1), false, 'not whole once scaled');
  assert.equal(api.wheelZooms(ev({ deltaY: 4.5 }), false, 1.1), false, 'a small step');
  assert.equal(api.wheelZooms(ev({ deltaY: 10 }), false, 1.1), false, 'small whole steps pan');
  assert.equal(api.wheelZooms(ev({ deltaX: 1, deltaY: 100 / 1.1 }), false, 1.1), false, 'two axes');
  assert.equal(api.wheelZooms(ev({ deltaY: 100 / 1.1 }), true, 1.1), false, 'in the middle of a scroll');
  assert.equal(api.wheelZooms(ev({ deltaY: 73.5 }), false, 2), false, 'Retina at 100%: only whole steps');
  // Firefox counts lines at any zoom.
  assert.equal(api.wheelZooms(ev({ deltaMode: 1, deltaY: 3 }), false, 1.1), true);
});

test('wheel deltas in lines and pages become pixels', () => {
  assert.deepEqual(api.wheelPx(ev({ deltaX: 2, deltaY: 5 }), 600), { x: 2, y: 5 });
  assert.deepEqual(api.wheelPx(ev({ deltaMode: 1, deltaY: 3 }), 600), { x: 0, y: 48 });
  assert.deepEqual(api.wheelPx(ev({ deltaMode: 2, deltaX: 1 }), 600), { x: 600, y: 0 });
});

test('a pan keeps at least 80 px of the photo in the visible part of the stage', () => {
  const vr = { x: 0, y: 50, w: 800, h: 500 };
  const v = (tx, ty, scale = 1) => ({ scale, tx, ty });
  // 1000 × 600 photo at scale 1.
  assert.deepEqual(api.keepInView(v(-100, 20), 1000, 600, vr), v(-100, 20), 'in view: untouched');
  assert.deepEqual(api.keepInView(v(-5000, 20), 1000, 600, vr), v(-920, 20), 'right edge 80 px in');
  assert.deepEqual(api.keepInView(v(5000, 20), 1000, 600, vr), v(720, 20));
  assert.deepEqual(api.keepInView(v(0, -5000), 1000, 600, vr), v(0, -470));
  assert.deepEqual(api.keepInView(v(0, 5000), 1000, 600, vr), v(0, 470));
  // A photo smaller than 80 px on screen stays whole inside.
  assert.deepEqual(api.keepInView(v(-500, 60, 0.05), 1000, 600, vr), v(0, 60, 0.05));
  // Already out (a drag took it there): the wheel never pushes it further out.
  assert.deepEqual(api.keepInView(v(-5010, 20), 1000, 600, vr, v(-5000, 20)), v(-5000, 20));
  assert.deepEqual(api.keepInView(v(-4990, 20), 1000, 600, vr, v(-5000, 20)), v(-4990, 20), 'moving back in is fine');
});

test('the wheel pans or zooms, clamped, and a zoom out stops at half the fit', () => {
  const code = [slice('function zoomFloor() {', '\n}\n'), slice('function zoomAt(sx, sy, f) {', '\n}\n'), wheel, wheelPx, keep,
    slice("canvas.addEventListener('wheel'", '}, { passive: false });')].join('\n');
  const env = {
    state: { img: {}, w: 1000, h: 600, view: { scale: 1, tx: 0, ty: 0 } },
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }), addEventListener: (t, f) => { env.wheel = f; } },
    stageRect: () => ({ width: 800, height: 600 }),
    visibleRect: () => ({ x: 0, y: 0, w: 800, h: 600 }),
    fitTarget: () => ({ scale: 0.8, tx: 0, ty: 60 }),
    local: (e) => ({ x: e.clientX, y: e.clientY }),
    performance: { now: () => env.t },
    t: 0,
    stops: 0,
    stopViewAnim: () => { env.stops += 1; },
    moved: 0,
    viewMoved: () => { env.moved += 1; },
    gestureOn: false, gestureAt: -Infinity,
    window: { devicePixelRatio: 1 },
  };
  lift(code, '', env);
  const send = (o) => { env.t += 500; env.wheel({ clientX: 400, clientY: 300, preventDefault() {}, ...ev(o) }); };
  send({ deltaX: 30, deltaY: 10 });
  assert.deepEqual(env.state.view, { scale: 1, tx: -30, ty: -10 }, 'two fingers move the photo');
  assert.ok(env.stops >= 1 && env.moved >= 1, 'a running zoom stops; the view is the user\'s now');
  send({ deltaX: 50000 });
  assert.equal(env.state.view.tx, -920);
  env.state.view = { scale: 1, tx: 0, ty: 0 };
  for (let i = 0; i < 40; i++) send({ ctrlKey: true, deltaY: 50 });
  assert.equal(env.state.view.scale, 0.4, 'no smaller than half the fit');
  env.state.view = { scale: 1, tx: 0, ty: 0 };
  send({ deltaY: 100 });
  assert.ok(env.state.view.scale < 1, 'a mouse wheel notch zooms out');
});

test('a pinch Safari sends as gesture events and a ctrl wheel zooms once', () => {
  const code = [slice('function zoomFloor() {', '\n}\n'), slice('function zoomAt(sx, sy, f) {', '\n}\n'), wheel, wheelPx, keep,
    slice("canvas.addEventListener('wheel'", '}, { passive: false });'),
    slice('let gestureScale = 1;', "canvas.addEventListener('gestureend', () => { gestureOn = false; });")].join('\n');
  const on = {};
  const env = {
    state: { img: {}, w: 1000, h: 600, view: { scale: 1, tx: 0, ty: 0 } },
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }), addEventListener: (t, f) => { on[t] = f; } },
    pointers: new Map(),
    stageRect: () => ({ width: 800, height: 600 }),
    visibleRect: () => ({ x: 0, y: 0, w: 800, h: 600 }),
    fitTarget: () => ({ scale: 0.8, tx: 0, ty: 60 }),
    local: (e) => ({ x: e.clientX, y: e.clientY }),
    performance: { now: () => env.t },
    window: { devicePixelRatio: 1 },
    t: 0,
  };
  lift(code, '', env);
  const at = { clientX: 400, clientY: 300, preventDefault() {} };
  const pinch = () => { env.t += 16; on.wheel({ ...at, ...ev({ ctrlKey: true, deltaY: -10 }) }); };
  const scale = () => env.state.view.scale;
  on.gesturestart({ ...at, scale: 1 });
  on.gesturechange({ ...at, scale: 1.2 });
  assert.ok(Math.abs(scale() - 1.2) < 1e-9, 'the gesture zooms');
  pinch();
  assert.ok(Math.abs(scale() - 1.2) < 1e-9, 'its ctrl wheel twin does not');
  on.wheel({ ...at, ...ev({ metaKey: true, deltaY: -10 }) });
  assert.ok(Math.abs(scale() - 1.2) < 1e-9, '⌘ wheel waits too');
  on.gestureend({ ...at, scale: 1.2 });
  pinch();
  assert.ok(scale() > 1.2, 'after gestureend a ctrl wheel zooms again');
  // A gestureend that never came: a second later the wheel zooms again.
  const s = scale();
  on.gesturestart({ ...at, scale: 1 });
  env.t += 1500;
  pinch();
  assert.ok(scale() > s, 'a stuck gesture lets go');
  on.gestureend({ ...at, scale: 1 });
  // On iPhone and iPad, a gesture with fingers down is left alone and holds nothing.
  env.pointers.set(1, {});
  on.gesturestart({ ...at, scale: 1 });
  const t = scale();
  pinch();
  assert.ok(scale() > t, 'no gesture taken, so the wheel is not held');
  on.gesturechange({ ...at, scale: 2 });
  assert.ok(Math.abs(scale() - t * Math.exp(0.1)) < 1e-9, 'the gesture itself is left alone too');
});

test('the zoom buttons stop at half the fit too', () => {
  const code = slice('function zoomFloor() {', '\n}\n') + slice('function zoomStep(f) {', '\n}\n');
  const env = {
    state: { img: {}, view: { scale: 0.45, tx: 0, ty: 0 } },
    zoomGoal: null, viewAnim: null,
    visibleRect: () => ({ x: 0, y: 0, w: 800, h: 600 }),
    fitTarget: () => ({ scale: 0.8 }),
    goals: [],
    animateViewTo: (g) => env.goals.push(g),
  };
  const z = lift(code, 'zoomStep, zoomFloor', env);
  assert.equal(z.zoomFloor(), 0.4);
  z.zoomStep(0.8);
  assert.equal(env.goals[0].scale, 0.4);
  // Already below it (the window grew): a zoom out leaves the scale be.
  env.state.view.scale = 0.3;
  z.zoomStep(0.8);
  assert.equal(env.goals[1].scale, 0.3);
  z.zoomStep(1.25);
  assert.equal(env.goals[2].scale, 0.375);
});

test('a zoom in never zooms out and a zoom out never in, whatever the fit', () => {
  // A 16×16 icon fits near 59, a 30,000 px panorama on a phone near 0.012.
  for (const fit of [59, 0.012, 0.8]) {
    for (const s0 of [fit, fit / 2, fit * 1.5, 40, 0.02, 1]) {
      for (const f of [0.5, 0.8, 1.25, 2]) {
        const view = { scale: s0, tx: 0, ty: 0 };
        const env = {
          state: { img: {}, view },
          zoomGoal: null, viewAnim: null,
          visibleRect: () => ({ x: 0, y: 0, w: 800, h: 600 }),
          fitTarget: () => ({ scale: fit }),
          goals: [],
          animateViewTo: (g) => env.goals.push(g),
        };
        const code = slice('function zoomFloor() {', '\n}\n') + slice('function zoomAt(sx, sy, f) {', '\n}\n') +
          slice('function zoomStep(f) {', '\n}\n');
        const z = lift(code, 'zoomAt, zoomStep', env);
        z.zoomStep(f);
        z.zoomAt(400, 300, f);
        for (const s of [env.goals[0].scale, view.scale]) {
          const at = `fit ${fit}, scale ${s0}, ×${f}: ${s}`;
          if (f > 1) assert.ok(s >= s0, at);
          else assert.ok(s <= s0, at);
        }
      }
    }
  }
  // Inside the usual range nothing changed: 40 at most, half the fit at least.
  const view = { scale: 30, tx: 0, ty: 0 };
  const env = { state: { img: {}, view }, fitTarget: () => ({ scale: 0.8 }) };
  const z = lift(slice('function zoomFloor() {', '\n}\n') + slice('function zoomAt(sx, sy, f) {', '\n}\n'), 'zoomAt', env);
  z.zoomAt(0, 0, 2);
  assert.equal(view.scale, 40);
  z.zoomAt(0, 0, 1e-6);
  assert.equal(view.scale, 0.4);
});

test('a resize keeps a view the user moved in reach of the smaller stage', () => {
  const code = slice('function resize() {', '\n}\n') + keep;
  const view = { scale: 1, tx: 1150, ty: 700 };
  const env = {
    state: { img: {}, w: 1000, h: 600, view },
    autoFit: false,
    framedBox: null,
    canvas: {}, ctx: { setTransform() {} },
    window: { devicePixelRatio: 1 },
    stageRect: () => ({ width: 800, height: 600 }),
    visibleRect: () => ({ x: 0, y: 0, w: 800, h: 600 }),
    draws: 0,
    draw: () => { env.draws += 1; },
  };
  lift(code, 'resize', env).resize();
  assert.deepEqual(view, { scale: 1, tx: 720, ty: 520 }, '80 px of the photo stay on screen');
  assert.equal(env.draws, 1);
});

test('the shortcuts list says how to move and zoom with a trackpad', () => {
  assert.match(html, /<dd>Drag or two-finger scroll: move the photo\. Mouse wheel, pinch, or ⌘\/Ctrl \+ scroll: zoom\.<\/dd>/);
});

// ---------- the drop label ----------

test('the drop highlight says what a drop does, and only shows for files', () => {
  const rule = css.slice(css.indexOf('.stage.drag::after {'), css.indexOf('}', css.indexOf('.stage.drag::after {')));
  assert.match(rule, /content: "Drop to open";/);
  assert.match(rule, /font-size: 17px;/);
  assert.match(rule, /color: var\(--tint\);/);
  assert.match(css, /\.stage\.drag\.drag-replace::after \{ content: "Drop to open\. Your marks will be replaced\."; \}/);
  const over = slice("stage.addEventListener('dragover'", '\n});');
  assert.match(over, /if \(!dragsFiles\(e\)\) return;/);
  assert.match(over, /stage\.classList\.toggle\('drag-replace', marksChanged\(\)\);/);
});

test('the drag highlight is only for files', () => {
  const env = { stageListeners: {}, classes: new Set(), changed: true };
  const on = (map) => (t, f) => { (map[t] ||= []).push(f); };
  const code = slice("stage.addEventListener('dragenter', warmPhotoModules);", "window.addEventListener('paste'");
  lift(code.slice(0, code.lastIndexOf('window.addEventListener')), '', Object.assign(env, {
    window: { addEventListener() {} },
    stage: {
      addEventListener: on(env.stageListeners),
      classList: {
        add: (c) => env.classes.add(c),
        remove: (c) => env.classes.delete(c),
        toggle: (c, f) => (f ? env.classes.add(c) : env.classes.delete(c)),
      },
    },
    marksChanged: () => env.changed,
  }));
  const over = (types) => {
    const e = { dataTransfer: { types }, prevented: false, preventDefault() { e.prevented = true; } };
    for (const f of env.stageListeners.dragover) f(e);
    return e;
  };
  assert.equal(over(['text/plain']).prevented, true, 'a drop still lands, to say why it is refused');
  assert.deepEqual([...env.classes], []);
  over(['Files']);
  assert.deepEqual([...env.classes].sort(), ['drag', 'drag-replace']);
});
