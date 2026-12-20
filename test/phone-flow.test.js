// The flow a first-time visitor follows: a finding opened from a sheet at
// full height, a tap on the answer at the lowest detent, the walkthrough's
// last step and its copy, the result while marking, the off-screen arrow's
// label and the words under the generated examples. The app.js pieces are
// lifted from its source and run against stand-ins; the sheet runs on a stub
// page as in sheet-gestures.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeShadows } from '../src/solver.js';
import { EXAMPLES } from '../src/examples.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// ---------- a finding opened from a sheet at full height ----------

function makeOpenDetail(detent) {
  const code = slice('function openDetail(', '\n}\n');
  const moves = [];
  const sheet = {
    enabled: true,
    detent,
    to(d, o = {}) { moves.push({ d, ...o }); this.detent = d; },
  };
  const el = { open: true };
  const fn = new Function('sheet', `
    const state = { img: {}, mode: 'shadow', selected: null };
    const ui = { view: 'home', cards: [{ id: 'shadows', box: [0, 0, 10, 10] }] };
    const CHECK_MODE = { shadows: 'shadow' };
    let tourStep = -1, tourApplied = false;
    const $ = () => (${JSON.stringify(el)});
    const setMarking = () => {}, showView = () => {}, renderDetail = () => {}, renderTour = () => {};
    const zoomToBox = () => {}, fitView = () => {}, moveFocus = () => {};
    ${code}
    return openDetail;`)(sheet);
  return { open: (o) => fn('shadows', o), sheet, moves };
}

test('opening a finding lowers a full sheet to half, so its photo shows', () => {
  const full = makeOpenDetail('full');
  full.open({ animate: false });
  assert.deepEqual(full.moves, [{ d: 'half', animate: false }]);
  // From the lowest detent it rises to half, as before.
  const peek = makeOpenDetail('peek');
  peek.open();
  assert.deepEqual(peek.moves, [{ d: 'half', animate: true }]);
  // Already at half: the sheet stays put.
  const half = makeOpenDetail('half');
  half.open();
  assert.equal(half.moves.length, 0);
});

// ---------- a tap on the answer at the lowest detent ----------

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
  globalThis.window = listeners({ innerHeight: 812, matchMedia: () => ({ matches: true }), getSelection: () => null });
  globalThis.document = { activeElement: null };
  globalThis.requestAnimationFrame = () => {};
  globalThis.cancelAnimationFrame = () => {};
  const grip = node();
  const header = node();
  const scroller = node({ scrollTop: 0, scrollHeight: 700, clientHeight: 700 });
  const el = node({ offsetHeight: 754, setPointerCapture() {} });
  const said = [];
  const { createSheet } = await import('../src/sheet.js');
  const sheet = createSheet(el, { grip, header, scroller, peek: () => 160, announce: (t) => said.push(t) });
  sheet.enable(true);
  return { sheet, scroller, said };
}

// A click on an element inside the panel; `control` makes it a button.
const click = (control = false, extra = {}) => ({
  detail: 1, defaultPrevented: false,
  target: { closest: (sel) => (control && /button/.test(sel) ? {} : null) },
  ...extra,
});

test('at the lowest detent a tap on the answer raises the sheet to half', async () => {
  const s = await makeSheet();
  assert.equal(s.sheet.detent, 'peek');
  s.scroller.fire('click', click());
  assert.equal(s.sheet.detent, 'half');
  assert.deepEqual(s.said, ['Panel at half height']);
  // At half height a tap does nothing more: the grip and drags take it on.
  s.scroller.fire('click', click());
  assert.equal(s.sheet.detent, 'half');
});

test('a tap on a control at the lowest detent keeps its own meaning', async () => {
  const s = await makeSheet();
  s.scroller.fire('click', click(true));
  assert.equal(s.sheet.detent, 'peek');
  // A click already handled (a drag's click is eaten) moves nothing either.
  s.scroller.fire('click', click(false, { defaultPrevented: true }));
  assert.equal(s.sheet.detent, 'peek');
  // On the desktop the sheet is off.
  s.sheet.enable(false);
  s.scroller.fire('click', click());
  assert.equal(s.sheet.detent, 'peek');
});

