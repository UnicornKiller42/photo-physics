// The x/y readout under the findings (#coords) follows the pointer or the
// keyboard crosshair on the photo. It is emptied when the pointer leaves the
// photo, when marking ends with the crosshair shown, and when another photo
// opens, so it never shows a spot the pointer has left or the last photo's
// pixels. The pieces are lifted from src/app.js and run against stand-ins.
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

const el = () => ({ hidden: false, textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {} }, focus() {} });

test('the readout empties when the pointer leaves the photo', () => {
  const coords = el();
  coords.textContent = 'x 120  y 80';
  const env = { state: { mouse: { x: 120, y: 80 }, hover: { kind: 'shadow', i: 0 } }, $: (id) => (id === 'coords' ? coords : el()) };
  let leave = null;
  env.canvas = { addEventListener: (type, fn) => { if (type === 'pointerleave') leave = fn; } };
  lift(slice("canvas.addEventListener('pointerleave', () => {", '\n});\n'), 'leave: 0', env);
  leave();
  assert.equal(env.state.mouse, null);
  assert.equal(coords.textContent, '');
});

test('ending marking with the keyboard crosshair shown empties the readout and lets the cursor go', () => {
  const coords = el();
  const env = {
    ui: { mark: true }, drag: null, keyCursor: { x: 40, y: 50 }, keyCursorShown: true,
    state: { img: {}, mouse: null },
    document: { body: { classList: { toggle() {} } } },
    canvas: { removeAttribute() {}, tabIndex: 0 },
    $: (id) => (id === 'coords' ? coords : el()),
  };
  const api = lift(`${slice('function followKeyCursor() {', '\n}\n')}\n${slice('function hideKeyCursor() {', '\n}\n')}\n${slice('function setMarking(on) {', '\n}\n')}`, 'followKeyCursor, setMarking', env);
  api.followKeyCursor();
  assert.equal(coords.textContent, 'x 40  y 50');
  api.setMarking(false);
  assert.equal(coords.textContent, '');
  assert.equal(env.state.mouse, null, 'the crosshair is not left behind as the pointer');
  assert.equal(env.keyCursorShown, false);
  assert.equal(env.keyCursor, null);
});

test('another photo opening empties the readout', async () => {
  const els = new Map();
  const $ = (id) => { if (!els.has(id)) els.set(id, el()); return els.get(id); };
  $('coords').textContent = 'x 3000  y 2000';
  const images = [];
  class Image { constructor() { this.naturalWidth = 400; this.naturalHeight = 300; images.push(this); } }
  const env = {
    Image, $, URL: { revokeObjectURL() {} }, loadSeq: 0, settledSeq: 0, ownedUrl: null, pendingTour: false,
    summaryTimer: 0, summarySaid: '', framedBox: null, tourStep: -1, tourApplied: false, hintWaits: false,
    MODULE_ERROR: 'modules', ui: { view: 'home' }, stage: el(), sheet: null,
    state: { fileRun: 0, img: null, mode: 'lines', mouse: { x: 3000, y: 2000 }, hover: { kind: 'shadow', i: 2, which: 's' } },
    document: { body: el(), title: '' },
    loadPhotoModules: () => Promise.resolve(), loadReport: () => Promise.resolve({ sha256: () => 'hash' }),
    loadMetadata: () => Promise.resolve({ readFileInfo: () => null }), marksKey: () => '[]', cleanText: (t) => t, layout: () => false,
  };
  const code = [
    slice("const NO_SIZE = '", '\n'),
    slice('function readPhotoBytes(', '\n}\n'),
    slice('function failLoad(', '\n}\n'),
    slice('function pageFocus(', '\n}\n'),
    slice('function loadImage(url', '\n}\n'),
  ].join('\n');
  lift(code, 'loadImage', env).loadImage('blob:b', 'b.jpg', null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
  images[0].onload();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(env.state.img, images[0]);
  assert.equal($('coords').textContent, '');
  assert.equal(env.state.mouse, null);
  assert.equal(env.state.hover, null, 'no point of the last photo stays highlighted');
});
