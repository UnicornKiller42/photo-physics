// Opening a new photo gives up on the old photo's AI check instead of waiting
// for it: a queued check never starts, a running one stops at its next safe
// point (between views, between the models), the worker keeps its loaded
// models, and the page never hands the old check's progress or result to
// anyone. Fake sessions, workers, storage and clock: no model or ONNX runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { jobRunner, SECOND_HELPERS, FEATURE_DIM } from '../src/detector.js';
import { secondModel, SG_DIM } from '../src/siglip.js';

const KEY = 'photo-physics-ai-second';
const yieldTurn = () => new Promise((r) => setImmediate(r));
const flush = async (n = 20) => { for (let i = 0; i < n; i++) await yieldTurn(); };
async function until(cond, what) {
  for (let i = 0; i < 500; i++) {
    if (cond()) return;
    await yieldTurn();
  }
  assert.fail(`timed out waiting for ${what}`);
}

// ---------- worker side: jobRunner with a fake model ----------

const probe = { threshold: 0, intercept: 1, mean: new Float64Array(FEATURE_DIM), scale: new Float64Array(FEATURE_DIM).fill(1), coef: new Float64Array(FEATURE_DIM) };
const OUT = () => ({ cls6: { data: new Float32Array(384) }, cls9: { data: new Float32Array(384) }, cls12: { data: new Float32Array(384) }, logits: { data: new Float32Array([0.5]) } });

// A gate a test can close: runs wait at it until opened.
function gateable() {
  let open = true;
  let waiters = [];
  return {
    close() { open = false; },
    open() { open = true; const w = waiters; waiters = []; for (const f of w) f(); },
    wait() { return open ? Promise.resolve() : new Promise((r) => waiters.push(r)); },
  };
}

/** A worker-side kit: fake session(s), decoder and post; `two` adds the real src/siglip.js second model. */
function kit({ two = false, onPause = () => {} } = {}) {
  const first = gateable();
  const second = gateable();
  const k = { posts: [], decoded: [], runs: 0, secondRuns: 0, released: [], pauses: 0, first, second };
  const ort = { Tensor: class { constructor(type, data, dims) { this.data = data; this.dims = dims; } } };
  const session = { inputNames: ['pixel_values'], run: async () => { k.runs++; await first.wait(); return OUT(); }, release: async () => { k.released.push('first'); } };
  const sgSession = { inputNames: ['pixel_values'], run: async () => { k.secondRuns++; await second.wait(); return { features: { data: new Float32Array(SG_DIM) } }; }, release: async () => { k.released.push('second'); } };
  const sgProbe = { threshold: 0, intercept: 0, mean: new Float64Array(SG_DIM), scale: new Float64Array(SG_DIM).fill(1), coef: new Float64Array(SG_DIM), fusion: { r4_mean: 0, r4_sd: 1, sg2_mean: 0, sg2_sd: 1 } };
  k.s = {
    ort, session, probe, cached: true, saved: true, tight: false, note: '',
    second: two ? { sg: secondModel(SECOND_HELPERS), probe: sgProbe, session: sgSession, failed: '', here: false } : null,
    reopen: async () => { throw new Error('nothing was released'); },
  };
  k.sgSession = sgSession;
  k.deps = {
    post: (m) => k.posts.push(m),
    sharedSession: () => ({ fresh: false, ready: Promise.resolve(k.s) }),
    // A small photo: preprocessing stays cheap.
    pixels: async (blob) => { k.decoded.push(blob.name); return { data: new Uint8ClampedArray(400 * 400 * 4).fill(128), w: 400, h: 400, ow: 400, oh: 400 }; },
    pause: async () => { k.pauses++; onPause(k); await yieldTurn(); },
    now: () => 0,
  };
  k.of = (id) => k.posts.filter((m) => m.id === id);
  return k;
}

const job = (id) => ({ id, blob: { name: `photo ${id}` }, base: 'https://example.test/', skip: '', tight: false });

test('a queued check never starts once a newer one is asked for, and the newest one runs', async () => {
  const k = kit();
  const take = jobRunner(k.deps);
  k.first.close();
  take(job(1));
  await until(() => k.runs === 1, 'the first check to be in its first view');
  const mark = k.posts.length;
  take(job(2));
  const done = take(job(3));
  k.first.open();
  await done;
  assert.deepEqual(k.decoded, ['photo 1', 'photo 3'], 'the queued photo is never decoded');
  assert.deepEqual(k.of(2), [{ id: 2, type: 'cancelled', started: false }], 'the queued check only says it was dropped');
  assert.equal(k.runs, 1 + 5, 'the old check stops after the view it was in; the new one runs all five');
  const late = k.posts.slice(mark).filter((m) => m.id === 1);
  assert.deepEqual(late, [{ id: 1, type: 'cancelled', started: true }], 'no progress or result for the old check after the newer request');
  const r = k.of(3).find((m) => m.type === 'result');
  assert.ok(r, 'the newest photo gets its result');
  assert.equal(r.score, 1);
});

