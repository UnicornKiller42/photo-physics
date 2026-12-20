// Keyboard and screen-reader gaps closed in the marking and walkthrough flow:
// the Cast/Attached switch leaves the tolerance sliders without a pressed
// state, the walkthrough's Next and Back say the new step, the shortcuts list
// gives focus back to what opened it, and each On ground tick names its group.
// src/app.js runs against the page, so these pieces are lifted from its source
// and run against stand-ins.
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

// ---------- Cast and Attached ----------

test('the Cast/Attached switch sets pressed states on its buttons only, not on the tolerance sliders', () => {
  const el = (tag, kind) => ({ tag, dataset: { kind }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  const cast = el('button', 'cast');
  const attached = el('button', 'attached');
  // A shadow's tolerance slider carries data-kind="shadow" (the mark it belongs to).
  const slider = el('input', 'shadow');
  const all = [cast, attached, slider];
  const document = {
    querySelectorAll: (sel) => (sel === 'button[data-kind]' ? all.filter((e) => e.tag === 'button')
      : sel === '[data-kind]' ? all : []),
  };
  const env = { document, state: { shadowKind: 'cast', pending: { x: 1, y: 1 } }, listFocus: () => () => {} };
  const api = lift(slice('function setShadowKind(kind) {', '\n}\n'), 'setShadowKind', env);
  api.setShadowKind('attached');
  assert.equal(attached.attrs['aria-pressed'], 'true');
  assert.equal(cast.attrs['aria-pressed'], 'false');
  assert.equal('aria-pressed' in slider.attrs, false, 'a slider has no pressed state');
  assert.equal(env.state.pending, null);
  // The click wiring picks the same buttons.
  assert.match(src, /querySelectorAll\('button\[data-kind\]'\)\) b\.addEventListener\('click', \(\) => setShadowKind/);
  assert.doesNotMatch(src, /querySelectorAll\('\[data-kind\]'\)/);
});

// ---------- the walkthrough's buttons ----------

function tourKit() {
  const listeners = {};
  const nodes = {};
  const $ = (id) => (nodes[id] ||= {
    id, scrolled: [], clicked: 0,
    addEventListener: (t, f) => { listeners[id] = f; },
    scrollIntoView(o) { this.scrolled.push(o); },
    click() { this.clicked++; },
  });
  const env = {
    $, said: [], log: [], end: false,
    announce: (t) => env.said.push(t),
    tourStep: 0, tourApplied: true,
    steps: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }],
    walkthroughEnd: () => env.end,
    tourNext: (animate) => { env.tourStep += 1; env.log.push(`next ${animate}`); },
    tourGo: (i, animate) => { env.tourStep = Math.max(0, i); env.log.push(`go ${env.tourStep} ${animate}`); },
  };
  const code = [slice('// Next and Back keep focus', "sayTourStep({ scroll: false }); });\n"),
    slice('function sayTourStep(', '\n}\n')].join('\n');
  lift(code, '', env);
  return { env, $, click: (id, detail = 0) => listeners[id]({ detail }) };
}

test('Next and Back say the step they moved to, without scrolling the notes', () => {
  const k = tourKit();
  k.click('tourNext');
  assert.deepEqual(k.env.log, ['next false']);
  assert.deepEqual(k.env.said, ['2 of 3. Two']);
  k.click('tourBack', 1);
  assert.deepEqual(k.env.log, ['next false', 'go 0 true']);
  assert.deepEqual(k.env.said, ['2 of 3. Two', '1 of 3. One']);
  assert.deepEqual(k.$('tour').scrolled, [], 'the notes, and the button, stay where they are');
  // A case's single note says whether its marks are shown.
  k.env.steps = [{ title: 'Note' }];
  k.env.tourApplied = false;
  k.env.tourStep = 0;
  k.env.tourNext = () => {};
  k.click('tourNext');
  assert.equal(k.env.said.at(-1), 'Showing the whole photo.');
});

test('Next at the end of the walkthrough opens the picker and says nothing', () => {
  const k = tourKit();
  k.env.end = true;
  k.click('tourNext');
  assert.equal(k.$('file').clicked, 1);
  assert.deepEqual(k.env.said, []);
  // The last step of a case closes the notes, which say so themselves.
  const m = tourKit();
  m.env.tourNext = () => { m.env.tourStep = -1; };
  m.click('tourNext');
  assert.deepEqual(m.env.said, []);
});

// ---------- the shortcuts list ----------

