// Phone-size details: finger-size targets, the sheet's list scrolling at half
// height without fighting the drag, neutral grip names, and the update pill
// in its own place in the top bar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

// The body of the first `@media <query> {` block that contains `marker`,
// braces balanced.
function mediaBlock(css, query, marker = '') {
  let at = css.indexOf(`@media ${query} {`);
  while (at >= 0 && marker && !css.slice(at, css.indexOf('\n}', at)).includes(marker)) at = css.indexOf(`@media ${query} {`, at + 1);
  assert.ok(at >= 0, `style has @media ${query}`);
  let i = css.indexOf('{', at) + 1;
  const start = i;
  for (let depth = 1; depth; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') depth--;
  }
  return css.slice(start, i - 1);
}
// The declarations of `selector { ... }` inside some CSS (first match).
function rule(css, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `found ${selector}`);
  return m[1];
}
const px = (decls, prop) => {
  const m = decls.match(new RegExp(`(?:^|[;\\s])${prop}:\\s*(-?\\d+)px`));
  assert.ok(m, `${prop} in ${decls.trim()}`);
  return Number(m[1]);
};

const css = read('style.css');
const phone = mediaBlock(css, '(max-width: 759px)', '.grip-wrap');
const coarse = mediaBlock(css, '(pointer: coarse)', '44 px targets');

test('the grip is at least 44px tall and wide while its pill stays 36 x 5', () => {
  const grip = rule(phone, '.grip');
  assert.ok(px(grip, 'height') >= 44);
  assert.ok(px(grip, 'width') >= 44);
  const pill = rule(phone, '.grip::before');
  assert.equal(px(grip, 'width') - px(pill, 'left') - px(pill, 'right'), 36);
  assert.equal(px(pill, 'height'), 5);
  // The strip it sits in keeps its height, so the sheet does not move.
  assert.equal(px(rule(phone, '.grip-wrap'), 'height'), 22);
  assert.match(grip, /margin:\s*-11px 0/);
});

test('segmented buttons and small inline links get 44px for fingers', () => {
  assert.equal(px(rule(coarse, '.seg button'), 'min-height'), 44);
  assert.equal(px(rule(coarse, '.seg.small button'), 'min-height'), 44);
  assert.equal(px(rule(coarse, '.hero-foot a'), 'min-height'), 44);
  const doc = mediaBlock(read('doc.css'), '(pointer: coarse)');
  assert.equal(px(rule(doc, '.doc .foot a'), 'min-height'), 44);
});

test('the update pill sits in the top bar, not over the photo with the hint', () => {
  const src = read('src/pwa.js');
  assert.doesNotMatch(src, /hint-pill/);
  assert.match(src, /\.topbar \.brand/);
  assert.doesNotMatch(css, /\.hint-pill\.pwa-pill|#hint[^{]*\.pwa-pill/);
});

test('on phones the pill clips only the wordmark link, so the heading and the way back stay', () => {
  const phone = mediaBlock(css, '(max-width: 759px)', '.pwa-pill');
  assert.doesNotMatch(phone, /display:\s*none/);
  // Not h1.wordmark: the page's only heading stays in the accessibility tree.
  assert.doesNotMatch(phone, /\.pwa-pill\)\s*\.wordmark|h1\.wordmark/);
  const decl = rule(phone, '.brand:has(.pwa-pill) a.wordmark:not(:focus-visible)');
  // The same clip as .vh.
  for (const d of ['position: absolute', 'width: 1px', 'height: 1px', 'overflow: hidden', 'clip-path: inset(50%)']) assert.ok(decl.includes(d), d);
});

// ---------- the sheet, on a stub page ----------

