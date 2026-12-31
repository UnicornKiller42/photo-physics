// A point dragged onto the other end of its own mark would leave a line,
// shadow pair or reflection pair of zero length, which placing a point
// refuses. finishPointDrag is lifted from src/app.js and run against stand-ins.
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

const minGap = Number(src.match(/drag\.min = (\d+(?:\.\d+)?) \/ state\.view\.scale;/)?.[1]);

function kit(mark, { refine = (p) => p } = {}) {
  const calls = [];
  const finish = new Function('pointRef', 'refine', 'commit', 'markId', 'analyze', 'announce',
    `${slice('function finishPointDrag(d) {', '\n}\n')} return finishPointDrag;`)(
    () => mark,
    refine,
    (before, label) => calls.push(['commit', before, label]),
    () => 'A1',
    () => calls.push(['analyze']),
    (s) => calls.push(['announce', s]),
  );
  return { finish, calls };
}

test('placing and dragging share one minimum gap', () => {
  assert.ok(minGap > 0, 'a point drag sets its minimum gap');
  const move = slice("canvas.addEventListener('pointermove'", '\n});\n');
  assert.match(move, /drag\.min = \d/);
  const place = slice('function placePoint(p) {', '\n}\n').match(/< (\d+(?:\.\d+)?) \/ state\.view\.scale\) return \{ tooClose: true \}/);
  assert.ok(place, 'placePoint refuses a point too close to the first');
  assert.equal(Number(place[1]), minGap, 'the same gap as placePoint');
  const down = slice("canvas.addEventListener('pointerdown'", '\n});\n');
  assert.match(down, /const from = \{ \.\.\.pointRef\(hit\)\[hit\.which\] \};/);
  assert.match(down, /kind: 'point',[^}]*\bfrom\b/);
});

for (const [kind, which, other] of [['line', 'a', 'b'], ['line', 'b', 'a'], ['shadow', 's', 'o'], ['shadow', 'o', 's'], ['attached', 'p', 'n'], ['attached', 'n', 'p'], ['refl', 'b', 'a']]) {
  test(`${kind} end ${which} dropped on ${other} goes back and saves no step`, () => {
    const from = { x: 10, y: 10 };
    const mark = { [which]: { x: 40.5, y: 40 }, [other]: { x: 40, y: 40 } };
    const { finish, calls } = kit(mark);
    finish({ moved: true, hit: { which }, from, min: 2, before: 'B' });
    assert.deepEqual(mark[which], from);
    assert.deepEqual(mark[other], { x: 40, y: 40 });
    assert.equal(calls.filter((c) => c[0] === 'commit').length, 0, 'no history entry');
    assert.deepEqual(calls, [
      ['announce', 'Too close to the other end of A1. The point is back where it was.'],
      ['analyze'],
    ]);
  });
}

test('the gap is judged after snapping', () => {
  const from = { x: 10, y: 10 };
  const mark = { a: { x: 37, y: 40 }, b: { x: 40, y: 40 } };
  // Released 3 px away, but the edge snap pulls it onto the other end.
  const { finish, calls } = kit(mark, { refine: () => ({ x: 40, y: 40 }) });
  finish({ moved: true, hit: { which: 'a' }, from, min: 2, before: 'B' });
  assert.deepEqual(mark.a, from);
  assert.equal(calls[0][0], 'announce');
});

test('a drop far enough away is one refined step, as before', () => {
  const mark = { a: { x: 37, y: 40 }, b: { x: 40, y: 40 } };
  const { finish, calls } = kit(mark, { refine: (p) => ({ x: p.x - 0.5, y: p.y }) });
  finish({ moved: true, hit: { which: 'a' }, from: { x: 1, y: 1 }, min: 2, before: 'B' });
  assert.deepEqual(mark.a, { x: 36.5, y: 40 });
  assert.deepEqual(calls, [['commit', 'B', 'A1 moved'], ['analyze']]);
});

test('the gap scales with the zoom: 2 screen px is a smaller photo distance zoomed in', () => {
  const mark = { a: { x: 40.5, y: 40 }, b: { x: 40, y: 40 } };
  const { finish, calls } = kit(mark);
  // At 8x zoom the minimum is 0.25 photo px, so 0.5 apart is kept.
  finish({ moved: true, hit: { which: 'a' }, from: { x: 1, y: 1 }, min: minGap / 8, before: 'B' });
  assert.deepEqual(mark.a, { x: 40.5, y: 40 });
  assert.equal(calls[0][0], 'commit');
});

test('an unmoved point is still no step and says nothing', () => {
  const mark = { a: { x: 40, y: 40 }, b: { x: 40, y: 40 } };
  const { finish, calls } = kit(mark);
  finish({ moved: false, hit: { which: 'a' }, from: { x: 40, y: 40 }, before: 'B' });
  assert.deepEqual(calls, []);
});

