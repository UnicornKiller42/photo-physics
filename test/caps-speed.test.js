// At the mark limits (500 shadows, 200 groups) the app stays quick while a
// point or a slider moves: a slider's many input events do one reanalysis a
// frame, the shadow conflict search waits for the release, labels look only
// at what is near them, and findings name at most 8 marks. The app.js pieces
// are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeShadows } from '../src/solver.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a));
  assert.ok(b > a, `src/app.js contains ${to} after ${after}`);
  return src.slice(a, b + to.length);
}

// Free names not in env become no-op functions, as in marking-interactions.test.js.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

// Attached shadows facing a light at (2000, -2000) on a 4000 x 3000 photo,
// the last one turned round so the set cannot agree.
function attached(n, bad = true) {
  let s = 3;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  return Array.from({ length: n }, (_, i) => {
    const p = { x: rnd() * 4000, y: rnd() * 3000 };
    const d = Math.hypot(2000 - p.x, -2000 - p.y);
    const a = (rnd() - 0.5) * 1.0;
    const ux = (2000 - p.x) / d, uy = (-2000 - p.y) / d;
    let q = { x: p.x + 500 * (ux * Math.cos(a) - uy * Math.sin(a)), y: p.y + 500 * (ux * Math.sin(a) + uy * Math.cos(a)) };
    if (bad && i === n - 1) q = { x: 2 * p.x - q.x, y: 2 * p.y - q.y };
    return { type: 'attached', p, n: q, deg: 5 };
  });
}
const center = { x: 2000, y: 1500 };

// ---------- the solver's quick flag ----------

test('analyzeShadows without the quick flag is as before', () => {
  for (const marks of [attached(40), attached(10), attached(30, false), attached(3)]) {
    const a = analyzeShadows(marks, center);
    assert.deepEqual(analyzeShadows(marks, center, {}), a);
    assert.deepEqual(analyzeShadows(marks, center, { quick: false }), a);
  }
  const bad = analyzeShadows(attached(40), center);
  assert.equal(bad.consistent, false);
  assert.ok(bad.conflict.length >= 2, 'the conflict is searched for');
});

test('quick keeps the verdict and the regions and leaves out only the conflict search', () => {
  for (const marks of [attached(40), attached(10), attached(30, false)]) {
    const full = analyzeShadows(marks, center);
    const quick = analyzeShadows(marks, center, { quick: true });
    const { conflict, outliers, ...rest } = full;
    assert.deepEqual({ ...quick, conflict: undefined, outliers: undefined }, { ...rest, conflict: undefined, outliers: undefined });
    if (full.consistent) assert.deepEqual(quick, full);
    else {
      assert.equal(quick.conflict, null);
      assert.deepEqual(quick.outliers, []);
    }
  }
});

test('with 500 attached shadows in conflict, a quick run takes a fraction of the full one', () => {
  const marks = attached(500);
  const t0 = performance.now();
  const r = analyzeShadows(marks, center, { quick: true });
  const ms = performance.now() - t0;
  assert.equal(r.consistent, false);
  // About 15 ms here; the full search takes about 0.5 s.
  assert.ok(ms < 250, `quick run took ${ms.toFixed(0)} ms`);
});

// ---------- compute(): quick only while moving, with many shadows ----------

function computeKit(constraints, prev, quickRun) {
  const calls = [];
  const state = { w: 4000, h: 3000, constraints, reflections: [], groups: [], shadowResult: prev, auto: null };
  const solverMod = {
    analyzeShadows: (...args) => {
      calls.push(!!args[2].quick);
      return analyzeShadows(...args);
    },
  };
  const code = `${slice('const QUICK_SHADOWS = ', ';\n')}
    let quickRun = ${quickRun};
    ${slice('function quickShadows(sr, prev) {', '\n}\n')}
    ${slice('function compute() {', '\n}\n')}`;
  lift(code, 'compute', { state, solverMod, perspMod: {} }).compute();
  return { state, calls };
}

test('a drag with more than 100 shadows reanalyses quick; the marks named stay those of the last full run', () => {
  const marks = attached(150);
  const full = analyzeShadows(marks, center, { size: 4000 });
  const k = computeKit(marks, full, true);
  assert.deepEqual(k.calls, [true], 'quick asked for');
  const sr = k.state.shadowResult;
  assert.equal(sr.consistent, false);
  assert.equal(sr.quick, true);
  assert.deepEqual(sr.conflict, full.conflict);
  assert.deepEqual(sr.outliers, []);
  // With no conflict found before, every live mark is named.
  const fresh = computeKit(marks, null, true).state.shadowResult;
  assert.deepEqual(fresh.conflict, marks.map((_, i) => i));
});