test('a check given up on mid-run stops at the next view and the next check still runs', async () => {
  const k = kit();
  const take = jobRunner(k.deps);
  take(job(1));
  await until(() => k.runs === 2, 'two views run');
  k.first.close();
  await until(() => k.runs === 3, 'the third view to start');
  const mark = k.posts.length;
  take({ type: 'cancel', before: 2 });
  k.first.open();
  await take(job(2));
  assert.equal(k.posts.slice(mark).filter((m) => m.id === 1 && m.type !== 'cancelled').length, 0);
  assert.equal(k.of(1).at(-1).type, 'cancelled');
  assert.equal(k.of(1).filter((m) => m.type === 'result').length, 0);
  assert.equal(k.runs, 3 + 5);
  assert.equal(k.of(2).at(-1).type, 'result');
  assert.deepEqual(k.released, [], 'the loaded model is kept, not released or reloaded');
});

test('a check given up on while its views are cut never reaches the model', async () => {
  // The third safe point is between cutting the centre view and the tiles.
  const k = kit({ onPause: (kk) => { if (kk.pauses === 3) take({ type: 'cancel', before: 2 }); } });
  const take = jobRunner(k.deps);
  await take(job(1));
  assert.equal(k.runs, 0);
  assert.deepEqual(k.of(1).map((m) => m.type), ['progress', 'cancelled']);
  await take(job(2));
  assert.equal(k.runs, 5);
  assert.equal(k.of(2).at(-1).type, 'result');
});

test('given up on during the first model\'s last view, the second model never starts and is never marked running', async () => {
  const k = kit({ two: true });
  const take = jobRunner(k.deps);
  take(job(1));
  await until(() => k.runs === 4, 'four views run');
  k.first.close();
  await until(() => k.runs === 5, 'the last view to start');
  take({ type: 'cancel', before: 2 });
  k.first.open();
  await flush();
  assert.equal(k.secondRuns, 0, 'the second model did not run');
  assert.equal(k.of(1).filter((m) => m.second).length, 0, 'the page was never told the second model starts');
  assert.equal(k.of(1).at(-1).type, 'cancelled');
});

test('given up on during the second model, the check says cancelled (no result) and both models stay loaded', async () => {
  const k = kit({ two: true });
  const take = jobRunner(k.deps);
  k.second.close();
  take(job(1));
  await until(() => k.secondRuns === 1, 'the second model to run');
  assert.equal(k.of(1).filter((m) => m.second).length, 1);
  const done = take(job(2));
  k.second.open();
  await done;
  assert.equal(k.of(1).at(-1).type, 'cancelled');
  assert.equal(k.of(1).filter((m) => m.type === 'result').length, 0);
  assert.equal(k.s.second.session, k.sgSession, 'the second session is kept');
  assert.equal(k.s.second.failed, '', 'a cancel is not a failure of the second model');
  assert.deepEqual(k.released, []);
  const r = k.of(2).find((m) => m.type === 'result');
  assert.ok(r.parts, 'the new photo is scored by both models');
});

// ---------- page side: runAiSignal and cancelAiSignal with fake workers ----------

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

