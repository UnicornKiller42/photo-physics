// Esc with keyboard focus on a tolerance slider: a slider has no text and
// no use for Esc, so Esc there cancels a half-made mark or goes back, as it
// does from a checkbox. Every other key stays with the slider (its arrows,
// Home/End and Page keys, and the letter shortcuts), except Delete and
// Backspace, which remove the slider's own mark as README.md says. The
// window's keydown handler is lifted from src/app.js and run against stand-ins.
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

// Free names not in env become no-op functions, as in marking-interactions.test.js.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

class HTMLInputElement {
  constructor(type, dataset = {}) { this.type = type; this.dataset = dataset; }
}
class HTMLTextAreaElement {}

function kit() {
  const listeners = {};
  const env = {
    window: { addEventListener: (t, f) => { listeners[t] = f; } },
    document: { body: {} },
    $: () => ({ hidden: true, contains: () => false }),
    canvas: {},
    HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement: class {}, HTMLButtonElement: class {},
    keysDialog: { open: false },
    log: [],
    tourStep: -1,
    drag: null,
    sheet: null,
    state: { pending: null, img: {}, mode: 'shadow', selected: null, constraints: [{}, {}] },
    ui: { view: 'mark', mark: true },
    stageRect: () => ({ width: 100, height: 100 }),
    setHint: () => {},
    renderLists: () => env.log.push('lists'),
    draw: () => {},
    stepHistory: (dir) => { env.log.push(`history ${dir}`); return true; },
    goHome: () => env.log.push('home'),
    cancelPointDrag: () => { env.log.push('cancel drag'); env.drag = null; return true; },
    zoomAt: () => env.log.push('zoom'),
    fit: () => env.log.push('fit'),
    select: () => {},
    markId: (sel) => `S${sel.i + 1}`,
    listFocus: () => () => {},
    removeSelected: (sel) => env.log.push(`remove ${sel.kind} ${sel.i}`),
    announce: () => {},
  };
  lift([slice('const NOT_TEXT =', '\n'), slice("window.addEventListener('keydown'", '\n});\n')].join('\n'), '', env);
  const press = (key, target, extra = {}) => {
    const e = { key, target, defaultPrevented: false, preventDefault() { e.prevented = true; }, ...extra };
    listeners.keydown(e);
    return e;
  };
  return { env, press };
}

const slider = () => new HTMLInputElement('range', { kind: 'shadow', i: '1' });

test('Esc on a tolerance slider cancels a half-made mark, as from a checkbox', () => {
  for (const make of [slider, () => new HTMLInputElement('checkbox')]) {
    const k = kit();
    k.env.state.pending = { x: 1, y: 2 };
    k.press('Escape', make());
    assert.equal(k.env.state.pending, null, `${make().type}: the first point is dropped`);
    assert.deepEqual(k.env.log, ['lists']);
  }
});

test('Esc on a tolerance slider goes back with nothing half made, and cancels a point drag first', () => {
  const k = kit();
  k.press('Escape', slider());
  assert.deepEqual(k.env.log, ['home']);
  const d = kit();
  d.env.drag = { kind: 'point' };
  d.press('Escape', slider());
  assert.deepEqual(d.env.log, ['cancel drag'], 'a point being dragged goes back first');
});

test('the slider keeps its own keys: arrows, Home/End, Page keys and letters do nothing else', () => {
  const k = kit();
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 's', 'l', '0', '+', '-', '?']) {
    const e = k.press(key, slider());
    assert.notEqual(e.prevented, true, `${key} is not taken from the slider`);
  }
  assert.deepEqual(k.env.log, []);
});

test('Delete and Backspace on a slider still remove that slider\'s mark', () => {
  for (const key of ['Delete', 'Backspace']) {
    const k = kit();
    k.env.state.selected = { kind: 'shadow', i: 0 }; // the mouse rests on another row
    const e = k.press(key, slider());
    assert.equal(e.prevented, true);
    assert.deepEqual(k.env.log, ['remove shadow 1'], `${key} removes the slider's own mark`);
  }
});

test('a text field still keeps Esc', () => {
  const k = kit();
  k.env.state.pending = { x: 1, y: 2 };
  k.press('Escape', new HTMLInputElement('text'));
  k.press('Escape', new HTMLTextAreaElement());
  assert.deepEqual(k.env.state.pending, { x: 1, y: 2 });
  assert.deepEqual(k.env.log, []);
});
