// Opening a photo, and the Examples page around it: a press on the old photo
// that must not carry over to the new one, focus handed back as the examples
// close, a refused file dropped on the examples, and the EXIF thumbnail's
// bitmap. src/app.js runs against the page, so these pieces are lifted from
// its source and run against stand-ins, as in load-photo.test.js.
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

// ---------- a press on the old photo while the new one opens ----------

const listeners = () => {
  const on = {};
  return {
    on,
    addEventListener: (t, f) => { (on[t] ||= []).push(f); },
    fire(t, e) { for (const f of on[t] || []) f({ type: t, ...e }); },
  };
};

// The pointer code with stand-ins around it (as in canvas-pointer.test.js):
// one shadow mark whose ends are hit within 12 px.
function makeCanvas() {
  const code = [
    slice('function zoomAt(sx, sy, f) {', '\n}\n'),
    slice('let drag = null;', "window.addEventListener('blur', () => { if (drag || pointers.size) abandonGesture(); });"),
  ].join('\n');
  const env = {
    canvas: Object.assign(listeners(), {
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle() {} },
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      setPointerCapture() {},
    }),
    window: listeners(),
    ui: { mark: true },
    state: {
      img: {}, w: 1000, h: 1000, pending: null, selected: null, activeGroup: 0, hover: null, mouse: null,
      view: { scale: 1, tx: 0, ty: 0 },
      constraints: [{ a: { x: 100, y: 100 }, b: { x: 300, y: 300 } }],
      groups: [], reflections: [],
    },
    added: [],
    commits: [],
  };
  const make = new Function('env', `
    const { canvas, ui, state } = env;
    const window = env.window;
    let loupe = null, autoFit = true, framedBox = null;
    // Frames are queued and never run here: the stubs draw and analyse nothing.
    const requestAnimationFrame = () => 1, cancelAnimationFrame = () => {};
    const $ = () => ({ textContent: '' });
    const draw = () => {}, markLists = () => {}, renderGroupList = () => {}, hideKeyCursor = () => {};
    const analyze = () => {}, reanalyze = () => {}, stopViewAnim = () => {};
    const viewMoved = () => { autoFit = false; framedBox = null; };
    const toImage = (x, y) => ({ x: (x - state.view.tx) / state.view.scale, y: (y - state.view.ty) / state.view.scale });
    const toScreen = (p) => ({ x: p.x * state.view.scale + state.view.tx, y: p.y * state.view.scale + state.view.ty });
    const pointRef = (hit) => state.constraints[hit.i];
    const hitTest = (x, y, r = 12) => {
      for (const which of ['a', 'b']) {
        const q = toScreen(state.constraints[0][which]);
        if (Math.hypot(q.x - x, q.y - y) <= r) return { kind: 'shadow', i: 0, which };
      }
      return null;
    };
    const takeMarks = () => JSON.stringify(state.constraints);
    const refine = (p) => p;
    const commit = (before, label) => env.commits.push({ before, label });
    const markId = () => 'S1';
    const addPoint = (p) => env.added.push(p);
    ${code}
    return { get drag() { return drag; }, pointers, dropGesture: typeof dropGesture === 'function' ? dropGesture : null };
  `);
  const api = make(env);
  const ev = (id, x, y, extra = {}) => ({ pointerId: id, clientX: x, clientY: y, pointerType: 'mouse', button: 0, buttons: 1, ctrlKey: false, ...extra });
  const c = env.canvas;
  return {
    env, s: env.state, api,
    down: (id, x, y) => c.fire('pointerdown', ev(id, x, y)),
    move: (id, x, y) => c.fire('pointermove', ev(id, x, y)),
    up: (id, x, y) => c.fire('pointerup', ev(id, x, y, { buttons: 0 })),
  };
}

test('a point dragged on the old photo leaves the new photo\'s marks and history alone', () => {
  const k = makeCanvas();
  // A slow example arrives while a point of the photo on screen is dragged.
  k.down(1, 100, 100);
  k.move(1, 150, 150);
  assert.equal(k.api.drag?.kind, 'point');
  assert.equal(typeof k.api.dropGesture, 'function', 'opening a photo can drop the press');
  // What loadImage does once the new photo decodes.
  k.s.constraints = [{ a: { x: 600, y: 600 }, b: { x: 800, y: 900 } }];
  k.api.dropGesture();
  assert.equal(k.api.drag, null);
  assert.equal(k.api.pointers.size, 0);
  k.move(1, 400, 400);
  k.up(1, 400, 400);
  assert.deepEqual(k.s.constraints, [{ a: { x: 600, y: 600 }, b: { x: 800, y: 900 } }], 'the new mark did not move');
  assert.deepEqual(k.env.commits, [], 'no step holding the old photo\'s marks');
  assert.deepEqual(k.env.added, [], 'the release places no point either');
});

