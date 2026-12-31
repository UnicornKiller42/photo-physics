// Marking with a finger: a tap on a point only selects it, a finger may roll
// a few pixels and still tap or hold, lifting off the photo cancels an aim or
// a point drag, a cancel puts a dragged point back, a long press opens no
// menu, a pan or pinch keeps some of the photo in sight, and a detection run
// that ends mid drag leaves the drop to say the change. The pointer code is
// lifted from src/app.js and run against a stub canvas, as in
// test/canvas-pointer.test.js.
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
    fire(t, e) {
      const ev = { type: t, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, ...e };
      for (const f of on[t] || []) f(ev);
      return ev;
    },
  };
};

// One shadow mark from (100, 100) to (300, 300); the photo is 1000 x 1000 at
// scale 1. The visible part of the stage is `rect`: below it sits the sheet.
// Timers are run by hand with `tick`.
function makeCanvas({ rect = { x: 0, y: 0, w: 1000, h: 600 } } = {}) {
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
    rect,
    added: [],
    commits: [],
    said: [],
    timers: [],
  };
  const api = new Function('env', `
    const { canvas, ui, state } = env;
    const window = env.window;
    const setTimeout = (f, ms) => { env.timers.push({ f, ms }); return env.timers.length; };
    const clearTimeout = (id) => { if (env.timers[id - 1]) env.timers[id - 1].f = null; };
    let loupe = null, autoFit = true, framedBox = null;
    // Frames are queued and never run here: the stubs draw and analyse nothing.
    const requestAnimationFrame = () => 1, cancelAnimationFrame = () => {};
    const $ = () => ({ textContent: '' });
    const draw = () => {}, markLists = () => {}, renderGroupList = () => {}, hideKeyCursor = () => {};
    const analyze = () => {}, reanalyze = () => {}, setLinesHint = () => {};
    const announce = (s) => env.said.push(s);
    const zoomFloor = () => 0.02;
    const stopViewAnim = () => {};
    const viewMoved = () => { autoFit = false; framedBox = null; };
    const visibleRect = () => env.rect;
    // What is on top at a page point: the canvas inside env.rect, else the sheet or a bar.
    const document = { elementFromPoint: (x, y) => {
      const r = env.rect;
      return x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h ? canvas : {};
    } };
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
    return { get drag() { return drag; }, get loupe() { return loupe; } };
  `)(env);
  const ev = (id, x, y, extra = {}) => ({ pointerId: id, clientX: x, clientY: y, pointerType: 'touch', button: 0, buttons: 1, ctrlKey: false, ...extra });
  const c = env.canvas;
  return {
    env, api, s: env.state,
    down: (id, x, y, extra) => c.fire('pointerdown', ev(id, x, y, extra)),
    move: (id, x, y, extra) => c.fire('pointermove', ev(id, x, y, extra)),
    up: (id, x, y, extra) => c.fire('pointerup', ev(id, x, y, { buttons: 0, ...extra })),
    cancel: (id, x, y) => c.fire('pointercancel', ev(id, x, y, { buttons: 0 })),
    // Runs the timers still set (the hold to aim).
    tick: () => { for (const t of env.timers.splice(0)) t.f?.(); },
  };
}

const mouse = { pointerType: 'mouse' };
const A = { x: 100, y: 100 };

// ---------- 1. a tap on a point only selects it ----------

test('a tap on a point selects it: the point stays put and no step is saved', () => {
  for (const [kind, extra, wobble] of [['finger', {}, 8], ['pen', { pointerType: 'pen' }, 8], ['mouse', mouse, 3]]) {
    const k = makeCanvas();
    k.down(1, 102, 102, extra);
    assert.equal(k.api.drag.kind, 'point', kind);
    k.move(1, 102 + wobble, 102, extra);
    k.move(1, 102, 102 + wobble, extra);
    assert.deepEqual(k.s.constraints[0].a, A, `${kind}: a jitter does not move the point`);
    k.up(1, 102, 102 + wobble, extra);
    assert.deepEqual(k.s.constraints[0].a, A, `${kind}: the release does not snap it either`);
    assert.deepEqual(k.env.commits, [], kind);
    assert.deepEqual(k.s.selected, { kind: 'shadow', i: 0 }, kind);
    assert.deepEqual(k.env.added, [], kind);
  }
});

test('a point dragged past the slop follows with its grab offset and is one step', () => {
  const k = makeCanvas();
  k.down(1, 104, 103); // 4 and 3 px off the point
  k.move(1, 110, 103);
  assert.deepEqual(k.s.constraints[0].a, A, 'within the slop');
  k.move(1, 150, 153);
  assert.deepEqual(k.s.constraints[0].a, { x: 146, y: 150, px: 1 }, 'no jump to the centre of the finger');
  k.move(1, 200, 203);
  k.up(1, 200, 203);
  assert.deepEqual(k.s.constraints[0].a, { x: 196, y: 200 });
  assert.deepEqual(k.env.commits, ['S1 moved']);
});

