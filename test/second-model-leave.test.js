// The sessionStorage flag set while the second AI model runs should outlive the
// page only when iOS ends the tab (no pagehide), not on a plain reload or a
// link away; and a worker the watchdog gives up on is a stall, not a memory
// failure. Fake workers, storage, window events and clock: no model runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SECOND_NOTES } from '../src/detector.js';

const KEY = 'photo-physics-ai-second';
const FIRST = { score: 3, threshold: 1, flagged: true, logit: 3, cached: true, saved: true, note: '', timings: { load: 1, infer: 2 } };

function fakeSession() {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

function fakeWorkers(script) {
  const made = [];
  globalThis.Worker = class {
    constructor() { this.posted = []; this.ended = false; made.push(this); }
    postMessage(m) { this.posted.push(m); queueMicrotask(() => script(m, this)); }
    terminate() { this.ended = true; }
  };
  return made;
}

const NAMES = ['Worker', 'sessionStorage', 'document', 'addEventListener', 'setInterval', 'clearInterval'];

// One page load: a fresh copy of the page side, with its own window listeners.
async function withPage(store, fn) {
  const saved = Object.fromEntries(NAMES.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  const listeners = {};
  const page = { hidden: false };
  Object.defineProperty(globalThis, 'sessionStorage', { value: store, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true, writable: true });
  globalThis.addEventListener = (t, f) => (listeners[t] ||= []).push(f);
  // A fake clock, so a run left in flight never keeps a real watchdog ticking.
  const ticks = [];
  globalThis.setInterval = (f) => { const t = { f }; ticks.push(t); return t; };
  globalThis.clearInterval = (t) => { const i = ticks.indexOf(t); if (i >= 0) ticks.splice(i, 1); };
  const fire = (t, e = {}) => { for (const f of listeners[t] || []) f(e); };
  try {
    await fn(await import(`../src/detector.js?leave=${Math.random()}`), { fire, listeners, page, ticks });
  } finally {
    for (const n of NAMES) {
      if (saved[n]) Object.defineProperty(globalThis, n, saved[n]);
      else delete globalThis[n];
    }
  }
}

const started = (m, w) => w.onmessage({ data: { id: m.id, type: 'progress', stage: 'infer', loaded: 5, total: 6, second: true, first: FIRST } });
const both = (m, w) => w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, parts: { first: 3, second: 1 } } });

test('a reload while the second model runs does not make the next load skip it', async () => {
  const store = fakeSession();
  await withPage(store, async (det, { fire }) => {
    fakeWorkers((m, w) => started(m, w));
    det.runAiSignal(new Blob([])).catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(store.getItem(KEY), '1', 'set while the second runs');
    fire('pagehide', { persisted: false });
    assert.equal(store.getItem(KEY), null, 'a plain reload clears it');
  });
  await withPage(store, async (det) => {
    const made = fakeWorkers(both);
    const r = await det.runAiSignal(new Blob([]));
    assert.equal(made[0].posted[0].skip, '');
    assert.equal(r.onlyFirst, undefined);
  });
});

test('a real crash (no pagehide) still makes the next load skip the second, with the memory note', async () => {
  const store = fakeSession();
  await withPage(store, async (det) => {
    fakeWorkers((m, w) => started(m, w));
    det.runAiSignal(new Blob([])).catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(store.getItem(KEY), '1');
    // iOS ends the content process: no pagehide.
  });
  await withPage(store, async (det) => {
    const made = fakeWorkers((m, w) => w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, onlyFirst: m.skip, note: SECOND_NOTES[m.skip] } }));
    const r = await det.runAiSignal(new Blob([]));
    assert.equal(made[0].posted[0].skip, 'memory');
    assert.equal(r.note, SECOND_NOTES.memory);
  });
});

test('pagehide outside a second-model run leaves a kept out-of-memory flag alone', async () => {
  const store = fakeSession();
  await withPage(store, async (det, { fire }) => {
    fakeWorkers((m, w) => { started(m, w); w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, onlyFirst: 'memory', restart: true } }); });
    await det.runAiSignal(new Blob([]));
    assert.equal(store.getItem(KEY), '1');
    fire('pagehide', { persisted: false });
    assert.equal(store.getItem(KEY), '1', 'not in flight: the memory verdict stays');
  });
});

test('back from bfcache mid-run, the flag is set again; after the run ends, it is not', async () => {
  const store = fakeSession();
  await withPage(store, async (det, { fire }) => {
    let w0 = null;
    let id = 0;
    fakeWorkers((m, w) => { w0 = w; id = m.id; started(m, w); });
    const run = det.runAiSignal(new Blob([]));
    await new Promise((r) => setTimeout(r, 0));
    fire('pagehide', { persisted: true });
    assert.equal(store.getItem(KEY), null);
    fire('pageshow', { persisted: true });
    assert.equal(store.getItem(KEY), '1', 'still running: a crash from here on is caught again');
    fire('pageshow', { persisted: false });
    w0.onmessage({ data: { id, type: 'result', ...FIRST, parts: { first: 3, second: 1 } } });
    await run;
    assert.equal(store.getItem(KEY), null);
    fire('pagehide', { persisted: true });
    fire('pageshow', { persisted: true });
    assert.equal(store.getItem(KEY), null, 'nothing in flight: not set again');
  });
});

test('a watchdog stall in the second model is said as a stall, not as out of memory', async () => {
  const store = fakeSession();
  await withPage(store, async (det, { fire, ticks }) => {
    const made = fakeWorkers((m, w) => { if (made.length === 1) started(m, w); else both(m, w); });
    const run = det.runAiSignal(new Blob([]));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(store.getItem(KEY), '1');
    for (let s = 0; s < det.QUIET_LIMIT.infer + 5 && ticks.length; s += 5) for (const t of [...ticks]) t.f();
    const r = await run;
    assert.equal(made[0].ended, true, 'the quiet worker is ended');
    assert.equal(r.onlyFirst, 'stalled');
    assert.equal(r.note, SECOND_NOTES.stalled);
    assert.doesNotMatch(r.note, /memory/);
    assert.match(SECOND_NOTES.stalled, /stopped responding/);
    assert.equal(r.score, 3);
    assert.equal(store.getItem(KEY), null, 'a stall is not kept as a memory failure past this page');
    // The rest of this page runs the first alone, still said as a stall.
    await det.runAiSignal(new Blob([]));
    assert.equal(made[1].posted[0].skip, 'stalled');
    fire('pagehide', { persisted: false });
  });
  await withPage(store, async (det) => {
    const made = fakeWorkers(both);
    await det.runAiSignal(new Blob([]));
    assert.equal(made[0].posted[0].skip, '', 'after a reload both models are tried again');
  });
});

test('a worker crash with a memory error during the second model is still the memory note', async () => {
  const store = fakeSession();
  await withPage(store, async (det) => {
    fakeWorkers((m, w) => { started(m, w); w.onerror({ message: 'Out of memory' }); });
    const r = await det.runAiSignal(new Blob([]));
    assert.equal(r.onlyFirst, 'memory');
    assert.equal(r.note, SECOND_NOTES.memory);
    assert.equal(store.getItem(KEY), '1');
  });
});
