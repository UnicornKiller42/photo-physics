// Keyboard focus and what is said out loud: the walkthrough's close, Back and
// arrow keys, a walkthrough opened with a new photo, Clear all, the mode keys
// on the photo, and a new mark that disagrees. src/app.js runs against the
// page, so these pieces are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall } from '../src/plain.js';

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

// A small DOM: elements with ids, parents for contains() and closest().
function makeDom() {
  const doc = { activeElement: null, focused: [] };
  const els = {};
  const node = (id, parent = null, extra = {}) => {
    const n = {
      id, parent, hidden: false, disabled: false, textContent: '', attrs: {}, tabIndex: undefined,
      scrolled: [],
      ...extra,
      focus() { doc.activeElement = n; doc.focused.push(id); },
      contains(x) { for (let p = x; p; p = p.parent) if (p === n) return true; return false; },
      closest(sel) {
        for (let p = n; p; p = p.parent) {
          if (sel.includes('[hidden]') && p.hidden) return p;
          if (sel.includes('[inert]') && p.inert) return p;
        }
        return null;
      },
      hasAttribute(a) { return a === 'tabindex' ? n.tabIndex !== undefined : a in n.attrs; },
      querySelector() { return n.first || null; },
      scrollIntoView(o) { n.scrolled.push(o); },
    };
    els[id] = n;
    return n;
  };
  doc.body = node('body');
  const $ = (id) => els[id] || null;
  return { doc, els, node, $ };
}

// ---------- closing the walkthrough ----------

function closeKit() {
  const { doc, node, $ } = makeDom();
  const panel = node('panel', doc.body);
  const tour = node('tour', panel);
  node('tourNext', tour);
  node('tourClose', tour);
  const cards = node('cards', panel);
  cards.first = node('card1', cards);
  node('h-cards', panel);
  node('sumTitle', panel);
  node('grip', doc.body);
  node('other', panel);
  class HTMLButtonElement {}
  const env = {
    $, document: doc, HTMLButtonElement, said: [],
    announce: (t) => env.said.push(t),
    tourStep: 4, tourApplied: true, stepsMeta: { label: 'Walkthrough' },
    ui: { focus: null }, state: {},
  };
  const code = [slice('function closeTour(', '\n}\n'), slice('function focusAfterTour() {', '\n}\n')].join('\n');
  const api = lift(code, 'closeTour', env);
  return { env, doc, $, api };
}

test('closing the walkthrough from inside it moves focus to the first finding and says so', () => {
  const k = closeKit();
  k.doc.activeElement = k.$('tourNext');
  k.api.closeTour(false);
  assert.equal(k.env.tourStep, -1);
  assert.equal(k.doc.activeElement, k.$('card1'));
  assert.deepEqual(k.env.said, ['Walkthrough closed.']);
});

test('with no finding cards, focus goes to the findings heading or the summary', () => {
  const k = closeKit();
  k.$('cards').hidden = true;
  k.doc.activeElement = k.$('tourClose');
  k.api.closeTour(false);
  assert.equal(k.doc.activeElement, k.$('h-cards'));
  assert.equal(k.$('h-cards').tabIndex, -1, 'the heading can take focus');
  const m = closeKit();
  m.$('cards').hidden = true;
  m.$('h-cards').hidden = true;
  m.doc.activeElement = m.$('tourNext');
  m.api.closeTour(false);
  assert.equal(m.doc.activeElement, m.$('sumTitle'));
  // At the sheet's lowest detent the findings are inert: the grip.
  const n = closeKit();
  n.$('panel').inert = true;
  n.doc.activeElement = n.$('tourNext');
  n.api.closeTour(false);
  assert.equal(n.doc.activeElement, n.$('grip'));
});

test('closing the walkthrough leaves focus elsewhere alone, unless asked from nowhere', () => {
  const k = closeKit();
  k.doc.activeElement = k.$('other');
  k.api.closeTour(false);
  assert.equal(k.doc.activeElement, k.$('other'));
  assert.deepEqual(k.env.said, []);
  // Esc pressed with focus on the page itself.
  const m = closeKit();
  m.doc.activeElement = m.doc.body;
  m.api.closeTour(false, { refocus: true });
  assert.equal(m.doc.activeElement, m.$('card1'));
  // Nothing to close: nothing moves.
  const n = closeKit();
  n.env.tourStep = -1;
  n.doc.activeElement = n.$('tourNext');
  n.api.closeTour(false, { refocus: true });
  assert.deepEqual(n.doc.focused, []);
  // The Esc branch asks for it only from the page itself.
  const keys = slice("window.addEventListener('keydown'", '\n});\n');
  assert.match(keys, /closeTour\(false, \{ refocus: t === document\.body \}\);/);
});

