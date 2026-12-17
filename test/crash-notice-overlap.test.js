// A photo opened while the last one is still being analysed. The crash note
// ('pp-opening', see crash-notice.test.js) then holds the new photo's size
// while it decodes; the old photo's automatic pass ending must not remove it,
// or a tab that dies on the new photo starts again with no word why.
// startAuto is lifted from src/app.js and run with stubs.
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

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

function fakeSession() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

function kit() {
  const runs = [];
  const sessionStorage = fakeSession();
  const env = {
    sessionStorage,
    document: { hidden: false, body: { classList: { add() {}, remove() {} } } },
    state: { autoRun: 0, auto: null, img: {}, w: 100, h: 100, loadingOwn: false },
    ui: {},
    loadSeq: 1,
    settledSeq: 1,
    listFocus: () => () => {},
    autoMod: { runAuto: () => new Promise((resolve, reject) => runs.push({ resolve, reject })) },
  };
  const code = `${slice('const opening = (v) =>', 'catch {} };')}\n${slice('function startAuto() {', '\n}\n')}`
    + `\n${slice('async function demo() {', '\n}\n')}\n${slice('async function openCase(c) {', '\n}\n')}`;
  const api = lift(code, 'opening, startAuto, demo, openCase', env);
  return { env, api, runs, note: () => sessionStorage.getItem('pp-opening') };
}

const DONE = { groups: [], horizon: { flagged: [] } };

test('the last photo\'s pass ending keeps the note of a photo of the user\'s own still opening', async () => {
  const k = kit();
  // Photo A is open and being analysed.
  k.api.opening('4032×3024');
  k.api.startAuto();
  // Photo B is picked (loadFile, then loadImage): its size is noted, not yet decoded.
  k.api.opening('48213000');
  k.env.loadSeq = 2;
  k.env.state.loadingOwn = true;
  k.runs[0].resolve(DONE);
  await flush();
  assert.equal(k.note(), '48213000', 'B is still decoding: its note stays');
});

test('the same holds when the last photo\'s pass fails', async () => {
  const k = kit();
  k.api.startAuto();
  k.api.opening('48213000');
  k.env.loadSeq = 2;
  k.env.state.loadingOwn = true;
  k.runs[0].reject(new Error('x'));
  await flush();
  assert.equal(k.note(), '48213000');
});

test('with nothing opening, the pass ending removes the note as before', async () => {
  const k = kit();
  k.api.opening('4032×3024');
  k.api.startAuto();
  k.runs[0].resolve(DONE);
  await flush();
  assert.equal(k.note(), null);
});

test('an example on its way leaves no note of its own, so the photo\'s goes', async () => {
  const k = kit();
  k.api.opening('4032×3024');
  k.api.startAuto();
  k.env.loadSeq = 2; // an example, loadingOwn stays false
  k.runs[0].resolve(DONE);
  await flush();
  assert.equal(k.note(), null);
});

// Photo B is picked, then an example is clicked before B decodes. B is left
// behind; if the example then fails to load, B's note must not stay until the
// page closes, or a later start blames B for a crash it never had.
function abandonB(k) {
  k.api.opening('4032×3024');
  k.api.startAuto();
  k.api.opening('48213000');
  k.env.loadSeq = 2;
  k.env.state.loadingOwn = true;
}

test('an example that fails to load after B was left behind removes B\'s note', async () => {
  const k = kit();
  abandonB(k);
  k.runs[0].resolve(DONE);
  await flush();
  assert.equal(k.note(), '48213000', 'the overlap fix still holds');
  k.env.fetch = async () => { throw new Error('offline'); };
  k.env.loadReport = async () => ({ parseAnalysis: (d) => d });
  await k.api.openCase({ id: 'x', title: 'X' });
  assert.equal(k.note(), null);
});

test('the same when the example\'s report module fails to load', async () => {
  const k = kit();
  abandonB(k);
  k.runs[0].resolve(DONE);
  await flush();
  k.env.fetch = async () => ({ ok: true, json: async () => ({}), blob: async () => ({}) });
  k.env.loadReport = async () => { throw new Error('x'); };
  await k.api.openCase({ id: 'x', title: 'X' });
  assert.equal(k.note(), null);
});

test('the same when the drawn sample fails to load', async () => {
  const k = kit();
  abandonB(k);
  k.runs[0].resolve(DONE);
  await flush();
  k.env.loadDemo = async () => { throw new Error('x'); };
  await k.api.demo();
  assert.equal(k.note(), null);
});

test('a failed example that a newer photo replaced leaves that photo\'s note', async () => {
  const k = kit();
  abandonB(k);
  k.runs[0].resolve(DONE);
  await flush();
  let fail;
  k.env.fetch = () => new Promise((_, reject) => { fail = reject; });
  k.env.loadReport = async () => ({ parseAnalysis: (d) => d });
  const p = k.api.openCase({ id: 'x', title: 'X' });
  // Photo C is picked while the example is on its way.
  k.api.opening('9000000');
  k.env.loadSeq += 1;
  k.env.state.loadingOwn = true;
  fail(new Error('offline'));
  await p;
  assert.equal(k.note(), '9000000');
});
