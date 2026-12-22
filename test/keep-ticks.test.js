// Kept marks (src/keep.js) and On ground ticks: reopened after a discard, a
// photo offers its kept marks. Ticking On ground on a detected group ends the
// offer, as any change does, but it is not marking: with no marks of the
// user's own on screen, the kept ones must not be dropped by the next save.
// Run in a file of its own, so src/keep.js starts as a fresh page does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveKept, readKept, pendingRestore, offer, hide, countMarks, PREFIX } from '../src/keep.js';
import { serialize } from '../src/report.js';

function fakeStorage() {
  const m = new Map();
  return {
    m,
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

function pillDoc() {
  const el = (tag) => {
    const e = { tag, kids: [], style: {}, listeners: {}, append(...k) { e.kids.push(...k); }, remove() { e.removed = true; }, contains: () => false, addEventListener(t, f) { e.listeners[t] = f; } };
    return e;
  };
  const stage = el('div');
  return { createElement: el, getElementById: (id) => (id === 'stage' ? stage : null), activeElement: null };
}

const HASH = 'ab'.repeat(32);
const photo = (marks = {}) => ({
  name: 'IMG_0420.jpg', w: 4000, h: 3000, hash: HASH, hashDone: true, auto: null, autoPending: null,
  constraints: [], groups: [], reflections: [], ...marks,
});
const ticked = (flat) => photo({ auto: { groups: [{ name: 'D1', flat, vertical: false, vph: [100, 50, 1] }] } });

/** An entry another page kept: three marks of the user's. */
function keptEarlier(store) {
  const analysis = serialize({
    name: null, w: 4000, h: 3000, hash: HASH, reflections: [], autoGround: null,
    constraints: [{ s: { x: 10, y: 20 }, o: { x: 30, y: 40 }, deg: 3 }],
    groups: [{ name: 'A', color: '#f00', segments: [{ a: { x: 1, y: 1 }, b: { x: 9, y: 2 }, deg: 1 }, { a: { x: 1, y: 5 }, b: { x: 9, y: 7 }, deg: 1 }] }],
  });
  store.setItem(PREFIX + HASH, JSON.stringify({ at: 1, analysis }));
}

test('On ground ticks alone, after the offer ends, keep the kept marks for the next offer', () => {
  const store = fakeStorage();
  keptEarlier(store);
  const pill = offer(ticked(false), serialize, () => {}, null, store, pillDoc());
  assert.ok(pill, 'the Restore pill shows');
  // The tick commits a step: it saves nothing over the offer, then ends it.
  assert.equal(saveKept(ticked(true), serialize, true, store), false);
  hide();
  // The tab goes to the background: the next save.
  assert.equal(saveKept(ticked(true), serialize, true, store), false);
  assert.equal(countMarks(readKept(HASH, store)), 3, 'the three kept marks are still there');
  assert.equal(pendingRestore(ticked(true), serialize, store)?.n, 3, 'and offered again next time');
});

test('marks the user made here and then removed still drop the entry', () => {
  const store = fakeStorage();
  keptEarlier(store);
  offer(photo(), serialize, () => {}, null, store, pillDoc());
  hide();
  const one = photo({ constraints: [{ s: { x: 1, y: 1 }, o: { x: 2, y: 2 }, deg: 3 }] });
  assert.equal(saveKept(one, serialize, true, store), true, 'marking replaces them');
  assert.equal(saveKept(ticked(true), serialize, true, store), false);
  assert.equal(readKept(HASH, store), null, 'no marks now: the entry goes');
});

test('restored or loaded marks, all removed, drop the entry too', () => {
  const three = photo({ constraints: [{ s: { x: 10, y: 20 }, o: { x: 30, y: 40 }, deg: 3 }] });
  for (const viaPill of [true, false]) {
    const store = fakeStorage();
    keptEarlier(store);
    saveKept({ ...three, hash: 'cd'.repeat(32) }, serialize, true, store);
    const pill = offer(photo(), serialize, () => {}, null, store, pillDoc());
    if (viaPill) pill.kids[1].listeners.click();
    // The loader commits a step with the marks (Open a saved analysis may come while the pill is up).
    saveKept(three, serialize, true, store);
    hide();
    assert.equal(saveKept(photo(), serialize, true, store), false);
    assert.equal(readKept(HASH, store), null, `cleared after ${viaPill ? 'Restore' : 'a loaded analysis'}: the entry goes`);
  }
});

test('marks from an earlier opening of the photo in this page do not let ticks drop the entry', () => {
  const store = fakeStorage();
  // Marked and saved when first opened here (fileRun 7), then another photo.
  const first = { ...photo({ constraints: [{ s: { x: 1, y: 1 }, o: { x: 2, y: 2 }, deg: 3 }] }), fileRun: 7 };
  assert.equal(saveKept(first, serialize, true, store), true);
  // The same photo opened again: its marks are offered, and only ticks follow.
  const again = (flat) => ({ ...ticked(flat), fileRun: 9 });
  assert.ok(offer(again(false), serialize, () => {}, null, store, pillDoc()), 'the Restore pill shows');
  saveKept(again(true), serialize, true, store);
  hide();
  assert.equal(saveKept(again(true), serialize, true, store), false);
  assert.equal(countMarks(readKept(HASH, store)), 1, 'the kept mark is still there');
});
