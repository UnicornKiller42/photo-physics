// Focus on controls that a finding's page rebuilds. The page is drawn again
// whenever the checks finish or new file details arrive, which can happen
// while a keyboard user sits on its buttons or on the map link. Focus there
// must land on the new copy of that control, not on <body>. Pieces of app.js
// are lifted from its source and run against a small stand-in DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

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

// Elements with parents: focus on one that left the page is lost.
function makeDom() {
  const doc = {};
  let active = null;
  const ids = {};
  const onPage = (n) => { for (let p = n; p; p = p.parent) if (p === doc.body) return true; return false; };
  Object.defineProperty(doc, 'activeElement', { get: () => (active && onPage(active) ? active : doc.body) });
  class El {
    constructor(tag = 'div') {
      this.tag = tag; this.children = []; this.parent = null; this.dataset = {};
      this.className = ''; this.hidden = false; this.attrs = {};
    }
    set id(v) { this._id = v; ids[v] = this; }
    get id() { return this._id; }
    set textContent(v) { this._t = v; if (v === '') this.replaceChildren(); }
    get textContent() { return this._t ?? ''; }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener() {}
    append(...c) { for (const x of c) if (x && typeof x === 'object') { x.parent = this; this.children.push(x); } }
    prepend(...c) { this.append(...c); }
    replaceChildren(...c) { for (const x of this.children) x.parent = null; this.children = []; this.append(...c); }
    replaceWith(n) { const p = this.parent; if (!p) return; p.children[p.children.indexOf(this)] = n; n.parent = p; this.parent = null; }
    focus() { if (onPage(this)) active = this; }
    closest(sel) {
      for (let p = this; p; p = p.parent) if (sel === `#${p.id}`) return p;
      return null;
    }
    querySelector(sel) {
      for (const ch of this.children) {
        if (ch.tag === sel) return ch;
        const d = ch.querySelector(sel);
        if (d) return d;
      }
      return null;
    }
  }
  doc.body = new El('body');
  doc.createElement = (t) => new El(t);
  doc.querySelectorAll = () => [];
  const $ = (id) => ids[id] || null;
  const add = (tag, id, parent) => { const n = new El(tag); n.id = id; parent.append(n); return n; };
  return { doc, El, $, add };
}

function detailKit() {
  const { doc, El, $, add } = makeDom();
  const view = add('div', 'vDetail', doc.body);
  for (const id of ['dTile', 'dTitle', 'dStatus', 'dSummary', 'dBody', 'dHow', 'dActions', 'dTech']) add(id === 'dTitle' ? 'h2' : 'div', id, view);
  const card = (id, title) => ({ id, title, status: 'info', glyph: id, summary: '', body: [], how: '', items: [], box: null });
  const env = {
    $, document: doc,
    ui: { view: 'detail', check: 'perspective', focus: null, cards: [card('perspective', 'Perspective'), card('file', 'File')] },
    statusTile: () => new El('span'),
    STATUS_WORD: {},
    RANK: {},
    CHECK_MODE: { perspective: 'lines', shadows: 'shadow' },
    reportMod: null,
    compareButton: () => Object.assign(new El('button'), { textContent: 'Compare with another copy' }),
  };
  const { renderDetail } = lift(slice('function renderDetail() {', '\n}\n'), 'renderDetail', env);
  return { doc, env, $, renderDetail };
}

test('focus on a finding page\'s button stays on it when the checks finish and the page is drawn again', () => {
  const k = detailKit();
  k.renderDetail();
  const before = k.$('dActions').children[0];
  assert.equal(before.textContent, 'Check lines yourself');
  before.focus();
  // The line detection finishes: the page is rebuilt with a new button.
  k.renderDetail();
  const after = k.$('dActions').children[0];
  assert.notEqual(after, before, 'the button was rebuilt');
  assert.equal(k.doc.activeElement, after);
});

test('the File page keeps focus on its compare button through a rebuild', () => {
  const k = detailKit();
  k.env.ui.check = 'file';
  k.renderDetail();
  k.$('dActions').children[0].focus();
  k.renderDetail();
  assert.equal(k.doc.activeElement.textContent, 'Compare with another copy');
});

test('with the button gone, focus goes to the finding\'s title rather than being lost', () => {
  const k = detailKit();
  k.renderDetail();
  k.$('dActions').children[0].focus();
  k.env.CHECK_MODE = {};
  k.renderDetail();
  assert.equal(k.$('dActions').children.length, 0);
  assert.equal(k.doc.activeElement, k.$('dTitle'));
});

test('focus elsewhere is left alone by a rebuild', () => {
  const k = detailKit();
  k.renderDetail();
  k.renderDetail();
  assert.equal(k.doc.activeElement, k.doc.body);
});

test('focus on Open in map stays on the link when the file details are drawn again', () => {
  const { doc, $, add } = makeDom();
  const view = add('div', 'vDetail', doc.body);
  add('h2', 'dTitle', view);
  for (const id of ['fileStats', 'fileThumbs', 'fileText', 'fileTextList']) add('div', id, view);
  const env = {
    $, document: doc,
    state: { img: {}, w: 1, h: 1, fileThumb: null, file: { exif: { gps: {} }, generators: [], text: [], xmp: null, c2pa: null } },
    metaMod: { fileRows: () => [['GPS', '52.52° N, 13.40° E']], mapUrl: () => 'https://www.openstreetmap.org/' },
    clipText: (s) => s,
    FILE_TEXT_MAX: 24,
  };
  const { renderFileCard } = lift(slice('function renderFileCard() {', '\n}\n'), 'renderFileCard', env);
  renderFileCard();
  const link = $('fileStats').querySelector('a');
  assert.ok(link, 'the GPS row has a map link');
  link.focus();
  renderFileCard();
  const again = $('fileStats').querySelector('a');
  assert.notEqual(again, link, 'the link was rebuilt');
  assert.equal(doc.activeElement, again);
});

test('both buttons that open the Examples say they open a dialog', () => {
  for (const id of ['demo', 'demo2']) {
    const m = index.match(new RegExp(`<button\\b[^>]*\\bid="${id}"[^>]*>`));
    assert.ok(m, id);
    assert.match(m[0], /aria-haspopup="dialog"/, id);
  }
});
