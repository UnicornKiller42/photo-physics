// WCAG 2.1.4 Character Key Shortcuts: the single-key shortcuts can be turned
// off from the shortcuts list, the choice is kept in localStorage, and the
// key handler honours it. Also WCAG 2.4.1: the help page's skip link target
// takes focus in older Safari. src/app.js runs against the page, so its
// pieces are lifted from the source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const howto = readFileSync(new URL('../how-it-works.html', import.meta.url), 'utf8');
const docCss = readFileSync(new URL('../doc.css', import.meta.url), 'utf8');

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

// Element stand-ins that pass the handler's instanceof checks.
class El {
  constructor(attrs = {}) { this.attrs = { ...attrs }; this.dataset = {}; this.isContentEditable = false; this.checked = false; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  contains() { return false; }
  closest() { return null; }
}
class Input extends El { constructor(type) { super(); this.type = type; } }
class TextArea extends El {}
class Select extends El {}

function storage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
}

// Sets up the preference code and the key handler with one shared scope.
function boot({ stored = {}, controls = [], rows = [] } = {}) {
  const box = new Input('checkbox');
  box.checked = true;
  const calls = [];
  const listeners = {};
  const localStorage = storage(stored);
  const env = {
    localStorage,
    HTMLInputElement: Input, HTMLTextAreaElement: TextArea, HTMLSelectElement: Select, HTMLButtonElement: class {},
    document: {
      body: new El(), documentElement: { classList: Object.assign(new Set(), { toggle(c, on) { if (on) this.add(c); else this.delete(c); } }) },
      querySelectorAll: (q) => (q === '[aria-keyshortcuts], [title]' ? controls : q === '.keylist .k1 + dd' ? rows : []),
      createElement: () => ({}),
    },
    $: (id) => (id === 'singleKeys' ? Object.assign(box, { addEventListener: (t, f) => { listeners[t] = f; } }) : { hidden: true, contains: () => false }),
    keysDialog: { open: false },
    state: { selected: null, pending: null, mode: 'shadow', groups: [], snap: true, img: {} },
    ui: { view: 'home', mark: false },
    tourStep: -1, drag: null, sheet: null, canvas: new El(),
    stageRect: () => ({ width: 100, height: 100 }),
    showKeys: () => calls.push('showKeys'),
    openDetail: (k) => calls.push(`detail:${k}`),
    openMark: (m) => calls.push(`mark:${m}`),
    zoomAt: () => calls.push('zoom'),
    fit: () => calls.push('fit'),
    setSnap: () => calls.push('snap'),
    goHome: () => calls.push('home'),
    stepHistory: (d) => { calls.push(d > 0 ? 'redo' : 'undo'); return true; },
    hideGallery: () => calls.push('hideGallery'),
  };
  const code = [
    slice('const NOT_TEXT =', '\n'),
    slice('let singleKeys = true;', '\n'),
    slice('const singleKeyEls =', '\n'),
    slice('function setSingleKeys(on) {', '\n}\n'),
    slice('const keyOffs =', '\n'),
    slice("$('singleKeys').addEventListener('change'", '\n'),
    slice("window.addEventListener('storage'", '\n'),
    slice("{ let v = '1'; try { v = localStorage.getItem('pp-single-keys')", '\n'),
    slice('const MODE_KEYS =', '\n'),
    slice('const MODE_SAID =', '\n'),
  ].join('\n');
  let handler;
  env.window = { addEventListener: (type, f) => { if (type === 'keydown') handler = f; else listeners[type] = f; } };
  const api = lift(`${code}\n${slice("window.addEventListener('keydown'", '\n});\n')}`, 'setSingleKeys, keyOffs', env);
  const press = (key, target = env.document.body, mods = {}) => {
    const e = { key, target, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, getModifierState: () => false, ...mods };
    handler(e);
    return e;
  };
  return { api, box, calls, listeners, localStorage, press, env };
}

