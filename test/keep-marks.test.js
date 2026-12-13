// Marks kept in this browser (src/keep.js): iOS often discards a tab in the
// background, so each history step and each trip to the background keeps the
// marks, as Save analysis writes them, under the photo's fingerprint. The same
// file opened again offers them back through the analysis loader. Never the
// photo or its name; at most five photos; a full storage keeps nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saveKept, readKept, pendingRestore, offer, countMarks, PREFIX, KEEP_MAX } from '../src/keep.js';
import { serialize, parseAnalysis } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

/** localStorage as a Map; `quota` makes setItem throw as a full storage does. */
function fakeStorage({ quota = false } = {}) {
  const m = new Map();
  return {
    m,
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
      if (quota) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      m.set(k, String(v));
    },
    removeItem: (k) => { m.delete(k); },
  };
}

const HASH = 'ab'.repeat(32);
const photo = (marks = {}, hash = HASH) => ({
  name: 'IMG_0420.jpg', w: 4000, h: 3000, hash, hashDone: true, auto: null, autoPending: null,
  constraints: [], groups: [], reflections: [], ...marks,
});
const marked = () => photo({
  constraints: [{ s: { x: 10, y: 20 }, o: { x: 30, y: 40 }, deg: 3 }],
  groups: [{ name: 'A', color: '#f00', segments: [{ a: { x: 1, y: 1 }, b: { x: 9, y: 2 }, deg: 1 }, { a: { x: 1, y: 5 }, b: { x: 9, y: 7 }, deg: 1 }] }],
});

test('a changed photo keeps its marks under its fingerprint, without the photo or its name', () => {
  const store = fakeStorage();
  assert.equal(saveKept(marked(), serialize, true, store, 1000), true);
  const raw = store.getItem(PREFIX + HASH);
  assert.ok(raw, 'kept under pp-marks: and the hash');
  assert.doesNotMatch(raw, /IMG_0420/, 'no file name');
  assert.doesNotMatch(raw, /data:|blob:|base64/, 'no picture');
  const kept = readKept(HASH, store);
  assert.equal(kept.image.sha256, HASH);
  assert.equal(countMarks(kept), 3);
});

test('no fingerprint, no marks or unchanged marks keep nothing new', () => {
  const store = fakeStorage();
  assert.equal(saveKept({ ...marked(), hashDone: false }, serialize, true, store), false);
  assert.equal(saveKept(marked(), serialize, false, store), false, 'marks as the photo came');
  assert.equal(store.length, 0);
  saveKept(marked(), serialize, true, store);
  assert.equal(saveKept(marked(), serialize, false, store), false);
  assert.ok(readKept(HASH, store), 'unchanged marks leave the entry as it is');
  // Clear all marks commits a step with no marks: the entry goes.
  saveKept(photo(), serialize, true, store);
  assert.equal(readKept(HASH, store), null);
});

test(`at most ${KEEP_MAX} photos keep marks; the oldest goes first`, () => {
  const store = fakeStorage();
  store.setItem('pp-howto', 'closed');
  for (let i = 0; i < KEEP_MAX + 2; i++) {
    const h = String(i).padStart(2, '0').repeat(32);
    saveKept({ ...marked(), hash: h }, serialize, true, store, 1000 + i);
  }
  const keys = [...store.m.keys()].filter((k) => k.startsWith(PREFIX));
  assert.equal(keys.length, KEEP_MAX);
  assert.ok(!keys.includes(PREFIX + '00'.repeat(32)) && !keys.includes(PREFIX + '01'.repeat(32)), 'the two oldest went');
  assert.equal(store.getItem('pp-howto'), 'closed', 'other settings stay');
  // Saving a photo already kept again does not push another out.
  saveKept({ ...marked(), hash: '06'.repeat(32) }, serialize, true, store, 2000);
  assert.equal([...store.m.keys()].filter((k) => k.startsWith(PREFIX)).length, KEEP_MAX);
});

test('a full or blocked storage keeps nothing, quietly', () => {
  assert.equal(saveKept(marked(), serialize, true, fakeStorage({ quota: true })), false);
  const blocked = { get length() { throw new Error('SecurityError'); }, getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() {} };
  assert.doesNotThrow(() => saveKept(marked(), serialize, true, blocked));
  assert.equal(pendingRestore(photo(), serialize, blocked), null);
});

