// A point drag or an aim moves at once, but its reanalysis and drawing wait
// for the next animation frame: many pointer moves in one frame do one run.
// A drag that ends (release, cancel, second finger, lost focus, new photo)
// drops the waiting frame, so its own full analysis is the only one and
// nothing runs later. The pointer code is lifted from src/app.js and run
// against a stub canvas, as in test/touch-marking.test.js.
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

const listeners = () => {
  const on = {};
  return {
    addEventListener: (t, f) => { (on[t] ||= []).push(f); },
    fire(t, e) { for (const f of on[t] || []) f({ type: t, preventDefault() {}, ...e }); },
  };
};

// One shadow mark from (100, 100) to (300, 300) on a 1000 x 1000 photo at
// scale 1. Frames run by hand with `frame`, timers with `tick`.
function makeCanvas() {
  const code = [
    slice('function zoomAt(sx, sy, f) {', '\n}\n'),
    slice('let drag = null;', "window.addEventListener('blur', () => { if (drag || pointers.size) abandonGesture(); });"),
    slice('function cancelPointDrag(d = drag) {', '\n}\n'),
    slice('function keepInView(', '\n}\n'),
  ].join('\n');
  const env = {
    canvas: Object.assign(listeners(), {
      classList: { add() {}, remove() {}, toggle() {} },
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      setPointerCapture() {},
    }),
    window: listeners(),
    ui: { mark: true },
    state: {
      img: {}, w: 1000, h: 1000, pending: null, selected: null, activeGroup: 0, hover: null, mouse: null, mode: 'shadows',
      view: { scale: 1, tx: 0, ty: 0 },
      constraints: [{ a: { x: 100, y: 100 }, b: { x: 300, y: 300 } }],
      groups: [], reflections: [],
    },
    frames: new Map(),
    nextFrame: 1,
    timers: [],
    // Where the point was at each call, and the loupe at each draw.
    reanalyses: [], analyses: [], draws: [],
    // Whether each reanalysis and analysis ran quick (no shadow conflict search).
    quick: [], analysesQuick: [],
    commits: [], said: [], added: [],
  };
  const api = new Function('env', `
    const { canvas, ui, state } = env;
    const window = env.window;
    const requestAnimationFrame = (f) => { const id = env.nextFrame++; env.frames.set(id, f); return id; };
    const cancelAnimationFrame = (id) => { env.frames.delete(id); };
    const setTimeout = (f, ms) => { env.timers.push({ f, ms }); return env.timers.length; };
    const clearTimeout = (id) => { if (env.timers[id - 1]) env.timers[id - 1].f = null; };
    let loupe = null, autoFit = true, framedBox = null, quickRun = false;
    const $ = () => ({ textContent: '' });
    const at = () => ({ ...state.constraints[0].a });
    const draw = () => env.draws.push(loupe && { ...loupe });
    const reanalyze = () => { env.reanalyses.push(at()); env.quick.push(quickRun); draw(); };
    const analyze = () => { env.analyses.push(at()); env.analysesQuick.push(quickRun); draw(); };
    const markLists = () => {}, renderGroupList = () => {}, hideKeyCursor = () => {}, setLinesHint = () => {};
    const announce = (s) => env.said.push(s);
    const zoomFloor = () => 0.02;
    const stopViewAnim = () => {};
    const viewMoved = () => { autoFit = false; framedBox = null; };
    const visibleRect = () => ({ x: 0, y: 0, w: 1000, h: 1000 });
    const document = { elementFromPoint: () => canvas };
    const toImage = (x, y) => ({ x: (x - state.view.tx) / state.view.scale, y: (y - state.view.ty) / state.view.scale });
    const toScreen = (p) => ({ x: p.x * state.view.scale + state.view.tx, y: p.y * state.view.scale + state.view.ty });
    const pointRef = (hit) => state.constraints[hit.i];
    const hitTest = (x, y, r = 12) => {
      for (const which of ['a', 'b']) {
        const q = toScreen(state.constraints[0][which]);
        if (Math.hypot(q.x - x, q.y - y) <= r) return { kind: 'shadow', i: 0, which };
      }
      return null;
    };
    const takeMarks = () => JSON.stringify(state.constraints);
    const refine = (p) => ({ x: Math.round(p.x), y: Math.round(p.y) });
    const commit = (before, label) => env.commits.push(label);
    const markId = () => 'S1';
    const addPoint = (p) => env.added.push(p);
    ${code}
    return { get drag() { return drag; }, get loupe() { return loupe; }, cancelPointDrag, dropGesture };
  `)(env);
  const ev = (id, x, y, extra = {}) => ({ pointerId: id, clientX: x, clientY: y, pointerType: 'touch', button: 0, buttons: 1, ctrlKey: false, ...extra });
  const c = env.canvas;
  // Every frame waiting now runs, as the browser would before the next paint.
  const frame = () => {
    const fs = [...env.frames.values()];
    env.frames.clear();
    for (const f of fs) f();
  };
  const counts = () => ({ reanalyses: env.reanalyses.length, analyses: env.analyses.length, draws: env.draws.length });
  return {
    env, api, s: env.state, frame, counts,
    down: (id, x, y, extra) => c.fire('pointerdown', ev(id, x, y, extra)),
    move: (id, x, y, extra) => c.fire('pointermove', ev(id, x, y, extra)),
    up: (id, x, y, extra) => c.fire('pointerup', ev(id, x, y, { buttons: 0, ...extra })),
    cancel: (id, x, y) => c.fire('pointercancel', ev(id, x, y, { buttons: 0 })),
    tick: () => { for (const t of env.timers.splice(0)) t.f?.(); },
  };
}

