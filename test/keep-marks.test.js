// Marks kept in this browser (src/keep.js): iOS often discards a tab in the
// background, so each history step and each trip to the background keeps the
// marks, as Save analysis writes them, under the photo's fingerprint. The same
// file opened again offers them back through the analysis loader. Never the
// photo or its name; at most five photos; a full storage makes room by
// dropping our own oldest entries, and a write that still fails costs nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { saveKept, readKept, pendingRestore, offer, hide, countMarks, PREFIX, KEEP_MAX } from '../src/keep.js';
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

/**
 * localStorage as a Map; `quota` makes setItem throw as a full storage does,
 * `cap` only when keys and values would pass that many characters.
 */
function fakeStorage({ quota = false, cap = Infinity } = {}) {
  const m = new Map();
  const size = (skip) => [...m].reduce((n, [k, v]) => (k === skip ? n : n + k.length + v.length), 0);
  return {
    m,
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
      if (quota || size(k) + k.length + String(v).length > cap) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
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

test('a storage that is full or blocked even after making room keeps nothing, quietly', () => {
  assert.equal(saveKept(marked(), serialize, true, fakeStorage({ quota: true })), false);
  const blocked = { get length() { throw new Error('SecurityError'); }, getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() {} };
  assert.doesNotThrow(() => saveKept(marked(), serialize, true, blocked));
  assert.equal(pendingRestore(photo(), serialize, blocked), null);
});

const hashOf = (i) => String(i).padStart(2, '0').repeat(32);
const ours = (store) => [...store.m.keys()].filter((k) => k.startsWith(PREFIX)).sort();

test('a full storage makes room by dropping our own oldest entries, one at a time', () => {
  const roomy = fakeStorage();
  saveKept(marked(), serialize, true, roomy, 1000);
  const one = PREFIX.length + 64 + roomy.getItem(PREFIX + HASH).length; // an entry's size
  // Room for three entries and a setting; four are kept.
  const store = fakeStorage({ cap: 3 * one + 40 });
  store.m.set('pp-howto', 'closed');
  for (let i = 0; i < 4; i++) store.m.set(PREFIX + hashOf(i), JSON.stringify({ at: 1000 + i, analysis: JSON.parse(roomy.getItem(PREFIX + HASH)).analysis }));
  const removed = [];
  const rm = store.removeItem;
  store.removeItem = (k) => { removed.push(k); rm(k); };
  assert.equal(saveKept({ ...marked(), hash: 'ff'.repeat(32) }, serialize, true, store, 2000), true);
  assert.deepEqual(removed, [PREFIX + hashOf(0), PREFIX + hashOf(1)], 'the two oldest, in order, and no more');
  assert.deepEqual(ours(store), [PREFIX + hashOf(2), PREFIX + hashOf(3), PREFIX + 'ff'.repeat(32)].sort());
  assert.equal(store.getItem('pp-howto'), 'closed', 'other settings stay');
  assert.ok(readKept('ff'.repeat(32), store));
});

test('a write that fails even with all our entries gone puts them back and other keys stay', () => {
  const store = fakeStorage({ cap: 2000 });
  store.m.set('pp-howto', 'x'.repeat(100));
  for (let i = 0; i < 3; i++) store.m.set(PREFIX + hashOf(i), JSON.stringify({ at: 1000 + i, analysis: { n: i } }));
  const before = new Map(store.m);
  const huge = { ...marked(), hash: 'ff'.repeat(32), constraints: Array.from({ length: 200 }, (_, i) => ({ s: { x: i, y: i }, o: { x: i + 1, y: i + 2 }, deg: 3 })) };
  let r;
  assert.doesNotThrow(() => { r = saveKept(huge, serialize, true, store, 2000); });
  assert.equal(r, false);
  assert.deepEqual(new Map([...store.m].sort()), new Map([...before].sort()), 'every entry as it was, nothing new');
});

test(`a new photo whose write fails costs none of the ${KEEP_MAX} kept, though it would push out the oldest`, () => {
  const store = fakeStorage();
  for (let i = 0; i < KEEP_MAX; i++) saveKept({ ...marked(), hash: hashOf(i) }, serialize, true, store, 1000 + i);
  const before = new Map(store.m);
  // Full to the brim: nothing more fits, and this photo's marks would not fit
  // even with all five gone.
  const full = fakeStorage({ cap: [...store.m].reduce((n, [k, v]) => n + k.length + v.length, 0) });
  for (const [k, v] of store.m) full.m.set(k, v);
  const huge = { ...marked(), hash: 'ff'.repeat(32), constraints: Array.from({ length: 400 }, (_, i) => ({ s: { x: i, y: i }, o: { x: i + 1, y: i + 2 }, deg: 3 })) };
  assert.equal(saveKept(huge, serialize, true, full, 2000), false);
  assert.deepEqual(new Map([...full.m].sort()), new Map([...before].sort()), 'all five still kept, unchanged');
  assert.equal(saveKept({ ...marked(), hash: 'ff'.repeat(32) }, serialize, true, store, 2001), true);
  assert.equal(ours(store).length, KEEP_MAX, 'the cap still holds once it fits');
  assert.equal(readKept(hashOf(0), store), null, 'the oldest went then');
});

test('a blocked storage (not a quota error) drops nothing to make room, and removeItem failing never throws', () => {
  const store = fakeStorage();
  for (let i = 0; i < 2; i++) saveKept({ ...marked(), hash: hashOf(i) }, serialize, true, store, 1000 + i);
  const before = ours(store);
  store.setItem = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
  assert.equal(saveKept({ ...marked(), hash: 'ff'.repeat(32) }, serialize, true, store, 2000), false);
  assert.deepEqual(ours(store), before);
  store.setItem = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
  store.removeItem = () => { throw new Error('nope'); };
  assert.doesNotThrow(() => saveKept({ ...marked(), hash: 'ee'.repeat(32) }, serialize, true, store, 2001));
  assert.deepEqual(ours(store), before);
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

test('a damaged kept entry is not offered as marks, and never throws', () => {
  // Hand-edited or half-written storage: lists that are not lists count no
  // marks, so no "Restore your 3 marks" pill leads to an error, and no throw
  // ends the open flow's promise unhandled.
  for (const analysis of [
    { image: { sha256: HASH }, shadows: 'abc' },
    { image: { sha256: HASH }, lineGroups: {} },
    { image: { sha256: HASH }, lineGroups: [null, { lines: 'xy' }] },
    { image: { sha256: HASH }, reflections: { length: 4 } },
  ]) {
    const store = fakeStorage();
    store.setItem(PREFIX + HASH, JSON.stringify({ at: 1, analysis }));
    assert.equal(countMarks(analysis), 0, JSON.stringify(analysis));
    assert.doesNotThrow(() => pendingRestore(photo(), serialize, store));
    assert.equal(pendingRestore(photo(), serialize, store), null, JSON.stringify(analysis));
    // The next real change replaces it.
    assert.equal(saveKept(marked(), serialize, true, store), true);
    assert.equal(countMarks(readKept(HASH, store)), 3);
  }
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
    assert.equal(text.textContent, 'Restore your 3 marks from earlier? Marking again replaces them.');
    assert.equal(button.textContent, 'Restore');
    assert.equal(button.type, 'button');
    assert.match(said[0], /Restore your 3 marks from earlier\? Marking again replaces them\./);
    button.listeners.click();
    assert.equal(restored.length, 1);
    assert.ok(restored[0] instanceof Blob);
    assert.ok(pill.removed, 'the pill goes once used');
  } finally {
    offer(photo(), serialize, () => {}, null, fakeStorage(), doc); // clears its timer
  }
});

test('src/app.js keeps the marks on each history step and when the tab is hidden', () => {
  assert.match(slice('function commit(before, label) {', '\n}\n'), /marksHistory\.push\(before, label\);\n\s*touched = true;\n\s*keepMarks\(\);/);
  assert.match(src, /const keepMarks = \(\) => keepMod\?\.saveKept\(state, reportMod\?\.serialize, touched\);/);
  assert.match(src, /addEventListener\('visibilitychange', \(\) => \{\n\s*if \(document\.hidden\) keepMarks\(\);/);
});

test('accepting an update keeps the marks before the reload, without relying on visibilitychange', () => {
  // Older iOS Safari fires no visibilitychange on unload, so the reload path
  // saves itself; a held first tap reloads nothing and saves nothing.
  const store = fakeStorage();
  const env = { changed: true, touched: true, now: 1000, shown: marked(), saved: [] };
  new Function('env', `
    const window = { addEventListener: (t, f) => { env.listen = f; } };
    const marksChanged = () => env.changed;
    const setHint = () => {};
    const keepMarks = () => env.saved.push(env.save());
    const Date = { now: () => env.now };
    let reloadUntil = 0;
    ${slice("window.addEventListener('pwa-reload'", '\n});')}`)(env);
  env.save = () => saveKept(env.shown, serialize, env.touched, store);
  const tap = () => {
    const e = { prevented: false, preventDefault() { this.prevented = true; } };
    env.listen(e);
    return e.prevented;
  };
  assert.equal(tap(), true, 'the first tap is held');
  assert.deepEqual(env.saved, [], 'a held tap saves nothing');
  env.now += 2000;
  assert.equal(tap(), false, 'the second tap reloads');
  assert.deepEqual(env.saved, [true]);
  assert.equal(countMarks(readKept(HASH, store)), 3, 'the marks wait for the restore offer');
  // A later visibilitychange saving again keeps the same entry, still offered.
  assert.equal(saveKept(env.shown, serialize, true, store), true);
  assert.equal(pendingRestore(photo(), serialize, store).n, 3);
  // Unchanged marks reload at once and keep nothing.
  const quiet = fakeStorage();
  env.changed = false;
  env.touched = false;
  env.shown = photo();
  env.save = () => saveKept(env.shown, serialize, env.touched, quiet);
  assert.equal(tap(), false);
  assert.equal(quiet.length, 0, 'no marks: nothing stored');
  // pagehide is a backstop for any other unload without visibilitychange.
  assert.match(src, /addEventListener\('pagehide', keepMarks\);/);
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
    undoPill: null, document: {}, hideUndo: () => {}, focusAfterUndoPill: () => {},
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

// ---------- the Restore pill and the Clear all pill ----------
// Both sit in the same place over the photo: the newer takes the place of the
// older, so they never show at once.

function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

function pillDoc() {
  const el = (tag) => {
    const e = { tag, kids: [], style: {}, listeners: {}, hidden: false, append(...k) { e.kids.push(...k); }, remove() { e.removed = true; }, contains: () => false, addEventListener(t, f) { e.listeners[t] = f; } };
    return e;
  };
  const stage = el('div');
  return { stage, doc: { createElement: el, getElementById: (id) => (id === 'stage' ? stage : null), activeElement: null } };
}

test('Clear all, like any change to the marks, takes the place of the Restore pill', () => {
  const store = fakeStorage();
  saveKept(marked(), serialize, true, store);
  const { doc } = pillDoc();
  const restore = offer(photo(), serialize, () => {}, null, store, doc);
  assert.ok(restore && !restore.removed, 'the Restore pill shows');
  const env = {
    touched: false, saved: [], keepMod: { hide },
    sameMarks: () => false, takeMarks: () => ({}),
    marksHistory: { push: () => ({ step: 1 }) },
    keepMarks: () => env.saved.push(saveKept(photo(), serialize, env.touched, store)),
    updateHistoryButtons: () => {},
  };
  const { commit } = lift(slice('function commit(before, label) {', '\n}\n'), 'commit', env);
  assert.deepEqual(commit({}, 'marks cleared'), { step: 1 });
  assert.ok(restore.removed, 'the Restore pill has gone');
  assert.equal(env.touched, true);
  assert.deepEqual(env.saved, [false], 'the change on top of the offer kept nothing over it');
  assert.ok(readKept(HASH, store), 'the kept marks are still there');
  // The offer has ended: the next save is the user's own.
  commit({}, 'S1 added');
  assert.equal(readKept(HASH, store), null, 'no marks now: the entry goes');
  assert.ok(!slice('function showUndo() {', '\n}\n').includes('keepMod'), 'commit has hidden it already');
});

test('reopened after a discard, the photo keeps its entry until the user changes the marks', () => {
  const store = fakeStorage();
  saveKept(marked(), serialize, true, store);
  // No marks on screen and none changed: going to the background keeps it.
  assert.equal(saveKept(photo(), serialize, false, store), false);
  assert.equal(countMarks(readKept(HASH, store)), 3);
});

test('while marks are on offer nothing is saved over them; Start fresh ends the offer, no timer does', () => {
  const store = fakeStorage();
  const thirty = photo({ constraints: Array.from({ length: 30 }, (_, i) => ({ s: { x: i, y: 1 }, o: { x: i, y: 9 }, deg: 3 })) });
  saveKept(thirty, serialize, true, store);
  const { doc } = pillDoc();
  const timers = [];
  const realSet = globalThis.setTimeout;
  globalThis.setTimeout = (...a) => { timers.push(a); return 0; };
  let pill;
  try { pill = offer(photo(), serialize, () => {}, null, store, doc); } finally { globalThis.setTimeout = realSet; }
  assert.deepEqual(timers, [], 'it stays up: no timeout');
  const [, restoreBtn, notNow] = pill.kids;
  assert.equal(restoreBtn.textContent, 'Restore');
  assert.equal(notNow.textContent, 'Start fresh');
  assert.equal(notNow.type, 'button');
  // One new mark while it is on offer does not overwrite the thirty.
  const one = photo({ constraints: [{ s: { x: 1, y: 1 }, o: { x: 2, y: 2 }, deg: 3 }] });
  assert.equal(saveKept(one, serialize, true, store), false);
  assert.equal(countMarks(readKept(HASH, store)), 30);
  // Start fresh: the pill goes, the kept thirty stay until the next mark, which replaces them.
  notNow.listeners.click();
  assert.ok(pill.removed);
  assert.equal(countMarks(readKept(HASH, store)), 30);
  assert.equal(saveKept(one, serialize, true, store), true);
  assert.equal(countMarks(readKept(HASH, store)), 1);
});

test('saving again for the same photo reads no other entries; only a new photo looks for the oldest', () => {
  const store = fakeStorage();
  for (let i = 0; i < KEEP_MAX; i++) saveKept({ ...marked(), hash: String(i).padStart(2, '0').repeat(32) }, serialize, true, store, 1000 + i);
  const reads = [];
  const get = store.getItem;
  store.getItem = (k) => { reads.push(k); return get(k); };
  const h0 = '00'.repeat(32);
  assert.equal(saveKept({ ...marked(), hash: h0 }, serialize, true, store, 2000), true);
  assert.deepEqual(reads, [PREFIX + h0], 'only its own key');
  reads.length = 0;
  saveKept({ ...marked(), hash: 'ff'.repeat(32) }, serialize, true, store, 2001);
  assert.ok(reads.length > 1, 'a new photo reads the times');
  assert.equal(readKept('01'.repeat(32), store), null, 'the oldest went (00 was saved again)');
  assert.ok(readKept(h0, store));
});

test('src/app.js: Undo and Redo keep the marks; a new photo forgets the change and hides the offer', () => {
  assert.match(slice('function stepHistory(dir) {', '\n}\n'), /restoreMarks\(step\.marks\);\n\s*keepMarks\(\);/);
  assert.match(slice('function resetHistory() {', '\n}\n'), /touched = false;/);
  assert.match(slice('function loadImage(url', '\n}\n'), /const seq = \+\+loadSeq;\n\s*keepMod\?\.hide\?\.\(\);/);
  assert.match(slice('function offerKept(run) {', '\n}\n'), /^function offerKept\(run\) \{\n\s*keepMod\?\.hide\?\.\(\);/);
});

test('a waiting hint goes once a photo opens, by drop, share or Open with', () => {
  assert.match(slice('function loadImage(url', '\n}\n'), /checkThumb\(fileRun\);\n.*\n\s*if \(hintWaits\) setHint\(null\);\n\s*if \(hint\) setHint\(hint\);/);
  const hintWaits = true;
  const hints = [];
  const setHint = (t) => hints.push(t);
  new Function('hintWaits', 'setHint', 'if (hintWaits) setHint(null);')(hintWaits, setHint);
  assert.deepEqual(hints, [null]);
});

test('a Restore offer takes the place of the Clear all pill, and focus on Undo moves on', async () => {
  const undoBtn = { id: 'undo-btn' };
  const events = [];
  const env = {
    state: { fileRun: 3, hashPromise: Promise.resolve(HASH) },
    reportMod: { serialize }, keepMod: null, announce: () => {},
    loadAnalysisFile: () => {},
    undoPill: { hidden: false, contains: (x) => x === undoBtn },
    document: { activeElement: undoBtn },
    hideUndo: () => { env.undoPill.hidden = true; events.push('hide'); },
    focusAfterUndoPill: () => events.push('focus'),
    offered: null,
  };
  env.loadKeep = async () => ({ offer: () => env.offered });
  const offerKept = new Function('env', `with (env) { return ${slice('function offerKept(run) {', '\n}\n')} }`)(env);
  // Nothing to offer: the Undo pill stays.
  offerKept(3);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(events, []);
  assert.equal(env.undoPill.hidden, false);
  // An offer shows: the Undo pill goes, and focus on its button with it.
  env.offered = { pill: true };
  offerKept(3);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(events, ['hide', 'focus']);
  assert.equal(env.undoPill.hidden, true);
  // Without focus on it, focus stays where it is.
  events.length = 0;
  env.undoPill.hidden = false;
  env.document.activeElement = null;
  offerKept(3);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(events, ['hide']);
});

test('the README promises the kept marks never include the photo', () => {
  assert.match(readme, /pp-marks/);
  assert.match(readme, /never the photo/i);
});