test('a tap on the old photo does not place a point on the new one', () => {
  const k = makeCanvas();
  k.down(1, 500, 500);
  k.s.constraints = [{ a: { x: 600, y: 600 }, b: { x: 800, y: 900 } }];
  k.api.dropGesture?.();
  k.up(1, 500, 500);
  assert.deepEqual(k.env.added, []);
});

test('loadImage drops a press in progress with the old photo\'s history', () => {
  const load = slice('function loadImage(url', '\n}\n');
  assert.match(load, /dropGesture\(\);\n\s*resetHistory\(\);/);
});

// ---------- focus as the examples close ----------

// A small DOM: elements with ids, parents for contains() and closest().
function makeDom() {
  const doc = { activeElement: null };
  const els = {};
  const node = (id, parent = null) => {
    const n = {
      id, parent, hidden: false, isConnected: true,
      focus() { doc.activeElement = n; },
      contains(x) { for (let p = x; p; p = p.parent) if (p === n) return true; return false; },
      querySelector() { return n.first || null; },
    };
    els[id] = n;
    return n;
  };
  doc.body = node('body');
  doc.body.classList = { add() {}, remove() {} };
  return { doc, node, $: (id) => els[id] || null };
}

function galleryKit(noImg = false) {
  const { doc, node, $ } = makeDom();
  doc.body.classList.contains = (c) => noImg && c === 'no-img';
  const top = node('topbar', doc.body);
  node('demo', top);
  node('demo2', node('empty', doc.body));
  node('main', doc.body);
  const g = node('gallery', doc.body);
  g.hidden = true;
  const grid = node('galGrid', g);
  grid.first = node('card', grid);
  node('keys', doc.body);
  doc.querySelector = (sel) => (sel === 'main' ? $('main') : null);
  const env = { $, document: doc, galleryOpen: false, galleryReturn: null, galleryInert: [], reducedMotion: { matches: true } };
  const code = [slice('function inertBehindGallery(on) {', '\n}\n'), slice('function showGallery(e) {', '\n}\n'),
    slice('function hideGallery(e) {', '\n}\n')].join('\n');
  return { doc, $, api: lift(code, 'showGallery, hideGallery', env) };
}

test('examples opened with nothing focused (Safari taps, ?examples) hand focus to the Examples button', () => {
  const k = galleryKit();
  // Safari does not focus a tapped button, and ?examples opens on load.
  k.doc.activeElement = k.doc.body;
  k.api.showGallery();
  assert.equal(k.doc.activeElement, k.$('card'));
  assert.equal(k.api.hideGallery(), k.$('demo'));
  assert.equal(k.doc.activeElement, k.$('demo'), 'not left on <body>');
});

test('on the start screen, where the bar hides Examples, focus goes back to the hero\'s Try an example', () => {
  const k = galleryKit(true);
  k.doc.activeElement = k.doc.body;
  k.api.showGallery();
  assert.equal(k.api.hideGallery(), k.$('demo2'));
  assert.equal(k.doc.activeElement, k.$('demo2'));
});

test('focus that fell to the page inside the examples still goes back as they close', () => {
  const k = galleryKit();
  k.doc.activeElement = k.$('demo');
  k.api.showGallery();
  // A click on the gallery's background drops focus to <body>; then Esc.
  k.doc.activeElement = k.doc.body;
  assert.equal(k.api.hideGallery(), k.$('demo'));
  assert.equal(k.doc.activeElement, k.$('demo'));
  // Focus somewhere real outside them (the shortcuts dialog) is left alone.
  k.api.showGallery();
  k.$('keys').focus();
  assert.equal(k.api.hideGallery(), null);
  assert.equal(k.doc.activeElement, k.$('keys'));
});

// ---------- a refused file dropped on the examples ----------

test('a file that is not a picture closes the examples, so its hint is seen', () => {
  const order = [];
  const env = {
    URL: { createObjectURL: () => 'blob:f' },
    IMAGE_EXT: /\.(jpe?g|png)$/i,
    RAW_EXT: /\.dng$/i,
    hideGallery: () => order.push('gallery closed'),
    setHint: () => order.push('hint'),
    openError: () => 'not a picture',
    loadImage: () => order.push('load'),
  };
  const api = lift(slice('function loadFile(file) {', '\n}\n'), 'loadFile', env);
  api.loadFile({ name: 'notes.pdf', type: 'application/pdf' });
  assert.deepEqual(order, ['gallery closed', 'hint']);
});

