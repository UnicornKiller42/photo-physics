// A new photo, pasted or dropped, ends the Undo pill and the Restore pill.
// Keyboard focus on one of their buttons must not drop to the page body as
// the pill goes: the Restore pill hands it to the page as Start fresh does,
// and focus on the Undo pill goes to the new photo's summary title, as focus
// on a page that closes does. loadImage and its helpers are lifted from
// src/app.js and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saveKept, offer, hide } from '../src/keep.js';
import { serialize } from '../src/report.js';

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

// ---------- the Restore pill (src/keep.js) ----------

const HASH = 'cd'.repeat(32);
const photo = (marks = {}) => ({
  name: 'a.jpg', w: 400, h: 300, hash: HASH, hashDone: true, auto: null, autoPending: null,
  constraints: [], groups: [], reflections: [], ...marks,
});
function store() {
  const m = new Map();
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
function offered(back) {
  const el = (tag) => {
    const e = { tag, kids: [], style: {}, listeners: {}, append(...k) { e.kids.push(...k); }, remove() { e.removed = true; }, contains: (x) => x === e || e.kids.includes(x), addEventListener(t, f) { e.listeners[t] = f; } };
    return e;
  };
  const stage = el('div');
  const doc = { createElement: el, getElementById: (id) => (id === 'stage' ? stage : null), activeElement: null };
  const s = store();
  saveKept(photo({ constraints: [{ s: { x: 1, y: 2 }, o: { x: 3, y: 4 }, deg: 3 }] }), serialize, true, s);
  const pill = offer(photo(), serialize, () => {}, () => {}, s, doc, back);
  return { pill, doc };
}

test('hiding the Restore pill for another photo hands focus on it to the page', () => {
  const backs = [];
  const k = offered(() => backs.push('back'));
  k.doc.activeElement = k.pill.kids[1];
  hide(); // what loadImage does first
  assert.ok(k.pill.removed);
  assert.deepEqual(backs, ['back']);
});

test('hiding the Restore pill without focus on it leaves focus alone, and only once', () => {
  const backs = [];
  const k = offered(() => backs.push('back'));
  hide();
  assert.ok(k.pill.removed);
  hide();
  assert.deepEqual(backs, []);
});

// ---------- the Undo pill (src/app.js) ----------

function node(id, cls = '') {
  const n = {
    id, hidden: false, cls, textContent: '', style: {}, tabIndex: 0, classList: { add() {}, remove() {}, toggle() {} },
    closest: (sel) => {
      if (sel === '[hidden], [inert]' || sel === '[inert]') return (sel.includes('hidden') && n.hidden) ? n : null;
      return sel.split(',').some((s) => cls && s.trim() === `.${cls}`) ? n : null;
    },
    contains: () => false,
    focus: () => { env.document.activeElement = n; },
  };
  let env;
  n.bind = (e) => { env = e; return n; };
  return n;
}

test('focus on the Undo pill goes to the summary title when a new photo ends it', async () => {
  const env = {};
  const els = new Map();
  const $ = (id) => { if (!els.has(id)) els.set(id, node(id).bind(env)); return els.get(id); };
  const undo = node('undoBtn', 'undo-pill').bind(env);
  const images = [];
  class Image { constructor() { this.naturalWidth = 400; this.naturalHeight = 300; images.push(this); } }
  Object.assign(env, {
    Image, $, URL: { revokeObjectURL() {} }, loadSeq: 0, settledSeq: 0, ownedUrl: null, pendingTour: false,
    summaryTimer: 0, summarySaid: '', framedBox: null, tourStep: -1, tourApplied: false, hintWaits: false,
    MODULE_ERROR: 'modules', ui: { view: 'home' }, stage: node('stage'), sheet: null, canvas: node('canvas'),
    state: { fileRun: 1, img: {}, mode: 'lines' },
    document: { body: node('body'), title: '', activeElement: undo },
    loadPhotoModules: () => Promise.resolve(), loadReport: () => Promise.resolve({ sha256: () => 'hash' }),
    loadMetadata: () => Promise.resolve({ readFileInfo: () => null }), marksKey: () => '[]', cleanText: (t) => t, layout: () => false,
    // As dropUndo does: the pill hides with its button.
    resetHistory: () => { undo.hidden = true; },
  });
  const code = [
    slice("const NO_SIZE = '", '\n'),
    slice('function moveFocus(el) {', '\n}\n'),
    slice('function readPhotoBytes(', '\n}\n'),
    slice('function failLoad(', '\n}\n'),
    slice('function pageFocus(', '\n}\n'),
    slice('function loadImage(url', '\n}\n'),
  ].join('\n');
  lift(code, 'loadImage', env).loadImage('blob:b', 'b.jpg', null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
  await images[0].onload();
  assert.ok(undo.hidden);
  assert.equal(env.document.activeElement, $('sumTitle'));
});