test('the shortcuts dialog has a "Use single-key shortcuts" checkbox, on by default, with a note on speech input', () => {
  const dlg = index.slice(index.indexOf('<dialog class="keys"'), index.indexOf('</dialog>', index.indexOf('<dialog class="keys"')));
  const box = dlg.match(/<label class="keys-opt"><input id="singleKeys" type="checkbox"([^>]*)> Use single-key shortcuts<\/label>/);
  assert.ok(box, 'the checkbox sits in the shortcuts dialog with its label');
  assert.match(box[1], /\bchecked\b/);
  assert.match(box[1], /aria-describedby="singleKeysNote"/);
  const note = dlg.match(/<p class="keys-note" id="singleKeysNote">([^<]*)<\/p>/);
  assert.ok(note, 'the note explains the setting');
  assert.match(note[1], /speech input/);
  assert.doesNotMatch(note[1], /\bsafe/i);
});

test('the note names Enter and Space on the photo among the keys that keep working, as the photo handles them itself', () => {
  const note = index.match(/<p class="keys-note" id="singleKeysNote">([^<]*)<\/p>/)[1];
  assert.match(note, /Undo, redo, Esc, the arrow keys, Delete and, on the photo, Enter and Space keep working/);
  // The photo's own keydown places or picks up a point on Enter and Space, ahead of the window's check.
  const photo = slice("canvas.addEventListener('keydown', (e) => {", 'e.preventDefault(); // no page scroll');
  assert.match(photo, /const place = e\.key === 'Enter' \|\| e\.key === ' ';/);
  assert.doesNotMatch(photo, /singleKeys/);
});

test('the shortcuts list says X swaps a cast shadow, since an attached one has no ends to swap', () => {
  assert.match(index, /<dt class="k1"><kbd>X<\/kbd><\/dt><dd>Swap the ends of the selected cast shadow or reflection pair<\/dd>/);
  // swapSelected leaves an attached shadow alone, and the swap button hides for one.
  assert.match(slice('function swapSelected() {', '\n}\n'), /m\.type === 'attached'/);
  assert.match(slice('function syncDelSel(', '\n}\n'), /type !== 'attached'/);
});