const A = { x: 100, y: 100 };

// Presses the point and drags it past the slop to (150, 100), no frame yet.
function grab(k) {
  k.down(1, 100, 100);
  k.move(1, 150, 100);
  assert.equal(k.api.drag.kind, 'point');
  assert.deepEqual(k.s.constraints[0].a, { x: 150, y: 100, px: 1 });
}

test('many moves in one frame move the point at once and reanalyse once, at the last spot', () => {
  const k = makeCanvas();
  grab(k);
  const n = k.env.draws.length; // the press drew
  for (let x = 151; x <= 170; x++) k.move(1, x, 100);
  assert.deepEqual(k.s.constraints[0].a, { x: 170, y: 100, px: 1 }, 'the point is where the finger is');
  assert.deepEqual(k.api.loupe, { x: 170, y: 100 }, 'the loupe follows at once');
  assert.equal(k.env.reanalyses.length, 0, 'nothing heavy runs inside the moves');
  assert.equal(k.env.frames.size, 1, 'one frame asked for');
  k.frame();
  assert.deepEqual(k.env.reanalyses, [{ x: 170, y: 100, px: 1 }]);
  assert.deepEqual(k.env.quick, [true], 'the frame reanalyses quick');
  assert.deepEqual(k.env.draws.slice(n), [{ x: 170, y: 100 }], 'reanalyze draws, loupe included, once');
  k.frame();
  assert.equal(k.env.reanalyses.length, 1, 'an empty frame does nothing');
});

test('moves over several frames reanalyse once per frame', () => {
  const k = makeCanvas();
  grab(k);
  k.frame();
  for (let f = 1; f <= 3; f++) {
    k.move(1, 150 + f * 10, 100);
    k.move(1, 150 + f * 10, 100 + f);
    k.frame();
  }
  assert.deepEqual(k.env.reanalyses, [{ x: 150, y: 100, px: 1 }, { x: 160, y: 101, px: 1 }, { x: 170, y: 102, px: 1 }, { x: 180, y: 103, px: 1 }]);
});

test('a release with a frame waiting analyses once, at the drop, and nothing after', () => {
  const k = makeCanvas();
  grab(k);
  k.move(1, 180, 120);
  const before = k.counts();
  k.up(1, 180, 120);
  assert.equal(k.env.frames.size, 0, 'the waiting frame is dropped');
  assert.deepEqual(k.env.analyses, [{ x: 180, y: 120 }], 'one full analysis with the final position');
  assert.deepEqual(k.env.analysesQuick, [false], 'the release runs the conflict search');
  assert.deepEqual(k.env.commits, ['S1 moved']);
  k.frame();
  assert.equal(k.env.reanalyses.length, before.reanalyses, 'no late reanalysis');
});

