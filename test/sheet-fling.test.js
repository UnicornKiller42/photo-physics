// The fling a drag ends with is measured from when and where the finger
// went down, not from when the 6px slop was crossed: a quick flick that
// lifts right after its first move still carries its speed, and the slop's
// travel is not counted as if it took no time. The sheet runs on a stub page
// with a hand-driven clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let now = 0;
performance.now = () => now;

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

async function makeSheet() {
  const node = (extra = {}) => listeners({
    style: { setProperty() {}, removeProperty() {} },
    dataset: {}, attrs: {},
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    contains(n) { return n === this; }, focus() {}, querySelector: () => null,
    ...extra,
  });
  // Reduced motion: the sheet lands on its detent at once.
  globalThis.window = listeners({ innerHeight: 812, matchMedia: () => ({ matches: true }), getSelection: () => null });
  globalThis.document = { activeElement: null };
  const grip = node();
  const header = node();
  const scroller = node({ scrollTop: 0, scrollHeight: 700, clientHeight: 700 });
  const el = node({ offsetHeight: 754, setPointerCapture() {} });
  el.contains = (n) => n === el || n === grip || n === header || n === scroller;
  const { createSheet } = await import('../src/sheet.js');
  const sheet = createSheet(el, { grip, header, scroller, peek: () => 160 });
  sheet.enable(true);
  return { el, header, sheet };
}

const touch = (s, y) => ({ touches: [{ clientX: 100, clientY: y }], target: s.header, cancelable: true, preventDefault() {} });

test('a quick flick up that lifts after one move still raises the sheet', async () => {
  const s = await makeSheet();
  assert.equal(s.sheet.detent, 'peek');
  now = 1000;
  s.el.fire('touchstart', touch(s, 600));
  now = 1016;
  s.el.fire('touchmove', touch(s, 560)); // 40px in 16ms: 2500 px/s
  now = 1020;
  s.el.fire('touchend', {});
  assert.notEqual(s.sheet.detent, 'peek', 'the flick carried no speed');
});

test('the slop is not counted as instant: a gentle pull stays at half', async () => {
  const s = await makeSheet();
  s.sheet.to('half', { animate: false });
  // Down 8px slowly (240ms), then on at about 400 px/s for 60ms.
  now = 5000;
  s.el.fire('touchstart', touch(s, 300));
  now = 5240;
  s.el.fire('touchmove', touch(s, 308));
  for (let i = 1; i <= 4; i++) { now = 5240 + i * 15; s.el.fire('touchmove', touch(s, 308 + i * 6)); }
  now += 4;
  s.el.fire('touchend', {});
  // Truly 400 px/s at the end: it projects ~80px from 32px below half, so
  // the sheet stays at half. Timing the slop's 8px as instant read 533 px/s,
  // projected ~106px and dropped the sheet to the peek.
  assert.equal(s.sheet.detent, 'half');
});

test('a pointer flick is measured from the press as well', async () => {
  const s = await makeSheet();
  now = 9000;
  s.el.fire('pointerdown', { pointerId: 7, pointerType: 'mouse', button: 0, clientX: 100, clientY: 600, target: s.header });
  now = 9016;
  window.fire('pointermove', { pointerId: 7, buttons: 1, clientX: 100, clientY: 560, preventDefault() {} });
  now = 9020;
  window.fire('pointerup', { pointerId: 7, clientX: 100, clientY: 560 });
  assert.notEqual(s.sheet.detent, 'peek', 'the flick carried no speed');
});