// ---------- Back reaching the first step ----------

test('Back reaching the first step hands focus to Next', () => {
  const { doc, node, $ } = makeDom();
  const tour = node('tour', doc.body);
  node('tourBack', tour);
  node('tourNext', tour);
  const env = {
    $, document: doc, steps: [{ mode: 'shadow' }, { mode: 'lines' }], tourStep: 1,
    state: {}, ui: { view: 'home' }, sheet: null,
    renderTour: () => { $('tourBack').disabled = env.tourStep === 0; },
  };
  const api = lift(slice('function tourGo(', '\n}\n'), 'tourGo', env);
  doc.activeElement = $('tourBack');
  api.tourGo(1, false);
  assert.equal(doc.activeElement, $('tourBack'), 'still enabled: focus stays');
  api.tourGo(0, false);
  assert.equal($('tourBack').disabled, true);
  assert.equal(doc.activeElement, $('tourNext'));
  // From elsewhere, nothing moves.
  doc.activeElement = doc.body;
  api.tourGo(0, false);
  assert.equal(doc.activeElement, doc.body);
});

// ---------- the window's keys ----------

function keysKit() {
  const { doc, node, $ } = makeDom();
  const panel = node('panel', doc.body);
  const tour = node('tour', panel);
  node('tourNext', tour);
  node('row', panel);
  node('snap', panel);
  const kindBtn = node('kindBtn', panel);
  kindBtn.closest = (sel) => (sel === 'button[data-kind]' ? kindBtn : null);
  const canvas = node('canvas', doc.body);
  const listeners = {};
  const env = {
    window: { addEventListener: (t, f) => { listeners[t] = f; } },
    document: doc, $, canvas,
    HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, HTMLButtonElement: class {},
    keysDialog: { open: false },
    said: [], log: [],
    announce: (t) => env.said.push(t),
    tourStep: 1,
    steps: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }],
    state: { pending: null, img: {}, snap: true, mode: 'shadow', shadowKind: 'cast' },
    ui: { view: 'home', mark: true },
    stageRect: () => ({ width: 100, height: 100 }),
    tourGo: (i) => { env.tourStep = Math.max(0, i); env.log.push(`go ${env.tourStep}`); },
    tourNext: () => { env.tourStep += 1; env.log.push(`next ${env.tourStep}`); },
    openMark: (m) => env.log.push(`mark ${m}`),
    setSnap: (on) => { env.state.snap = on; },
    setShadowKind: (k) => { env.state.shadowKind = k; },
  };
  const code = [slice("window.addEventListener('keydown'", '\n});\n'), slice('const MODE_KEYS =', '\n'), slice('const MODE_SAID =', '\n'),
    slice('function sayTourStep(', '\n}\n')].join('\n');
  lift(code, '', env);
  const press = (key, target) => {
    const e = { key, target, defaultPrevented: false, preventDefault() { e.prevented = true; } };
    listeners.keydown(e);
    return e;
  };
  // The gallery is closed.
  node('gallery', doc.body).hidden = true;
  return { env, $, doc, press };
}

test('the arrows step the walkthrough from the notes or the page, and say the step', () => {
  const k = keysKit();
  const e = k.press('ArrowRight', k.$('tourNext'));
  assert.equal(e.prevented, true);
  assert.deepEqual(k.env.log, ['next 2']);
  assert.deepEqual(k.env.said, ['3 of 3. Three']);
  assert.deepEqual(k.$('tour').scrolled, [{ block: 'nearest' }]);
  k.press('ArrowLeft', k.doc.body);
  assert.deepEqual(k.env.log, ['next 2', 'go 1']);
  assert.equal(k.env.said[1], '2 of 3. Two');
});

test('the arrows leave the walkthrough alone when focus is elsewhere', () => {
  const k = keysKit();
  const e = k.press('ArrowRight', k.$('row'));
  assert.notEqual(e.prevented, true);
  assert.deepEqual(k.env.log, []);
  assert.deepEqual(k.env.said, []);
  assert.equal(k.env.tourStep, 1);
});

