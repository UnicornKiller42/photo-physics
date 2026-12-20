// Two accessibility fixes from a review of the markup and UI code:
// a group of lines that doesn't fit was shown by its red name alone (WCAG
// 1.4.1, use of colour), unlike shadow and reflection rows, which also get a
// red ! and hidden words; and the metadata text list scrolls on its own but
// held nothing focusable, so keyboard users could not scroll it (WCAG 2.1.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plainCard } from '../src/cards.js';

const root = new URL('../', import.meta.url);
const src = readFileSync(new URL('src/app.js', root), 'utf8');
const index = readFileSync(new URL('index.html', root), 'utf8');
const css = readFileSync(new URL('style.css', root), 'utf8');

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

// A small DOM stand-in with parents, so insertBefore and remove work.
class El {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.className = '';
    this._text = '';
    this.parent = null;
    this.style = { setProperty() {} };
    const cls = new Set();
    this.classList = { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c), add: (c) => cls.add(c), remove: (c) => cls.delete(c) };
  }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this._text = String(v); this.children = []; }
  // Only the badge's markup is ever set here: parse it into its two spans.
  set innerHTML(v) {
    this.children = [];
    for (const m of String(v).matchAll(/<span( aria-hidden="true"| class="vh")>([^<]*)<\/span>/g)) {
      const s = new El('span');
      if (m[1].includes('vh')) s.className = 'vh';
      else s.setAttribute('aria-hidden', 'true');
      s.textContent = m[2];
      this.appendChild(s);
    }
  }
  appendChild(x) { x.parent = this; this.children.push(x); return x; }
  append(...xs) { for (const x of xs.filter(Boolean)) this.appendChild(typeof x === 'string' ? Object.assign(new El('#text'), { _text: x }) : x); }
  insertBefore(x, ref) {
    x.parent = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(x);
    else this.children.splice(i, 0, x);
    return x;
  }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  get firstChild() { return this.children[0] || null; }
  get nextSibling() { const p = this.parent; return p ? p.children[p.children.indexOf(this) + 1] || null : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener() {}
  querySelector(sel) {
    const cls = sel.replace(/^\./, '');
    for (const c of this.children) {
      if (c.className.split(' ').includes(cls)) return c;
      const d = c.querySelector(sel);
      if (d) return d;
    }
    return null;
  }
}

const document = { createElement: (t) => new El(t), createTextNode: (t) => Object.assign(new El('#text'), { _text: t }) };
// What a sighted user sees: everything but .vh and aria-hidden is read; this is the reverse.
const visible = (e) => (e.className === 'vh' ? '' : e._text + e.children.map(visible).join(''));
const spoken = (e) => (e.getAttribute?.('aria-hidden') === 'true' ? '' : e._text + e.children.map(spoken).join(''));

