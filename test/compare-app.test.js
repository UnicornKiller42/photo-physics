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
  const log = { opened: 0, rendered: 0, created: 0, released: 0, hints: [], said: [] };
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
    state: { img: {}, w: 800, h: 600, file: null, cmp: null, cmpRun: 0 },
    ui: { view: 'home' },
    Image: FakeImage,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
    IMAGE_EXT: /\.(jpe?g|png)$/i,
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
      compareCopies: () => 'steps',
      runSliced: async (steps, stale) => (stale() ? null : { kind: 'same', areas: [] }),
    }),
    orientedCanvas: canvas,
    releaseCanvas: (cv) => { if (cv) log.released++; },
    renderCompareRow: () => {},
    renderCompare: () => { log.rendered++; },
    openCompare: () => { log.opened++; env.ui.view = 'compare'; },
    compareCard: () => ({ title: 'No edits found between the copies.', sub: '' }),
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
  assert.equal(log.created, 3);
  api.clearCompare();
  gates[0]();
  await p;
  assert.equal(env.state.cmp, null);
  assert.equal(log.opened, 0);
  assert.equal(log.released, 3);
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
