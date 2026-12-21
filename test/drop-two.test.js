// Two photos dropped (or two files pasted) together: the first opens as the
// photo, and once it has opened it is compared with the second, the other
// copy. The drop and paste handlers and loadImage's hook are lifted from
// src/app.js and run against stand-ins, as in desktop-open.test.js.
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

function kit({ replace = true } = {}) {
  const env = {
    listeners: {}, loaded: [], analyses: [], compared: [], hints: [],
    loadSeq: 0,
    state: { pendingAnalysis: null, pendingCompare: null },
    IMAGE_EXT: /\.(jpe?g|png)$/i,
    RAW_EXT: /\.dng$/i,
    setHint: (t) => env.hints.push(t),
    mayReplace: () => replace,
    window: { addEventListener: (t, f) => { env.listeners[t] = f; } },
    stage: { classList: { remove() {} }, contains: () => true },
    // As loadImage does, synchronously: every request takes a new sequence number.
    loadFile: (f) => { env.loaded.push(f); env.loadSeq += 1; },
    loadAnalysisFile: (f) => env.analyses.push(f),
    loadCompareFile: (f) => env.compared.push(f),
  };
  lift(slice('const dragsFiles = ', "pics[1], seq: loadSeq };\n});"), '', env);
  // loadImage's hook, run as its onload does once the request `seq` has opened.
  const settle = lift(`function settle(seq) { ${slice('const pc = state.pendingCompare;', 'loadCompareFile(pc.file); }')} }`, 'settle', env).settle;
  const drop = (files) => {
    const e = { target: {}, dataTransfer: { types: ['Files'], files }, preventDefault() {}, stopImmediatePropagation() {} };
    env.listeners.drop(e);
  };
  const paste = (files) => {
    const items = files.map((f) => ({ type: f.type, getAsFile: () => f }));
    env.listeners.paste({ clipboardData: { items: items.slice(0, 1), files }, preventDefault() {}, stopImmediatePropagation() {} });
  };
  return { env, drop, paste, settle };
}

const a = { name: 'a.jpg', type: 'image/jpeg' };
const b = { name: 'b.jpg', type: 'image/jpeg' };
const c = { name: 'c.png', type: 'image/png' };
const json = { name: 'a-analysis.json', type: 'application/json' };

test('the hook runs inside loadImage once the photo has settled', () => {
  const load = slice('function loadImage(', '\n}\n');
  const settled = load.indexOf('settledSeq = seq;\n    if (ownedUrl');
  assert.ok(settled > 0 && load.indexOf('state.pendingCompare') > settled);
  assert.ok(load.indexOf('state.pendingCompare') < load.indexOf('img.onerror = async'));
});

for (const how of ['drop', 'paste']) {
  test(`two photos by ${how}: the first opens, then is compared with the second`, () => {
    const k = kit();
    k[how]([a, b]);
    assert.deepEqual(k.env.loaded, [a]);
    assert.deepEqual(k.env.compared, [], 'not before the photo has opened');
    k.settle(1);
    assert.deepEqual(k.env.compared, [b]);
    k.settle(1);
    assert.deepEqual(k.env.compared, [b], 'only once');
  });

  test(`a later photo cancels the comparison (${how})`, () => {
    const k = kit();
    k[how]([a, b]);
    k[how]([c]); // a newer photo: request 2
    k.settle(2);
    assert.deepEqual(k.env.compared, []);
  });
}

test('a failed photo leaves nothing for the next one', () => {
  const k = kit();
  k.drop([a, b]);
  // Request 1 failed: no settle. The next photo is request 2.
  k.drop([c]);
  k.settle(2);
  assert.deepEqual(k.env.compared, []);
});

test('one, three, a photo with its analysis, or held marks: no comparison', () => {
  for (const files of [[a], [a, b, c], [a, json, b]]) {
    const k = kit();
    k.drop(files);
    assert.deepEqual(k.env.loaded, [a]);
    k.settle(1);
    assert.deepEqual(k.env.compared, [], files.map((f) => f.name).join());
    assert.deepEqual(k.env.hints, []);
  }
  const k = kit({ replace: false });
  k.drop([a, b]);
  assert.equal(k.env.state.pendingCompare, null);
});

test('one picture pasted in two formats is not compared with itself', () => {
  const k = kit();
  k.paste([a, { ...a, type: 'image/png' }]);
  k.settle(1);
  assert.deepEqual(k.env.compared, []);
});

test('one picture pasted as image.png and image.jpeg is not compared with itself', () => {
  const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const paste = src.slice(src.indexOf("window.addEventListener('paste'"), src.indexOf('\n});', src.indexOf("window.addEventListener('paste'")));
  assert.match(paste, /const stem = \(f\) => f\.name\.replace\(\/\\\.\[\^\.\]\*\$\/, ''\);/);
  assert.match(paste, /stem\(pics\[0\]\) !== stem\(pics\[1\]\)/);
});