test('a second finger on a point not yet dragged saves nothing', () => {
  const k = makeCanvas();
  k.down(1, 102, 102);
  k.move(1, 107, 102);
  k.down(2, 500, 500);
  assert.equal(k.api.drag.kind, 'pinch');
  assert.deepEqual(k.s.constraints[0].a, A);
  assert.deepEqual(k.env.commits, []);
  // Dragged first: the second finger keeps the move as one step.
  const m = makeCanvas();
  m.down(1, 102, 102);
  m.move(1, 150, 150);
  m.down(2, 500, 500);
  assert.deepEqual(m.s.constraints[0].a, { x: 148, y: 148 });
  assert.deepEqual(m.env.commits, ['S1 moved']);
});

// ---------- 2. a finger's tap tolerance ----------

test('a finger that rolls a few pixels still places a point; a mouse that far pans', () => {
  const k = makeCanvas();
  k.down(1, 500, 300);
  k.move(1, 505, 304); // about 6 px
  k.up(1, 505, 304);
  assert.deepEqual(k.s.view, { scale: 1, tx: 0, ty: 0 });
  assert.deepEqual(k.env.added, [{ x: 505, y: 304 }]);

  const m = makeCanvas();
  m.down(1, 500, 300, mouse);
  m.move(1, 505, 304, mouse);
  m.up(1, 505, 304, mouse);
  assert.deepEqual(m.s.view, { scale: 1, tx: 5, ty: 4 });
  assert.deepEqual(m.env.added, []);

  // Past a finger's slop, it pans.
  const f = makeCanvas();
  f.down(1, 500, 300);
  f.move(1, 512, 300);
  f.up(1, 512, 300);
  assert.equal(f.s.view.tx, 12);
  assert.deepEqual(f.env.added, []);
});

test('a hold that drifts a few pixels still aims', () => {
  const k = makeCanvas();
  k.down(1, 500, 300);
  k.move(1, 506, 305);
  k.tick();
  assert.equal(k.api.drag.kind, 'aim');
  k.move(1, 520, 310);
  k.up(1, 520, 310);
  assert.deepEqual(k.env.added, [{ x: 520, y: 310 }]);
  // Moved past the slop first: it is a pan, and the hold never aims.
  const m = makeCanvas();
  m.down(1, 500, 300);
  m.move(1, 515, 300);
  m.tick();
  assert.equal(m.api.drag.kind, 'pan');
});

// ---------- 3. lifted off the photo ----------

test('an aim lifted off the photo (over the sheet) places nothing', () => {
  const k = makeCanvas();
  k.down(1, 500, 300);
  k.tick();
  assert.equal(k.api.drag.kind, 'aim');
  k.move(1, 500, 700); // the sheet starts at 600
  k.up(1, 500, 700);
  assert.equal(k.api.drag, null);
  assert.equal(k.api.loupe, null);
  assert.deepEqual(k.env.added, []);
  // Slid back onto the photo first: it places the point.
  const m = makeCanvas();
  m.down(1, 500, 300);
  m.tick();
  m.move(1, 500, 700);
  m.move(1, 500, 550);
  m.up(1, 500, 550);
  assert.deepEqual(m.env.added, [{ x: 500, y: 550 }]);
});

test('a point dropped where a button or bar is on top goes back; one on the canvas stays', () => {
  // What is on top decides, not the framing area: a drop beside the hint or
  // the zoom buttons, over plain photo, is kept.
  const src2 = slice('function inView(p) {', '\n}\n');
  const inView = (top) => new Function('canvas', 'document', `${src2}; return inView;`)(
    { getBoundingClientRect: () => ({ left: 10, top: 20 }) }, { elementFromPoint: () => top });
  const canvas = { getBoundingClientRect: () => ({ left: 10, top: 20 }) };
  const on = new Function('canvas', 'document', `${src2}; return inView;`)(canvas, { elementFromPoint: () => canvas });
  assert.equal(on({ x: 5, y: 5 }), true);
  assert.equal(inView({})({ x: 5, y: 5 }), false);
});

test('a point dragged off the photo and let go there goes back, with no step', () => {
  const k = makeCanvas();
  k.down(1, 102, 102);
  k.move(1, 300, 400);
  k.move(1, 300, 700);
  k.up(1, 300, 700);
  assert.equal(k.api.drag, null);
  assert.deepEqual(k.s.constraints[0].a, A);
  assert.deepEqual(k.env.commits, []);
  assert.deepEqual(k.env.added, []);
});

// ---------- 4. a cancel puts a dragged point back ----------