// The whole pointer path, lifted as in test/canvas-pointer.test.js: press on
// one end of a shadow mark, drag it onto the other, release.
function makeCanvas({ scale = 1 } = {}) {
  const code = [
    slice('function zoomAt(sx, sy, f) {', '\n}\n'),
    slice('let drag = null;', "window.addEventListener('blur', () => { if (drag || pointers.size) abandonGesture(); });"),
    slice('function cancelPointDrag(d = drag) {', '\n}\n'),
  ].join('\n');
  const listeners = () => {
    const on = {};
    return { addEventListener: (t, f) => { (on[t] ||= []).push(f); }, fire(t, e) { for (const f of on[t] || []) f({ type: t, preventDefault() {}, ...e }); } };
  };
  const env = {
    canvas: Object.assign(listeners(), {
      classList: { add() {}, remove() {}, toggle() {} },
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      setPointerCapture() {},
    }),
    window: listeners(),
    ui: { mark: true },
    state: {
      img: {}, w: 1000, h: 1000, pending: null, selected: null, activeGroup: 0, hover: null, mouse: null,
      view: { scale, tx: 0, ty: 0 },
      constraints: [{ s: { x: 100, y: 100 }, o: { x: 130, y: 100 } }],
      groups: [], reflections: [],
    },
    commits: [],
    said: [],
    added: [],
  };
  const api = new Function('env', `
    const { canvas, ui, state } = env;
    const window = env.window;
    let loupe = null, autoFit = true, framedBox = null;
    // Frames are queued and never run here: the stubs draw and analyse nothing.
    const requestAnimationFrame = () => 1, cancelAnimationFrame = () => {};
    const $ = () => ({ textContent: '' });
    const draw = () => {}, markLists = () => {}, renderGroupList = () => {}, hideKeyCursor = () => {};
    const analyze = () => {}, reanalyze = () => {}, stopViewAnim = () => {}, viewMoved = () => {}, setLinesHint = () => {};
    const visibleRect = () => ({ x: 0, y: 0, w: 2000, h: 2000 });
    const toImage = (x, y) => ({ x: (x - state.view.tx) / state.view.scale, y: (y - state.view.ty) / state.view.scale });
    const toScreen = (p) => ({ x: p.x * state.view.scale + state.view.tx, y: p.y * state.view.scale + state.view.ty });
    const pointRef = (hit) => state.constraints[hit.i];
    const hitTest = (x, y, r = 12) => {
      for (const which of ['o', 's']) {
        const q = toScreen(state.constraints[0][which]);
        if (Math.hypot(q.x - x, q.y - y) <= r) return { kind: 'shadow', i: 0, which };
      }
      return null;
    };
    const takeMarks = () => JSON.stringify(state.constraints);
    const refine = (p) => p;
    const commit = (before, label) => env.commits.push(label);
    const markId = () => 'S1';
    const announce = (s) => env.said.push(s);
    const addPoint = (p) => env.added.push(p);
    ${code}
    return { get drag() { return drag; } };
  `)(env);
  const ev = (x, y, extra = {}) => ({ pointerId: 1, clientX: x, clientY: y, pointerType: 'mouse', button: 0, buttons: 1, ctrlKey: false, ...extra });
  return {
    env, api,
    down: (x, y) => env.canvas.fire('pointerdown', ev(x, y)),
    move: (x, y) => env.canvas.fire('pointermove', ev(x, y)),
    up: (x, y) => env.canvas.fire('pointerup', ev(x, y, { buttons: 0 })),
  };
}

test('dragging a shadow end onto its partner puts it back, with no undo step', () => {
  const k = makeCanvas();
  k.down(130, 100); // grabs o
  k.move(115, 100);
  k.move(101, 100); // 1 screen px from s
  k.up(101, 100);
  assert.equal(k.api.drag, null);
  assert.deepEqual(k.env.state.constraints[0], { s: { x: 100, y: 100 }, o: { x: 130, y: 100 } });
  assert.deepEqual(k.env.commits, []);
  assert.deepEqual(k.env.said, ['Too close to the other end of S1. The point is back where it was.']);
  assert.deepEqual(k.env.added, []);
});

test('a drag lost to a context menu on top of the partner goes back too', () => {
  const k = makeCanvas();
  k.down(130, 100);
  k.move(100, 100);
  k.env.canvas.fire('contextmenu', {});
  assert.deepEqual(k.env.state.constraints[0].o, { x: 130, y: 100 });
  assert.deepEqual(k.env.commits, []);
});

test('zoomed in, a drop close in photo pixels but apart on screen is kept', () => {
  const k = makeCanvas({ scale: 8 });
  k.down(1040, 800); // o at (130, 100)
  k.move(820, 800); // 20 screen px, 2.5 photo px from s
  k.up(820, 800);
  assert.deepEqual(k.env.state.constraints[0].o, { x: 102.5, y: 100, px: 0.125 });
  assert.deepEqual(k.env.commits, ['S1 moved']);
  assert.deepEqual(k.env.said, []);
});
