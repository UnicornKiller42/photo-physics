// Focus that the app moves or rebuilds after a photo opens. The summary and
// the findings list are rebuilt as the checks run and finish, and the AI
// check's button is disabled and then hidden while it runs. Focus inside any
// of them must land on something still on the page, not on <body>. Pieces of
// app.js are lifted from its source and run against a small stand-in DOM.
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

// Elements with parents, so removal, hiding and focus behave as in a page:
// focus on an element that left the page, or sits in a hidden one, is lost.
function makeDom() {
  const doc = { body: null, focused: [] };
  let active = null;
  const ids = {};
  const onPage = (n) => { for (let p = n; p; p = p.parent) { if (p.hidden) return false; if (p === doc.body) return true; } return false; };
  Object.defineProperty(doc, 'activeElement', {
    get: () => (active && onPage(active) && !active.disabled ? active : doc.body),
    set: (v) => { active = v; },
  });
  class El {
    constructor(tag = 'div') {
      this.tag = tag; this.children = []; this.parent = null; this.dataset = {};
      this.className = ''; this.textContent = ''; this.attrs = {}; this.hidden = false; this.disabled = false;
      this.style = {};
      this.classList = { contains: (c) => String(this.className).split(' ').includes(c), add() {}, remove() {}, toggle() {} };
    }
    set id(v) { this._id = v; ids[v] = this; }
    get id() { return this._id; }
    setAttribute(k, v) { this.attrs[k] = v; }
    getAttribute(k) { return this.attrs[k] ?? null; }
    removeAttribute(k) { delete this.attrs[k]; }
    hasAttribute(k) { return k in this.attrs; }
    addEventListener() {}
    append(...c) { for (const x of c) if (x && typeof x === 'object') { x.parent = this; this.children.push(x); } }
    replaceChildren(...c) { for (const x of this.children) x.parent = null; this.children = []; this.append(...c); }
    contains(x) { for (let p = x; p; p = p.parent) if (p === this) return true; return false; }
    focus() { if (onPage(this) && !this.disabled) { active = this; doc.focused.push(this.id || this.tag); } }
    matches(sel) {
      if (sel === '#cards li') return this.tag === 'li' && this.parent?.id === 'cards';
      if (sel === '[data-check]') return 'check' in this.dataset;
      const m = sel.match(/^\[data-check="(.+)"\]$/);
      if (m) return this.dataset.check === m[1];
      if (sel.startsWith('.')) return this.classList.contains(sel.slice(1));
      if (sel === '[hidden], [inert]' || sel === '[inert]') return !!this.hidden && sel !== '[inert]';
      return false;
    }
    closest(sel) { for (let p = this; p; p = p.parent) if (p.matches(sel)) return p; return null; }
    querySelector(sel) {
      for (const ch of this.children) {
        if (ch.matches(sel)) return ch;
        const d = ch.querySelector(sel);
        if (d) return d;
      }
      return null;
    }
  }
  doc.body = new El('body');
  doc.createElement = (t) => new El(t);
  const $ = (id) => ids[id] || null;
  const add = (tag, id, parent) => { const n = new El(tag); n.id = id; parent.append(n); return n; };
  return { doc, El, $, add };
}

// ---------- the summary and the findings list ----------