// One page load: a fresh copy of the page side, with a fake clock and storage.
async function withPage(store, fn) {
  const saved = Object.fromEntries(NAMES.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  const listeners = {};
  Object.defineProperty(globalThis, 'sessionStorage', { value: store, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: { hidden: false }, configurable: true, writable: true });
  globalThis.addEventListener = (t, f) => (listeners[t] ||= []).push(f);
  const ticks = [];
  globalThis.setInterval = (f) => { const t = { f }; ticks.push(t); return t; };
  globalThis.clearInterval = (t) => { const i = ticks.indexOf(t); if (i >= 0) ticks.splice(i, 1); };
  try {
    await fn(await import(`../src/detector.js?cancel=${Math.random()}`), { ticks });
  } finally {
    for (const n of NAMES) {
      if (saved[n]) Object.defineProperty(globalThis, n, saved[n]);
      else delete globalThis[n];
    }
  }
}

const FIRST = { score: 3, threshold: 1, flagged: true, logit: 3, cached: true, saved: true, note: '', timings: { load: 1, infer: 2 } };
const isCancelled = (err) => err.code === 'cancelled';

test('a newer check rejects the older one as cancelled; its late progress and result reach no one', async () => {
  await withPage(fakeSession(), async (det) => {
    let w0 = null;
    const made = fakeWorkers((m, w) => { w0 = w; });
    const progA = [];
    const progB = [];
    const a = det.runAiSignal(new Blob(['a']), (p) => progA.push(p));
    await flush(2);
    const idA = made[0].posted[0].id;
    w0.onmessage({ data: { id: idA, type: 'progress', stage: 'infer', loaded: 1, total: 5 } });
    assert.equal(progA.length, 1);
    const b = det.runAiSignal(new Blob(['b']), (p) => progB.push(p));
    await assert.rejects(a, isCancelled);
    const idB = made[0].posted[1].id;
    assert.ok(idB > idA, 'the newer job has the larger id, which tells the worker to drop the older');
    // The old check's messages still in flight.
    w0.onmessage({ data: { id: idA, type: 'progress', stage: 'infer', loaded: 2, total: 5 } });
    w0.onmessage({ data: { id: idA, type: 'result', ...FIRST, score: 99 } });
    assert.equal(progA.length, 1, 'no progress after the newer request');
    assert.equal(progB.length, 0, 'the old progress is not the new photo\'s');
    w0.onmessage({ data: { id: idB, type: 'progress', stage: 'infer', loaded: 1, total: 5 } });
    w0.onmessage({ data: { id: idB, type: 'result', ...FIRST } });
    assert.equal((await b).score, 3);
    assert.equal(progB.length, 1);
    assert.equal(made.length, 1, 'one worker throughout');
    assert.equal(made[0].ended, false, 'the worker (and its loaded models) is kept');
  });
});

test('a cancelled second-model run does not leave the memory flag set', async () => {
  const store = fakeSession();
  await withPage(store, async (det) => {
    let w0 = null;
    const made = fakeWorkers((m, w) => { w0 = w; });
    const a = det.runAiSignal(new Blob(['a']));
    await flush(2);
    const idA = made[0].posted[0].id;
    w0.onmessage({ data: { id: idA, type: 'progress', stage: 'infer', loaded: 5, total: 6, second: true, first: FIRST } });
    assert.equal(store.getItem(KEY), '1');
    const b = det.runAiSignal(new Blob(['b']));
    await assert.rejects(a, isCancelled, 'the old photo gets no first-model result either');
    // Still set: the second model is still running in the worker and could still crash it.
    assert.equal(store.getItem(KEY), '1');
    w0.onmessage({ data: { id: idA, type: 'cancelled', started: true } });
    assert.equal(store.getItem(KEY), null, 'cleared once the worker says the abandoned run stopped');
    const idB = made[0].posted[1].id;
    w0.onmessage({ data: { id: idB, type: 'result', ...FIRST, parts: { first: 3, second: 1 } } });
    assert.equal((await b).score, 3);
    assert.equal(store.getItem(KEY), null);
  });
});

test('a dropped queued check leaves a kept out-of-memory flag alone', async () => {
  const store = fakeSession();
  store.setItem(KEY, '1');
  await withPage(store, async (det) => {
    let w0 = null;
    const made = fakeWorkers((m, w) => { w0 = w; });
    det.runAiSignal(new Blob(['a'])).catch(() => {});
    await flush(2);
    w0.onmessage({ data: { id: made[0].posted[0].id, type: 'cancelled', started: false } });
    assert.equal(store.getItem(KEY), '1');
  });
});

test('a crash while the abandoned check runs re-sends the newer, unstarted one to a fresh worker', async () => {
  const store = fakeSession();
  await withPage(store, async (det) => {
    const made = fakeWorkers((m, w) => {
      if (made.length === 2) w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, onlyFirst: m.skip } });
    });
    const a = det.runAiSignal(new Blob(['a']));
    await flush(2);
    const w0 = made[0];
    w0.onmessage({ data: { id: w0.posted[0].id, type: 'progress', stage: 'infer', loaded: 5, total: 6, second: true, first: FIRST } });
    const b = det.runAiSignal(new Blob(['b']));
    await assert.rejects(a, isCancelled);
    // The old check's second model takes the worker down before the new one starts.
    w0.onerror({ message: 'Out of memory' });
    const r = await b;
    assert.equal(w0.ended, true);
    assert.equal(made.length, 2);
    assert.equal(made[1].posted[0].id, w0.posted[1].id, 'the same check, sent again');
    assert.equal(made[1].posted[0].skip, 'memory', 'without the second model, which did not fit');
    assert.equal(r.onlyFirst, 'memory');
  });
});

