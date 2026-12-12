// Gestures the sheet must not get stuck in: a second finger landing mid-drag
// or mid-spring, a mouse press whose release never arrives (a Ctrl+click
// context menu, the window losing focus), and an iPad pencil that sends both
// touch and pen pointer events. The sheet runs on a stub page.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

// Motion can be switched on per test; frames only run when asked for.
const motion = { matches: true };
let frames = [];
globalThis.requestAnimationFrame = (f) => frames.push(f);
globalThis.cancelAnimationFrame = () => {};

function stubPage() {
  const node = (extra = {}) => {
    const classes = new Set();
    return listeners({
      style: { setProperty() {}, removeProperty() {} },
      dataset: {}, attrs: {},
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
      setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
      contains(n) { return n === this; }, focus() {}, querySelector: () => null,
      ...extra,
    });
  };
  globalThis.window = listeners({ innerHeight: 812, matchMedia: () => motion, getSelection: () => null });
  globalThis.document = { activeElement: null };
  const grip = node();
  const header = node();
  const scroller = node({ scrollTop: 0, scrollHeight: 700, clientHeight: 700 });
  const el = node({ offsetHeight: 754, setPointerCapture() {} });
  el.contains = (n) => n === el || n === grip || n === header || n === scroller;
  return { el, grip, header, scroller };
}

async function makeSheet() {
  motion.matches = true;
  frames = [];
  const page = stubPage();
  const calls = [];
  const { createSheet } = await import('../src/sheet.js');
  const sheet = createSheet(page.el, {
    grip: page.grip, header: page.header, scroller: page.scroller, peek: () => 160,
    onTarget: (d, how) => calls.push({ d, ...how }),
  });
  sheet.enable(true);
  return { ...page, sheet, calls };
}

const dragging = (s) => s.el.classList.contains('dragging');
const yNow = (s) => Number(/translate3d\(0, (-?[\d.]+)px/.exec(s.el.style.transform)[1]);
const touches = (s, ...ys) => ({ touches: ys.map((y) => ({ clientX: 100, clientY: y })), target: s.header, cancelable: true, preventDefault() {} });

// ---------- a second finger ----------

test('a second finger mid-drag ends the drag at a detent instead of freezing', async () => {
  const s = await makeSheet();
  s.el.fire('touchstart', touches(s, 500));
  for (const y of [480, 440, 400]) s.el.fire('touchmove', touches(s, y));
  assert.ok(dragging(s));
  s.calls.length = 0;
  s.el.fire('touchstart', touches(s, 400, 300));
  assert.ok(!dragging(s), 'the drag is over');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].drag, true);
  assert.ok(['peek', 'half', 'full'].includes(s.sheet.detent));
  const y = yNow(s);
  // The fingers lift one by one: nothing more happens, and the one left
  // behind does not move the sheet.
  s.el.fire('touchend', touches(s, 400));
  s.el.fire('touchmove', touches(s, 200));
  s.el.fire('touchend', touches(s));
  assert.equal(s.calls.length, 1);
  assert.equal(yNow(s), y);
});

test('a second finger while a first catches the spring ends that drag too', async () => {
  const s = await makeSheet();
  motion.matches = false;
  s.sheet.to('full'); // springing now: frames never run here
  assert.equal(frames.length, 1);
  s.el.fire('touchstart', touches(s, 500)); // catches it mid-flight
  assert.ok(dragging(s));
  s.calls.length = 0;
  s.el.fire('touchstart', touches(s, 500, 300));
  assert.ok(!dragging(s));
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].drag, true);
  // The app can move the sheet again (refresh and focus are not blocked by
  // a drag left behind).
  motion.matches = true;
  s.calls.length = 0;
  s.sheet.to('peek');
  s.sheet.refresh();
  assert.equal(s.sheet.detent, 'peek');
  assert.equal(yNow(s), 754 - 160);
});

test('a drag that caught the spring ends when the finger lifts without moving', async () => {
  const s = await makeSheet();
  motion.matches = false;
  s.sheet.to('half');
  s.el.fire('touchstart', touches(s, 500));
  assert.ok(dragging(s));
  s.el.fire('touchend', touches(s));
  assert.ok(!dragging(s));
});

// ---------- a mouse press whose release is lost ----------

const ptr = (s, y, extra = {}) => ({
  pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, ctrlKey: false,
  clientX: 100, clientY: y, target: s.header, preventDefault() {}, ...extra,
});
const watching = () => (window.on.pointermove || []).length > 0;

test('a move with no button held is the lost release: no drag follows the cursor', async () => {
  const s = await makeSheet();
  const y0 = yNow(s);
  s.el.fire('pointerdown', ptr(s, 500));
  assert.ok(watching());
  // The release went to a context menu; the mouse now moves with no button.
  window.fire('pointermove', ptr(s, 440, { buttons: 0 }));
  assert.ok(!watching(), 'the press is forgotten');
  assert.ok(!dragging(s));
  assert.equal(yNow(s), y0);
  // The next real press drags as usual.
  s.el.fire('pointerdown', ptr(s, 500));
  window.fire('pointermove', ptr(s, 440));
  assert.ok(dragging(s));
  window.fire('pointerup', ptr(s, 440, { buttons: 0 }));
  assert.ok(!dragging(s));
});

test('a drag whose button comes up unseen ends at the next move', async () => {
  const s = await makeSheet();
  s.el.fire('pointerdown', ptr(s, 500));
  window.fire('pointermove', ptr(s, 440));
  assert.ok(dragging(s));
  s.calls.length = 0;
  window.fire('pointermove', ptr(s, 300, { buttons: 0 }));
  assert.ok(!dragging(s));
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].drag, true);
});