function homeKit() {
  const { doc, El, $, add } = makeDom();
  const panel = add('aside', 'panel', doc.body);
  const summary = add('section', 'summary', panel);
  add('h3', 'h-cards', panel);
  const cards = add('ul', 'cards', panel);
  const env = {
    $, document: doc, reducedMotion: { matches: true },
    state: { img: {}, auto: { running: false }, constraints: [], groups: [], reflections: [] },
    ui: {}, ai: { status: 'idle', running: false, cached: false },
    summaryHold: null,
    STEPS: [{ id: 'edges', label: 'Straight edges' }],
    STATUS_WORD: { ok: 'Fine', lead: 'Lead' },
    stepState: () => 'active',
    statusTile: () => new El('span'),
    summaryOf: () => ({ status: 'ok', title: 'Nothing stood out', sub: 'That proves nothing.' }),
    summaryStep: () => null,
    sayResult() {},
  };
  const code = [
    'const checking = () => !!state.auto?.running || !!summaryHold?.analysis;',
    slice('function renderSummary(items)', '\n}\n'),
    slice('function focusTitle(h)', '\n}\n'),
    slice('function renderCards(cards) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'renderSummary, renderCards', env);
  const card = { id: 'shadows', title: 'Shadows', summary: 'Fine', status: 'ok', glyph: 'shadows', items: [] };
  const render = () => { api.renderSummary([]); api.renderCards([card]); };
  return { doc, env, api, $, summary, cards, render };
}

test('focus on a finding card is not lost when a new photo starts the checks', () => {
  // A photo pasted with focus on a card: the list hides while the checks run.
  const k = homeKit();
  k.render();
  k.cards.querySelector('[data-check]').focus();
  k.env.state.auto = { running: true };
  k.render();
  assert.equal(k.cards.hidden, true);
  assert.equal(k.doc.activeElement, k.$('sumTitle'), 'focus waits on the summary title');
  assert.equal(k.$('sumTitle').tabIndex, -1);
  // The checks finish: the summary is rebuilt, and focus moves with it.
  k.env.state.auto = { running: false };
  k.render();
  assert.equal(k.doc.activeElement, k.$('sumTitle'));
  assert.equal(k.doc.activeElement.textContent, 'Nothing stood out');
});

test('focus on the summary title survives a re-render of the answer', () => {
  // Closing the notes with no cards puts focus on the title (focusAfterTour);
  // a later answer, such as an AI result, rebuilds the summary.
  const k = homeKit();
  k.env.state.auto = { running: false };
  k.api.renderSummary([]);
  const old = k.$('sumTitle');
  old.tabIndex = -1;
  old.focus();
  k.env.summaryOf = () => ({ status: 'lead', title: 'Worth a closer look', sub: 'One lead.' });
  k.api.renderSummary([]);
  assert.notEqual(k.$('sumTitle'), old, 'the title was rebuilt');
  assert.equal(k.doc.activeElement, k.$('sumTitle'));
  // Focus elsewhere stays where it is.
  const other = new k.doc.body.constructor('button');
  k.doc.body.append(other);
  other.focus();
  k.api.renderSummary([]);
  assert.equal(k.doc.activeElement, other);
});

test('the next step button keeps focus across a re-render, and hands it to the title when the checks start', () => {
  const k = homeKit();
  k.env.summaryStep = () => ({ text: 'Mark the lines.', action: 'Check the lines', mode: 'lines' });
  k.api.renderSummary([]);
  k.summary.querySelector('.btn').focus();
  k.api.renderSummary([]);
  assert.equal(k.doc.activeElement.dataset.next, 'lines', 'still on the step button');
  k.env.state.auto = { running: true };
  k.api.renderSummary([]);
  assert.equal(k.doc.activeElement, k.$('sumTitle'));
  assert.equal(k.doc.activeElement.textContent, 'Checking the photo');
});

// ---------- the AI check's button ----------

test('starting the AI check from its button moves focus to the finding title', async () => {
  const { doc, $, add } = makeDom();
  const panel = add('aside', 'panel', doc.body);
  const detail = add('div', 'vDetail', panel);
  add('h2', 'dTitle', detail);
  const card = add('section', 'aiCard', detail);
  add('div', 'aiResult', card);
  add('div', 'aiProg', card);
  add('p', 'aiCost', card);
  const run = add('button', 'aiRun', card);
  let finish;
  const env = {
    $, document: doc, canvas: null, aiOk: true,
    ai: { auto: false, running: false, status: 'idle', cached: true, img: null },
    state: { img: {}, src: 'blob:x' },
    AI_THRESHOLD: 0.5, AI_ERRORS: {},
    fmtScore: String,
    fetch: async () => ({ blob: async () => ({}) }),
    loadDetector: async () => ({ runAiSignal: () => new Promise((r) => { finish = r; }) }),
  };
  const code = [
    slice('function moveFocus(el)', '\n}\n'),
    slice('function renderAiCard() {', '\n}\n'),
    slice('async function runAi() {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'runAi', env);
  run.focus();
  const p = api.runAi();
  assert.equal(run.disabled, true, 'the button is off while the check runs');
  assert.equal(doc.activeElement, $('dTitle'), 'focus is on the finding title, not the page');
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  finish({ score: 0.1, timings: { load: 0, infer: 10 } });
  await p;
  assert.equal(run.hidden, true, 'the button goes once the result is in');
  assert.equal(doc.activeElement, $('dTitle'));
});

// ---------- a new photo while focus is on a page it closes ----------

// Opening a photo goes back to the summary: the finding, mark and compare
// pages hide and the photo leaves the tab order. The real loadImage, with the
// helpers placed before it, runs against the stand-in DOM.
function openKit() {
  const { doc, El, $, add } = makeDom();
  const top = add('header', 'topbar', doc.body);
  const open = add('button', 'open', top);
  const canvas = add('canvas', 'canvas', doc.body);
  canvas.tabIndex = 0;
  add('div', 'empty', doc.body);
  add('span', 'dims', doc.body);
  add('span', 'coords', doc.body);
  const panel = add('aside', 'panel', doc.body);
  add('button', 'grip', panel);
  const nav = add('div', 'panelNav', panel);
  add('button', 'navBack', nav);
  const views = { home: add('div', 'vHome', panel), detail: add('div', 'vDetail', panel), mark: add('div', 'vMark', panel) };
  add('section', 'summary', views.home);
  add('h3', 'h-cards', views.home);
  add('ul', 'cards', views.home);
  add('button', 'detailAct', views.detail);
  add('button', 'markDone', views.mark);
  class Image { constructor() { this.naturalWidth = 400; this.naturalHeight = 300; } }
  const env = {
    $, document: doc, canvas, Image, reducedMotion: { matches: true },
    URL: { revokeObjectURL() {} },
    loadSeq: 0, settledSeq: 0, ownedUrl: null, pendingTour: false, pendingTourFocus: null,
    summaryTimer: 0, summarySaid: '', summaryHold: null, framedBox: null, tourStep: -1, tourApplied: false,
    state: { fileRun: 0, img: null, mode: 'view', auto: null, constraints: [], groups: [], reflections: [] },
    ui: { view: 'home' }, sheet: null, offered: [],
    stage: new El('div'),
    STEPS: [{ id: 'edges', label: 'Straight edges' }],
    stepState: () => 'active',
    sayResult() {},
    loadPhotoModules: () => Promise.resolve(),
    loadReport: () => Promise.resolve({ sha256: () => 'hash' }),
    loadMetadata: () => Promise.resolve({ readFileInfo: () => null }),
    cleanText: (t) => t,
    marksKey: () => '[]',
    // As the real ones do: the photo leaves the tab order, the other pages hide.
    setMarking: (on) => { if (!on) canvas.removeAttribute('tabindex'); },
    showView: (name) => {
      env.ui.view = name;
      for (const [k, v] of Object.entries(views)) v.hidden = k !== name;
      nav.hidden = name === 'home';
    },
    startAuto: () => { env.state.auto = { running: true }; env.api.renderSummary([]); },
    offerTour: (back) => env.offered.push(back),
  };
  const helpers = src.slice(src.indexOf('function readPhotoBytes('), src.indexOf('function loadImage('));
  const code = [
    'const checking = () => !!state.auto?.running || !!summaryHold?.analysis;',
    slice('function renderSummary(items)', '\n}\n'),
    slice('function focusTitle(h)', '\n}\n'),
    slice('function moveFocus(el)', '\n}\n'),
    helpers,
    slice('function loadImage(url', '\n}\n'),
  ].join('\n');
  env.api = lift(code, 'renderSummary, loadImage', env);
  const show = env.showView;
  const load = async () => {
    const imgs = [];
    const I = env.Image;
    env.Image = class extends I { constructor() { super(); imgs.push(this); } };
    env.api.loadImage('blob:new', 'new.jpg', null, Promise.resolve(new ArrayBuffer(4)), null, { owned: true });
    env.Image = I;
    await imgs[0].onload();
  };
  return { doc, env, $, open, canvas, show, load };
}

test('focus on a finding page goes to the summary title when a new photo opens', async () => {
  const k = openKit();
  k.show('detail');
  k.$('detailAct').focus();
  await k.load();
  assert.equal(k.$('vDetail').hidden, true);
  assert.equal(k.doc.activeElement, k.$('sumTitle'), 'not <body>');
  assert.equal(k.$('sumTitle').tabIndex, -1);
});

test('focus on the mark page or its nav goes to the summary title', async () => {
  for (const id of ['markDone', 'navBack']) {
    const k = openKit();
    k.show('mark');
    k.$(id).focus();
    await k.load();
    assert.equal(k.doc.activeElement, k.$('sumTitle'), id);
  }
});

test('focus on the marking photo goes to the summary title as it leaves the tab order', async () => {
  const k = openKit();
  k.show('mark');
  k.canvas.focus();
  await k.load();
  assert.equal(k.canvas.hasAttribute('tabindex'), false);
  assert.equal(k.doc.activeElement, k.$('sumTitle'));
});

test('focus elsewhere stays where it is when a new photo opens', async () => {
  const k = openKit();
  k.show('detail');
  k.open.focus();
  await k.load();
  assert.equal(k.doc.activeElement, k.open, 'the Open button keeps it');
  const g = openKit();
  g.$('grip').focus();
  await g.load();
  assert.equal(g.doc.activeElement, g.$('grip'));
});

test('a photo with notes leaves focus to the notes', async () => {
  const k = openKit();
  k.show('detail');
  k.$('detailAct').focus();
  k.env.pendingTour = true;
  await k.load();
  assert.equal(k.env.offered.length, 1, 'offerTour decides');
  assert.notEqual(k.doc.activeElement, k.$('sumTitle'));
});