test('closing the shortcuts list gives focus back to what opened it', () => {
  // showKeys and the close listener, lifted together so they share keysReturn.
  const code = slice("const keysDialog = $('keys');", '\n});\n');
  assert.match(code, /keysReturn = document\.activeElement;\n\s*keysDialog\.showModal\(\);/);
  const doc = { activeElement: null };
  const mk = (id) => {
    const n = { id, isConnected: true, hidden: false, focus() { doc.activeElement = n; }, closest() { return n.hidden ? n : null; } };
    return n;
  };
  doc.body = mk('body');
  const inside = mk('close');
  const onClose = [];
  const dialog = {
    open: false,
    showModal() { dialog.open = true; doc.activeElement = inside; },
    close() { dialog.open = false; doc.activeElement = doc.body; for (const f of onClose) f(); },
    contains: (x) => x === inside,
    addEventListener: (t, f) => { if (t === 'close') onClose.push(f); },
  };
  const env = { $: (id) => (id === 'keys' ? dialog : null), document: doc };
  const api = lift(code, 'showKeys', env);

  const opener = mk('keysBtn');
  opener.focus();
  api.showKeys();
  assert.equal(doc.activeElement, inside);
  dialog.close();
  assert.equal(doc.activeElement, opener);

  // Opened with ? from the photo while marking: back to the photo.
  const photo = mk('canvas');
  photo.focus();
  api.showKeys();
  api.showKeys(); // already open: the opener is kept
  dialog.close();
  assert.equal(doc.activeElement, photo);

  // Opened from nowhere in particular: focus stays where the browser left it.
  doc.activeElement = doc.body;
  api.showKeys();
  dialog.close();
  assert.equal(doc.activeElement, doc.body);

  // An opener that went (hidden with its view) is not focused.
  const row = mk('row');
  row.focus();
  api.showKeys();
  row.hidden = true;
  dialog.close();
  assert.equal(doc.activeElement, doc.body);

  // A browser that already put focus back somewhere real is left alone.
  const other = mk('other');
  opener.focus();
  api.showKeys();
  dialog.close = () => { dialog.open = false; other.focus(); for (const f of onClose) f(); };
  dialog.close();
  assert.equal(doc.activeElement, other);
});

// ---------- On ground ----------

test('each On ground tick is named for its group, with the visible words first', () => {
  const code = slice('function groundBox(g) {', '\n}\n');
  assert.match(code, /cb\.setAttribute\('aria-label', `On ground, group \$\{g\.name\}`\);/);
  // The visible label stays as it was.
  assert.match(code, /document\.createTextNode\('On ground'\)/);
  // Both lists build their ticks with it.
  assert.match(slice('function renderAutoGroups() {', '\n}\n'), /groundBox\(g\)/);
  assert.match(slice('function renderGroupList() {', '\n}\n'), /const flat = groundBox\(g\);/);
});

// ---------- picking a group drops a half-made line ----------

test('picking another group with a line half made puts Undo and Clear all back in step', () => {
  const el = () => ({ attrs: {}, disabled: false, title: '', setAttribute(k, v) { this.attrs[k] = v; }, focus() {} });
  const els = { undo: el(), redo: el(), clear: el() };
  const state = { constraints: [], groups: [{ segments: [] }, { segments: [] }], reflections: [], pending: { x: 5, y: 5 } };
  // The only step on the stack is the new group B.
  const marksHistory = { peek: (dir) => (dir < 0 ? { label: 'group B added' } : null) };
  const env = { state, marksHistory, $: (id) => els[id], document: { activeElement: null }, takeMarks: () => ({}) };
  const code = [slice('function updateHistoryButtons() {', '\n}\n'), slice('function syncMarkButtons() {', '\n}\n')].join('\n');
  const api = lift(code, 'syncMarkButtons', env);
  api.syncMarkButtons();
  assert.equal(els.undo.attrs['aria-label'], 'Undo first point');
  assert.equal(els.clear.disabled, false, 'a first point alone can be cleared');
  // [ or ] or a click on a group row drops the first point.
  state.pending = null;
  api.syncMarkButtons();
  assert.equal(els.undo.attrs['aria-label'], 'Undo group B added', 'Undo names the step it will really take');
  assert.equal(els.clear.disabled, true, 'nothing is left to clear');

  // Every path that drops the point without rebuilding all lists calls it.
  assert.match(src, /state\.pending = null; renderGroupList\(\); syncMarkButtons\(\);/, 'a click on a group row');
  assert.match(src, /const inRows = \$\('groups'\)\.contains\(t\);\n\s+renderGroupList\(\);\n\s+syncMarkButtons\(\);/, 'the [ and ] keys');
  assert.match(slice('function takeGroupOf(hit) {', '\n}\n'), /renderGroupList\(\);\n\s+syncMarkButtons\(\);/, 'a drag that takes another group');
  assert.match(slice('function renderLists() {', '\n}\n'), /syncMarkButtons\(\);/);
});
