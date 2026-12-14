// Design and accessibility pass of 13 Dec 2026 on the UI added that day: the
// Restore pill (src/keep.js), the hint on the start page, the AI check's
// mobile-data label and the how-it-works "In short" box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saveKept, offer, hide } from '../src/keep.js';
import { serialize } from '../src/report.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const src = read('src/app.js');
const css = read('style.css');
const docCss = read('doc.css');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}
function mediaBlock(s, query, marker) {
  let at = s.indexOf(`@media ${query} {`);
  for (;;) {
    assert.ok(at >= 0, `has @media ${query} with ${marker}`);
    let i = s.indexOf('{', at) + 1;
    const start = i;
    for (let depth = 1; depth; i++) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') depth--;
    }
    const body = s.slice(start, i - 1);
    if (body.includes(marker)) return body;
    at = s.indexOf(`@media ${query} {`, i);
  }
}
function rule(s, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = s.match(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `found ${selector}`);
  return m[1];
}

// ---------- the Restore pill ----------

const HASH = 'ab'.repeat(32);
const photo = (marks = {}) => ({
  name: 'a.jpg', w: 400, h: 300, hash: HASH, hashDone: true, auto: null, autoPending: null,
  constraints: [], groups: [], reflections: [], ...marks,
});
function store() {
  const m = new Map();
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
function pillDoc() {
  const el = (tag) => {
    const e = { tag, kids: [], style: {}, listeners: {}, append(...k) { e.kids.push(...k); }, remove() { e.removed = true; }, contains: (x) => x === e || e.kids.includes(x), addEventListener(t, f) { e.listeners[t] = f; } };
    return e;
  };
  const stage = el('div');
  return { doc: { createElement: el, getElementById: (id) => (id === 'stage' ? stage : null), activeElement: null } };
}
function offered(back) {
  const s = store();
  saveKept(photo({ constraints: [{ s: { x: 1, y: 2 }, o: { x: 3, y: 4 }, deg: 3 }] }), serialize, true, s);
  const { doc } = pillDoc();
  const said = [];
  const restored = [];
  const pill = offer(photo(), serialize, (b) => restored.push(b), (t) => said.push(t), s, doc, back);
  return { pill, doc, said, restored };
}

test('Start fresh with keyboard focus on it hands focus to the page; a tap elsewhere leaves focus alone', () => {
  const backs = [];
  const k = offered(() => backs.push('back'));
  const [, , notNow] = k.pill.kids;
  k.doc.activeElement = notNow;
  notNow.listeners.click();
  assert.ok(k.pill.removed);
  assert.deepEqual(backs, ['back'], 'focus would otherwise drop to the page body');
  const k2 = offered(() => backs.push('again'));
  k2.pill.kids[2].listeners.click();
  assert.deepEqual(backs, ['back'], 'no focus on the pill: focus is not moved');
  hide();
});

test('Restore moves focus on before the marks load, and still hands them over', () => {
  const order = [];
  const k = offered(() => order.push('back'));
  const [, restore] = k.pill.kids;
  k.doc.activeElement = restore;
  const realPush = k.restored.push.bind(k.restored);
  k.restored.push = (b) => { order.push('restore'); return realPush(b); };
  restore.listeners.click();
  assert.deepEqual(order, ['back', 'restore']);
  assert.ok(k.restored[0] instanceof Blob);
});

test('the offer is spoken through the live region, without taking focus', () => {
  const k = offered(() => {});
  assert.match(k.said[0], /^Restore your 1 mark from earlier\? Marking again replaces it\. Restore and Start fresh are above the photo\.$/);
  assert.equal(k.doc.activeElement, null);
  hide();
});

test('src/app.js gives the pill the same focus target as the Undo pill', () => {
  assert.match(slice('function offerKept(run) {', '\n}\n'), /announce, undefined, undefined, focusAfterUndoPill\)/);
});

