// The canvas gestures: pan, pinch, touch and hold to aim, and point drags.
// src/app.js runs against the page, so its pointer code is lifted from the
// source and run against a stub canvas: a right click or a lost release, a
// pinch with both fingers on one spot, a third finger, a zoom during a pan,
// Clear all during a point drag, and one finger left after a pinch.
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
    on,
    addEventListener: (t, f) => { (on[t] ||= []).push(f); },
    fire(t, e) { for (const f of on[t] || []) f({ type: t, preventDefault() {}, ...e }); },
  };
};

// The pointer code with stand-ins around it. Points are hit within 12 px of
// the one shadow mark's ends; the view is a plain scale and offset.
function makeCanvas({ mark = true } = {}) {
  const code = [
    slice('function zoomAt(sx, sy, f) {', '\n}\n'),
    slice('let drag = null;', "window.addEventListener('blur', () => { if (drag || pointers.size) abandonGesture(); });"),
    slice('function cancelPointDrag(d = drag) {', '\n}\n'),
    slice('function keepInView(', '\n}\n'),
  ].join('\n');
  const env = {
    canvas: Object.assign(listeners(), {
      classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle() {} },
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      setPointerCapture() {},
    }),
    window: listeners(),
    ui: { mark },
    state: {
      img: {}, w: 1000, h: 1000, pending: null, selected: null, activeGroup: 0, hover: null, mouse: null,
      view: { scale: 1, tx: 0, ty: 0 },
      constraints: [{ a: { x: 100, y: 100 }, b: { x: 300, y: 300 } }],
      groups: [], reflections: [],
    },
    added: [],
    commits: [],
    stops: 0,
  };
  const s = env.state;
  const make = new Function('env', `
    const { canvas, ui, state } = env;
    const window = env.window;
    let loupe = null, autoFit = true, framedBox = null;
    // Frames are queued and never run here: the stubs draw and analyse nothing.
    const requestAnimationFrame = () => 1, cancelAnimationFrame = () => {};
    const $ = () => ({ textContent: '' });
    const draw = () => {}, markLists = () => {}, renderGroupList = () => {}, hideKeyCursor = () => {};
    const analyze = () => {}, reanalyze = () => {}, announce = () => {}, setLinesHint = () => {};
    const visibleRect = () => ({ x: 0, y: 0, w: 1000, h: 1000 });
    const zoomFloor = () => 0.02;
    const stopViewAnim = () => { env.stops++; };
    const viewMoved = () => { autoFit = false; framedBox = null; };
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
    const refine = (p) => p;
    const commit = (before, label) => env.commits.push(label);
    const markId = () => 'S1';
    const addPoint = (p) => env.added.push(p);
    ${code}
    return { get drag() { return drag; }, pointers, zoomAt };
  `);
  const api = make(env);
  const ev = (id, x, y, extra = {}) => ({ pointerId: id, clientX: x, clientY: y, pointerType: 'touch', button: 0, buttons: 1, ctrlKey: false, ...extra });
  const c = env.canvas;
  return {
    env, s, api,
    down: (id, x, y, extra) => c.fire('pointerdown', ev(id, x, y, extra)),
    move: (id, x, y, extra) => c.fire('pointermove', ev(id, x, y, extra)),
    up: (id, x, y, extra) => c.fire('pointerup', ev(id, x, y, { buttons: 0, ...extra })),
  };
}

const mouse = { pointerType: 'mouse' };

test('a right or middle click, or Ctrl+click, neither pans nor places a point', () => {
  for (const extra of [{ button: 2, buttons: 2 }, { button: 1, buttons: 4 }, { button: 0, ctrlKey: true }]) {
    const k = makeCanvas();
    k.down(1, 500, 500, { ...mouse, ...extra });
    assert.equal(k.api.drag, null);
    k.move(1, 600, 600, { ...mouse, buttons: 0 });
    k.up(1, 600, 600, { ...mouse, button: extra.button });
    assert.deepEqual(k.s.view, { scale: 1, tx: 0, ty: 0 });
    assert.deepEqual(k.env.added, []);
  }
  // A plain click still places one.
  const k = makeCanvas();
  k.down(1, 500, 500, mouse);
  k.up(1, 500, 500, mouse);
  assert.deepEqual(k.env.added, [{ x: 500, y: 500 }]);
});