test('at rest, or with 100 shadows or fewer, compute runs the full search as before', () => {
  const marks = attached(150);
  const rest = computeKit(marks, null, false);
  assert.deepEqual(rest.calls, [false]);
  assert.deepEqual(rest.state.shadowResult, analyzeShadows(marks, center, { size: 4000 }));
  const few = computeKit(attached(100), null, true);
  assert.deepEqual(few.calls, [false]);
  assert.ok(few.state.shadowResult.conflict.length >= 2);
});

// ---------- tolerance sliders: one reanalysis a frame ----------

function slideKit() {
  const env = {
    frames: new Map(), next: 1, runs: [],
    state: { img: {} },
  };
  env.requestAnimationFrame = (f) => { const id = env.next++; env.frames.set(id, f); return id; };
  env.cancelAnimationFrame = (id) => { env.frames.delete(id); };
  const code = `let quickRun = false;
    const reanalyze = () => runs.push(quickRun);
    ${slice('function reanalyzeQuick() {', '\n}\n')}
    ${slice('let slideFrame = 0;', '\n}\n', 'function dropSlideFrame() {')}`;
  const api = lift(code, 'slideSoon, dropSlideFrame', env);
  const frame = () => { const fs = [...env.frames.values()]; env.frames.clear(); fs.forEach((f) => f()); };
  return { env, api, frame };
}

test('many slider input events in one frame reanalyse once, quick', () => {
  const k = slideKit();
  const range = { isConnected: true };
  for (let i = 0; i < 20; i++) k.api.slideSoon(range);
  assert.equal(k.env.runs.length, 0, 'nothing heavy inside the events');
  assert.equal(k.env.frames.size, 1);
  k.frame();
  assert.deepEqual(k.env.runs, [true]);
  k.frame();
  assert.equal(k.env.runs.length, 1, 'an empty frame does nothing');
});

test('nothing runs after the slide ends, the slider leaves the page or the photo goes', () => {
  const k = slideKit();
  const range = { isConnected: true };
  k.api.slideSoon(range);
  k.api.dropSlideFrame();
  assert.equal(k.env.frames.size, 0);
  k.frame();
  k.api.slideSoon(range);
  range.isConnected = false;
  k.frame();
  k.api.slideSoon({ isConnected: true });
  k.env.state.img = null;
  k.frame();
  assert.deepEqual(k.env.runs, []);
});

