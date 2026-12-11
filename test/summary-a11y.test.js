// Keyboard and screen reader pass on the summary's next step, the Clear all
// pill, the update pill and the grain legend. Pieces of src/app.js are lifted
// from its source, as in test/load-photo.test.js; src/pwa.js and the markup
// and styles are read as text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const src = read('src/app.js');
const pwa = read('src/pwa.js');
const css = read('style.css');
const html = read('index.html');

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

function pillKit() {
  const timers = [];
  const button = { id: 'undo-btn' };
  const pill = {
    hidden: true, style: {}, hovered: false,
    querySelector: () => ({ textContent: '' }),
    contains: (x) => x === button,
    matches: (q) => q === ':hover' && pill.hovered,
  };
  const env = {
    undoPill: pill, undoTimer: 0, UNDO_MS: 6000,
    cleared: { marks: { constraints: [1], reflections: [], groups: [] } },
    said: [], focused: [],
    announce: (t) => env.said.push(t),
    clearedText: () => '1 shadow cleared',
    $: () => ({ hidden: true }),
    document: { activeElement: null },
    matchMedia: () => ({ matches: true }),
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: () => {},
    focusAfterUndoPill: () => env.focused.push('moved'),
  };
  const code = [slice('function showUndo() {', '\n}\n'), slice('function hideUndo() {', '\n}\n')].join('\n');
  return { env, pill, button, timers, api: lift(code, 'showUndo', env) };
}

test('the Clear all pill is said once and does not take focus', () => {
  const { env, api } = pillKit();
  api.showUndo();
  assert.equal(env.said.length, 1);
  assert.equal(env.document.activeElement, null);
});

test('the Clear all pill waits while a mouse rests on it, then hides', () => {
  const { pill, timers, api } = pillKit();
  api.showUndo();
  pill.hovered = true;
  timers.at(-1).f();
  assert.equal(pill.hidden, false, 'kept while hovered');
  pill.hovered = false;
  timers.at(-1).f();
  assert.equal(pill.hidden, true);
});

test('a sticky touch hover does not keep the Clear all pill', () => {
  const { env, pill, timers, api } = pillKit();
  env.matchMedia = () => ({ matches: false });
  api.showUndo();
  pill.hovered = true;
  timers.at(-1).f();
  assert.equal(pill.hidden, true);
});

test('the Clear all pill waits while its Undo has focus', () => {
  const { env, pill, button, timers, api } = pillKit();
  api.showUndo();
  env.document.activeElement = button;
  timers.at(-1).f();
  timers.at(-1).f();
  assert.equal(pill.hidden, false);
  env.document.activeElement = { id: 'clear' };
  timers.at(-1).f();
  assert.equal(pill.hidden, true);
  assert.deepEqual(env.focused, []);
});

test('the Undo button is a real button with a 44px finger target', () => {
  assert.match(src, /b\.type = 'button';\n\s*b\.className = 'undo-btn';/);
  const coarse = css.slice(css.indexOf('.undo-pill { font-size: 15px; }'));
  assert.match(coarse.slice(0, 300), /\.undo-btn \{ min-height: 44px;/);
});

test('the update pill is said once through the app, without taking focus', () => {
  assert.match(pwa, /window\.dispatchEvent\(new CustomEvent\('pwa-shown'\)\);\n\}/);
  assert.doesNotMatch(pwa, /pill\.focus\(/);
  const env = { said: [], listeners: {} };
  env.window = { addEventListener: (t, f) => { env.listeners[t] = f; } };
  env.announce = (t) => env.said.push(t);
  lift(slice("window.addEventListener('pwa-shown'", '\n});'), '', env);
  env.listeners['pwa-shown']();
  assert.equal(env.said.length, 1);
  assert.match(env.said[0], /new version.*Updated/);
});

test('the next step button is a real button whose action moves focus to the marking page', () => {
  const render = slice('function renderSummary(items) {', '\n}\n');
  assert.match(render, /createElement\('button'\), \{ type: 'button', className: 'btn tint'/);
  assert.match(src, /\$\('summary'\)\.addEventListener\('click', \(e\) => \{\n\s*const b = e\.target\.closest\?\.\('button\[data-next\]'\);\n\s*if \(b\) openMark\(/);
  assert.match(slice('function openMark(', '\n}\n'), /moveFocus\(\$\('navTitle'\)\)/);
  assert.match(html, /id="navTitle" tabindex="-1"/);
});

test('the grain legend names each colour in words', () => {
  const ul = html.slice(html.indexOf('<ul class="legend">'), html.indexOf('</ul>', html.indexOf('<ul class="legend">')));
  const items = ul.match(/<li>.*<\/li>/g);
  assert.equal(items.length, 3);
  for (const li of items) assert.match(li.replace(/<span[^>]*><\/span>/, ''), /[a-z]{4,}/);
});

test('the pills keep still under reduced motion', () => {
  const rm = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce) {'));
  assert.match(rm, /@starting-style \{ \.hint-pill, \.undo-pill \{ transform: none; \} \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n\s*@starting-style \{ \.pwa-pill \{ transform: none; \} \}/);
});