test('a mouse release lost to a context menu ends the pan, and the hover does not move the photo', () => {
  const k = makeCanvas();
  k.down(1, 500, 500, mouse);
  k.move(1, 520, 500, mouse);
  assert.equal(k.s.view.tx, 20);
  // The menu takes the release; the mouse then moves with no button held.
  k.env.canvas.fire('contextmenu', {});
  assert.equal(k.api.drag, null);
  k.move(1, 700, 700, { ...mouse, buttons: 0 });
  assert.equal(k.s.view.tx, 20);
  assert.deepEqual(k.env.added, []);

  // No contextmenu event at all: the buttonless move alone ends it.
  const m = makeCanvas();
  m.down(1, 500, 500, mouse);
  m.move(1, 700, 700, { ...mouse, buttons: 0 });
  assert.equal(m.api.drag, null);
  assert.deepEqual(m.s.view, { scale: 1, tx: 0, ty: 0 });
  m.up(1, 700, 700, mouse);
  assert.deepEqual(m.env.added, [], 'a late release places nothing');
});

// The release lost: the point goes back and no step is saved, as with Esc.
test('a point dragged with the mouse goes back, with no step, when the release is lost', () => {
  for (const lose of [
    (k) => k.env.canvas.fire('contextmenu', {}),
    (k) => k.env.window.fire('blur', {}),
    (k) => k.move(1, 160, 160, { ...mouse, buttons: 0 }),
    (k) => k.env.canvas.fire('lostpointercapture', { pointerId: 1, clientX: 150, clientY: 150, pointerType: 'mouse' }),
  ]) {
    const k = makeCanvas();
    k.down(1, 102, 102, mouse);
    assert.equal(k.api.drag.kind, 'point');
    k.move(1, 150, 150, mouse);
    lose(k);
    assert.equal(k.api.drag, null);
    assert.deepEqual(k.env.commits, []);
    assert.deepEqual(k.s.constraints[0].a, { x: 100, y: 100 }, 'the point is back where it was');
    k.move(1, 400, 400, { ...mouse, buttons: 0 });
    assert.deepEqual(k.s.constraints[0].a, { x: 100, y: 100 }, 'the mark no longer follows the mouse');
    assert.deepEqual(k.env.added, []);
  }
});

test('the same mouse pressed again after a lost release starts afresh', () => {
  const k = makeCanvas();
  k.down(1, 500, 500, mouse);
  k.move(1, 520, 500, mouse);
  k.down(1, 600, 600, mouse); // the release never came
  k.up(1, 600, 600, mouse);
  assert.deepEqual(k.env.added, [{ x: 580, y: 600 }], 'a click on the panned photo');
});

test('a long press of a finger may open a menu: the hold to aim goes on', () => {
  const k = makeCanvas();
  k.down(1, 500, 500);
  k.env.canvas.fire('contextmenu', {});
  assert.equal(k.api.drag.kind, 'pan');
});

test('two fingers on one spot neither break nor move the zoom', () => {
  const k = makeCanvas();
  k.down(1, 500, 500);
  k.down(2, 500, 500);
  assert.equal(k.api.drag.kind, 'pinch');
  k.move(1, 500, 500);
  k.move(2, 500, 500);
  assert.deepEqual(k.s.view, { scale: 1, tx: 0, ty: 0 });
  // Apart again: the pinch picks up from there, with real numbers.
  k.move(2, 600, 500);
  assert.ok(Number.isFinite(k.s.view.scale) && Number.isFinite(k.s.view.tx) && Number.isFinite(k.s.view.ty));
  k.move(2, 700, 500);
  assert.equal(k.s.view.scale, 2);
  // zoomAt itself leaves the view alone for a factor that is no number.
  for (const f of [NaN, Infinity, 0, -1]) k.api.zoomAt(10, 10, f);
  assert.equal(k.s.view.scale, 2);
  assert.ok(Number.isFinite(k.s.view.tx));
});

test('a third finger leaves the pinch to the first two, and a three-finger tap places nothing', () => {
  const k = makeCanvas();
  k.down(1, 400, 500);
  k.down(2, 600, 500);
  const pinch = k.api.drag;
  k.down(3, 100, 100);
  assert.equal(k.api.drag, pinch);
  k.move(3, 900, 900);
  assert.deepEqual(k.s.view, { scale: 1, tx: 0, ty: 0 });
  k.move(2, 800, 500); // the two fingers spread: twice the distance
  assert.equal(k.s.view.scale, 2);
  for (const id of [3, 2, 1]) k.up(id, 0, 0);
  assert.equal(k.api.drag, null);
  assert.equal(k.api.pointers.size, 0);
  assert.deepEqual(k.env.added, []);

  const t = makeCanvas();
  t.down(1, 400, 500);
  t.down(2, 600, 500);
  t.down(3, 500, 600);
  for (const id of [1, 2, 3]) t.up(id, 500, 500);
  assert.deepEqual(t.env.added, []);
});