test('the sliders go through the frame, and their change runs the full reanalysis before the step', () => {
  // Both lists make their sliders with toleranceRow.
  assert.equal(src.match(/toleranceRow\(list, id, k, '/g).length, 2);
  const body = slice('function toleranceRow(', "range.addEventListener('focus'");
  assert.match(body, /addEventListener\('input', \(\) => \{[^}]*slideSoon\(range\);\n {2}\}\);/);
  assert.doesNotMatch(body.slice(0, body.indexOf("'change'")), /reanalyze\(\)/);
  assert.match(body, /addEventListener\('change', \(\) => \{ sliding = false; dropSlideFrame\(\); reanalyze\(\); commit\(/);
  assert.match(slice('function dropGesture() {', '\n}\n'), /dropSlideFrame\(\);/, 'another photo drops a waiting slide frame');
});

// ---------- labels: a grid gives the same places ----------

function labelRun(code, n, W, H, seed) {
  const out = [];
  const ctx = { globalAlpha: 1, measureText: (t) => ({ width: t.length * 7 }), beginPath() {}, roundRect: (x, y, w) => out.push([x, y, w]), fill() {}, fillText() {} };
  const api = new Function('ctx', 'MONO', `${code}
    return { run(n, W, H, rnd) {
      tagQueue = []; tagBounds = { x: 0, y: 0, w: W, h: H }; tagArea = { w: W, h: H };
      blockAt(W - 120, 10, 100, 14);
      for (let i = 0; i < n; i++) {
        const s = { x: rnd() * W, y: rnd() * H };
        const o = { x: s.x + 20, y: s.y - 30 };
        markAt(s, 6); markAt(o, 6); tag(o, 'S' + (i + 1), '#fff');
      }
      for (let i = 0; i < 4; i++) tagQueue.push({ label: { x: rnd() * W, y: rnd() * H, w: 40, lo: { x: 4, y: 12 }, hi: { x: W - 50, y: H - 4 }, draw() {} }, mark: tagQueue[2] });
      placeLabels();
    } };`)(ctx, '12px mono');
  let s = seed;
  const t0 = performance.now();
  api.run(n, W, H, () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296));
  return { out, ms: performance.now() - t0 };
}

test('labels placed with the grid land where checking every mark puts them', () => {
  const grid = slice('let tagBounds = null;', '\n}\n', 'function placeLabels() {');
  // The same code with no grid: every label checks every mark and plate.
  const plain = grid.replace('if (!grid) return (all || []).some(f);', 'return (all || []).some(f);');
  assert.notEqual(plain, grid);
  // The examples hold up to a few dozen labels; 150 and 500 are the limits' range.
  for (const n of [1, 3, 4, 8, 12, 20, 40, 150, 500]) {
    for (const [W, H] of [[390, 700], [1440, 900], [160, 160]]) {
      for (const seed of [1, 42]) {
        assert.deepEqual(labelRun(grid, n, W, H, seed).out, labelRun(plain, n, W, H, seed).out, `${n} labels on ${W}x${H}, seed ${seed}`);
      }
    }
  }
});

// ---------- findings name at most 8 marks ----------

test('a list of more than 8 names ends with how many more', () => {
  const { joinList } = lift(slice('function joinList(', '\n}\n'), 'joinList', {});
  const names = (n) => Array.from({ length: n }, (_, i) => `S${i + 1}`);
  assert.equal(joinList(names(1)), 'S1');
  assert.equal(joinList(names(2)), 'S1 and S2');
  assert.equal(joinList(names(8)), 'S1, S2, S3, S4, S5, S6, S7 and S8');
  assert.equal(joinList(names(9)), 'S1, S2, S3, S4, S5, S6, S7, S8 and 1 more');
  assert.equal(joinList(names(500)), 'S1, S2, S3, S4, S5, S6, S7, S8 and 492 more');
  assert.equal(joinList(names(3), 2), 'S1, S2 and 1 more');
});

test('150 groups On ground that disagree: a short horizon finding that keeps its verdict', () => {
  const groups = Array.from({ length: 150 }, (_, i) => ({ name: `G${i}`, flat: true, segments: [] }));
  const state = {
    constraints: [], reflections: [], groups, groupResults: groups.map(() => null), reflResult: null, shadowResult: null,
    horizonResult: { status: 'bad', groups: groups.map((_, i) => i), outliers: [] },
    file: null, auto: null,
  };
  const code = `${slice('function joinList(', '\n}\n')}\n${slice('function verdictItems() {', '\n}\n')}`;
  const items = lift(code, 'verdictItems', { state, autoItems: () => [], aiItem: () => null, groupBox: () => null }).verdictItems();
  const hz = items.find((x) => x.key === 'hz-bad');
  assert.equal(hz.text, 'Horizon: groups G0, G1, G2, G3, G4, G5, G6, G7 and 142 more cannot all be on the same ground. One of them may not really be level, or may come from another photo.');
});

// ---------- group rows: text written only when it changes ----------

test('the group rows keep their text when it has not changed', () => {
  let writes = 0;
  const row = (t) => {
    let text = t;
    const gtxt = { get textContent() { return text; }, set textContent(v) { writes++; text = v; } };
    return { classList: { toggle() {} }, querySelector: (q) => (q === '.gtxt' ? gtxt : null), gtxt };
  };
  const rows = [row('2 lines'), row('1 line'), row('0 lines')];
  const state = {
    groups: [{ segments: [{}, {}] }, { segments: [{}] }, { segments: [{}, {}, {}] }],
    groupResults: [null, null, null], horizonResult: null, reflResult: null, shadowResult: null, selected: null, activeGroup: 0,
  };
  const $ = (id) => ({ children: id === 'groups' ? rows : [] });
  const { markLists } = lift(slice('function markLists() {', '\n}\n'), 'markLists', { state, $ });
  markLists();
  assert.equal(writes, 1, 'only the row whose count changed');
  assert.equal(rows[2].gtxt.textContent, '3 lines');
  markLists();
  assert.equal(writes, 1);
});

test('a quick result is settled by a full run once nothing is moving', () => {
  const code = slice('function settleQuick() {', '\n}\n');
  const run = (drag, quick) => {
    const env = { full: 0, dropped: 0 };
    new Function('env', 'drag', 'state', `
      const dropSlideFrame = () => { env.dropped++; };
      const reanalyze = () => { env.full++; };
      ${code}
      settleQuick();
    `)(env, drag, { shadowResult: quick === null ? null : { quick } });
    return env;
  };
  assert.deepEqual(run(null, true), { full: 1, dropped: 1 });
  assert.deepEqual(run(null, false), { full: 0, dropped: 0 });
  assert.deepEqual(run(null, null), { full: 0, dropped: 0 });
  assert.deepEqual(run({ kind: 'point' }, true), { full: 0, dropped: 0 }, 'a drag settles at its own end');
  // Any release or blur anywhere asks, after the slider's own change event.
  assert.match(src, /for \(const type of \['pointerup', 'pointercancel', 'blur'\]\) \{\s*window\.addEventListener\(type, \(\) => \{\s*sliding = false;\s*setTimeout\(\(\) => \{ settleQuick\(\); sayHeldTick\(\); \}\);\s*\}, true\);/);
  // Shadows untouched since the last full run keep that result while lines move.
  assert.match(src, /quick && prev && !prev\.quick && key === fullShadowKey \? prev/);
});
