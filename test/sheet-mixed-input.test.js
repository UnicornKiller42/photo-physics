// A finger (or a palm resting on an iPad) that lands while a pen or mouse
// is dragging the sheet must not take the drag over: the sheet keeps
// following the pointer, with no jump when it next moves. The sheet runs on
// a stub page, with motion off so nothing springs.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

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

const yNow = (s) => Number(/translate3d\(0, (-?[\d.]+)px/.exec(s.el.style.transform)[1]);
const pen = (s, y, extra = {}) => ({ pointerId: 3, pointerType: 'pen', button: 0, buttons: 1, clientX: 100, clientY: y, target: s.header, preventDefault() {}, ...extra });
const finger = (s, y) => ({ touches: [{ clientX: 100, clientY: y, touchType: 'direct' }], target: s.header, cancelable: true, preventDefault() {} });

test('a finger landing during a pen drag does not take it over', async () => {
  const s = await makeSheet();
  const start = yNow(s);
  s.el.fire('pointerdown', pen(s, 500));
  window.fire('pointermove', pen(s, 440));
  assert.equal(yNow(s), start - 60);
  // A palm lands lower down and slides.
  s.el.fire('touchstart', finger(s, 200));
  for (const y of [220, 260]) s.el.fire('touchmove', finger(s, y));
  assert.equal(yNow(s), start - 60, 'the finger moved the sheet');
  // The pen moves on: the sheet follows it from where it was.
  window.fire('pointermove', pen(s, 430));
  assert.equal(yNow(s), start - 70);
  s.el.fire('touchend', { touches: [] });
  assert.ok(s.el.classList.contains('dragging'), 'the palm lifting ended the pen drag');
  window.fire('pointerup', pen(s, 430, { buttons: 0 }));
  assert.ok(!s.el.classList.contains('dragging'));
});
