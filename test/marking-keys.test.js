// Moving a mark's point from the keyboard: Enter or Space on a point picks it
// up, the arrows carry it (Shift for longer steps), Enter puts it down as one
// undo step, and Esc puts it back. The photo's key handler and its helpers are
// lifted from src/app.js and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CURSOR_KEYS, cursorStep, moveCursor, CURSOR_STEP } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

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

function kit() {
  let onKey = null;
  const env = {
    said: [], commits: [], placed: [],
    ui: { mark: true },
    state: {
      img: {}, w: 1000, h: 1000, mode: 'shadow', pending: null, selected: null, snap: false,
      view: { scale: 1, tx: 0, ty: 0 },
      constraints: [{ s: { x: 100, y: 100 }, o: { x: 300, y: 100 }, deg: 3 }],
      reflections: [], groups: [],
    },
    drag: null, keyCursor: { x: 100, y: 100 }, keyCursorShown: true, keysDialog: { open: false },
    CURSOR_KEYS, cursorStep, moveCursor,
    canvas: { classList: { remove() {} }, addEventListener: (type, fn) => { if (type === 'keydown') onKey = fn; } },
    toScreen: (p) => ({ x: p.x, y: p.y }),
    visibleRect: () => ({ x: 0, y: 0, w: 1000, h: 1000 }),
    panToShow: () => ({ dx: 0, dy: 0 }),
    label: (i) => `S${i + 1}`,
    refine: (p) => p,
    takeMarks: () => JSON.stringify(env.state.constraints),
    commit: (before, what) => env.commits.push(what),
    announce: (t) => env.said.push(t),
    addPoint: (p) => env.placed.push(p),
  };
  const code = [
    slice('function hitTest(', '\n}\n'),
    slice('function pointRef(hit) {', '\n}\n'),
    slice('function markId(sel) {', '\n}\n'),
    slice('function finishPointDrag(d) {', '\n}\n'),
    slice('function cancelPointDrag(d = drag) {', '\n}\n'),
    slice('const POINT_WORD =', '\n'),
    slice('function keyPointName(hit) {', '\n}\n'),
    slice('function grabKeyPoint(hit) {', '\n}\n'),
    slice('function moveKeyPoint() {', '\n}\n'),
    slice('function dropKeyPoint() {', '\n}\n'),
    slice("canvas.addEventListener('keydown', (e) => {", '\n});'),
  ].join('\n');
  const api = lift(code, 'cancelPointDrag', env);
  const key = (k, extra = {}) => {
    const e = { key: k, shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, repeat: false, defaultPrevented: false, ...extra };
    e.preventDefault = () => { e.defaultPrevented = true; };
    onKey(e);
    return e;
  };
  return { env, api, key };
}

test('Enter on a point picks it up and says which point', () => {
  const { env, key } = kit();
  key('Enter');
  assert.equal(env.placed.length, 0, 'no new point placed on top of it');
  assert.equal(env.drag?.keys, true);
  assert.deepEqual(env.state.selected, { kind: 'shadow', i: 0 });
  assert.match(env.said.at(-1), /^Shadow S1, shadow point picked up\. Arrow keys move it/);
});

test('the arrows move the held point, Shift further, and Enter puts it down as one step', () => {
  const { env, key } = kit();
  key('Enter');
  key('ArrowRight');
  assert.equal(env.state.constraints[0].s.x, 100 + CURSOR_STEP);
  key('ArrowDown', { shiftKey: true });
  assert.equal(env.state.constraints[0].s.y, 100 + CURSOR_STEP * 10);
  assert.equal(env.commits.length, 0, 'nothing saved mid-move');
  key('Enter');
  assert.equal(env.drag, null);
  assert.deepEqual(env.commits, ['S1 moved']);
  assert.equal(env.said.at(-1), 'S1 moved.');
});

test('Escape puts the held point back and saves no step', () => {
  const { env, api, key } = kit();
  key('Enter');
  key('ArrowLeft');
  // The window's Esc handler calls cancelPointDrag for any point drag.
  assert.equal(key('Escape').defaultPrevented, false, 'Esc goes on to the window');
  api.cancelPointDrag();
  assert.deepEqual(env.state.constraints[0].s, { x: 100, y: 100 });
  assert.equal(env.commits.length, 0);
  assert.match(env.said.at(-1), /Move cancelled\. S1 is back/);
});

test('while a point is held, other keys do nothing, and Enter off a point places one', () => {
  const { env, key } = kit();
  key('Enter');
  assert.equal(key('Delete').defaultPrevented, true, 'Delete does not remove the held mark');
  assert.equal(key('s').defaultPrevented, true, 'the mode keys wait');
  key('Enter');
  assert.equal(env.said.at(-1), 'S1 put down where it was.');
  env.keyCursor = { x: 600, y: 600 };
  key(' ');
  assert.equal(env.placed.length, 1);
});

test('leaving the photo or a press ends a keyboard move, and the help says how', () => {
  assert.match(src, /canvas\.addEventListener\('blur', \(\) => \{ if \(drag\?\.keys\) \{ cancelPointDrag\(\); sayHeldTick\(\); \} \}\);/);
  assert.match(src, /window\.addEventListener\('pointerdown', \(\) => \{ if \(drag\?\.keys\) cancelPointDrag\(\); \}, true\);/);
  assert.match(slice('function labelCanvas(', '\n}\n'), /picks up the point of a mark under the cursor/);
  assert.match(html, /pick up the point under the cursor/);
});

test('a keyboard drop shows a held detection note, and leaving marking lets go of a held point', () => {
  const { env, key } = kit();
  let shown = 0;
  env.sayHeldTick = () => { shown++; };
  key('Enter');
  key('ArrowRight');
  key('Enter');
  assert.equal(shown, 1, 'put down after moving');
  key('Enter');
  key('Enter');
  assert.equal(shown, 2, 'put down where it was');
  const set = slice('function setMarking(on) {', '\n}\n');
  assert.match(set, /if \(!on && drag\?\.keys\) \{ cancelPointDrag\(\); sayHeldTick\(\); \}/);
  assert.ok(set.indexOf('cancelPointDrag') < set.indexOf("removeAttribute('tabindex')"), 'let go before the photo leaves the tab order');
  const esc = slice("  if (e.key === 'Escape') {\n    if (drag?.kind === 'point') {", '\n    }');
  assert.match(esc, /cancelPointDrag\(\);\n\s+sayHeldTick\(\);/);
});

test('a point carried away and back to its start saves no step and says it was put down where it was', () => {
  const { env, key } = kit();
  key('Enter');
  key('ArrowRight');
  key('ArrowLeft');
  key('Enter');
  assert.equal(env.drag, null);
  assert.deepEqual(env.commits, [], 'no undo step, so redo survives');
  assert.deepEqual(env.state.constraints[0].s, { x: 100, y: 100 });
  assert.equal(env.said.at(-1), 'S1 put down where it was.');
});

test('a keyboard drop that snaps to an edge says so, and the cursor goes with the point', () => {
  const { env, key } = kit();
  // Snapping pulls the point 3 photo pixels right of where the arrows left it.
  env.refine = (p) => ({ x: p.x + 3, y: p.y });
  key('Enter');
  key('ArrowDown');
  key('Enter');
  assert.deepEqual(env.state.constraints[0].s, { x: 103, y: 100 + CURSOR_STEP });
  assert.equal(env.said.at(-1), 'S1 moved. Snapped to an edge.');
  assert.deepEqual(env.keyCursor, { x: 103, y: 100 + CURSOR_STEP }, 'the crosshair sits on the snapped point');
});