function stubPage() {
  const listeners = (o) => {
    o.on = {};
    o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
    o.removeEventListener = () => {};
    return o;
  };
  const props = {};
  const node = (extra = {}) => listeners({
    style: { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } },
    dataset: {}, classList: { add() {}, remove() {} }, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    contains(n) { return n === this; }, focus() {}, querySelector: () => null,
    ...extra,
  });
  globalThis.window = listeners({ innerHeight: 812, matchMedia: () => ({ matches: true }), getSelection: () => null });
  globalThis.document = { activeElement: null };
  const grip = node();
  const header = node();
  const scroller = node({ scrollTop: 0, scrollHeight: 700, clientHeight: 700 });
  const el = node({ offsetHeight: 754 });
  el.contains = (n) => n === el || n === grip || n === header || n === scroller;
  return { el, grip, header, scroller, props };
}

async function makeSheet() {
  const page = stubPage();
  const { createSheet } = await import('../src/sheet.js');
  const sheet = createSheet(page.el, { grip: page.grip, header: page.header, scroller: page.scroller, peek: () => 160 });
  sheet.enable(true);
  return { ...page, sheet };
}

// One finger moving straight up or down by `dy` from y=500 on `target`.
function swipe({ el }, target, dy) {
  let prevented = false;
  const ev = (y) => ({ touches: [{ clientX: 100, clientY: y }], target, cancelable: true, preventDefault() { prevented = true; } });
  for (const f of el.on.touchstart) f(ev(500));
  for (const step of [dy / 3, (2 * dy) / 3, dy]) for (const f of el.on.touchmove) f(ev(500 + step));
  return prevented; // true: the sheet took the gesture
}

test('grip names speak of the panel, not of findings', async () => {
  const s = await makeSheet();
  const names = [];
  for (const d of ['peek', 'half', 'full']) { s.sheet.to(d, { animate: false }); names.push(s.grip.attrs['aria-label']); }
  assert.deepEqual(names, ['Raise the panel', 'Raise the panel to full height', 'Lower the panel']);
  assert.doesNotMatch(read('src/sheet.js'), /GRIP_LABEL = [^\n]*findings/i);
});

test('at half height a long list scrolls, a short one leaves the drag to the sheet', async () => {
  const s = await makeSheet();
  s.sheet.to('half', { animate: false });
  assert.equal(s.scroller.style.overflowY, 'auto');
  // 754 tall, 52% of 812 = 422 showing: 332px below the screen.
  assert.equal(s.props['--sheet-hidden'], '332px');

  // Short list: nothing to scroll, so a drag up on it raises the sheet.
  assert.equal(swipe(s, s.scroller, -60), true, 'short list: the sheet moves');
  for (const f of s.el.on.touchend) f();
  s.sheet.to('half', { animate: false });

  // Long list: dragging up scrolls it, the sheet stays.
  s.scroller.scrollHeight = 1400;
  assert.equal(swipe(s, s.scroller, -60), false, 'long list: the list scrolls');
  for (const f of s.el.on.touchend) f();
  assert.equal(s.sheet.detent, 'half');

  // From the top of the list, a pull down still moves the sheet.
  s.scroller.scrollTop = 0;
  assert.equal(swipe(s, s.scroller, 60), true, 'pull down at the top: the sheet moves');
  for (const f of s.el.on.touchend) f();
  s.sheet.to('half', { animate: false });

  // Scrolled down, a pull down scrolls the list back instead.
  s.scroller.scrollTop = 200;
  assert.equal(swipe(s, s.scroller, 60), false, 'scrolled list: the list scrolls back');
  for (const f of s.el.on.touchend) f();

  // The header and grip always move the sheet.
  assert.equal(swipe(s, s.header, -60), true, 'header: the sheet moves');
  for (const f of s.el.on.touchend) f();
});

test('the lowest detent never scrolls and the spacer is only for half height', async () => {
  const s = await makeSheet();
  s.sheet.to('half', { animate: false });
  s.scroller.scrollTop = 120;
  s.sheet.to('peek', { animate: false });
  assert.equal(s.scroller.style.overflowY, 'hidden');
  assert.equal(s.scroller.scrollTop, 0);
  assert.equal(s.props['--sheet-hidden'], '0px');
  s.sheet.to('full', { animate: false });
  assert.equal(s.props['--sheet-hidden'], '0px');
  s.sheet.enable(false);
  assert.equal('--sheet-hidden' in s.props, false);
});
