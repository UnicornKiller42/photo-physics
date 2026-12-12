// A scroller inside the panel (the File card's details list) keeps a finger
// for as long as it can still scroll that way; only then does the gesture go
// to the sheet. The sheet runs on a stub page, as in sheet-gestures.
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
globalThis.requestAnimationFrame = () => {};
globalThis.cancelAnimationFrame = () => {};
globalThis.getComputedStyle = (n) => ({ overflowY: n.overflowYStyle || 'visible' });

function stubPage() {
  const node = (extra = {}) => {
    const classes = new Set();
    return listeners({
      style: { setProperty() {}, removeProperty() {} },
      dataset: {}, attrs: {}, parentElement: null,
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
      setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
      contains(n) { for (; n; n = n.parentElement) if (n === this) return true; return false; },
      focus() {}, querySelector: () => null,
      ...extra,
    });
  };
  globalThis.window = listeners({ innerHeight: 812, matchMedia: () => motion, getSelection: () => null });
  globalThis.document = { activeElement: null };
  const el = node({ offsetHeight: 754, setPointerCapture() {} });
  const grip = node({ parentElement: el });
  const header = node({ parentElement: el });
  // The panel has nothing to scroll of its own unless a test says so.
  const scroller = node({ parentElement: el, scrollTop: 0, scrollHeight: 700, clientHeight: 700 });
  const card = node({ parentElement: scroller });
  // The details list: 600px of rows in a 260px box that scrolls.
  const list = node({ parentElement: card, scrollTop: 0, scrollHeight: 600, clientHeight: 260, overflowYStyle: 'auto' });
  const row = node({ parentElement: list });
  return { el, grip, header, scroller, list, row };
}

async function makeSheet(detent) {
  motion.matches = false; // settle without springs
  const page = stubPage();
  const { createSheet } = await import('../src/sheet.js');
  const sheet = createSheet(page.el, {
    grip: page.grip, header: page.header, scroller: page.scroller, peek: () => 160,
  });
  sheet.enable(true);
  sheet.to(detent, { animate: false });
  return { ...page, sheet };
}

const dragging = (s) => s.el.classList.contains('dragging');
let prevented = 0;
const touch = (target, y) => ({
  touches: [{ clientX: 100, clientY: y }], target, cancelable: true,
  preventDefault() { prevented++; },
});
function gesture(s, target, ys) {
  prevented = 0;
  s.el.fire('touchstart', touch(target, ys[0]));
  for (const y of ys.slice(1)) s.el.fire('touchmove', touch(target, y));
}

test('full height, panel at its top: a pull down in a scrolled list scrolls the list', async () => {
  const s = await makeSheet('full');
  s.scroller.scrollHeight = 1400; // the panel scrolls, but sits at its top
  s.list.scrollTop = 120;
  gesture(s, s.row, [300, 310, 330, 350]);
  assert.ok(!dragging(s), 'the list keeps the gesture');
  assert.equal(prevented, 0, 'native scrolling is left alone');
  // The list reaches its top and the finger keeps pulling: the sheet takes over.
  s.list.scrollTop = 0;
  s.el.fire('touchmove', touch(s.row, 370));
  assert.ok(dragging(s));
  s.el.fire('touchend', { touches: [] });
  assert.ok(!dragging(s));
});

test('half height, panel with nothing to scroll: the list still scrolls both ways', async () => {
  const s = await makeSheet('half');
  // Up from its top.
  gesture(s, s.row, [400, 390, 370, 340]);
  assert.ok(!dragging(s), 'a push up scrolls the list');
  assert.equal(prevented, 0);
  s.el.fire('touchend', { touches: [] });
  // Down from partway.
  s.list.scrollTop = 200;
  gesture(s, s.row, [300, 310, 330]);
  assert.ok(!dragging(s), 'a pull down scrolls the list back');
  s.el.fire('touchend', { touches: [] });
});

test('a list that cannot scroll that way hands the gesture to the sheet', async () => {
  const s = await makeSheet('half');
  // At its top, a pull down moves the sheet.
  gesture(s, s.row, [300, 310, 330]);
  assert.ok(dragging(s));
  s.el.fire('touchend', { touches: [] });
  // At its end, a push up moves the sheet (the panel has nothing to scroll).
  s.sheet.to('half', { animate: false });
  s.list.scrollTop = 340;
  gesture(s, s.row, [400, 390, 370]);
  assert.ok(dragging(s));
  s.el.fire('touchend', { touches: [] });
});

test('only a box that scrolls counts: overflow visible or hidden is not a scroller', async () => {
  const s = await makeSheet('half');
  s.list.scrollTop = 0;
  s.list.overflowYStyle = 'visible';
  gesture(s, s.row, [400, 390, 370]);
  assert.ok(dragging(s), 'the sheet takes it as before');
  s.el.fire('touchend', { touches: [] });
  s.sheet.to('half', { animate: false });
  s.list.overflowYStyle = 'hidden';
  gesture(s, s.row, [400, 390, 370]);
  assert.ok(dragging(s));
  s.el.fire('touchend', { touches: [] });
});

test('the lowest detent and the header are unchanged: the sheet moves', async () => {
  const s = await makeSheet('peek');
  gesture(s, s.row, [500, 490, 470]);
  assert.ok(dragging(s), 'at the lowest detent the sheet rises');
  s.el.fire('touchend', { touches: [] });
  s.sheet.to('full', { animate: false });
  s.list.scrollTop = 120;
  gesture(s, s.header, [300, 310, 330]);
  assert.ok(dragging(s), 'the header always drags');
  s.el.fire('touchend', { touches: [] });
});

test('a second finger still ends a drag that a list handed over', async () => {
  const s = await makeSheet('full');
  s.list.scrollTop = 120;
  gesture(s, s.row, [300, 310, 330]);
  s.list.scrollTop = 0;
  s.el.fire('touchmove', touch(s.row, 350));
  assert.ok(dragging(s));
  s.el.fire('touchstart', { touches: [{ clientX: 100, clientY: 350 }, { clientX: 200, clientY: 300 }], target: s.row });
  assert.ok(!dragging(s));
});