test('a cancelled, lost or blurred point drag puts the point back and saves no step', () => {
  for (const lose of [
    (k) => k.cancel(1, 150, 150),
    (k) => k.env.canvas.fire('lostpointercapture', { pointerId: 1, clientX: 150, clientY: 150, pointerType: 'touch' }),
    (k) => k.env.window.fire('blur', {}),
  ]) {
    const k = makeCanvas();
    k.down(1, 102, 102);
    k.move(1, 150, 150);
    assert.deepEqual(k.s.constraints[0].a, { x: 148, y: 148, px: 1 });
    lose(k);
    assert.equal(k.api.drag, null);
    assert.deepEqual(k.s.constraints[0].a, A);
    assert.deepEqual(k.env.commits, []);
    assert.deepEqual(k.env.said, ['Move cancelled. S1 is back where it was.']);
    k.up(1, 150, 150);
    assert.deepEqual(k.env.added, [], 'a late release places nothing');
  }
  // A tap that is lost says nothing.
  const t = makeCanvas();
  t.down(1, 102, 102);
  t.cancel(1, 102, 102);
  assert.deepEqual(t.env.said, []);
  assert.deepEqual(t.env.commits, []);
});

// ---------- 5. no menu on a long press ----------

test('a long press opens no menu over a photo, and the aim goes on', () => {
  const k = makeCanvas();
  k.down(1, 500, 300);
  k.tick();
  const ev = k.env.canvas.fire('contextmenu', { pointerType: 'touch' });
  assert.equal(ev.defaultPrevented, true);
  assert.equal(k.api.drag.kind, 'aim');
  k.up(1, 500, 300);
  assert.deepEqual(k.env.added, [{ x: 500, y: 300 }]);
  // A right click with nothing pressed keeps the browser's own menu.
  assert.equal(k.env.canvas.fire('contextmenu', {}).defaultPrevented, false);
  // With no photo the page's own menu is left alone.
  const m = makeCanvas();
  m.s.img = null;
  assert.equal(m.env.canvas.fire('contextmenu', {}).defaultPrevented, false);
});

// ---------- 6. pan and pinch keep the photo in sight ----------

test('a one-finger pan keeps some of the photo in sight', () => {
  const k = makeCanvas();
  k.down(1, 500, 300);
  k.move(1, -3000, 300);
  // 80 px of the 1000 px photo stay inside the visible part.
  assert.equal(k.s.view.tx, 80 - 1000);
  k.move(1, -3000, 5000);
  assert.equal(k.s.view.ty, 600 - 80);
  // The way back follows the finger at once.
  k.move(1, -2990, 4990);
  assert.deepEqual(k.s.view, { scale: 1, tx: -910, ty: 510 });
  k.up(1, -2990, 4990);
  assert.deepEqual(k.env.added, []);
});

test('a two-finger pan or pinch keeps some of the photo in sight', () => {
  const k = makeCanvas();
  k.down(1, 400, 300);
  k.down(2, 600, 300);
  k.move(1, 4400, 300);
  k.move(2, 4600, 300);
  assert.equal(k.s.view.tx, 1000 - 80);
  assert.equal(k.s.view.scale, 1);
  // A pinch out still zooms, and stays in sight.
  k.move(2, 4800, 300);
  assert.ok(k.s.view.scale > 1);
  assert.ok(k.s.view.tx <= 1000 - 80);
});

// ---------- 7. detection ending mid drag ----------

test('a detection run that ends mid point drag keeps the snapshot from before the drag', () => {
  const block = slice("if (drag?.kind === 'point' && drag.moved) {\n        const seen = markSeen;", '} else analyze();');
  const run = (drag) => new Function('drag', `
    let markSeen = 'before drag', markQuiet = false;
    const calls = [];
    const analyze = () => { calls.push(markQuiet); markSeen = 'mid drag'; };
    ${block}
    return { markSeen, markQuiet, calls };
  `)(drag);
  assert.deepEqual(run({ kind: 'point', moved: true }), { markSeen: 'before drag', markQuiet: false, calls: [true] });
  // A press that has not moved the point yet changes nothing: the snapshot is current.
  assert.deepEqual(run({ kind: 'point', moved: false }), { markSeen: 'mid drag', markQuiet: false, calls: [false] });
  assert.deepEqual(run({ kind: 'pan' }), { markSeen: 'mid drag', markQuiet: false, calls: [false] });
  assert.deepEqual(run(null), { markSeen: 'mid drag', markQuiet: false, calls: [false] });
  // It is the detection run's last analysis that does this.
  assert.match(slice('function startAuto() {', '\n}\n'), /\.finally\(\(\) => \{[\s\S]*if \(drag\?\.kind === 'point' && drag\.moved\) \{\s*const seen = markSeen;/);
});
