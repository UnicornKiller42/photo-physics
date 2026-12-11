// Two ways the summary could stay held too long. A slide whose release never
// comes (iOS Safari can send pointercancel before the slider's input events)
// ends on its own after a second without input. An AI run's hold on the
// summary is that run's own: a new photo frees it, and a late end of an old
// photo's run never frees a hold a newer run has taken. The app.js pieces are
// lifted from its source and run on a fake clock.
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

function clock() {
  const c = { now: 0, timers: [] };
  c.setTimeout = (f, ms = 0) => { const t = { at: c.now + ms, f }; c.timers.push(t); return t; };
  c.clearTimeout = (t) => { const i = c.timers.indexOf(t); if (i >= 0) c.timers.splice(i, 1); };
  c.advance = (ms) => {
    const end = c.now + ms;
    for (;;) {
      c.timers.sort((a, b) => a.at - b.at);
      const t = c.timers[0];
      if (!t || t.at > end) break;
      c.timers.shift();
      c.now = t.at;
      t.f();
    }
    c.now = end;
  };
  return c;
}

// ---------- 1: a slide whose release never comes ----------

const RELEASE = slice('// Any release ends a slide', '// A context menu that ends a mouse drag');

function slideKit() {
  const c = clock();
  const listeners = {};
  const k = { c, settled: 0, ticks: 0 };
  k.env = {
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout,
    sliding: false,
    window: { addEventListener: (type, f) => (listeners[type] ||= []).push(f) },
    settleQuick: () => { k.settled++; },
    sayHeldTick: () => { k.ticks++; },
  };
  lift(RELEASE, '', k.env);
  k.fire = (type, e = {}) => { for (const f of listeners[type] || []) f({ type, ...e }); };
  const range = { type: 'range' };
  // The slider's own input handler sets sliding; the window's runs after it.
  k.input = () => { k.env.sliding = true; k.fire('input', { target: range }); };
  return k;
}

test('a slide whose release never came ends after a second without input, once', () => {
  const k = slideKit();
  // iOS: the pointercancel first, then the slider's input events.
  k.fire('pointercancel');
  k.c.advance(0);
  const settled = k.settled;
  const ticks = k.ticks;
  k.input();
  k.c.advance(500);
  k.input();
  k.c.advance(900);
  assert.equal(k.env.sliding, true, 'each input sets the timer again');
  assert.equal(k.settled, settled);
  k.c.advance(200);
  assert.equal(k.env.sliding, false, 'ended a second after the last input');
  assert.equal(k.settled, settled + 1, 'the quick result settles');
  assert.equal(k.ticks, ticks + 1, 'a held tick note is said');
  k.c.advance(5000);
  assert.equal(k.settled, settled + 1, 'never twice');
  assert.equal(k.ticks, ticks + 1);
  assert.equal(k.c.timers.length, 0, 'no timer left');
});

test('a slide still held and moving is never ended', () => {
  const k = slideKit();
  k.input();
  // The value stops changing (the slider is at its end), the finger moves on.
  for (let i = 0; i < 10; i++) {
    k.c.advance(400);
    k.fire('pointermove', { buttons: 1 });
  }
  assert.equal(k.env.sliding, true);
  assert.equal(k.settled, 0);
  // A hover with no button pressed does not keep it.
  k.fire('pointermove', { buttons: 0 });
  k.c.advance(1000);
  assert.equal(k.env.sliding, false);
  assert.equal(k.settled, 1);
});

test('a slide that ends normally clears the timer', () => {
  for (const end of ['pointerup', 'pointercancel', 'blur', 'change']) {
    const k = slideKit();
    k.input();
    if (end === 'change') k.env.sliding = false; // the slider's change handler
    k.fire(end);
    k.c.advance(0);
    const settled = k.settled;
    assert.equal(k.c.timers.length, 0, `${end} clears the timer`);
    k.c.advance(3000);
    assert.equal(k.settled, settled, `${end}: nothing later`);
  }
  // A slide refused mid point drag (sliding stays false) sets no timer, nor
  // does another kind of input.
  const k = slideKit();
  k.fire('input', { target: { type: 'range' } });
  k.env.sliding = true;
  k.fire('input', { target: { type: 'text' } });
  assert.equal(k.c.timers.length, 0);
  // A pointer move outside a slide sets none either.
  k.env.sliding = false;
  k.fire('pointermove', { buttons: 1 });
  assert.equal(k.c.timers.length, 0);
});