test('a pan follows its own pointer only, and only its release taps', () => {
  const k = makeCanvas();
  k.down(1, 500, 500, mouse);
  // A pen hovering or a stray pointer that never pressed here.
  k.move(7, 900, 900, { pointerType: 'pen', buttons: 0 });
  k.up(7, 900, 900, { pointerType: 'pen' });
  assert.equal(k.api.drag?.kind, 'pan');
  assert.deepEqual(k.s.view, { scale: 1, tx: 0, ty: 0 });
  k.up(1, 500, 500, mouse);
  assert.deepEqual(k.env.added, [{ x: 500, y: 500 }]);
});

test('a pan keeps a zoom or reframe made during it, and stops a running zoom', () => {
  const k = makeCanvas();
  k.down(1, 500, 500, mouse);
  k.move(1, 510, 500, mouse);
  assert.equal(k.s.view.tx, 10, 'the first moved step carries the 4 px slop too');
  const stops = k.env.stops;
  // The wheel, the +/- keys, a fit or the sheet reframe the view mid-pan.
  k.s.view = { scale: 3, tx: -700, ty: -400 };
  k.move(1, 520, 505, mouse);
  assert.deepEqual(k.s.view, { scale: 3, tx: -690, ty: -395 });
  assert.ok(k.env.stops > stops, 'the hand wins over a running view animation');
  k.up(1, 520, 505, mouse);
  assert.deepEqual(k.env.added, []);
});

test('one finger left after a pinch pans on, and never places a point', () => {
  const k = makeCanvas();
  k.down(1, 400, 500);
  k.down(2, 600, 500);
  k.up(2, 600, 500);
  assert.equal(k.api.drag.kind, 'pan');
  assert.equal(k.api.drag.moved, true);
  k.move(1, 430, 520);
  assert.deepEqual(k.s.view, { scale: 1, tx: 30, ty: 20 });
  k.up(1, 430, 520);
  assert.equal(k.api.drag, null);
  assert.deepEqual(k.env.added, []);

  // The first finger lifted instead: the second one pans.
  const m = makeCanvas();
  m.down(1, 400, 500);
  m.down(2, 600, 500);
  m.up(1, 400, 500);
  m.move(2, 590, 500);
  assert.equal(m.s.view.tx, -10);
  m.up(2, 590, 500);
  assert.deepEqual(m.env.added, []);
});

test('a lost touch capture cancels: no point is placed', () => {
  const k = makeCanvas();
  k.down(1, 500, 500);
  k.env.canvas.fire('lostpointercapture', { pointerId: 1, clientX: 500, clientY: 500, pointerType: 'touch' });
  assert.equal(k.api.drag, null);
  k.up(1, 500, 500);
  assert.deepEqual(k.env.added, []);
  // After a normal release the lost capture that follows changes nothing.
  const m = makeCanvas();
  m.down(1, 500, 500);
  m.up(1, 500, 500);
  m.env.canvas.fire('lostpointercapture', { pointerId: 1, clientX: 500, clientY: 500, pointerType: 'touch' });
  assert.deepEqual(m.env.added, [{ x: 500, y: 500 }]);
});

test('Clear all during a point drag leaves the dragged mark alone', () => {
  const code = slice('function clearMarks() {', '\n}\n');
  const run = (drag) => {
    const state = { constraints: [{ a: 1 }], groups: [], reflections: [], mode: 'shadows' };
    const calls = [];
    new Function('state', 'drag', 'hasMarks', 'takeMarks', 'addGroup', 'commit', 'setHint', 'analyze', 'showUndo',
      `let cleared = null; ${code} clearMarks();`)(
      state, drag, () => true, () => ({}), () => {}, () => { calls.push('commit'); return {}; }, () => {}, () => {}, () => {});
    return { state, calls };
  };
  const during = run({ kind: 'point' });
  assert.equal(during.state.constraints.length, 1);
  assert.deepEqual(during.calls, []);
  const after = run(null);
  assert.equal(after.state.constraints.length, 0);
  assert.deepEqual(after.calls, ['commit']);
});