test('the shortcuts list names the up and down keys on the panel grip, which README lists too', () => {
  assert.match(index, /<dt><kbd>&uarr;<\/kbd> <kbd>&darr;<\/kbd><\/dt><dd>On the findings panel's grip in a narrow window: raise or lower the panel<\/dd>/);
  assert.match(index, /id="grip"[^>]*aria-keyshortcuts="ArrowUp ArrowDown PageUp PageDown"/);
  const sheetSrc = readFileSync(new URL('../src/sheet.js', import.meta.url), 'utf8');
  assert.match(sheetSrc, /\{ ArrowUp: i \+ 1, ArrowDown: i - 1, PageUp: i \+ 1, PageDown: i - 1 \}\[e\.key\]/);
  // The panel is a sheet with a grip only in a narrow window.
  assert.match(src, /matchMedia\('\(max-width: 759px\)'\)/);
});

test('the choice is read from and saved to localStorage under pp-single-keys, as Snap to edges is', () => {
  const on = boot();
  assert.equal(on.box.checked, true);
  assert.equal(on.localStorage.m.size, 0, 'the default writes nothing');
  on.box.checked = false;
  on.listeners.change();
  assert.equal(on.localStorage.getItem('pp-single-keys'), '0');
  const off = boot({ stored: { 'pp-single-keys': '0' } });
  assert.equal(off.box.checked, false, 'a reload keeps them off');
  off.box.checked = true;
  off.listeners.change();
  assert.equal(off.localStorage.getItem('pp-single-keys'), '1');
});

test('with single keys on, the letter and symbol shortcuts still work', () => {
  const k = boot();
  k.press('p'); k.press('S'); k.press('0'); k.press('?');
  assert.deepEqual(k.calls, ['detail:perspective', 'mark:shadow', 'fit', 'showKeys']);
});

test('with single keys off, no character key acts, but Esc, undo and redo still do', () => {
  const k = boot({ stored: { 'pp-single-keys': '0' } });
  for (const key of ['p', 'g', 'f', 's', 'L', 'r', 'e', '+', '-', '=', '0', '?', '[', ']', 'x', 'a', 'n']) k.press(key);
  assert.deepEqual(k.calls, [], 'no single key fired');
  k.env.ui.view = 'detail';
  k.press('Escape');
  k.press('z', k.env.document.body, { metaKey: true });
  k.press('y', k.env.document.body, { ctrlKey: true });
  assert.deepEqual(k.calls, ['home', 'undo', 'redo']);
});

test('the arrow keys still step the walkthrough with single keys off', () => {
  const k = boot({ stored: { 'pp-single-keys': '0' } });
  k.env.tourStep = 1;
  k.env.tourNext = () => k.calls.push('next');
  k.env.tourGo = () => k.calls.push('back');
  k.press('ArrowRight'); k.press('ArrowLeft');
  assert.deepEqual(k.calls, ['next', 'back']);
});

test('single keys never fire from a text field, select, textarea, contenteditable or slider', () => {
  const k = boot();
  const editable = new El();
  editable.isContentEditable = true;
  for (const t of [new Input('text'), new Input('search'), new Input('number'), new Select(), new TextArea(), editable, new Input('range')]) {
    for (const key of ['p', 's', 'e', '0', '+', '?']) k.press(key, t);
  }
  assert.deepEqual(k.calls, []);
});

test('controls stop naming a single key in aria-keyshortcuts while single keys are off, and name it again after', () => {
  const s = new El({ 'aria-keyshortcuts': 'S' });
  const undo = new El({ 'aria-keyshortcuts': 'Meta+Z Control+Z' });
  const k = boot({ stored: { 'pp-single-keys': '0' }, controls: [s, undo] });
  assert.equal(s.getAttribute('aria-keyshortcuts'), null);
  assert.equal(undo.getAttribute('aria-keyshortcuts'), 'Meta+Z Control+Z');
  k.api.setSingleKeys(true);
  assert.equal(s.getAttribute('aria-keyshortcuts'), 'S');
});

test('with single keys off, tooltips and the list stop offering the keys, and say so again when on', () => {
  const s = new El({ 'aria-keyshortcuts': 'S' });
  s.title = 'Shadows (S)';
  const undo = new El({ 'aria-keyshortcuts': 'Meta+Z Control+Z' });
  undo.title = 'Undo (⌘Z / Ctrl+Z)';
  const dd = { appendChild: (n) => n };
  const k = boot({ stored: { 'pp-single-keys': '0' }, controls: [s, undo], rows: [dd, dd] });
  const root = k.env.document.documentElement.classList;
  assert.equal(s.title, 'Shadows');
  assert.equal(undo.title, 'Undo (⌘Z / Ctrl+Z)', 'undo keeps its keys');
  assert.ok(root.has('keys-off'), 'the class that hides the ? hints');
  const offs = k.api.keyOffs;
  assert.equal(offs.length, 2);
  for (const o of offs) assert.deepEqual([o.textContent, o.hidden], [' (off)', false], 'the row says off in words');
  k.api.setSingleKeys(true);
  assert.equal(s.title, 'Shadows (S)');
  assert.ok(!root.has('keys-off'));
  assert.ok(offs.every((o) => o.hidden));
});

test('with single keys off, the zoom buttons stop naming +, - and 0 in their tooltips, as they do nothing then', () => {
  // The zoom buttons name their keys only in the tooltip, with no aria-keyshortcuts.
  const tips = [...index.matchAll(/<button class="zbtn" id="(zin|zout|zfit)"([^>]*)>/g)].map((m) => [m[1], m[2]]);
  assert.equal(tips.length, 3);
  for (const [, attrs] of tips) {
    assert.match(attrs, / title="[^"]* \((\+|&minus;|0)\)"/);
    assert.doesNotMatch(attrs, /aria-keyshortcuts/);
  }
  const zin = new El();
  zin.title = 'Zoom in (+)';
  const zout = new El();
  zout.title = 'Zoom out (\u2212)';
  const fit = new El();
  fit.title = 'Fit (0)';
  const k = boot({ stored: { 'pp-single-keys': '0' }, controls: [zin, zout, fit] });
  assert.deepEqual([zin.title, zout.title, fit.title], ['Zoom in', 'Zoom out', 'Fit']);
  for (const el of [zin, zout, fit]) assert.equal(el.getAttribute('aria-keyshortcuts'), null, 'no empty or "null" shortcut is added');
  // The keys themselves do nothing while off.
  k.env.zoomKey = () => k.calls.push('zoomKey');
  for (const key of ['+', '=', '-', '0']) k.press(key);
  assert.deepEqual(k.calls, []);
  k.api.setSingleKeys(true);
  assert.deepEqual([zin.title, zout.title, fit.title], ['Zoom in (+)', 'Zoom out (\u2212)', 'Fit (0)']);
  for (const el of [zin, zout, fit]) assert.equal(el.getAttribute('aria-keyshortcuts'), null);
  for (const key of ['+', '-', '0']) k.press(key);
  assert.deepEqual(k.calls, ['zoomKey', 'zoomKey', 'fit']);
});

test('the key hints the class hides, and the rows it marks, are the single keys', () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  assert.match(css, /\.keys-off #keysBtn > kbd, \.keys-off \[data-keys\] \+ kbd \{ display: none; \}/);
  assert.match(index, /id="keysBtn"[^>]*>.*<kbd>\?<\/kbd><\/button>/);
  assert.match(index, /<button[^>]*data-keys[^>]*>Keyboard shortcuts<\/button> <kbd>\?<\/kbd>/);
  const marked = [...index.matchAll(/<dt class="k1">(.*?)<\/dt>/g)].map((m) => [...m[1].matchAll(/<kbd>([^<]*)<\/kbd>/g)].map((x) => x[1]).join(' '));
  assert.deepEqual(marked, ['P', 'G', 'F', 'S L R', 'A', 'N', '[ ]', 'E', '+ &minus; 0', 'X', '?']);
  assert.equal([...index.matchAll(/<dt>(.*?)<\/dt>/g)].filter((m) => /<kbd>[^<]<\/kbd>/.test(m[1]) && !/&[lr]arr;|&[ud]arr;|&#9003;/.test(m[1])).length, 0, 'no other row is a single key');
});

test('another tab turning single keys off or on is followed here', () => {
  const k = boot();
  k.localStorage.setItem('pp-single-keys', '0');
  k.listeners.storage({ key: 'pp-single-keys', newValue: '0' });
  assert.equal(k.box.checked, false);
  k.press('p');
  assert.deepEqual(k.calls, []);
  k.listeners.storage({ key: 'other', newValue: '1' });
  assert.equal(k.box.checked, false, 'other keys are ignored');
  k.listeners.storage({ key: 'pp-single-keys', newValue: null });
  assert.equal(k.box.checked, true, 'a cleared choice is the default, on');
});

test('the slice-start strings this file uses appear once in src/app.js', () => {
  for (const s of ['let singleKeys = true;', 'const singleKeyEls =', 'const keyOffs =', "window.addEventListener('storage'", 'function setSingleKeys(on) {', "$('singleKeys').addEventListener('change'",
    "{ let v = '1'; try { v = localStorage.getItem('pp-single-keys')", "window.addEventListener('keydown'"]) {
    assert.equal(src.split(s).length, 2, `${s} appears once`);
  }
});

test('how-it-works.html names the setting', () => {
  assert.match(howto, /one-key shortcuts[^<]*can be turned off in the <em>Keyboard shortcuts<\/em> list[^<]*speech input/);
});

// ---------- skip link ----------

test('how-it-works.html skip link targets a main that takes focus, without a ring on main', () => {
  const href = howto.match(/<a class="skip" href="#([^"]+)"/);
  assert.ok(href);
  const main = howto.match(/<main\b[^>]*>/)[0];
  assert.match(main, new RegExp(`id="${href[1]}"`));
  assert.match(main, /tabindex="-1"/);
  assert.match(docCss, /main\[tabindex="-1"\]:focus \{ outline: none; \}/);
});

test('index.html has no skip link, so its main needs no tabindex', () => {
  assert.doesNotMatch(index, /class="skip"/);
});
