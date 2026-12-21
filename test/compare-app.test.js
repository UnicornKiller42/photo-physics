// Compare with another copy in src/app.js: a comparison overtaken by a newer
// one, or by another photo, never paints and frees what it made; opening a
// photo clears the result; the compare page's drops and pastes go to the
// other copy only while it is open; and the result stays out of the report,
// Save analysis and Copy as text. The app.js pieces are lifted from its
// source and run against stand-ins.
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

// Free names not in env become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** loadCompareFile with its helpers, each picture's decode held until released. */
function kit() {
  const decodes = [];
  const log = { opened: 0, rendered: 0, created: 0, released: 0, drawn: 0, fitted: [], focused: [], hints: [], said: [], opts: null };
  const gates = [];
  const canvas = () => { log.created++; return { width: 10, height: 10, getContext: () => ({ getImageData: () => ({}) }) }; };
  class FakeImage {
    constructor() { this.naturalWidth = 0; this.naturalHeight = 0; }
    decode() {
      return new Promise((resolve, reject) => decodes.push({
        ok: () => { this.naturalWidth = 400; this.naturalHeight = 300; resolve(); },
        fail: reject,
      }));
    }
  }
  const env = {
    state: { img: {}, w: 800, h: 600, file: null, fileInfo: null, cmp: null, cmpRun: 0, pending: null },
    ui: { view: 'home', check: null, mark: false },
    document: { body: 'body', activeElement: 'button' },
    $: (id) => ({ id }),
    draw: () => { log.drawn++; },
    fitView: (animate) => { log.fitted.push(animate); },
    moveFocus: (el) => { log.focused.push(el?.id); },
    Image: FakeImage,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
    IMAGE_EXT: /\.(jpe?g|png)$/i,
    RAW_EXT: /\.dng$/i,
    MODULE_ERROR: 'module error',
    NO_SIZE: 'no size',
    cleanText: (s) => s,
    openError: () => 'open error',
    setHint: (t) => log.hints.push(t),
    // Reading the other file's metadata waits for its gate when one is set.
    hold: false,
    loadMetadata: async () => ({ readFileInfo: () => (env.hold ? new Promise((r) => gates.push(() => r({ format: 'jpeg' }))) : { format: 'jpeg' }), sniffFormat: () => null }),
    loadCompare: async () => ({
      SIDE: 512,
      compareCopies: (a, b, opts) => { log.opts = opts; return 'steps'; },
      runSliced: async (steps, stale) => (stale() ? null : env.fail ? null : { kind: 'same', areas: [] }),
      // The words for a result, which loadCompareFile takes from the module.
      compareCard: () => ({ title: 'No edits found between the copies.', sub: '' }),
    }),
    orientedCanvas: canvas,
    releaseCanvas: (cv) => { if (cv) log.released++; },
    renderCompareRow: () => {},
    renderCompare: () => { log.rendered++; },
    openCompare: () => { log.opened++; env.ui.view = 'compare'; },
    compareCard: null, compareAreaText: null, compareMetaMore: null, compareCanvasText: null,
    announce: (t) => log.said.push(t),
    goHome: () => { env.ui.view = 'home'; },
  };
  const code = [
    slice('function dropCompare(c) {', '\n}\n'),
    slice('function clearCompare() {', '\n}\n'),
    slice('function failCompare(text) {', '\n}\n'),
    slice('async function loadCompareFile(file) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'loadCompareFile, clearCompare', env);
  const file = (name) => ({ name, type: 'image/jpeg', arrayBuffer: async () => new ArrayBuffer(4) });
  return { env, api, log, decodes, gates, file };
}

test('a comparison shows its result once it is done', async () => {
  const { env, api, log, decodes, file } = kit();
  const p = api.loadCompareFile(file('earlier.jpg'));
  await tick();
  assert.equal(env.state.cmp.busy, true, 'busy while decoding');
  decodes[0].ok();
  await p;
  assert.equal(env.state.cmp.busy, false);
  assert.equal(env.state.cmp.result.kind, 'same');
  assert.equal(log.opened, 1);
  assert.deepEqual(log.said, ['No edits found between the copies. ']);
});

test('a new photo clears the comparison, and the run in progress never paints', async () => {
  const { env, api, log, decodes, file } = kit();
  const p = api.loadCompareFile(file('earlier.jpg'));
  await tick();
  // loadImage calls clearCompare() when another photo opens.
  api.clearCompare();
  assert.equal(env.state.cmp, null);
  decodes[0].ok();
  await p;
  assert.equal(env.state.cmp, null, 'the stale run left no result');
  assert.equal(log.opened, 0);
  assert.equal(log.rendered, 0);
  assert.equal(log.said.length, 0);
  assert.equal(log.released, log.created, 'nothing it made is kept');
});

test('a run made stale after its canvases exist frees them', async () => {
  const { env, api, log, decodes, gates, file } = kit();
  env.hold = true;
  const p = api.loadCompareFile(file('earlier.jpg'));
  await tick();
  decodes[0].ok();
  for (let i = 0; i < 5 && !gates.length; i++) await tick();
  assert.equal(gates.length, 1, 'reading the metadata');
  assert.equal(log.created, 1, 'only the view so far; the thumbnails come after the metadata');
  api.clearCompare();
  gates[0]();
  await p;
  assert.equal(env.state.cmp, null);
  assert.equal(log.opened, 0);
  assert.equal(log.released, log.created, 'everything it made is freed');
});

test('a newer copy overtakes an older one still decoding', async () => {
  const { env, api, log, decodes, file } = kit();
  const p1 = api.loadCompareFile(file('first.jpg'));
  await tick();
  const p2 = api.loadCompareFile(file('second.jpg'));
  await tick();
  decodes[1].ok();
  await p2;
  decodes[0].ok();
  await p1;
  assert.equal(env.state.cmp.name, 'second.jpg');
  assert.equal(log.opened, 1, 'only the newer run painted');
});

test('a copy that fails to open brings back the comparison before it', async () => {
  const { env, api, log, decodes, file } = kit();
  const p1 = api.loadCompareFile(file('first.jpg'));
  await tick();
  decodes[0].ok();
  await p1;
  const done = env.state.cmp;
  const p2 = api.loadCompareFile(file('broken.jpg'));
  await tick();
  decodes[1].fail(new Error('bad'));
  await p2;
  assert.equal(env.state.cmp, done);
  assert.deepEqual(log.hints, ['open error']);
});

test('nothing to compare with before a photo is open, or with a file that is no picture', async () => {
  const { env, api, log, file } = kit();
  env.state.img = null;
  await api.loadCompareFile(file('earlier.jpg'));
  assert.equal(env.state.cmp, null);
  env.state.img = {};
  await api.loadCompareFile({ name: 'notes.txt', type: 'text/plain' });
  assert.equal(env.state.cmp, null);
  assert.equal(log.hints.length, 2);
});

test('opening a photo clears the comparison, next to the thumbnail reset', () => {
  assert.match(slice('function loadImage(url', '\n}\n'), /state\.fileThumb = null;\n\s*clearCompare\(\);/);
});

test('drops and pastes go to the other copy only while the compare page is open', () => {
  for (const type of ['drop', 'paste']) {
    const at = src.lastIndexOf(`window.addEventListener('${type}', (e) => {\n  if (ui.view !== 'compare'`);
    assert.ok(at > 0, `a ${type} listener for the compare page`);
    const body = src.slice(at, src.indexOf('}, true);', at) + 9);
    assert.match(body, /stopImmediatePropagation\(\)/);
    assert.match(body, /loadCompareFile\(/);
    assert.ok(body.endsWith('}, true);'), 'in the capture phase, ahead of the usual handlers');
  }
});

test('the comparison stays out of the report, Save analysis and Copy as text', () => {
  for (const fn of ['async function buildReport() {', 'async function exportAnalysis() {', 'function reportTextFor(hash) {', 'async function copyReportText() {', 'async function shareReport() {']) {
    assert.doesNotMatch(slice(fn, '\n}\n'), /cmp|compare/i, fn);
  }
  assert.doesNotMatch(readFileSync(new URL('../src/report.js', import.meta.url), 'utf8'), /\bcmp\b|compareCopies|compareCard/);
});

test('src/compare.js is loaded on demand, precached, and not preloaded', () => {
  assert.match(src, /const loadCompare = once\(\(\) => import\('\.\/compare\.js'\)\);/);
  assert.doesNotMatch(src, /^import[^;]*'\.\/compare\.js'/m);
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(index, /modulepreload" href="src\/compare\.js"/);
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), /'src\/compare\.js',/);
});

// ---------- review fixes ----------

/** Runs one comparison to its end, with `during` called while its picture decodes. */
async function runOne(k, during = () => {}) {
  const p = k.api.loadCompareFile(k.file('earlier.jpg'));
  await tick();
  during();
  k.decodes[k.decodes.length - 1].ok();
  await p;
}

test('a drop or paste while the Examples gallery covers the compare page opens a photo as usual', () => {
  for (const type of ['drop', 'paste']) {
    const at = src.lastIndexOf(`window.addEventListener('${type}', (e) => {`);
    const body = src.slice(src.indexOf('(e) => {', at), src.indexOf('}, true);', at) + 1);
    const calls = [];
    const env = {
      ui: { view: 'compare' },
      state: { img: {} },
      gallery: { hidden: false },
      $: (id) => (id === 'gallery' ? env.gallery : {}),
      isPhoto: () => true,
      endDrag: () => {},
      loadCompareFile: (f) => calls.push(f),
    };
    const { h } = lift(`const h = ${body};`, 'h', env);
    let stopped = 0;
    const e = {
      dataTransfer: { files: [{ name: 'x.jpg' }] },
      clipboardData: { items: [{ type: 'image/png', getAsFile: () => ({ name: 'pasted' }) }] },
      preventDefault() {},
      stopImmediatePropagation() { stopped++; },
    };
    h(e);
    assert.equal(calls.length, 0, `${type}: the gallery is open, so the usual handler opens it`);
    assert.equal(stopped, 0, type);
    env.gallery.hidden = true;
    h(e);
    assert.equal(calls.length, 1, `${type}: the gallery is shut, so it is the other copy`);
    assert.equal(stopped, 1, type);
  }
});

test('on the compare page the photo is redrawn when a comparison starts, finishes or fails', async () => {
  const k = kit();
  k.env.ui.view = 'compare';
  const p = k.api.loadCompareFile(k.file('earlier.jpg'));
  await tick();
  assert.equal(k.log.drawn, 1, 'the old outlines clear as the busy page shows');
  k.decodes[0].ok();
  await p;
  assert.equal(k.log.opened, 0, 'already there');
  assert.deepEqual(k.log.fitted, [false]);
  assert.equal(k.log.drawn, 2);
  // A second run that fails brings back the first, drawn.
  k.env.fail = true;
  const p2 = k.api.loadCompareFile(k.file('second.jpg'));
  await tick();
  k.decodes[1].ok();
  await p2;
  assert.equal(k.env.state.cmp.result.kind, 'same', 'the first result is back');
  assert.deepEqual(k.log.fitted, [false, false]);
  assert.equal(k.log.drawn, 4);
});

test('a finished comparison opens the compare page only where it was started', async () => {
  // Still on the File finding: it opens.
  let k = kit();
  Object.assign(k.env.ui, { view: 'detail', check: 'file' });
  await runOne(k);
  assert.equal(k.log.opened, 1);

  // Started at home, then marking began: it waits on the home row.
  k = kit();
  await runOne(k, () => { k.env.ui.mark = true; });
  assert.equal(k.log.opened, 0);
  assert.deepEqual(k.log.said, ['Comparison ready. No edits found between the copies.']);
  assert.equal(k.env.state.cmp.result.kind, 'same', 'the result is kept for the row');

  // A point placed but the mark not finished.
  k = kit();
  await runOne(k, () => { k.env.state.pending = { a: 1 }; });
  assert.equal(k.log.opened, 0);

  // Moved on to another finding.
  k = kit();
  await runOne(k, () => { Object.assign(k.env.ui, { view: 'detail', check: 'lens' }); });
  assert.equal(k.log.opened, 0);
  assert.equal(k.env.ui.view, 'detail', 'left where they are');

  // Started on another finding's page (a picker opened from elsewhere): not pulled away.
  k = kit();
  Object.assign(k.env.ui, { view: 'mark' });
  await runOne(k);
  assert.equal(k.log.opened, 0);
});

test('focus moves to the page title when the busy page hides the buttons, and back if it was lost', async () => {
  const k = kit();
  k.env.ui.view = 'compare';
  const p = k.api.loadCompareFile(k.file('earlier.jpg'));
  await tick();
  assert.deepEqual(k.log.focused, ['navTitle'], 'focus leaves Choose another copy as it hides');
  // The browser dropped focus to the body meanwhile.
  k.env.document.activeElement = k.env.document.body;
  k.decodes[0].ok();
  await p;
  assert.deepEqual(k.log.focused, ['navTitle', 'navTitle']);
  // Focus still on something: left alone.
  k.env.document.activeElement = 'button';
  const p2 = k.api.loadCompareFile(k.file('second.jpg'));
  await tick();
  k.decodes[1].ok();
  await p2;
  assert.deepEqual(k.log.focused, ['navTitle', 'navTitle', 'navTitle'], 'only the busy start moved it');
  // A failure with focus lost.
  k.env.fail = true;
  const p3 = k.api.loadCompareFile(k.file('third.jpg'));
  await tick();
  k.env.document.activeElement = k.env.document.body;
  k.decodes[2].ok();
  await p3;
  assert.deepEqual(k.log.focused, ['navTitle', 'navTitle', 'navTitle', 'navTitle', 'navTitle']);
});

test('a comparison waits for this photo’s file info still being read', async () => {
  const k = kit();
  let give;
  k.env.state.fileInfo = new Promise((r) => { give = r; });
  const p = k.api.loadCompareFile(k.file('earlier.jpg'));
  await tick();
  k.decodes[0].ok();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(k.log.opts, null, 'not compared before the info is in');
  give({ format: 'jpeg', bytes: 1000 });
  await p;
  assert.deepEqual(k.log.opts.infoA, { format: 'jpeg', bytes: 1000 });
  assert.deepEqual(k.log.opts.infoB, { format: 'jpeg' });
});

test('a run made stale while this photo’s info is read paints nothing', async () => {
  const k = kit();
  let give;
  k.env.state.fileInfo = new Promise((r) => { give = r; });
  const p = k.api.loadCompareFile(k.file('earlier.jpg'));
  await tick();
  k.decodes[0].ok();
  for (let i = 0; i < 5; i++) await tick();
  k.api.clearCompare();
  give({ format: 'jpeg' });
  await p;
  assert.equal(k.env.state.cmp, null);
  assert.equal(k.log.opts, null);
  assert.equal(k.log.released, k.log.created);
});

test('loadImage keeps the file info promise for the comparison, guarded by its run', () => {
  const body = slice('function loadImage(url', '\n}\n');
  assert.match(body, /state\.fileInfo = infoP \? infoP\.then\(\(info\) => \(fileRun === state\.fileRun \? info : null\), \(\) => null\) : null;/);
  assert.ok(body.indexOf('state.fileInfo =') < body.indexOf('clearCompare();'), 'set before the old comparison is cleared');
});

test('the photo label on the compare page describes the comparison, not the marks', async () => {
  const { compareCanvasText } = await import('../src/compare.js');
  const code = slice('function labelCanvas(', '\n}\n');
  const attrs = {};
  const canvas = { setAttribute: (key, v) => { attrs[key] = v; }, removeAttribute() {}, getAttribute: (key) => attrs[key] };
  const label = (view, cmp) => {
    new Function('canvas', 'ui', 'state', 'compareCanvasText', `${code}\nlabelCanvas();`)(
      canvas, { view, cards: [], focus: { check: 'compare' } },
      { img: {}, name: 'Harbour', constraints: [1, 2], reflections: [], groups: [], cmp }, compareCanvasText);
    return attrs['aria-label'];
  };
  const cmp = { busy: false, show: 'diff', result: { kind: 'same', areas: [{}, {}, {}] } };
  assert.equal(label('compare', cmp), 'Harbour, outlining C1, C2 and C3, the areas that differ from the other copy. They are listed under Areas that differ.');
  assert.equal(label('compare', { ...cmp, show: 'other' }), 'Harbour, showing the other copy in its place, lined up on it.');
  assert.match(label('home', cmp), /2 marks/);
  for (const name of ['function renderCompare() {']) assert.match(slice(name, '\n}\n'), /labelCanvas\(\)/);
});
