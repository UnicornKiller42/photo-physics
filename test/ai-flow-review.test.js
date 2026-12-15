// Two app-side gaps in the AI flow. resetAi asks the detector whether the
// model is cached; a slow answer for an earlier photo must not set the
// button text for the photo now open. And a worker that goes quiet without an
// error event must not leave the check "running" forever: a generous
// watchdog ends it, so the user can try again. Pieces of app.js are lifted
// from its source and run with stubs; nothing downloads or runs the model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runAiSignal, QUIET_LIMIT } from '../src/detector.js';
import { AI_ERRORS } from '../src/plain.js';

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

// The ai object as app.js declares it.
const aiState = () => new Function(`${src.match(/^const ai = \{[^\n]*\};$/m)[0]}\nreturn ai;`)();

// ---------- 1: a late "is it cached?" answer ----------

function resetKit() {
  const answers = [];
  const env = {
    aiOk: true,
    ai: aiState(),
    state: { img: null },
    autoRuns: 0,
    verdicts: 0,
    loadDetector: async () => ({ modelCached: () => new Promise((res) => { answers.push(res); }) }),
  };
  env.maybeAutoAi = () => { env.autoRuns++; };
  env.renderVerdict = () => { env.verdicts++; };
  const api = lift(slice('function resetAi(img) {', '\n}\n'), 'resetAi', env);
  return { env, api, answers };
}

test('a slow cached answer for the old photo does not set the new photo\'s button', async () => {
  const k = resetKit();
  const img1 = { n: 1 };
  const img2 = { n: 2 };
  k.env.state.img = img1;
  k.api.resetAi(img1);
  await flush();
  k.env.state.img = img2;
  k.api.resetAi(img2);
  await flush();
  assert.equal(k.answers.length, 2);
  // The new photo's answer comes first: cached.
  k.answers[1](true);
  await flush();
  assert.equal(k.env.ai.cached, true);
  assert.equal(k.env.autoRuns, 1, 'the new photo is checked on its own');
  // The old photo's answer comes late and says otherwise.
  k.answers[0](false);
  await flush();
  assert.equal(k.env.ai.cached, true, 'the late answer for the old photo is dropped');
});

test('a second reset of the same photo keeps only its own latest answer', async () => {
  const k = resetKit();
  const img = { n: 1 };
  k.env.state.img = img;
  k.api.resetAi(img);
  await flush();
  k.api.resetAi(img);
  await flush();
  k.answers[1](false);
  await flush();
  k.answers[0](true);
  await flush();
  assert.equal(k.env.ai.cached, false);
  assert.equal(k.env.autoRuns, 0, 'no run on the strength of the stale answer');
});

test('answers in order still apply', async () => {
  const k = resetKit();
  const img = { n: 1 };
  k.env.state.img = img;
  k.api.resetAi(img);
  await flush();
  k.answers[0](false);
  await flush();
  assert.equal(k.env.ai.cached, false);
  assert.equal(k.env.verdicts, 1);
});

// ---------- 2: a worker that goes quiet ----------

// A fake interval clock, a page that can be hidden, and a worker stub whose
// replies each test scripts. The detector keeps one worker between checks.
const ticks = [];
const page = { hidden: false };
const made = [];
let reply = () => {};
function install() {
  const saved = { setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, Worker: globalThis.Worker, document: globalThis.document };
  globalThis.setInterval = (f, ms) => { const t = { f, ms }; ticks.push(t); return t; };
  globalThis.clearInterval = (t) => { const i = ticks.indexOf(t); if (i >= 0) ticks.splice(i, 1); };
  globalThis.document = page;
  globalThis.Worker = class {
    constructor() { this.dead = false; made.push(this); }
    postMessage(m) { reply(this, m); }
    terminate() { this.dead = true; }
  };
  return () => Object.assign(globalThis, saved);
}
// Advances the clock by `secs`, a tick at a time.
function pass(secs) {
  for (let s = 0; s < secs; s += 5) for (const t of [...ticks]) t.f();
}
const say = (w, d) => w.onmessage({ data: d });