test('the same file opened again, unmarked, is offered its marks; the loader reads them back', async () => {
  const store = fakeStorage();
  saveKept(marked(), serialize, true, store);
  // The tab was discarded: the reloaded page has the photo and no marks.
  const back = pendingRestore(photo(), serialize, store);
  assert.equal(back.n, 3);
  const p = parseAnalysis(JSON.parse(await new Blob([back.json]).text()));
  assert.equal(p.image.sha256, HASH, 'the loader sees the same file, so the marks stay unscaled');
  assert.equal(p.shadows.length, 1);
  assert.equal(p.groups[0].segments.length, 2);
  // Not for another photo, nor when the marks on screen are the same.
  assert.equal(pendingRestore(photo({}, 'cd'.repeat(32)), serialize, store), null);
  assert.equal(pendingRestore(marked(), serialize, store), null);
});

test('the offer says how many marks, and Restore hands them to the loader', () => {
  const store = fakeStorage();
  saveKept(marked(), serialize, true, store);
  const els = [];
  const el = (tag) => {
    const e = { tag, kids: [], style: {}, listeners: {}, hidden: false, append(...k) { e.kids.push(...k); }, remove() { e.removed = true; }, contains: () => false, addEventListener(t, f) { e.listeners[t] = f; } };
    els.push(e);
    return e;
  };
  const stage = el('div');
  const doc = { createElement: el, getElementById: (id) => (id === 'stage' ? stage : null), activeElement: null };
  const said = [];
  const restored = [];
  const pill = offer(photo(), serialize, (b) => restored.push(b), (s) => said.push(s), store, doc);
  try {
    assert.ok(stage.kids.includes(pill));
    const [text, button] = pill.kids;
    assert.equal(text.textContent, 'Restore your 3 marks from earlier?');
    assert.equal(button.textContent, 'Restore');
    assert.equal(button.type, 'button');
    assert.match(said[0], /Restore your 3 marks from earlier\?/);
    button.listeners.click();
    assert.equal(restored.length, 1);
    assert.ok(restored[0] instanceof Blob);
    assert.ok(pill.removed, 'the pill goes once used');
  } finally {
    offer(photo(), serialize, () => {}, null, fakeStorage(), doc); // clears its timer
  }
});

test('src/app.js keeps the marks on each history step and when the tab is hidden', () => {
  assert.match(slice('function commit(before, label) {', '\n}\n'), /marksHistory\.push\(before, label\);\n\s*keepMarks\(\);/);
  assert.match(src, /const keepMarks = \(\) => keepMod\?\.saveKept\(state, reportMod\?\.serialize, marksChanged\(\)\);/);
  assert.match(src, /addEventListener\('visibilitychange', \(\) => \{ if \(document\.hidden\) keepMarks\(\); \}\)/);
});

test('src/app.js offers kept marks once a photo opens, through the analysis loader', async () => {
  assert.ok(slice('function loadImage(url', '\n}\n').includes('offerKept(fileRun);'));
  assert.match(src, /const loadKeep = once\(\(\) => import\('\.\/keep\.js'\)\);/);
  const offers = [];
  const loaded = [];
  const env = {
    state: { fileRun: 7, hashPromise: Promise.resolve(HASH) },
    reportMod: { serialize },
    keepMod: null,
    announce: () => {},
    loadKeep: async () => ({ offer: (...a) => offers.push(a) }),
    loadAnalysisFile: (f) => loaded.push(f),
  };
  const offerKept = new Function('env', `with (env) { return ${slice('function offerKept(run) {', '\n}\n')} }`)(env);
  offerKept(7);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(offers.length, 1);
  assert.ok(env.keepMod, 'the module is kept for the synchronous save on hide');
  const [st, ser, restore] = offers[0];
  assert.equal(st, env.state);
  assert.equal(ser, serialize);
  restore('file');
  assert.deepEqual(loaded, ['file']);
  // Another photo opened since: the old offer's Restore does nothing.
  env.state.fileRun = 8;
  restore('stale');
  assert.deepEqual(loaded, ['file']);
  offerKept(7);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(offers.length, 1, 'no offer for a photo no longer on screen');
});

test('the README promises the kept marks never include the photo', () => {
  assert.match(readme, /pp-marks/);
  assert.match(readme, /never the photo/i);
});