test('a crash during the newer check itself still fails it, as before', async () => {
  await withPage(fakeSession(), async (det) => {
    const made = fakeWorkers(() => {});
    det.runAiSignal(new Blob(['a'])).catch(() => {});
    const b = det.runAiSignal(new Blob(['b']));
    await flush(2);
    const w0 = made[0];
    w0.onmessage({ data: { id: w0.posted[0].id, type: 'cancelled', started: true } });
    w0.onmessage({ data: { id: w0.posted[1].id, type: 'progress', stage: 'infer', loaded: 1, total: 5 } });
    w0.onerror({ message: 'Out of memory' });
    await assert.rejects(b, (err) => err.code === 'memory');
    assert.equal(made.length, 1, 'no retry for a check that had started');
  });
});

test('cancelAiSignal rejects the pending check, tells the worker, and stops the watchdog', async () => {
  await withPage(fakeSession(), async (det, { ticks }) => {
    const made = fakeWorkers(() => {});
    det.cancelAiSignal();
    assert.equal(made.length, 0, 'nothing pending: no worker is made');
    const a = det.runAiSignal(new Blob(['a']));
    await flush(2);
    assert.equal(ticks.length, 1);
    det.cancelAiSignal();
    await assert.rejects(a, isCancelled);
    const msg = made[0].posted[1];
    assert.equal(msg.type, 'cancel');
    assert.ok(msg.before > made[0].posted[0].id);
    assert.equal(ticks.length, 0);
    assert.equal(made[0].ended, false);
  });
});

test('wired end to end: the old photo is dropped mid-run and the new photo\'s result arrives', async () => {
  await withPage(fakeSession(), async (det) => {
    const k = kit();
    const runners = [];
    globalThis.Worker = class {
      constructor() {
        const deps = { ...k.deps, post: (m) => { k.posts.push(m); queueMicrotask(() => this.onmessage?.({ data: m })); } };
        this.take = jobRunner(deps);
        runners.push(this);
      }
      postMessage(m) { queueMicrotask(() => this.take(m)); }
      terminate() { this.ended = true; }
    };
    const progA = [];
    k.first.close();
    const a = det.runAiSignal({ name: 'photo A' }, (p) => progA.push(p));
    await until(() => k.runs === 1, 'the old photo to be in the model');
    const seen = progA.length;
    const b = det.runAiSignal({ name: 'photo B' });
    await assert.rejects(a, isCancelled);
    k.first.open();
    const r = await b;
    assert.equal(r.score, 1);
    assert.equal(progA.length, seen, 'no progress for the old photo after the new one opened');
    assert.equal(k.runs, 1 + 5);
    assert.deepEqual(k.decoded, ['photo A', 'photo B']);
    assert.equal(runners.length, 1);
    assert.ok(!runners[0].ended);
  });
});

// ---------- app side: a new photo gives up on the old photo's check ----------

const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function slice(from, to) {
  const s = app.indexOf(from);
  assert.ok(s >= 0, from);
  return app.slice(s, app.indexOf(to, s) + to.length);
}
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

test('resetAi cancels a check still running for another photo, and only then', async () => {
  const aiState = new Function(`${app.match(/^const ai = \{[^\n]*\};$/m)[0]}\nreturn ai;`);
  let cancels = 0;
  const env = {
    aiOk: true,
    ai: aiState(),
    state: { img: null },
    loadDetector: async () => ({ cancelAiSignal: () => { cancels++; }, modelCached: async () => false }),
  };
  const api = lift(slice('function resetAi(img) {', '\n}\n'), 'resetAi', env);
  const old = { n: 1 };
  const now = { n: 2 };
  env.ai.img = old;
  api.resetAi(now);
  await flush();
  assert.equal(cancels, 0, 'nothing running: nothing to cancel');
  env.ai.img = old;
  env.ai.running = true;
  api.resetAi(old);
  await flush();
  assert.equal(cancels, 0, 'the same photo\'s own run is left alone');
  env.ai.img = old;
  api.resetAi(now);
  await flush();
  assert.equal(cancels, 1);
});