test('a context menu or the window losing focus forgets the press', async () => {
  const s = await makeSheet();
  s.el.fire('pointerdown', ptr(s, 500));
  window.fire('contextmenu', {});
  assert.ok(!watching());
  // Mid-drag, the drag settles.
  s.el.fire('pointerdown', ptr(s, 500));
  window.fire('pointermove', ptr(s, 440));
  assert.ok(dragging(s));
  window.fire('blur', {});
  assert.ok(!watching());
  assert.ok(!dragging(s));
  // A press is no longer blocked by the one that was lost.
  s.el.fire('pointerdown', ptr(s, 500));
  assert.ok(watching());
});

test('Ctrl+click does not start a press, and a lost press is replaced by a new one', async () => {
  const s = await makeSheet();
  s.el.fire('pointerdown', ptr(s, 500, { ctrlKey: true }));
  assert.ok(!watching());
  // A press whose release vanished without a trace: the next press of the
  // same pointer starts afresh from where it is.
  s.el.fire('pointerdown', ptr(s, 500));
  s.el.fire('pointerdown', ptr(s, 300));
  window.fire('pointermove', ptr(s, 303)); // within the slop of the new press
  assert.ok(!dragging(s));
  window.fire('pointermove', ptr(s, 250));
  assert.ok(dragging(s));
  window.fire('pointerup', ptr(s, 250, { buttons: 0 }));
  assert.ok(!dragging(s));
  assert.equal((window.on.pointermove || []).length, 0);
});

// ---------- an iPad pencil ----------

test('a pencil drives the sheet once, through its pen pointer events', async () => {
  const s = await makeSheet();
  motion.matches = false;
  s.sheet.to('full');
  // Pen pointerdown comes first and catches the spring.
  s.el.fire('pointerdown', ptr(s, 500, { pointerType: 'pen' }));
  assert.ok(dragging(s));
  // Its touch twin is left alone, and lifting it does not end the pen's drag.
  const pencil = { touches: [{ clientX: 100, clientY: 500, touchType: 'stylus' }], target: s.header, cancelable: true, preventDefault() {} };
  s.el.fire('touchstart', pencil);
  s.el.fire('touchmove', pencil);
  s.el.fire('touchend', { touches: [] });
  assert.ok(dragging(s));
  s.calls.length = 0;
  window.fire('pointerup', ptr(s, 500, { pointerType: 'pen', buttons: 0 }));
  assert.ok(!dragging(s));
  assert.equal(s.calls.length, 1);
  // Touch first, if a browser sends them that way: the touch is still ignored
  // and only the pen catches the spring.
  s.sheet.to('half');
  s.el.fire('touchstart', pencil);
  assert.ok(!dragging(s), 'a stylus touch does not begin a drag');
  s.el.fire('pointerdown', ptr(s, 500, { pointerType: 'pen' }));
  assert.ok(dragging(s));
  window.fire('pointerup', ptr(s, 500, { pointerType: 'pen', buttons: 0 }));
  assert.ok(!dragging(s));
});

test('a pen press does not take over a finger already dragging the sheet', async () => {
  const s = await makeSheet();
  s.el.fire('touchstart', touches(s, 500));
  for (const y of [480, 440]) s.el.fire('touchmove', touches(s, y));
  assert.ok(dragging(s));
  s.el.fire('pointerdown', ptr(s, 300, { pointerType: 'pen', pointerId: 7 }));
  assert.ok(!watching());
  s.el.fire('touchend', touches(s));
  assert.ok(!dragging(s));
});

// ---------- turned off mid-drag ----------

test('a sheet turned off mid-drag (a phone rotated) writes nothing onto the sidebar', async () => {
  const s = await makeSheet();
  s.el.fire('touchstart', touches(s, 500));
  for (const y of [480, 440]) s.el.fire('touchmove', touches(s, y));
  assert.ok(dragging(s));
  s.calls.length = 0;
  s.sheet.enable(false);
  assert.ok(!dragging(s), 'the drag is dropped');
  assert.equal(s.el.style.transform, '');
  assert.equal(s.el.dataset.detent, undefined);
  s.el.fire('touchmove', touches(s, 300));
  s.el.fire('touchend', touches(s));
  assert.equal(s.el.style.transform, '', 'the finger still down moves nothing');
  assert.equal(s.el.dataset.detent, undefined);
  assert.equal(s.scroller.style.overflowY, '');
  assert.equal(s.calls.length, 0, 'and settles nothing');
  // A mouse drag the same.
  s.sheet.enable(true);
  s.el.fire('pointerdown', ptr(s, 500));
  window.fire('pointermove', ptr(s, 440));
  assert.ok(dragging(s));
  s.calls.length = 0;
  s.sheet.enable(false);
  assert.ok(!dragging(s) && !watching(), 'the press is forgotten');
  window.fire('pointermove', ptr(s, 300));
  window.fire('pointerup', ptr(s, 300, { buttons: 0 }));
  assert.equal(s.el.style.transform, '');
  assert.equal(s.el.dataset.detent, undefined);
  assert.equal(s.calls.length, 0);
  // Back on, the sheet drags as before.
  s.sheet.enable(true);
  s.el.fire('touchstart', touches(s, 500));
  for (const y of [480, 440]) s.el.fire('touchmove', touches(s, y));
  assert.ok(dragging(s));
  s.el.fire('touchend', touches(s));
  assert.ok(!dragging(s));
  assert.ok(s.el.dataset.detent);
});
