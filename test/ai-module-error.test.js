// When src/detector.js itself did not load, the AI card said the model's
// download stopped and to try again. Safari keeps a failed module until the
// page reloads, so Try again failed the same way: the card now says what the
// other on-demand modules say, that the page needs a reload once the
// connection is back. Pieces of app.js run with stubs; nothing downloads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AI_ERRORS, MODULE_ERROR } from '../src/plain.js';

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

const aiState = () => new Function(`${src.match(/^const ai = \{[^\n]*\};$/m)[0]}\nreturn ai;`)();

function kit(loadDetector) {
  const els = {};
  const el = (id) => (els[id] ||= { id, hidden: false, disabled: false, textContent: '', replaceChildren(...c) { this.kids = c; }, setAttribute() {}, removeAttribute() {} });
  const env = {
    $: el,
    document: { createElement: () => ({ textContent: '' }) },
    aiOk: true,
    ai: aiState(),
    state: { img: { n: 1 }, src: 'blob:x' },
    AI_ERRORS,
    MODULE_ERROR,
    hints: [],
    fetch: async () => ({ blob: async () => ({}) }),
    loadDetector,
  };
  env.ai.cached = true;
  env.setHint = (t) => env.hints.push(t);
  const api = lift(`${slice('function renderAiCard() {', '\n}\n')}\n${slice('async function runAi() {', '\n}\n')}`, 'runAi', env);
  return { env, els, api };
}

test('a detector module that did not load asks for a reload, not for another try', async () => {
  const k = kit(async () => { throw new TypeError('Importing a module script failed.'); });
  await k.api.runAi();
  assert.equal(k.env.ai.status, 'error');
  assert.equal(k.env.ai.error, MODULE_ERROR);
  assert.equal(k.els.aiResult.kids[0].textContent, `The check could not run. ${MODULE_ERROR}`);
});

test('a download that stops in the worker keeps its own wording', async () => {
  const k = kit(async () => ({ runAiSignal: async () => { const e = new Error(AI_ERRORS.network); e.code = 'network'; throw e; } }));
  await k.api.runAi();
  assert.equal(k.env.ai.error, AI_ERRORS.network);
});
