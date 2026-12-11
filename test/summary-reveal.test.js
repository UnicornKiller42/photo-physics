// The summary settles in once, when "Checking the photo" turns into the
// answer; a re-render of the same answer (a mark edited, a key pressed)
// does not move it. renderSummary is lifted from src/app.js and run against
// a fake page whose summary element counts its animations.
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

function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

class El {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.anims = [];
  }
  setAttribute() {}
  append(...c) { this.children.push(...c); }
  replaceChildren(...c) { this.children = c; }
  contains() { return false; }
  querySelector(sel) {
    const cls = sel.replace(/^\./, '');
    for (const ch of this.children) {
      if (String(ch.className).split(' ').includes(cls)) return ch;
      const deep = ch.querySelector?.(sel);
      if (deep) return deep;
    }
    return null;
  }
}

function setup({ reduce = false } = {}) {
  const summary = new El();
  summary.animate = (k, o) => summary.anims.push({ k, o });
  const env = {
    running: true,
    state: { img: {} },
    STEPS: [{ id: 'a', label: 'A' }],
    reducedMotion: { matches: reduce },
    document: { createElement: () => new El(), activeElement: null },
    $: () => summary,
    stepState: () => 'active',
    glyph: () => new El(),
    statusTile: () => new El(),
    summaryOf: () => ({ status: 'ok', title: 'Looks consistent', sub: 'Nothing odd.' }),
    summaryStep: () => null,
    sayResult() {},
  };
  env.checking = () => env.running;
  const api = lift(slice('function renderSummary(items) {', '\n}\n'), 'renderSummary', env);
  return { env, summary, render: () => api.renderSummary([]) };
}

test('the answer settles in once when the check finishes, not on re-renders', () => {
  const { env, summary, render } = setup();
  render();
  render();
  assert.equal(summary.anims.length, 0, 'the running state does not animate');
  env.running = false;
  render();
  assert.equal(summary.anims.length, 1);
  assert.equal(summary.anims[0].k[0].transform, 'translateY(4px)');
  assert.equal(summary.anims[0].o.duration, 220);
  render();
  render();
  assert.equal(summary.anims.length, 1, 'a re-render of the answer stays still');
});

test('with reduced motion the answer fades in without moving', () => {
  const { env, summary, render } = setup({ reduce: true });
  render();
  env.running = false;
  render();
  assert.equal(summary.anims.length, 1);
  assert.ok(summary.anims[0].k.every((f) => !('transform' in f)));
});

test('a page without element.animate still renders the answer', () => {
  const { env, summary, render } = setup();
  delete summary.animate;
  render();
  env.running = false;
  assert.doesNotThrow(render);
  assert.match(summary.className, /summary ok/);
});