function kit(state) {
  const ids = { groups: new El('ul'), autoGroups: new El('ul'), groupCard: new El('div'), autoNote: new El('p'), reflList: new El('ul'), list: new El('ul') };
  const code = [
    slice('function groupRow(', '\n}\n'),
    slice('function groundBox(g) {', '\n}\n'),
    slice('function renderAutoGroups() {', '\n}\n'),
    slice('function renderGroupList() {', '\n}\n'),
    slice('function syncGroupPressed() {', '\n}\n'),
    slice('function markLists() {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'renderGroupList, markLists', { state, document, $: (id) => ids[id], drag: null });
  return { ids, api };
}

const seg = () => ({ a: { x: 0, y: 0 }, b: { x: 0, y: 10 } });

test('a group whose lines don’t meet says so in its button, not by a red name alone', () => {
  const state = {
    groups: [{ name: 'A', color: '#f00', segments: [seg(), seg(), seg()], flat: false }, { name: 'B', color: '#0f0', segments: [seg(), seg(), seg()], flat: false }],
    groupResults: [{ status: 'bad' }, { status: 'ok' }], horizonResult: null, activeGroup: 1, selected: null, mode: 'lines', auto: null,
    constraints: [], reflections: [], reflResult: null, shadowResult: null,
  };
  const { ids, api } = kit(state);
  api.renderGroupList();
  api.markLists();
  const [a, b] = ids.groups.children;
  const pick = a.querySelector('.gpick');
  assert.ok(a.classList.contains('conflict'));
  assert.ok(a.querySelector('.tid-bad'), 'the row gets the same badge as shadow rows');
  assert.equal(spoken(pick), 'Group A doesn’t fit, 3 lines: draw into it', 'the button name says it, right after the group name');
  assert.equal(visible(pick), 'A!3 lines', 'a visible ! follows the name (the flex gap spaces the count)');
  assert.equal(b.querySelector('.tid-bad'), null);
  assert.ok(!b.classList.contains('conflict'));

  // Fixed: the badge goes, and is not added twice while it stays.
  api.markLists();
  assert.equal(pick.children.filter((c) => c.className === 'tid-bad').length, 1);
  state.groupResults = [{ status: 'ok' }, { status: 'ok' }];
  api.markLists();
  assert.equal(a.querySelector('.tid-bad'), null);
  assert.equal(spoken(pick), 'Group A, 3 lines: draw into it');
});

test('the group named by a failed horizon test gets the badge too', () => {
  const state = {
    groups: [{ name: 'A', color: '#f00', segments: [seg(), seg(), seg()], flat: true }, { name: 'B', color: '#0f0', segments: [seg(), seg(), seg()], flat: true }],
    groupResults: [{ status: 'ok' }, { status: 'ok' }], horizonResult: { status: 'bad', groups: [0, 1], outliers: [1] },
    activeGroup: 0, selected: null, mode: 'lines', auto: null, constraints: [], reflections: [], reflResult: null, shadowResult: null,
  };
  const { ids, api } = kit(state);
  api.renderGroupList();
  api.markLists();
  assert.equal(ids.groups.children[0].querySelector('.tid-bad'), null);
  assert.ok(ids.groups.children[1].querySelector('.gpick').querySelector('.tid-bad'));
});

test('shadow rows still put the badge right after the ID text', () => {
  const li = new El('li');
  const tid = new El('span');
  tid.className = 'tid';
  tid.append('S1');
  const kind = new El('span');
  kind.className = 'tid-kind';
  kind.textContent = 'cast';
  tid.append(kind);
  li.append(tid);
  const ids = { groups: new El('ul'), reflList: new El('ul'), list: new El('ul') };
  ids.list.append(li);
  const state = { groups: [], groupResults: [], horizonResult: null, reflResult: null, shadowResult: { conflict: [0] }, selected: null, activeGroup: 0 };
  const { markLists } = lift(slice('function markLists() {', '\n}\n'), 'markLists', { state, document, $: (id) => ids[id] });
  markLists();
  assert.deepEqual(tid.children.map((c) => c.className), ['', 'tid-bad', 'tid-kind']);
});

test('the ! sits next to the group name and is red, and the card does not point at red alone', () => {
  assert.match(css, /\.rows li\.conflict \.tid-bad \{ color: var\(--red-text\); \}/);
  assert.match(css, /\.gpick \.tid-bad \{ margin-left: -8px; \}/);
  const card = plainCard('lines', [{ key: 'hz-bad', status: 'bad', box: { x: 0, y: 0, w: 1, h: 1 } }]);
  const body = card.body.join(' ');
  assert.match(body, /a red ! marks its row in Your groups/);
  assert.doesNotMatch(body, /name is red/);
});

test('the metadata text list, which scrolls on its own, can be scrolled from the keyboard', () => {
  assert.match(css, /\.ftext ul \{[^}]*max-height: 260px; overflow: auto;/);
  const tag = index.match(/<ul id="fileTextList"[^>]*>/)?.[0];
  assert.ok(tag, 'index.html has the list');
  assert.match(tag, /tabindex="0"/, 'a Tab stop, so arrow keys scroll it');
  assert.match(tag, /aria-label="Metadata text"/, 'named for screen readers when it takes focus');
});