test('the fallback leaves the release loop and the slider handlers as they were', () => {
  assert.match(src, /for \(const type of \['pointerup', 'pointercancel', 'blur'\]\) \{\s*window\.addEventListener\(type, \(\) => \{\s*sliding = false;\s*setTimeout\(\(\) => \{ settleQuick\(\); sayHeldTick\(\); \}\);\s*\}, true\);/);
  assert.match(RELEASE, /const SLIDE_IDLE_MS = 1000;/);
});

// ---------- 2: an AI run's hold belongs to that run ----------

const SUMMARY = slice("let summarySaid = '';", '/** The one answer at the top').replace('/** The one answer at the top', '');
const ANNOUNCE = slice('let sayQueue = [];', '\n}\n');

function aiKit() {
  const c = clock();
  const heard = [];
  const region = { set textContent(v) { if (v) heard.push(v); }, get textContent() { return ''; } };
  const stub = { replaceChildren() {}, setAttribute() {}, removeAttribute() {}, hidden: true };
  const img1 = { n: 1 };
  const finishers = [];
  const k = { c, heard, img1, finishers };
  k.ai = { running: false, img: img1, status: 'idle', score: null, error: '', cached: true, stage: '', note: '', auto: true };
  k.env = {
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout,
    $: (id) => (id === 'announce' ? region : stub),
    drag: null, sliding: false, quickRun: false, ui: { mark: false },
    aiOk: true,
    ai: k.ai,
    state: { img: img1, src: 'blob:x' },
    AI_THRESHOLD: 0.5,
    AI_ERRORS: { failed: 'The check failed.' },
    fetch: async () => ({ blob: async () => ({}) }),
    loadDetector: async () => ({ runAiSignal: () => new Promise((res) => { finishers.push(res); }) }),
  };
  k.api = lift([ANNOUNCE, SUMMARY, 'const fmtScore = (s) => s.toFixed(2);', slice('async function runAi() {', '\n}\n')].join('\n'),
    'sayResult, runAi, releaseSummary, held: () => summaryHold', k.env);
  return k;
}
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
const DONE = { score: 0.1, timings: { load: 10, infer: 900 } };

test('a new photo frees the summary from the old photo\'s AI run', async () => {
  const k = aiKit();
  const old = k.api.runAi();
  await flush();
  assert.ok(k.api.held(), 'the run on its own holds the summary');
  // A new photo opens (loadImage) while the old run goes on.
  const img2 = { n: 2 };
  k.env.state.img = img2;
  k.api.releaseSummary();
  k.api.sayResult('The new photo.');
  k.c.advance(700);
  assert.deepEqual(k.heard, ['The new photo.'], 'said at once, not after the old run');
  k.finishers[0](DONE);
  await old;
  k.c.advance(20000);
  assert.deepEqual(k.heard, ['The new photo.'], 'the old run says nothing about the new photo');
  // loadImage frees it before the new photo's AI check is reset.
  assert.match(slice('function loadImage(url', '\n}\n'), /summarySaid = '';\n(\s*\/\/[^\n]*\n)*\s*releaseSummary\(\);\n\s*resetAi\(img\);/);
});

test('a late end of the old run does not free the new run\'s hold', async () => {
  const k = aiKit();
  const old = k.api.runAi();
  await flush();
  const img2 = { n: 2 };
  k.env.state.img = img2;
  k.api.releaseSummary();
  // The new photo's own run on its own starts before the old one ends.
  k.ai.running = false;
  k.ai.auto = true;
  k.ai.img = img2;
  const mine = k.api.runAi();
  await flush();
  const hold = k.api.held();
  assert.ok(hold);
  k.api.sayResult('The new photo.');
  k.finishers[0](DONE);
  await old;
  assert.equal(k.api.held(), hold, 'the old run leaves the new hold alone');
  k.c.advance(5000);
  assert.deepEqual(k.heard, [], 'still held');
  // The old run's 15 s cap was cleared with its hold: only the new run's counts.
  k.finishers[1](DONE);
  await mine;
  assert.equal(k.api.held(), null);
  k.c.advance(1500);
  assert.deepEqual(k.heard, ['AI check: no signs detected, score 0.10.', 'The new photo.']);
});

test('the 15 s cap of an old hold does not free a newer one', () => {
  const k = aiKit();
  const api = lift(SUMMARY, 'holdSummary, releaseSummary, held: () => summaryHold', k.env);
  const a = {};
  const b = {};
  api.holdSummary(a);
  k.c.advance(10000);
  api.holdSummary(b);
  k.c.advance(10000);
  assert.equal(api.held(), b, 'a\'s cap went with it');
  api.releaseSummary(a);
  assert.equal(api.held(), b, 'a stale owner frees nothing');
  k.c.advance(5000);
  assert.equal(api.held(), null, 'b\'s own cap, 15 s after it was taken');
});