test('a cancelled drag puts the point back and no late frame brings the dragged spot back', () => {
  for (const how of ['pointercancel', 'Esc', 'window blur']) {
    const k = makeCanvas();
    grab(k);
    k.move(1, 200, 160);
    if (how === 'pointercancel') k.cancel(1, 200, 160);
    else if (how === 'Esc') assert.equal(k.api.cancelPointDrag(), true);
    else k.env.window.fire('blur', {});
    assert.deepEqual(k.s.constraints[0].a, A, `${how}: back where it was`);
    assert.equal(k.env.frames.size, 0, `${how}: the waiting frame is dropped`);
    assert.deepEqual(k.env.analyses, [A], `${how}: analysed once, with the point put back`);
    k.frame();
    assert.equal(k.env.reanalyses.length, 0, `${how}: no stale reanalysis`);
    assert.deepEqual(k.s.constraints[0].a, A, how);
    assert.deepEqual(k.env.commits, [], how);
    // The release that may follow finds nothing to do.
    k.up(1, 200, 160);
    k.frame();
    assert.deepEqual(k.env.analyses, [A], how);
    assert.deepEqual(k.env.added, [], how);
  }
});

test('a second finger mid drag keeps the move as one analysed step, with no frame after', () => {
  const k = makeCanvas();
  grab(k);
  k.move(1, 190, 140);
  k.down(2, 600, 600);
  assert.equal(k.api.drag.kind, 'pinch');
  assert.equal(k.env.frames.size, 0);
  assert.deepEqual(k.env.analyses, [{ x: 190, y: 140 }]);
  assert.deepEqual(k.env.commits, ['S1 moved']);
  k.frame();
  assert.equal(k.env.reanalyses.length, 0);
});

test('a new photo mid drag drops the waiting frame', () => {
  const k = makeCanvas();
  grab(k);
  const before = k.counts();
  k.api.dropGesture();
  assert.equal(k.env.frames.size, 0);
  k.frame();
  assert.deepEqual(k.counts(), before);
  assert.equal(before.reanalyses, 0);
});

test('a stale frame from an ended drag does nothing during the next one', () => {
  const k = makeCanvas();
  grab(k);
  const stale = [...k.env.frames.values()][0];
  k.up(1, 150, 100);
  k.down(1, 150, 100);
  k.move(1, 120, 130);
  const n = k.env.reanalyses.length;
  stale(); // as if the browser ran it after all
  k.frame();
  assert.deepEqual(k.env.reanalyses.slice(n), [{ x: 120, y: 130, px: 1 }], 'only the new drag\'s frame, once');
});

test('the loupe while aiming follows at once and redraws once per frame', () => {
  const k = makeCanvas();
  k.down(1, 500, 500);
  k.tick(); // held: aim
  assert.equal(k.api.drag.kind, 'aim');
  const n = k.env.draws.length;
  for (let x = 501; x <= 520; x++) k.move(1, x, 500);
  assert.deepEqual(k.api.loupe, { x: 520, y: 500 });
  assert.equal(k.env.draws.length, n, 'no drawing inside the moves');
  k.frame();
  assert.deepEqual(k.env.draws.slice(n), [{ x: 520, y: 500 }]);
  k.move(1, 530, 510);
  k.up(1, 530, 510);
  assert.equal(k.env.frames.size, 0, 'the release drops the waiting frame');
  assert.deepEqual(k.env.added, [{ x: 530, y: 510 }], 'the point goes where the aim ended');
  const after = k.env.draws.length;
  k.frame();
  assert.equal(k.env.draws.length, after, 'no draw after the release');
  assert.equal(k.env.reanalyses.length, 0);
});

test('the pointermove handler leaves reanalysis and the aim\'s drawing to the frame', () => {
  const move = slice("canvas.addEventListener('pointermove'", '\n});\n');
  assert.doesNotMatch(move, /reanalyze\(\)/);
  const aim = move.slice(move.indexOf("drag?.kind === 'aim'"), move.indexOf("drag?.kind === 'point'"));
  assert.doesNotMatch(aim, /draw\(\)/);
});