test('a worker that never answers is ended after the quiet limit, and the next check starts a new one', async () => {
  const restore = install();
  try {
    let sent = null;
    reply = (w, m) => { sent = { w, m }; };
    const run = runAiSignal(new Blob([]), () => {});
    let err = null;
    run.catch((e) => { err = e; });
    pass(QUIET_LIMIT.start - 5);
    await flush();
    assert.equal(err, null, 'not before the limit');
    pass(5);
    await flush();
    assert.equal(err?.code, 'failed');
    assert.equal(err.message, AI_ERRORS.failed);
    assert.ok(sent.w.dead, 'the quiet worker is ended');
    assert.equal(ticks.length, 0, 'the watchdog stops with it');
    reply = (w, m) => queueMicrotask(() => say(w, { id: m.id, type: 'result', score: 0.3 }));
    assert.equal((await runAiSignal(new Blob([]))).score, 0.3);
    assert.notEqual(made.at(-1), sent.w, 'a fresh worker');
    assert.equal(ticks.length, 0, 'no watchdog left once nothing is pending');
  } finally { restore(); }
});

test('a slow download that still reports progress is never cut off', async () => {
  const restore = install();
  try {
    let w0 = null;
    let id = 0;
    reply = (w, m) => { w0 = w; id = m.id; };
    let err = null;
    const run = runAiSignal(new Blob([]), () => {});
    run.catch((e) => { err = e; });
    say(w0, { id, type: 'progress', stage: 'runtime', loaded: 0, total: 1 });
    // Twenty minutes of download, a chunk just inside each limit.
    for (let i = 0; i < 10; i++) {
      pass(QUIET_LIMIT.runtime - 5);
      say(w0, { id, type: 'progress', stage: 'runtime', loaded: i, total: 10 });
    }
    for (let i = 0; i < 10; i++) {
      pass(QUIET_LIMIT.model - 5);
      say(w0, { id, type: 'progress', stage: 'model', loaded: i, total: 10 });
    }
    // Preparing and scoring report nothing for a while; they get longer.
    say(w0, { id, type: 'progress', stage: 'prepare' });
    pass(QUIET_LIMIT.prepare - 5);
    say(w0, { id, type: 'progress', stage: 'infer' });
    pass(QUIET_LIMIT.infer - 5);
    await flush();
    assert.equal(err, null);
    assert.ok(!w0.dead);
    say(w0, { id, type: 'result', score: 0.7 });
    assert.equal((await run).score, 0.7);
    assert.equal(ticks.length, 0);
  } finally { restore(); }
});

test('time with the page hidden does not count', async () => {
  const restore = install();
  try {
    let w0 = null;
    reply = (w) => { w0 = w; };
    let err = null;
    runAiSignal(new Blob([]), () => {}).catch((e) => { err = e; });
    page.hidden = true;
    pass(3600);
    await flush();
    assert.equal(err, null, 'an hour in the background is not a stall');
    page.hidden = false;
    pass(QUIET_LIMIT.start);
    await flush();
    assert.equal(err?.code, 'failed');
    assert.ok(w0.dead);
  } finally { page.hidden = false; restore(); }
});

test('the watchdog\'s error ends the app\'s run, so the user can try again', async () => {
  const els = {};
  const el = (id) => (els[id] ||= { id, hidden: false, disabled: false, textContent: '', replaceChildren() {}, setAttribute() {}, removeAttribute() {} });
  const env = {
    $: el,
    document: { createElement: () => el(`new${Object.keys(els).length}`) },
    aiOk: true,
    ai: aiState(),
    state: { img: { n: 1 }, src: 'blob:x' },
    AI_THRESHOLD: 0.5,
    AI_ERRORS,
    fetch: async () => ({ blob: async () => ({}) }),
    loadDetector: async () => ({ runAiSignal: async () => { const e = new Error(AI_ERRORS.failed); e.code = 'failed'; throw e; } }),
  };
  const api = lift(`${slice('function renderAiCard() {', '\n}\n')}\n${slice('async function runAi() {', '\n}\n')}`, 'runAi', env);
  await api.runAi();
  assert.equal(env.ai.running, false);
  assert.equal(env.ai.status, 'error');
  assert.equal(env.ai.error, AI_ERRORS.failed);
  assert.equal(els.aiRun.textContent, 'Try again');
  assert.equal(els.aiRun.disabled, false, 'the button works again');
});

