// The findings panel: the open finding follows its marks, focus survives the
// list being rebuilt, a finding whose marks went hands focus on, and every
// odd grain area outlined on the photo is a finding of its own. The app.js
// pieces are lifted from its source and run against stand-ins and a small
// stub page, as in save-flow.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall, statusOf } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Names the code uses but the stand-in leaves out become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

// ---------- a small stub page ----------
// Enough of the DOM for renderCards: tags, ids, classes, data-check, and
// selectors of one or two simple parts ("#cards li", "[data-check=\"x\"]").

function makeDoc() {
  const doc = { activeElement: null };
  const matches = (n, sel) => {
    if (sel.startsWith('#')) return n.id === sel.slice(1);
    if (sel.startsWith('.')) return n.classList.contains(sel.slice(1));
    const attr = /^\[data-check(?:="([^"]*)")?\]$/.exec(sel);
    if (attr) return 'check' in n.dataset && (attr[1] == null || n.dataset.check === attr[1]);
    return n.tagName === sel.toUpperCase();
  };
  const matchesAll = (n, sel) => {
    const parts = sel.trim().split(/\s+/);
    if (!matches(n, parts[parts.length - 1])) return false;
    if (parts.length === 1) return true;
    for (let p = n.parentNode; p; p = p.parentNode) if (matches(p, parts[0])) return true;
    return false;
  };
  function el(tag) {
    const n = {
      tagName: tag.toUpperCase(), id: '', children: [], parentNode: null, dataset: {}, attrs: {}, hidden: false,
      textContent: '', type: '',
      classList: {
        contains: (c) => (n.className || '').split(/\s+/).includes(c),
        add: (c) => { n.className = `${n.className || ''} ${c}`.trim(); },
      },
      className: '',
      append(...xs) { for (const x of xs) { if (typeof x === 'string') continue; x.parentNode = n; n.children.push(x); } },
      replaceChildren(...xs) {
        for (const c of n.children) c.parentNode = null;
        n.children = [];
        n.append(...xs);
        if (doc.activeElement && !doc.activeElement.isConnected) doc.activeElement = null;
      },
      get isConnected() { let p = n; while (p.parentNode) p = p.parentNode; return p === doc.root; },
      setAttribute(k, v) { n.attrs[k] = v; },
      addEventListener() {},
      focus() { if (n.isConnected) doc.activeElement = n; },
      closest(sel) { for (let p = n; p; p = p.parentNode) if (matchesAll(p, sel)) return p; return null; },
      querySelector(sel) {
        for (const c of n.children) {
          if (matchesAll(c, sel)) return c;
          const d = c.querySelector(sel);
          if (d) return d;
        }
        return null;
      },
    };
    return n;
  }
  doc.root = el('body');
  doc.createElement = el;
  return doc;
}

function makeCards() {
  const doc = makeDoc();
  const ul = doc.createElement('ul');
  ul.id = 'cards';
  const h = doc.createElement('h2');
  h.id = 'h-cards';
  doc.root.append(ul, h);
  const env = {
    document: doc,
    state: { auto: null },
    ai: { status: 'idle' },
    $: (id) => ({ cards: ul, 'h-cards': h })[id],
    glyph: () => doc.createElement('i'),
    statusTile: () => doc.createElement('span'),
    STATUS_WORD: { bad: "Doesn't add up", lead: 'Worth a closer look', ok: 'Looks consistent', info: 'Note' },
    openDetail: () => {},
  };
  const { renderCards } = lift(slice('function renderCards(cards) {', '\n}\n'), 'renderCards', env);
  return { doc, ul, renderCards };
}

const card = (id, status, extra = {}) => ({ id, title: id, summary: '', status, glyph: id, items: [], ...extra });
const aiOff = () => card('ai', 'info', { items: [{ key: 'off', action: { run() {} } }] });

test('Check now on the AI row hands focus to the AI card once the check starts', () => {
  const { doc, ul, renderCards } = makeCards();
  renderCards([card('shadows', 'ok'), aiOff()]);
  const act = ul.querySelector('.card-act');
  assert.ok(act, 'the AI row carries Check now');
  act.focus();
  // The check is running: its row has no button any more.
  renderCards([card('shadows', 'ok'), card('ai', 'info', { items: [{ key: 'running' }] })]);
  assert.equal(doc.activeElement?.dataset.check, 'ai');
});

test('focus on Check now stays on it when the list is rebuilt with it still there', () => {
  const { doc, ul, renderCards } = makeCards();
  renderCards([card('shadows', 'ok'), aiOff()]);
  ul.querySelector('.card-act').focus();
  renderCards([card('shadows', 'bad'), aiOff()]);
  assert.ok(doc.activeElement?.classList.contains('card-act'));
});

test('a focused card keeps focus through a re-render, and one that went leaves it in its place', () => {
  const { doc, ul, renderCards } = makeCards();
  renderCards([card('shadows', 'bad'), card('lines', 'ok'), card('file', 'info')]);
  ul.querySelector('[data-check="lines"]').focus();
  // Worse now, so it moves up: focus follows the card, not the position.
  renderCards([card('lines', 'bad'), card('shadows', 'bad'), card('file', 'info')]);
  assert.equal(doc.activeElement?.dataset.check, 'lines');
  // Its marks went: the card now at its place (the first) takes focus.
  renderCards([card('shadows', 'bad'), card('file', 'info')]);
  assert.equal(doc.activeElement?.dataset.check, 'shadows');
  // The last card went: the one now last takes it.
  ul.querySelector('[data-check="file"]').focus();
  renderCards([card('shadows', 'bad')]);
  assert.equal(doc.activeElement?.dataset.check, 'shadows');
});

