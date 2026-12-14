// Review of the code around the AI models (no model runs here): which errors
// blame the photo, and what one page tells the next about the second model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pixels } from '../src/detector.js';
import { AI_ERRORS } from '../src/plain.js';

test('a canvas without a context (Safari out of canvas memory) is a memory error, not a bad photo', async () => {
  const bmp = { width: 4, height: 3, closed: 0, close() { this.closed++; } };
  const made = [];
  class OffscreenCanvas {
    constructor(w, h) { this.width = w; this.height = h; made.push(this); }
    getContext() { return null; }
  }
  await assert.rejects(pixels(new Blob([]), { createImageBitmap: async () => bmp, OffscreenCanvas }), (err) => {
    assert.equal(err.code, 'memory');
    assert.equal(err.message, AI_ERRORS.memory);
    assert.notEqual(err.message, AI_ERRORS.image);
    return true;
  });
  assert.equal(bmp.closed, 1);
  assert.deepEqual([made[0].width, made[0].height], [0, 0]);
});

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

async function withPage(store, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'Worker');
  const saved = globalThis.Worker;
  const hadStore = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { value: store, configurable: true });
  try {
    await fn(await import(`../src/detector.js?around=${Math.random()}`));
  } finally {
    if (hadStore) Object.defineProperty(globalThis, 'sessionStorage', hadStore);
    else delete globalThis.sessionStorage;
    if (had) globalThis.Worker = saved;
    else delete globalThis.Worker;
  }
}

const started = (m, w) => w.onmessage({ data: { id: m.id, type: 'progress', stage: 'infer', loaded: 5, total: 6, second: true, first: FIRST } });

test('a download that breaks while the second model loads is not remembered as running out of memory', async () => {
  const store = fakeSession();
  await withPage(store, async (det) => {
    fakeWorkers((m, w) => {
      started(m, w);
      w.onmessage({ data: { id: m.id, type: 'error', code: 'network', fatal: true, onlyFirst: '' } });
    });
    await assert.rejects(det.runAiSignal(new Blob([])), (err) => err.code === 'network');
    assert.equal(store.getItem(KEY), null);
  });
  // After a reload both models are tried again.
  await withPage(store, async (det) => {
    const made = fakeWorkers((m, w) => w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, parts: { first: 3, second: 1 } } }));
    await det.runAiSignal(new Blob([]));
    assert.equal(made[0].posted[0].skip, '');
  });
});

test('a second model that could not start clears the flag; one out of memory keeps it', async () => {
  const store = fakeSession();
  await withPage(store, async (det) => {
    fakeWorkers((m, w) => {
      started(m, w);
      w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, onlyFirst: 'runtime', restart: true } });
    });
    await det.runAiSignal(new Blob([]));
    assert.equal(store.getItem(KEY), null, 'a runtime failure is not a memory failure');
  });
  await withPage(store, async (det) => {
    fakeWorkers((m, w) => {
      started(m, w);
      w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, onlyFirst: 'memory', restart: true } });
    });
    await det.runAiSignal(new Blob([]));
    assert.equal(store.getItem(KEY), '1');
  });
});
