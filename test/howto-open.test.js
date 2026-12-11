// "How to mark" opens by itself while the open check has no marks, and once
// closed by hand stays closed (localStorage pp-howto). The pieces are lifted
// from src/app.js and run against stand-ins. Also the Clear all pill's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clearedText } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function kit({ stored = null, throws = false } = {}) {
  const a = src.indexOf('const modeHasMarks =');
  const b = src.indexOf('function setLinesHint() {', a);
  assert.ok(a >= 0 && b > a, 'src/app.js has the How to mark block');
  const summary = { listeners: [], addEventListener(t, f) { this.listeners.push(f); } };
  const howto = { open: false, querySelector: () => summary };
  const store = {
    saved: {},
    getItem(k) { if (throws) throw new Error('blocked'); return k === 'pp-howto' ? stored : null; },
    setItem(k, v) { if (throws) throw new Error('blocked'); this.saved[k] = v; },
  };
  const state = { mode: 'shadow', constraints: [], groups: [], reflections: [] };
  const api = new Function('state', '$', 'localStorage', `${src.slice(a, b)}\nreturn { syncHowto };`)(
    state, () => howto, store);
  const clickSummary = () => { for (const f of summary.listeners) f(); howto.open = !howto.open; };
  return { state, howto, store, clickSummary, ...api };
}

test('How to mark opens while the open check has no marks, and closes on its first', () => {
  const k = kit();
  k.syncHowto();
  assert.equal(k.howto.open, true);
  k.state.constraints.push({});
  k.syncHowto();
  assert.equal(k.howto.open, false);
  // Lines has none yet: it opens again there.
  k.state.mode = 'lines';
  k.state.groups = [{ segments: [] }];
  k.syncHowto();
  assert.equal(k.howto.open, true);
});

test('opened by hand with marks, it is left open as more marks come', () => {
  const k = kit();
  k.state.reflections.push({});
  k.state.mode = 'reflect';
  k.syncHowto();
  assert.equal(k.howto.open, false);
  k.howto.open = true;
  k.state.reflections.push({});
  k.syncHowto();
  assert.equal(k.howto.open, true);
});

test('closed by hand once, it is remembered and stays closed', () => {
  const k = kit();
  k.syncHowto();
  k.clickSummary();
  assert.equal(k.howto.open, false);
  assert.equal(k.store.saved['pp-howto'], 'closed');
  k.state.mode = 'lines';
  k.syncHowto();
  assert.equal(k.howto.open, false);
  // Opening it by hand saves nothing.
  const fresh = kit();
  fresh.state.constraints.push({});
  fresh.syncHowto();
  fresh.clickSummary();
  assert.deepEqual(fresh.store.saved, {});
});

test('a stored close keeps it shut, and blocked storage does not throw', () => {
  const k = kit({ stored: 'closed' });
  k.syncHowto();
  assert.equal(k.howto.open, false);
  const blocked = kit({ throws: true });
  blocked.syncHowto();
  assert.equal(blocked.howto.open, true);
  assert.doesNotThrow(() => blocked.clickSummary());
});

test('How to mark sits above Snap and Clear, and renderLists keeps it in step', () => {
  assert.ok(html.indexOf('id="howto"') < html.indexOf('id="snap"'));
  assert.match(html, /<span class="row-title">Clear all marks<\/span><span class="row-sub">Shadows, lines and reflections<\/span>/);
  const r = src.slice(src.indexOf('function renderLists() {'), src.indexOf('\n}\n', src.indexOf('function renderLists() {')));
  assert.match(r, /syncHowto\(\);/);
});

test('the Clear all pill names what went', () => {
  const m = (c, segs, r) => ({ constraints: Array(c).fill({}), groups: segs.map((n) => ({ segments: Array(n).fill({}) })), reflections: Array(r).fill({}) });
  assert.equal(clearedText(m(4, [4, 2], 0)), '4 shadows, 6 lines cleared');
  assert.equal(clearedText(m(1, [], 0)), '1 shadow cleared');
  assert.equal(clearedText(m(0, [1], 1)), '1 line, 1 reflection cleared');
  assert.equal(clearedText(m(2, [3], 2)), '2 shadows, 3 lines, 2 reflections cleared');
  assert.equal(clearedText(m(0, [0], 0)), 'Marks cleared');
});

test('opened by hand, a trip to an empty check and back leaves it open; grain is ignored', () => {
  const k = kit();
  k.state.constraints.push({});
  k.syncHowto();
  k.howto.open = true; // opened by hand in Shadows, which has marks
  k.state.mode = 'lines';
  k.state.groups = [{ segments: [] }];
  k.syncHowto();
  assert.equal(k.howto.open, true);
  k.state.mode = 'grain';
  k.syncHowto();
  assert.equal(k.howto.open, true);
  k.state.mode = 'shadow';
  k.syncHowto();
  assert.equal(k.howto.open, true);
});

test('opened by hand, an undo to zero and a redo in the same check leave it open', () => {
  const k = kit();
  k.state.constraints.push({});
  k.syncHowto();
  assert.equal(k.howto.open, false);
  k.clickSummary(); // opened by hand
  assert.equal(k.howto.open, true);
  k.state.constraints.length = 0;
  k.syncHowto();
  k.state.constraints.push({});
  k.syncHowto();
  assert.equal(k.howto.open, true);
});