test('mode keys pressed on the photo say the new mode; elsewhere the page title does', () => {
  const k = keysKit();
  k.env.ui.view = 'mark';
  const canvas = k.env.canvas;
  k.press('s', canvas);
  k.press('L', canvas);
  k.press('r', canvas);
  assert.deepEqual(k.env.log, ['mark shadow', 'mark lines', 'mark reflect']);
  assert.deepEqual(k.env.said, ['Shadows.', 'Lines.', 'Reflections.']);
  k.press('l', k.$('row'));
  assert.equal(k.env.log.at(-1), 'mark lines');
  assert.equal(k.env.said.length, 3, 'focus moves to the marking title, which is read');
});

test('E and A say what they changed, unless the focused control says it', () => {
  const k = keysKit();
  k.env.ui.view = 'mark';
  const canvas = k.env.canvas;
  k.press('e', canvas);
  assert.equal(k.env.state.snap, false);
  k.press('e', canvas);
  k.press('a', canvas);
  k.press('a', canvas);
  assert.deepEqual(k.env.said, ['Snap to edges off.', 'Snap to edges on.', 'Attached shadow.', 'Cast shadow.']);
  k.press('e', k.$('snap'));
  k.press('a', k.$('kindBtn'));
  assert.equal(k.env.said.length, 4);
  assert.equal(k.env.state.shadowKind, 'attached');
});

// ---------- a walkthrough opened with a new photo ----------

function offerKit() {
  const { doc, node, $ } = makeDom();
  const panel = node('panel', doc.body);
  const tour = node('tour', panel);
  node('tourTitle', tour);
  node('grip', doc.body);
  node('examples', doc.body);
  const hiddenView = node('vMark', panel);
  hiddenView.hidden = true;
  node('playTour', hiddenView);
  node('row', panel);
  const env = { $, document: doc, said: [], announce: (t) => env.said.push(t), stepsMeta: { label: 'Walkthrough' } };
  const api = lift(slice('function offerTour(back) {', '\n}\n'), 'offerTour', env);
  return { env, doc, $, api };
}

test('a walkthrough opened with a new photo takes focus that was lost or sent back by the gallery', () => {
  for (const from of ['body', 'examples', 'playTour']) {
    const k = offerKit();
    k.doc.activeElement = from === 'body' ? k.doc.body : k.$(from);
    k.api.offerTour(from === 'examples' ? k.$('examples') : null);
    assert.equal(k.doc.activeElement, k.$('tourTitle'), from);
    assert.equal(k.$('tourTitle').tabIndex, -1);
    assert.deepEqual(k.env.said, ['Walkthrough open.']);
  }
  // Focus the user put somewhere else stays.
  const k = offerKit();
  k.doc.activeElement = k.$('row');
  k.api.offerTour(null);
  assert.equal(k.doc.activeElement, k.$('row'));
  assert.deepEqual(k.env.said, ['Walkthrough open.']);
  // The Examples button without a gallery request is someone's choice.
  const m = offerKit();
  m.doc.activeElement = m.$('examples');
  m.api.offerTour(null);
  assert.equal(m.doc.activeElement, m.$('examples'));
});

test('the gallery hands back where it put focus, and the sample and notes pass it on', () => {
  const { doc, node, $ } = makeDom();
  doc.body.classList = { remove() {} };
  const g = node('gallery', doc.body);
  node('card', g);
  const examples = node('demo', doc.body);
  examples.isConnected = true;
  const env = {
    $, document: doc, galleryOpen: false, galleryReturn: examples,
    reducedMotion: { matches: true },
  };
  const api = lift(slice('function hideGallery(e) {', '\n}\n'), 'hideGallery', env);
  doc.activeElement = $('card');
  assert.equal(api.hideGallery(), examples);
  assert.equal(doc.activeElement, examples);
  assert.equal(api.hideGallery(), null, 'already closed');
  g.hidden = false;
  // Focus on <body> counts as fallen out of the gallery and goes back (see
  // open-flow.test.js); focus on a real control outside it stays put.
  node('keys', doc.body).focus();
  assert.equal(api.hideGallery(), null, 'focus was not inside');
  // The tour branch of loadImage offers it the request's own focus target.
  const load = slice('function loadImage(url', '\n}\n');
  assert.match(load, /const tourBack = pendingTourFocus;/);
  assert.match(load, /renderTour\(\);\n\s*offerTour\(tourBack\);/);
  for (const fn of ['async function demo() {', 'async function openCase(c) {']) {
    const code = slice(fn, '\n}\n');
    assert.match(code, /const back = hideGallery\(\);/);
    assert.match(code, /pendingTour = true;\n\s*pendingTourFocus = back \|\| null;/);
  }
});