test('the Restore pill: a two-row banner on phones, above a full sheet, outlined in forced colours', () => {
  const k = offered(() => {});
  assert.equal(k.pill.className, 'undo-pill keep-pill', 'it reuses the Undo pill');
  hide();
  const phone = mediaBlock(css, '(max-width: 759px)', '.keep-pill');
  assert.match(rule(phone, '.keep-pill'), /flex-wrap:\s*wrap/);
  assert.match(rule(phone, '.keep-pill .undo-text'), /flex-basis:\s*100%/);
  const full = rule(phone, 'body.sheet-on .workspace:has(> .panel[data-detent="full"]) .keep-pill');
  assert.match(full, /position:\s*fixed/);
  assert.match(full, /bottom:\s*calc\(var\(--sai-bottom\) \+ 20px\)/, 'clear of the home indicator');
  // Desktop and a landscape phone: clear of the notch.
  assert.match(rule(css, '.undo-pill'), /max-width:\s*calc\(100% - 24px - 2 \* var\(--sai-left\)\)/);
  assert.match(mediaBlock(css, '(forced-colors: active)', '.undo-btn'), /\.hint-pill, \.undo-pill, \.undo-btn \{ border: 1px solid CanvasText; \}/);
  // 44px for fingers and opacity-only motion come with .undo-pill.
  assert.match(rule(mediaBlock(css, '(pointer: coarse)', '.undo-btn'), '.undo-btn'), /min-height:\s*44px/);
  assert.match(mediaBlock(css, '(prefers-reduced-motion: reduce)', '.undo-pill'), /\.hint-pill, \.undo-pill \{ transition: opacity 200ms ease; \}/);
});

// ---------- the start page's hint ----------

test('on the start page the hero moves down clear of the hint, and back once it goes', () => {
  const empty = { style: {} };
  const hint = { hidden: false, offsetHeight: 60 };
  const env = { $: (id) => (id === 'hint' ? hint : empty), state: { img: null }, sheet: null, autoFit: true, fitView: () => {} };
  const refit = new Function('env', `with (env) { return ${slice('function refitForHint(', '\n}\n')} }`)(env);
  refit(true);
  assert.equal(empty.style.paddingTop, '84px', 'the pill (12px down) plus 12px of air');
  hint.hidden = true;
  refit(false);
  assert.equal(empty.style.paddingTop, '');
  // With a photo there is no hero to move.
  hint.hidden = false;
  env.state.img = {};
  refit(true);
  assert.equal(empty.style.paddingTop, '');
  // Solid on the start page, where no photo shows through the glass.
  assert.match(rule(css, '.empty:not([hidden]) ~ .hint-pill'), /background:\s*var\(--card\)/);
  assert.match(rule(css, '.hint-pill'), /pointer-events:\s*none/, 'never in the way of Open');
});

// ---------- the AI check's mobile-data ask ----------

test('"Download about 200 MB on mobile data?" wraps instead of overflowing at 375px', () => {
  const r = rule(css, '.card-act, .ai-box .btn');
  assert.match(r, /white-space:\s*normal/);
  assert.match(r, /text-align:\s*center/);
  assert.match(slice('async function runAi() {', '\n}\n'), /announce\(`\$\{ai\.dataAsk\} Press it again to go ahead\.`\);/);
});

// ---------- the map link ----------

test('Open in map looks like the other links in running text', () => {
  assert.match(css, /\.notes-credit a, \.stats a, \.doc-page \.foot a \{ text-decoration: underline;/);
  assert.match(css, /\.notes-credit a:active, \.stats a:active, a\.wordmark:active \{ opacity: 0\.5; \}/);
  assert.match(rule(mediaBlock(css, '(pointer: coarse)', '.stats a'), '.notes-credit a, .stats a'), /padding:\s*15px 0;\s*margin:\s*-15px 0/);
});

// ---------- how it works: In short ----------

test('"In short" is a quiet label over the three answers, with room before the lede', () => {
  assert.match(rule(docCss, '.doc aside h2'), /text-transform:\s*uppercase/);
  assert.match(rule(docCss, '.doc aside'), /margin:\s*0 0 32px/);
  assert.match(mediaBlock(docCss, '(min-width: 1000px)', '.doc aside .verdicts'), /repeat\(3, minmax\(0, 1fr\)\)/);
});