// Camera RAW files often come as application/octet-stream or a vendor type;
// they must reach the bytes, so a failed open names them as RAW.
test('a RAW file with a non-image type is opened, so its hint can name it as RAW', async () => {
  const { RAW_EXT } = await import('../src/plain.js');
  const IMAGE_EXT = new Function(`${slice('const IMAGE_EXT =', ';')} return IMAGE_EXT;`)();
  for (const [name, type] of [['P1000001.nrw', 'application/octet-stream'], ['P1000001.ORF', 'application/octet-stream'],
    ['DSC_0001.nef', 'application/x-nikon-nef'], ['notes.pdf', 'application/pdf'], ['photo.nrw.pdf', 'application/octet-stream']]) {
    const order = [];
    const env = {
      URL: { createObjectURL: () => 'blob:f' }, IMAGE_EXT, RAW_EXT,
      hideGallery() {}, opening() {},
      setHint: () => order.push('hint'),
      openError: () => 'not a picture',
      loadImage: () => order.push('load'),
    };
    const api = lift(slice('function loadFile(file) {', '\n}\n'), 'loadFile', env);
    api.loadFile({ name, type, size: 1, arrayBuffer: async () => new ArrayBuffer(1) });
    assert.deepEqual(order, [/\.pdf$/.test(name) ? 'hint' : 'load'], name);
  }
});

// ---------- the EXIF thumbnail's bitmap ----------

function thumbKit() {
  const closed = [];
  const env = {
    state: { fileRun: 1, imgRun: 1, img: {}, w: 400, h: 300, fileThumb: null, file: { exif: { orientation: 1, thumb: { bytes: new Uint8Array(4) } } } },
    Blob: class { constructor(parts, o) { this.o = o; } },
    createImageBitmap: async () => ({ width: 160, height: 120, close() { closed.push(this); } }),
    orientedCanvas: () => ({}),
    grayOf: () => ({}),
    metaMod: { shownOrientation: (i) => i.exif.orientation, compareThumb: () => ({ score: 0 }) },
    analyze() {},
  };
  const api = lift(slice('async function checkThumb(run) {', '\n}\n'), 'checkThumb', env);
  return { env, api, closed };
}

test('the EXIF thumbnail\'s bitmap is closed once drawn, and when its photo was replaced', async () => {
  const k = thumbKit();
  await k.api.checkThumb(1);
  assert.ok(k.env.state.fileThumb, 'compared');
  assert.equal(k.closed.length, 1);

  const m = thumbKit();
  const p = m.api.checkThumb(1);
  m.env.state.fileRun = 2; // another photo opened while it decoded
  await p;
  assert.equal(m.env.state.fileThumb, null);
  assert.equal(m.closed.length, 1);
});

test('the EXIF thumbnail is turned as the image is shown: by irot in HEIF, not EXIF orientation', async () => {
  const k = thumbKit();
  const turns = [];
  k.env.orientedCanvas = (src, w, h, o) => { turns.push(o); return {}; };
  k.env.state.file = { format: 'avif', rotation: 0, exif: { orientation: 6, thumb: { bytes: new Uint8Array(4) } } };
  k.env.metaMod.shownOrientation = (await import('../src/metadata.js')).shownOrientation;
  await k.api.checkThumb(1);
  assert.deepEqual(turns, [1, 1], 'sips leaves the AVIF and its thumbnail unturned');
});

// ---------- the display copies of a huge photo ----------

test('a panorama\'s display copies stay inside the widest canvas browsers allow', async () => {
  const { fitCanvas, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } = await import('../src/canvas.js');
  const made = [];
  const env = {
    fitCanvas, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE,
    document: { createElement: () => { const cv = { getContext: () => ({ drawImage() {} }) }; made.push(cv); return cv; } },
    releaseCanvas() {},
  };
  const code = [slice('const PREVIEW_PIXELS =', '\n'), slice('const SCREEN_PIXELS =', '\n'),
    slice('function previewSize(w, h, max) {', '\n}\n'), slice('function makePreview(img, w, h) {', '\n}\n')].join('\n');
  const api = lift(code, 'makePreview', env);
  // 20 MP, past the canvas area: by area alone the copy would be ~25000 wide.
  const out = api.makePreview({}, 40000, 500);
  assert.equal(out.length, 2);
  for (const cv of out) {
    assert.ok(cv.width <= MAX_CANVAS_SIDE && cv.height <= MAX_CANVAS_SIDE, `${cv.width} x ${cv.height}`);
    assert.ok(Math.abs(cv.width / cv.height - 80) < 1, 'the aspect ratio is kept');
  }
  // An ordinary 50 MP photo keeps the copies sized by area alone.
  const big = api.makePreview({}, 8660, 5774);
  const f = fitCanvas(8660, 5774, 8e6);
  assert.deepEqual([big[1].width, big[1].height], [f.w, f.h]);
});