// ---------- Clear all ----------

test('Clear all from the keyboard hands focus to the pill\'s Undo', () => {
  const { doc, node, $ } = makeDom();
  const clear = node('clear', doc.body);
  const undo = node('undo', doc.body);
  const pill = { hidden: true, querySelector: () => undo };
  const env = {
    $, document: doc, undoPill: pill, cleared: null,
    clearMarks: () => { env.cleared = {}; pill.hidden = false; clear.disabled = true; },
  };
  let click;
  env.$ = (id) => (id === 'clear' ? Object.assign(clear, { addEventListener: (_, f) => { click = f; } }) : $(id));
  lift(slice("// Clear all is disabled once the marks are gone", '\n});\n'), '', env);
  doc.activeElement = clear;
  click();
  assert.equal(doc.activeElement, undo);
  // From a pointer (focus elsewhere), focus stays.
  pill.hidden = true;
  doc.activeElement = doc.body;
  click();
  assert.equal(doc.activeElement, doc.body);
  // Nothing was cleared: no pill, nothing moves.
  env.clearMarks = () => { env.cleared = null; };
  pill.hidden = true;
  doc.activeElement = clear;
  click();
  assert.equal(doc.activeElement, clear);
});

// ---------- a new mark that disagrees ----------

function pointKit(state, done) {
  const env = {
    said: [], ui: { mark: true }, state,
    announce: (t) => env.said.push(t),
    refine: (p) => p,
    placePoint: () => done,
    keyPointText: ({ id }) => `${id} added.`,
    touchWords: (t) => t,
  };
  const code = [slice('function addPoint(', '\n}\n'), slice('function oddMarkText(done) {', '\n}\n'),
    slice('function markDisagrees(sel) {', '\n}\n')].join('\n');
  return { env, api: lift(code, 'addPoint, markDisagrees', env) };
}

test('a mark placed by keyboard that the check flags says so, briefly', () => {
  const shadows = { mode: 'shadow', selected: { kind: 'shadow', i: 5 }, shadowResult: { conflict: [1, 5] }, groupResults: [] };
  const k = pointKit(shadows, { id: 'S6', more: false, result: '' });
  k.api.addPoint({ x: 1, y: 1 }, { keys: true });
  assert.deepEqual(k.env.said, ['S6 added. S6 disagrees with the others.']);
  // A mark that agrees says only that it was added.
  shadows.shadowResult.conflict = [1, 2];
  k.api.addPoint({ x: 1, y: 1 }, { keys: true });
  assert.equal(k.env.said[1], 'S6 added.');
  // When the result already names the conflict, it is not said twice.
  const r = pointKit({ ...shadows, shadowResult: { conflict: [5] } }, { id: 'S6', result: 'S1 and S6 can’t share one light.' });
  r.api.addPoint({ x: 1, y: 1 }, { keys: true });
  assert.deepEqual(r.env.said, ['S6 added. S1 and S6 can’t share one light.']);
  for (const t of [...k.env.said, ...r.env.said]) assert.doesNotMatch(t, /!/);
});

test('lines and reflections are flagged as the drawing flags them', () => {
  const state = {
    groupResults: [{ status: 'bad', bad: [2] }],
    reflResult: { bad: [0] },
    shadowResult: null,
  };
  const { api } = pointKit(state, null);
  assert.equal(api.markDisagrees({ kind: 'line', g: 0, i: 2 }), true);
  assert.equal(api.markDisagrees({ kind: 'line', g: 0, i: 1 }), false);
  assert.equal(api.markDisagrees({ kind: 'line', g: 3, i: 0 }), false);
  assert.equal(api.markDisagrees({ kind: 'refl', i: 0 }), true);
  assert.equal(api.markDisagrees({ kind: 'shadow', i: 0 }), false);
  assert.equal(api.markDisagrees({ kind: 'auto', g: 0 }), false);
  assert.equal(api.markDisagrees(null), false);
});

