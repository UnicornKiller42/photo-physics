// Names and states of controls src/app.js builds at runtime: the group
// buttons' names hold their visible words (WCAG 2.5.3, label in name), their
// pressed state follows the active group, and a link that opens a new tab
// says so. The app.js pieces are lifted from its source and run against
// stand-ins for the DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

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

class El {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.className = '';
    this._text = '';
    this.style = { setProperty() {} };
    this.classList = { toggle() {}, add() {}, remove() {} };
  }
  get textContent() { return this._text + this.children.map((c) => (c ? c.textContent : '')).join(''); }
  set textContent(v) { this._text = String(v); this.children = []; }
  set innerHTML(v) { this._text = ''; this.children = []; }
  append(...xs) { for (const x of xs) this.children.push(typeof x === 'string' ? { textContent: x } : x); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  addEventListener() {}
  querySelector(sel) {
    const cls = sel.replace(/^\./, '');
    for (const c of this.children) {
      if (!(c instanceof El)) continue;
      if (c.className.split(' ').includes(cls)) return c;
      const d = c.querySelector(sel);
      if (d) return d;
    }
    return null;
  }
}

const document = { createElement: (t) => new El(t), createTextNode: (t) => ({ textContent: t }) };

// What a screen reader names the button: its text, hidden words included,
// unless an aria-label replaces it.
const nameOf = (b) => b.getAttribute('aria-label') ?? b.textContent;
// What a sighted user sees on it: the text outside .vh spans.
const visibleOf = (b) => [{ textContent: b._text }, ...b.children].filter((c) => !(c instanceof El && c.className === 'vh')).map((c) => c.textContent).join(' ').trim();
const words = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function kit(state) {
  const ids = { groups: new El('ul'), autoGroups: new El('ul'), groupCard: new El('div'), autoNote: new El('p'), reflList: new El('ul'), list: new El('ul') };
  const env = { state, document, $: (id) => ids[id], drag: null };
  const code = [
    slice('function groupRow(', '\n}\n'),
    slice('function groundBox(g) {', '\n}\n'),
    slice('function renderAutoGroups() {', '\n}\n'),
    slice('function renderGroupList() {', '\n}\n'),
    slice('function syncGroupPressed() {', '\n}\n'),
    slice('function markLists() {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'renderAutoGroups, renderGroupList, syncGroupPressed, markLists', env);
  return { ids, env, api };
}

const seg = () => ({ a: { x: 0, y: 0 }, b: { x: 0, y: 10 } });

test('the visually hidden class exists in style.css', () => {
  assert.match(css, /\.vh\s*\{[^}]*clip-path:\s*inset\(50%\)/);
});

test('a detected group button is named by its visible words, then what pressing does', () => {
  const state = {
    groups: [], groupResults: [], activeGroup: 0, selected: null, mode: 'lines',
    auto: { groups: [{ name: 'A', color: '#f00', segments: [seg(), seg(), seg()], vertical: true, flat: false }], segCount: 3 },
  };
  const { ids, api } = kit(state);
  api.renderAutoGroups();
  const pick = ids.autoGroups.children[0].querySelector('.gpick');
  assert.equal(pick.getAttribute('aria-label'), null, 'no aria-label replaces the visible text');
  assert.equal(visibleOf(pick), 'A 3 lines · vertical');
  assert.equal(nameOf(pick), 'Group A, 3 lines · vertical: highlight');
  assert.ok(words(nameOf(pick)).includes(words('3 lines · vertical')));
  assert.equal(pick.getAttribute('aria-pressed'), 'false');
});

test('a hand-marked group button is named by its visible words and its line count stays in the name', () => {
  const state = {
    groups: [{ name: 'A', color: '#f00', segments: [seg(), seg()], flat: false }, { name: 'B', color: '#0f0', segments: [seg()], flat: false }],
    groupResults: [], activeGroup: 1, selected: null, mode: 'lines', auto: null,
  };
  const { ids, api } = kit(state);
  api.renderGroupList();
  // markLists writes the counts (renderGroupList calls it last).
  api.markLists();
  const [a, b] = ids.groups.children.map((li) => li.querySelector('.gpick'));
  assert.equal(a.getAttribute('aria-label'), null);
  assert.equal(visibleOf(a), 'A 2 lines');
  assert.equal(nameOf(a), 'Group A, 2 lines: draw into it');
  assert.equal(nameOf(b), 'Group B, 1 line: draw into it');
  assert.equal(a.getAttribute('aria-pressed'), 'false');
  assert.equal(b.getAttribute('aria-pressed'), 'true');
});

test('the pressed state follows the active group and the highlighted detected group without a rebuild', () => {
  const state = {
    groups: [{ name: 'A', color: '#f00', segments: [seg()], flat: false }, { name: 'B', color: '#0f0', segments: [seg()], flat: false }],
    groupResults: [], activeGroup: 0, selected: { kind: 'auto', g: 0 }, mode: 'lines',
    auto: { groups: [{ name: 'A', color: '#f00', segments: [seg()], vertical: false, flat: false }], segCount: 1 },
  };
  const { ids, api } = kit(state);
  api.renderGroupList();
  api.renderAutoGroups();
  const picks = () => ids.groups.children.map((li) => li.querySelector('.gpick').getAttribute('aria-pressed'));
  const auto = () => ids.autoGroups.children[0].querySelector('.gpick').getAttribute('aria-pressed');
  assert.deepEqual(picks(), ['true', 'false']);
  assert.equal(auto(), 'true');
  // A drag takes group B; a tap on the photo lets the detected group go.
  state.activeGroup = 1;
  state.selected = { kind: 'line', g: 1, i: 0 };
  api.syncGroupPressed();
  assert.deepEqual(picks(), ['false', 'true']);
  assert.equal(auto(), 'false');
});

test('markLists keeps the group buttons pressed state in step', () => {
  assert.match(slice('function markLists() {', '\n}\n'), /syncGroupPressed\(\)/);
});

test('every link app.js opens in a new tab says so and has rel noopener', () => {
  const blanks = [...src.matchAll(/\.target = '_blank';/g)];
  assert.ok(blanks.length >= 1);
  for (const m of blanks) {
    const near = src.slice(m.index, m.index + 300);
    assert.match(near, /\.rel = '[^']*noopener/);
    assert.match(near, /className: 'vh', textContent: ' \(opens in a new tab\)'/);
  }
  assert.doesNotMatch(src, /target="_blank"/, 'no _blank links in markup strings');
});

test('the notes credit link reads its text, then the new-tab hint', () => {
  const code = slice("    if (c.href) {", "    } else credit.textContent = c.text;");
  const credit = new El('p');
  const env = { document, credit, c: { href: 'https://commons.wikimedia.org/', text: 'Photo: Someone' } };
  lift(code.replace(/\} else credit\.textContent = c\.text;$/, '}'), 'credit', env);
  const a = credit.children[0];
  assert.equal(a.target, '_blank');
  assert.equal(a.rel, 'noopener');
  assert.equal(a.textContent, 'Photo: Someone (opens in a new tab)');
  assert.equal(visibleOf(a), 'Photo: Someone');
});

test('no group button sets an aria-label that would hide its visible words', () => {
  for (const fn of ['function groupRow(', 'function renderAutoGroups() {', 'function renderGroupList() {']) {
    assert.doesNotMatch(slice(fn, '\n}\n'), /pick\.setAttribute\('aria-label'/);
  }
});
