// The Restore pill (src/keep.js) hands its kept marks to loadAnalysisFile as
// a Blob. No analysis file was opened, so the hint after Restore says the
// marks are back instead of "Analysis loaded. The file matches.", while a
// real analysis file keeps its own wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHistory, snapshotMarks, sameMarks } from '../src/history.js';
import { isolate } from '../src/plain.js';
import { saveKept, offer, hide } from '../src/keep.js';
import { serialize, parseAnalysis } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Names the code uses but the stand-in leaves out become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const HASH = 'cd'.repeat(32);
const photo = (marks = {}) => ({
  name: 'a.jpg', w: 400, h: 300, hash: HASH, hashDone: true, auto: null, autoPending: null,
  constraints: [], groups: [], reflections: [], ...marks,
});
function store() {
  const m = new Map();
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
function pillDoc() {
  const el = (tag) => {
    const e = { tag, kids: [], style: {}, listeners: {}, append(...k) { e.kids.push(...k); }, remove() {}, contains: (x) => x === e || e.kids.includes(x), addEventListener(t, f) { e.listeners[t] = f; } };
    return e;
  };
  return { createElement: el, getElementById: () => null, activeElement: null };
}

// The Blob the pill's Restore button hands over.
function restoredBlob() {
  const s = store();
  saveKept(photo({ constraints: [{ s: { x: 1, y: 2 }, o: { x: 3, y: 4 }, deg: 3 }] }), serialize, true, s);
  const got = [];
  const pill = offer(photo(), serialize, (b) => got.push(b), () => {}, s, pillDoc());
  pill.kids[1].listeners.click();
  hide();
  return got[0];
}

function kit() {
  const env = {
    hints: [],
    loadSeq: 1,
    settledSeq: 1,
    state: {
      img: {}, fileRun: 1, anaRun: 0, hashPromise: Promise.resolve(HASH), w: 400, h: 300,
      constraints: [], groups: [], reflections: [], activeGroup: 0,
    },
    reportMod: { parseAnalysis },
    setHint: (t) => env.hints.push(t),
    applyMarks: (p) => { env.state.constraints = p.shadows.map((k) => ({ ...k })); },
    marksKey: () => JSON.stringify(env.state.constraints),
    marksHistory: createHistory(),
    snapshotMarks,
    sameMarks,
    clipText: (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s),
    cleanText: (s) => String(s),
    isolate,
  };
  const api = lift([
    'const takeMarks = () => snapshotMarks(state);',
    slice('function commit(before, label) {', '\n}\n'),
    slice('async function loadAnalysisFile(file) {', '\n}\n'),
  ].join('\n'), 'loadAnalysisFile', env);
  return { env, load: (f) => api.loadAnalysisFile(f) };
}

test('Restore says the marks from earlier are back, not that an analysis file was loaded', async () => {
  const blob = restoredBlob();
  assert.ok(blob instanceof Blob);
  const { env, load } = kit();
  await load(blob);
  assert.equal(env.state.constraints.length, 1, 'the kept mark is back');
  const hint = env.hints.at(-1);
  assert.doesNotMatch(hint, /Analysis loaded/);
  assert.match(hint, /^Your marks from earlier are back\./);
});

test('an analysis file of the same photo still says it matches', async () => {
  const blob = restoredBlob();
  // The same JSON, opened as a file the user picked.
  const file = new Blob([await blob.text()], { type: 'application/json' });
  const { env, load } = kit();
  await load(file);
  assert.equal(env.hints.at(-1), 'Analysis loaded. The file matches.');
});