// ---------- wording ----------

test('the verdict for leads does not assume a touch screen', () => {
  const o = overall([{ check: 'perspective', key: 'lead', status: 'lead', text: 'x' }]);
  assert.equal(o.status, 'lead');
  assert.doesNotMatch(o.sub, /\bTap\b/);
  assert.match(o.sub, /Open Perspective below to see where\./);
});

// ---------- the page behind the examples ----------

function galleryKit() {
  const { doc, node, $ } = makeDom();
  doc.body.classList = { add() {}, remove() {}, contains: () => false };
  const top = node('topbar', doc.body);
  node('demo', top).isConnected = true;
  const main = node('main', doc.body);
  const findings = node('findings', main);
  const g = node('gallery', doc.body);
  g.hidden = true;
  const grid = node('galGrid', g);
  grid.first = node('card', grid);
  doc.querySelector = (sel) => (sel === 'main' ? main : null);
  const env = {
    $, document: doc, galleryOpen: false, galleryReturn: null, galleryInert: [],
    reducedMotion: { matches: true },
  };
  const code = [slice('function inertBehindGallery(on) {', '\n}\n'), slice('function showGallery(e) {', '\n}\n'),
    slice('function hideGallery(e) {', '\n}\n')].join('\n');
  const api = lift(code, 'showGallery, hideGallery', env);
  return { env, doc, $, api, top, main, findings };
}

test('the page behind the open examples is inert, and only that is undone on close', () => {
  const k = galleryKit();
  k.doc.activeElement = k.$('demo');
  k.api.showGallery();
  assert.equal(k.top.inert, true);
  assert.equal(k.main.inert, true);
  assert.equal(k.doc.activeElement, k.$('card'));
  // The sheet makes part of the panel inert meanwhile; that stays.
  k.findings.inert = true;
  k.api.hideGallery();
  assert.equal(k.top.inert, false);
  assert.equal(k.main.inert, false);
  assert.equal(k.findings.inert, true);
  assert.equal(k.doc.activeElement, k.$('demo'), 'focus goes back once the page is live again');
});

test('the examples leave alone what was inert before they opened', () => {
  const k = galleryKit();
  k.main.inert = true; // set by someone else
  k.doc.activeElement = k.doc.body;
  k.api.showGallery();
  assert.equal(k.top.inert, true);
  k.api.hideGallery();
  assert.equal(k.top.inert, false);
  assert.equal(k.main.inert, true, 'not ours to undo');
  // A second open and close behaves the same.
  k.main.inert = false;
  k.api.showGallery();
  assert.equal(k.main.inert, true);
  k.api.hideGallery();
  assert.equal(k.main.inert, false);
});

// ---------- the last step closed with the arrow ----------

test('ArrowRight on the last step from the page itself moves focus as Esc does', () => {
  // The key handler passes the same refocus option to tourNext as Esc to closeTour.
  const keys = slice("window.addEventListener('keydown'", '\n});\n');
  assert.match(keys, /tourNext\(false, \{ refocus: t === document\.body \}\);/);
  // tourNext hands it on to closeTour on the last step.
  const k = closeKit();
  k.env.steps = [{}, {}, {}, {}, {}];
  const api = lift([slice('function tourNext(', '\n}\n'), slice('function closeTour(', '\n}\n'),
    slice('function focusAfterTour() {', '\n}\n')].join('\n'), 'tourNext', k.env);
  k.doc.activeElement = k.doc.body;
  api.tourNext(false, { refocus: true });
  assert.equal(k.env.tourStep, -1);
  assert.equal(k.doc.activeElement, k.$('card1'));
  assert.deepEqual(k.env.said, ['Walkthrough closed.']);
  // Without it, focus on the page stays put.
  const m = closeKit();
  m.env.steps = [{}, {}, {}, {}, {}];
  const api2 = lift([slice('function tourNext(', '\n}\n'), slice('function closeTour(', '\n}\n'),
    slice('function focusAfterTour() {', '\n}\n')].join('\n'), 'tourNext', m.env);
  m.doc.activeElement = m.doc.body;
  api2.tourNext(false);
  assert.equal(m.env.tourStep, -1);
  assert.deepEqual(m.doc.focused, []);
});