// ---------- the open finding as its marks change ----------

test('an open finding dims around its area as the marks stand now', () => {
  const nodes = {};
  const node = () => ({
    replaceWith() {}, replaceChildren() {}, append() {}, addEventListener() {}, children: [], dataset: {}, set hidden(v) {}, open: false,
  });
  const env = {
    ui: { view: 'detail', check: 'shadows', focus: { check: 'shadows', box: [0, 0, 10, 10] }, cards: [] },
    $: (id) => (nodes[id] ||= node()),
    document: { createElement: () => node(), querySelectorAll: () => [] },
    statusTile: () => ({}),
    STATUS_WORD: {},
    RANK: { bad: 0, lead: 1, ok: 2, info: 3 },
    CHECK_MODE: { shadows: 'shadow' },
    reportMod: null,
  };
  const { renderDetail } = lift(slice('function renderDetail() {', '\n}\n'), 'renderDetail', env);
  // Another analysis dropped on the open page moved the shadows.
  env.ui.cards = [card('shadows', 'bad', { body: [], how: '', box: [50, 60, 70, 80] })];
  renderDetail();
  assert.deepEqual(env.ui.focus.box, [50, 60, 70, 80]);
  // Down to two shadows: no area, so nothing is dimmed.
  env.ui.cards = [card('shadows', 'info', { body: [], how: '', box: null })];
  renderDetail();
  assert.equal(env.ui.focus.box, null);
  // A walkthrough step keeps the box its notes name.
  env.ui.focus = { check: 'shadows', box: [1, 2, 3, 4], tour: true };
  renderDetail();
  assert.deepEqual(env.ui.focus.box, [1, 2, 3, 4]);
});

test('a finding closed because its marks went hands focus to Mark it yourself', () => {
  const focused = [];
  const els = { cards: { querySelector: () => null }, markBtn: { id: 'markBtn' } };
  const env = {
    ui: { view: 'detail', check: 'shadows', focus: {} },
    state: {},
    $: (id) => els[id],
    moveFocus: (el) => focused.push(el?.id ?? null),
  };
  const { goHome } = lift(slice('function goHome(', '\n}\n'), 'goHome', env);
  goHome({ animate: false });
  assert.deepEqual(focused, ['markBtn']);
  // Its card still listed: focus goes back to it, as before.
  els.cards.querySelector = () => ({ id: 'card-shadows' });
  env.ui.check = 'shadows';
  env.ui.view = 'detail';
  goHome({ animate: false });
  assert.equal(focused.at(-1), 'card-shadows');
});

test('an open finding with no card stays open while a dropped analysis is read', () => {
  let home = 0;
  const env = {
    ui: { view: 'detail', check: 'shadows', cards: [] },
    goHome: () => { home++; },
    checking: () => true,
  };
  const { renderDetail } = lift(slice('function renderDetail() {', '\n}\n'), 'renderDetail', env);
  renderDetail();
  assert.equal(home, 0);
  // The marks are in and the finding is gone: the page closes.
  env.checking = () => false;
  const again = lift(slice('function renderDetail() {', '\n}\n'), 'renderDetail', env).renderDetail;
  again();
  assert.equal(home, 1);
});

// ---------- every odd grain area is a finding ----------

function grainItems(patches) {
  const env = {
    state: { auto: { groups: [], linesFailed: true, horizon: {}, grain: { level: 'clean', median: 0.4, patches } } },
    grainBox: (p) => [p.x0, p.y0, p.x1, p.y1],
    sigmaText: () => '0.4',
    lensItem: () => null,
  };
  return lift(slice('// The automatic leads name the view', '\n  return items;\n}\n'), 'autoItems', env).autoItems()
    .filter((x) => x.key === 'patch');
}

test('two odd grain areas, both outlined on the photo, are two leads named as on it', () => {
  const items = grainItems([{ blocks: 9, x0: 0, y0: 0, x1: 2, y1: 2 }, { blocks: 6, x0: 5, y0: 5, x1: 7, y1: 7 }]);
  assert.equal(items.length, 2);
  assert.match(items[0].text, /^Lead: smooth area G1 \(9 blocks, outlined in the Grain view\)/);
  assert.match(items[1].print, /^Lead: smooth area G2 \(6 blocks, outlined on the photo\)/);
  assert.deepEqual(items.map((x) => x.box), [[0, 0, 2, 2], [5, 5, 7, 7]]);
  // The card counts them, and the answer counts the check once.
  const pc = plainCard('grain', [{ check: 'grain', key: 'level-clean', status: 'info' }, ...items]);
  assert.equal(pc.status, 'lead');
  assert.equal(pc.summary, '2 smooth areas have much less grain than similar areas.');
  assert.match(pc.body[0], /but 2 have far less than other smooth areas of the same brightness\. JPEG compression can do that/);
  assert.doesNotMatch(pc.body.join(' '), /\bone\b/);
  assert.equal(overall(items).title, 'One thing worth a closer look');
  assert.equal(statusOf(items), 'lead');
});

test('one odd grain area keeps its words', () => {
  const [one] = grainItems([{ blocks: 6, x0: 0, y0: 0, x1: 2, y1: 2 }]);
  assert.match(one.text, /^Lead: one smooth area \(6 blocks, outlined in the Grain view\)/);
  assert.match(one.print, /^Lead: one smooth area \(6 blocks, outlined as G1 on the photo\)/);
  assert.equal(plainCard('grain', [one]).summary, 'One smooth area has much less grain than similar areas.');
});
