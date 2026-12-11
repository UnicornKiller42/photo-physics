// Findings, the Examples page and the walkthrough, for keyboard and screen
// reader users: each status is said in words, not only by a colour, the
// Examples page is a named dialog that Escape closes, and the walkthrough
// says each step once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STATUS_WORD } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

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

function node(tag = 'div') {
  const n = {
    tagName: tag.toUpperCase(), children: [], dataset: {}, className: '', textContent: '', hidden: false, open: false,
    append(...xs) { for (const x of xs) n.children.push(x); },
    replaceChildren(...xs) { n.children = [...xs]; },
    replaceWith() {}, addEventListener() {},
  };
  return n;
}

const text = (n) => (typeof n === 'string' ? n : n.textContent + n.children.map(text).join(''));

test('each technical line of a finding says its status in words, not only by its dot', () => {
  const nodes = {};
  const env = {
    ui: { view: 'detail', check: 'shadows', focus: null, cards: [] },
    $: (id) => (nodes[id] ||= node()),
    document: { createElement: (t) => node(t), querySelectorAll: () => [] },
    statusTile: () => ({}),
    STATUS_WORD,
    RANK: { bad: 0, lead: 1, ok: 2, info: 3 },
    CHECK_MODE: {},
    reportMod: null,
    appendWithIds: (el, t) => el.append(t),
  };
  env.ui.cards = [{
    id: 'shadows', status: 'bad', title: 'Shadows', summary: '', body: [], how: '', box: null,
    items: [{ status: 'ok', text: 'S1 fits.' }, { status: 'bad', text: 'S2 points away.' }],
  }];
  const { renderDetail } = lift(slice('function renderDetail() {', '\n}\n'), 'renderDetail', env);
  renderDetail();
  const lines = nodes.dTech.children;
  assert.equal(lines.length, 2);
  const [first, second] = lines.map((li) => li.children[0]);
  assert.equal(first.children[0].className, 'vh');
  assert.equal(text(first), `${STATUS_WORD.bad}: S2 points away.`);
  assert.equal(text(second), `${STATUS_WORD.ok}: S1 fits.`);
});

test('each finding card says its status in words', () => {
  const body = slice('function renderCards(cards) {', '\n}\n');
  assert.match(body, /badge\.setAttribute\('aria-label', STATUS_WORD\[c\.status\]\)/);
  assert.match(html, /<ul class="cards" id="cards" aria-labelledby="h-cards"><\/ul>/);
});

test('the Examples page is a named modal dialog that Escape closes', () => {
  assert.match(html, /id="gallery" role="dialog" aria-modal="true" aria-labelledby="h-gal"/);
  assert.match(src, /if \(!\$\('gallery'\)\.hidden\) \{\s*if \(e\.key === 'Escape'\) hideGallery\(\);/);
  const show = slice('function showGallery(e) {', '\n}\n');
  assert.match(show, /galleryReturn = document\.activeElement/);
  assert.match(show, /inertBehindGallery\(true\)/);
  assert.match(show, /\.focus\(/);
  const hide = slice('function hideGallery(e) {', '\n}\n');
  assert.match(hide, /back\?\.focus\(/);
  assert.match(hide, /reducedMotion\.matches/);
});

test('the walkthrough says its step number and title once per step', () => {
  const said = [];
  const env = {
    tourStep: 1,
    tourApplied: true,
    steps: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }],
    announce: (t) => said.push(t),
    $: () => ({ scrollIntoView() {} }),
  };
  const { sayTourStep } = lift(slice('function sayTourStep(', '\n}\n'), 'sayTourStep', env);
  sayTourStep({ scroll: false });
  assert.deepEqual(said, ['2 of 3. Two']);
});
