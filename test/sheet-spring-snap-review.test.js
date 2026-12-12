// Review of the sheet, spring and snap modules: a second finger that lands
// outside the sheet (on the photo) must end a drag just like one that lands
// on it, instead of freezing the sheet between detents. The sheet runs on a
// stub page.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

const motion = { matches: true };
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

async function makeSheet() {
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
  const calls = [];
  const { createSheet } = await import('../src/sheet.js');
  const sheet = createSheet(el, {
    grip, header, scroller, peek: () => 160,
    onTarget: (d, how) => calls.push({ d, ...how }),
  });
  sheet.enable(true);
  return { el, header, sheet, calls };
}

const dragging = (s) => s.el.classList.contains('dragging');
const yNow = (s) => Number(/translate3d\(0, (-?[\d.]+)px/.exec(s.el.style.transform)[1]);
// `touches` lists every finger on the screen, wherever it landed.
const touches = (s, ...ys) => ({ touches: ys.map((y) => ({ clientX: 100, clientY: y })), target: s.header, cancelable: true, preventDefault() {} });

test('a second finger landing on the photo mid-drag ends the drag at a detent', async () => {
  const s = await makeSheet();
  s.el.fire('touchstart', touches(s, 500));
  for (const y of [480, 440, 400]) s.el.fire('touchmove', touches(s, y));
  assert.ok(dragging(s));
  s.calls.length = 0;
  // The second finger is on the photo: the sheet sees no touchstart for it,
  // only its own finger's next move with two touches listed.
  s.el.fire('touchmove', touches(s, 390, 100));
  assert.ok(!dragging(s), 'the drag froze instead of ending');
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].drag, true);
  const y = yNow(s);
  // The photo finger lifts (its touchend goes to the photo); the sheet's
  // finger moving on does not start dragging again.
  s.el.fire('touchmove', touches(s, 200));
  s.el.fire('touchend', touches(s));
  assert.equal(s.calls.length, 1);
  assert.equal(yNow(s), y);
});

test('a second finger on the photo before the slop is crossed drops the gesture', async () => {
  const s = await makeSheet();
  const start = yNow(s);
  s.calls.length = 0;
  s.el.fire('touchstart', touches(s, 500));
  s.el.fire('touchmove', touches(s, 498, 100));
  s.el.fire('touchmove', touches(s, 400));
  assert.ok(!dragging(s));
  assert.equal(yNow(s), start);
  s.el.fire('touchend', touches(s));
  assert.equal(s.calls.length, 0);
});