test('the tap adds no focus stop: the grip stays the keyboard way up', () => {
  const sheetSrc = readFileSync(new URL('../src/sheet.js', import.meta.url), 'utf8');
  assert.doesNotMatch(sheetSrc, /tabIndex\s*=|setAttribute\('tabindex'/);
  assert.doesNotMatch(src, /\$\('summary'\)[^\n]*tabindex/i);
});

// ---------- the walkthrough ----------

const TOUR = new Function(`${slice('const TOUR = [', '\n];\n')} return TOUR;`)();

function makeTour() {
  const code = slice('function renderTour() {', '\n}\n') + slice('function walkthroughEnd() {', '\n}\n');
  const els = {};
  const $ = (id) => (els[id] ||= {
    hidden: false, disabled: false, textContent: '', parentNode: { querySelector: () => null },
    append() {}, after() {},
  });
  const api = new Function('$', 'TOUR', `
    let steps = TOUR, stepsMeta = { label: 'Walkthrough', credit: null }, tourStep = -1, tourApplied = false;
    const appendWithIds = (el, t) => { el.textContent = t; };
    const renderTourStale = () => {};
    ${code}
    return {
      go(i, applied = true) { tourStep = i; tourApplied = applied; renderTour(); },
      notes(list) { steps = list; },
      walkthroughEnd,
    };`)($, TOUR);
  return { api, $ };
}

test('the walkthrough ends on "Open a photo", which opens the file picker', () => {
  const t = makeTour();
  t.api.go(TOUR.length - 1);
  assert.equal(t.$('tourNext').textContent, 'Open a photo');
  assert.equal(t.api.walkthroughEnd(), true);
  // Back stays, and so does the close button (it is never hidden here).
  assert.equal(t.$('tourBack').hidden, false);
  assert.equal(t.$('tourBack').disabled, false);
  t.api.go(TOUR.length - 2);
  assert.equal(t.$('tourNext').textContent, 'Next');
  // A case's notes keep their own last button.
  t.api.notes([TOUR[0], TOUR[1]]);
  t.api.go(1);
  assert.equal(t.$('tourNext').textContent, 'Done');
  assert.equal(t.api.walkthroughEnd(), false);
  // The button opens the picker there; the Right arrow still just ends it.
  const handler = slice("$('tourNext').addEventListener('click', (e) => {", '\n});\n');
  assert.match(handler, /if \(walkthroughEnd\(\)\) \$\('file'\)\.click\(\);\n\s*else \{ tourNext\(/);
  assert.doesNotMatch(slice('function tourNext(', '\n}\n'), /file/);
});

test('the last step speaks of the tolerance slider, not of raising a tolerance', () => {
  const last = TOUR[TOUR.length - 1];
  assert.equal(last.title, 'Your turn');
  assert.doesNotMatch(last.text, /raise the tolerance/i);
  assert.match(last.text, /tolerance to the right/);
  // The sliders go by that name.
  assert.match(src, /'aria-label', `Tolerance for \$\{name\}, in degrees`/);
  assert.match(src, /toleranceRow\(list, id, k, 'S', /);
});

test('the shadow step explains why S3 and S5 are red, as the demo data has it', async () => {
  // The demo is drawn on a canvas; a stand-in takes every call.
  const any = new Proxy(function () {}, {
    get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : any),
    set: () => true,
    apply: () => any,
  });
  globalThis.document = { createElement: () => ({ getContext: () => any, toDataURL: () => '' }) };
  const { renderDemo } = await import('../src/demo.js');
  const d = renderDemo();
  const r = analyzeShadows(d.shadows, { x: d.width / 2, y: d.height / 2 });
  // Red is the smallest set that cannot agree.
  const red = r.conflict.map((i) => `S${i + 1}`);
  assert.deepEqual(red, ['S3', 'S4', 'S5']);
  assert.deepEqual(r.outliers.map((i) => `S${i + 1}`), ['S4']);
  const text = TOUR[1].text;
  assert.match(text, /S4 cannot/);
  assert.match(text, /S3 and S5 are red only because, together with S4, they make the contradiction\./);
  assert.doesNotMatch(TOUR.map((s) => s.text).join(' '), /!/);
});

// ---------- the result while marking ----------

function makeMarking(state) {
  const code = slice('// Where the check being marked stands', 'function placePoint(');
  return new Function('state', `
    const label = (n) => \`S\${n + 1}\`;
    ${slice('function joinList(', '\n}\n')}
    ${code.replace('function placePoint(', '')}
    return { markStatus, markResultText };`)(state);
}

test('marking says how the check came out once it can be tested', () => {
  const state = { mode: 'shadow', constraints: [{}, {}], shadowResult: { consistent: true } };
  const m = makeMarking(state);
  assert.equal(m.markStatus(), 'need', 'two shadows always agree');
  state.constraints.push({});
  assert.equal(m.markStatus(), 'ok');
  assert.equal(m.markResultText('ok'), 'All 3 shadows fit one light. Add more, or click Done.');
  state.constraints.push({});
  state.shadowResult = { consistent: false, conflict: [1, 3] };
  assert.equal(m.markStatus(), 'bad');
  assert.equal(m.markResultText('bad'), 'S2 and S4 can’t share one light. One misplaced point does this too, so check each pair before reading anything into it.');

  Object.assign(state, { mode: 'lines', activeGroup: 0, groups: [{ name: 'A', segments: [{}, {}, {}] }], groupResults: [{ status: 'ok' }] });
  assert.equal(m.markStatus(), 'ok');
  assert.equal(m.markResultText('ok'), 'Lines A: all 3 meet at one point. Add more, or click Done.');
  state.groupResults = [{ status: 'need-more' }];
  assert.equal(m.markStatus(), 'need');

  Object.assign(state, { mode: 'reflect', reflections: [{}, {}, {}, {}], reflResult: { status: 'bad' } });
  assert.equal(m.markStatus(), 'bad');
  assert.equal(m.markResultText('bad'), 'The reflections don’t meet at one point. One misplaced point or a curved surface does this too, so check each pair before reading anything into it.');
  for (const t of [m.markResultText('ok'), m.markResultText('bad')]) assert.doesNotMatch(t, /!/);
});

test('placing a mark shows the result only when it becomes testable or changes', () => {
  const code = slice('function placePoint(p) {', '\n}\n');
  assert.match(code, /const was = markStatus\(\);[\s\S]*analyze\(\);/);
  assert.match(code, /const result = now !== 'need' && now !== was \? markResultText\(now\) : '';\n(?:\s*\/\/[^\n]*\n)*(?:\s*const wait = !result && waitNote\(\);\n)?\s*if \(result\) \{\n\s*setHint\(result\);\n\s*summaryHeard\(\);/);
  assert.match(code, /return \{ id, more, result \};/);
  // From the keyboard the result follows the spoken placement.
  assert.match(slice('function addPoint(', '\n}\n'), /\(done\.result \? ` \$\{done\.result\}` : ''\)/);
});

// ---------- the arrow to a point off screen ----------

test('the off-screen arrow label sits on the same dark plate as the mark labels', () => {
  const code = slice('function offscreenArrow(', '\n}\n');
  const calls = [];
  const ctx = {
    save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() { calls.push(['fill', this.fillStyle]); },
    roundRect: (x, y, w, h, r) => calls.push(['plate', x, y, w, h, r]),
    strokeText: () => calls.push(['stroke']),
    measureText: (t) => ({ width: t.length * 7 }),
    fillText: (t, x, y) => calls.push(['text', t, x, y]),
  };
  const fn = new Function('ctx', 'MONO', 'stageRect', 'visibleRect', 'toScreen', `${code}; return offscreenArrow;`)(
    ctx, '', () => ({ width: 375, height: 812 }), () => ({ x: 0, y: 52, w: 319, h: 500 }), (p) => p);
  fn({ x: 160, y: -400 }, 'Light', '#7fd67f');
  const plate = calls.find((c) => c[0] === 'plate');
  const text = calls.find((c) => c[0] === 'text');
  assert.ok(plate, 'a plate is drawn');
  assert.ok(calls.indexOf(plate) < calls.indexOf(text), 'under the text');
  assert.ok(!calls.some((c) => c[0] === 'stroke'), 'no thin outline');
  const plateFill = calls[calls.indexOf(plate) + 1];
  assert.deepEqual(plateFill, ['fill', 'rgba(13, 14, 16, 0.86)']);
  // The text sits inside it, as in tag(): 4 px in, the baseline 11 px down.
  const [, x, y, w, h, r] = plate;
  assert.equal(h, 15);
  assert.equal(r, 3);
  assert.ok(text[2] >= x + 3 && text[2] + 5 * 7 <= x + w - 3);
  assert.ok(text[3] - y >= 10 && text[3] - y <= 12);
  // The colour of tag()'s plate.
  assert.match(slice('function tag(p, text, color) {', '\n}\n'), /rgba\(13, 14, 16, 0\.86\)/);
});

// ---------- the words under the examples ----------

test('every example in the gallery shows a result, the generated ones too', () => {
  const code = slice('const AUTO_VERDICT = ', '\n') + slice('const VERDICT_WORD = ', '\n') + slice('const caseVerdict = ', '\n');
  const { word, key } = new Function(`${code} return { word: (c) => VERDICT_WORD[caseVerdict(c)], key: caseVerdict };`)();
  for (const c of EXAMPLES) {
    assert.ok(word(c), `${c.id} has a word`);
    assert.notEqual(word(c), 'Automatic checks', `${c.id} shows a result`);
  }
  const lake = EXAMPLES.find((c) => c.id === 'generated-lake');
  const tailor = EXAMPLES.find((c) => c.id === 'generated-tailor');
  // Its deep blue sky has the red channel at zero, which the grain check
  // leaves out, so nothing stands out (it used to read as a clean strip).
  assert.equal(word(lake), 'Nothing stood out');
  assert.equal(key(lake), 'clear');
  assert.equal(word(tailor), 'Nothing stood out');
  // The same words the summary uses once the case is open.
  const plain = readFileSync(new URL('../src/plain.js', import.meta.url), 'utf8');
  assert.match(plain, /worth a closer look/);
  assert.match(plain, /'Nothing stood out'/);
});