// ---------- 3: the first download on mobile data or with Data Saver ----------
// Chromium's navigator.connection says when data costs: then the card's button
// asks first and a second tap downloads. Safari has no navigator.connection.

function dataKit(connection, ai = aiState()) {
  const els = {};
  const el = (id) => (els[id] ||= { id, hidden: false, disabled: false, textContent: '', replaceChildren() {}, append() {}, setAttribute() {}, removeAttribute() {} });
  const env = {
    $: el,
    document: { createElement: () => el(`new${Object.keys(els).length}`), activeElement: null },
    navigator: connection === undefined ? {} : { connection },
    aiOk: true,
    ai,
    state: { img: { n: 1 }, src: 'blob:x' },
    AI_ERRORS,
    said: [],
    downloads: 0,
    // A clock the tests move: two taps in quick succession are one double tap.
    clock: 0,
    Date: { now: () => env.clock },
    announce: (t) => env.said.push(t),
    fetch: async () => ({ blob: async () => ({}) }),
    loadDetector: async () => ({ runAiSignal: async () => { env.downloads++; return { score: 0.1, threshold: 0.5, flagged: false, timings: { load: 0, infer: 10 } }; } }),
  };
  const code = [
    src.match(/^const aiSize = [^\n]*$/m)[0],
    src.match(/^const dataCost = [^\n]*$/m)[0],
    slice('function renderAiCard() {', '\n}\n'),
    slice('async function runAi() {', '\n}\n'),
  ].join('\n');
  return { env, els, api: lift(code, 'runAi', env) };
}

test('on mobile data the first tap asks, about 200 MB, and the second downloads', async () => {
  const k = dataKit({ type: 'cellular', saveData: false });
  await k.api.runAi();
  assert.equal(k.env.downloads, 0, 'nothing downloads yet');
  assert.equal(k.env.ai.running, false);
  assert.equal(k.els.aiRun.textContent, 'Download about 200 MB on mobile data?');
  assert.equal(k.els.aiRun.disabled, false, 'the button waits for the second tap');
  assert.match(k.env.said[0], /^Download about 200 MB on mobile data\? Press it again/);
  k.env.clock += 1000;
  await k.api.runAi();
  assert.equal(k.env.downloads, 1);
  assert.equal(k.env.ai.status, 'done');
  assert.equal(k.env.ai.dataAsk, '');
  // Asked once: another photo's first check does not ask again.
  k.env.ai.status = 'idle';
  k.env.ai.cached = false;
  k.env.state.img = { n: 2 };
  await k.api.runAi();
  assert.equal(k.env.downloads, 2);
});

test('with Data Saver on it asks too, and names the part still missing', async () => {
  const ai = aiState();
  ai.more = 96;
  const k = dataKit({ type: 'wifi', saveData: true }, ai);
  await k.api.runAi();
  assert.equal(k.env.downloads, 0);
  assert.equal(k.els.aiRun.textContent, 'Download about 96 MB more with Data Saver on?');
});

test('on Wi-Fi, in Safari (no navigator.connection), or once cached, nothing asks', async () => {
  for (const c of [{ type: 'wifi', saveData: false }, undefined, {}]) {
    const k = dataKit(c);
    await k.api.runAi();
    assert.equal(k.env.downloads, 1, `downloads at once with ${JSON.stringify(c)}`);
    assert.deepEqual(k.env.said.filter((t) => t.startsWith('Download')), []);
  }
  const ai = aiState();
  ai.cached = true;
  const k = dataKit({ type: 'cellular' }, ai);
  await k.api.runAi();
  assert.equal(k.env.downloads, 1, 'the model is on this device already');
});

test('a new photo puts the button back to Check now; the finding asks in the same words', () => {
  assert.match(slice('function resetAi(img) {', '\n}\n'), /ai\.dataAsk = '';/);
  assert.ok(src.includes("action: { label: ai.dataAsk || `Check now, ${aiSize()}`, run: runAi }"));
});
