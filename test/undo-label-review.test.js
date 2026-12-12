// After Detect again, the Undo and Redo buttons name the step they will take
// back, not one from the earlier detection that pressing them would skip. The
// app.js pieces are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHistory, snapshotMarks, sameMarks } from '../src/history.js';
import { matchAutoTicks } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const found = () => ({
  groups: [unit([-3, 0.1, 1]), unit([4, 0.12, 1])].map((vph) => ({ vertical: false, vph, segments: [] }))
    .concat({ vertical: true, vph: [0, 1, 0], segments: [] }),
  horizon: { flagged: [] },
  segCount: 9,
});

function button() {
  const attrs = {};
  return { disabled: false, title: '', attrs, setAttribute: (k, v) => { attrs[k] = v; }, focus() {} };
}

function kit() {
  const els = { undo: button(), redo: button() };
  const env = {
    said: [],
    state: {
      img: {}, w: 800, h: 600, mode: 'view', constraints: [], reflections: [], groups: [], activeGroup: 0,
      auto: null, autoPending: null, autoRun: 0, baseMarks: '', pending: null, selected: null,
    },
    ui: { mark: true },
    drag: null,
    cleared: null,
    undoPill: null,
    document: { body: { classList: { add() {}, remove() {} } }, activeElement: null },
    $: (id) => els[id],
    GROUP_COLORS: ['#a', '#b', '#c'],
    AUTO_VERTICAL: '#v',
    autoGroupName: (i) => `V${i + 1}`,
    joinList: (l) => l.join(', '),
    announce: (t) => env.said.push(t),
    listFocus: () => () => {},
    reportMod: { matchAutoTicks },
    createHistory, snapshotMarks, sameMarks,
    autoMod: { runAuto: () => new Promise((res) => { env.finish = () => res(found()); }) },
  };
  const code = [
    slice('function marksKey() {', '\n}\n'),
    slice('function startAuto() {', '\n}\n'),
    slice('function applyAutoTicks() {', '\n}\n'),
    slice('const marksHistory = createHistory();', '\n}\n'),
    slice('function restoreMarks(m) {', '\n}\n'),
    slice('function stepHistory(dir) {', '\n}\n'),
    slice('function updateHistoryButtons() {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'startAuto, takeMarks, commit, stepHistory, updateHistoryButtons', env);
  const detect = async () => { api.startAuto(); env.finish(); await tick(); };
  return { env, api, els, detect, s: env.state };
}

// S1 added, then V1 ticked On ground, then Detect again.
async function tickThenDetectAgain(k) {
  const { api, detect, s } = k;
  await detect();
  s.constraints.push({ s: { x: 1, y: 1 }, o: { x: 2, y: 2 }, deg: 2 });
  api.commit({ ...api.takeMarks(), constraints: [] }, 'S1 added');
  const before = api.takeMarks();
  s.auto.groups[0].flat = true;
  api.commit(before, 'group V1 on the ground');
  await detect();
}

test('after Detect again, Undo is named after the step it will take back', async () => {
  const k = kit();
  await tickThenDetectAgain(k);
  k.api.updateHistoryButtons();
  assert.equal(k.els.undo.title, 'Undo S1 added');
  assert.equal(k.els.undo.attrs['aria-label'], 'Undo S1 added');
  k.api.stepHistory(-1);
  assert.equal(k.env.said.at(-1), 'Undone: S1 added.', 'the button said what Undo did');
});

test('a stack of only skipped steps leaves the button as an empty one', async () => {
  const k = kit();
  await k.detect();
  const before = k.api.takeMarks();
  k.s.auto.groups[0].flat = true;
  k.api.commit(before, 'group V1 on the ground');
  await k.detect();
  k.api.updateHistoryButtons();
  assert.equal(k.els.undo.disabled, true);
  assert.equal(k.els.undo.title, 'Undo');
});

test('after Detect again, Redo skips a step from the earlier detection too', async () => {
  const k = kit();
  await tickThenDetectAgain(k);
  k.api.stepHistory(-1); // S1 added; the tick step is skipped
  k.api.updateHistoryButtons();
  assert.equal(k.els.redo.title, 'Redo S1 added');
  // A redo stack whose top would change nothing after another detection.
  const k2 = kit();
  await k2.detect();
  const before = k2.api.takeMarks();
  k2.s.auto.groups[0].flat = true;
  k2.api.commit(before, 'group V1 on the ground');
  k2.api.stepHistory(-1); // the tick goes, and can be redone
  await k2.detect();
  k2.api.updateHistoryButtons();
  assert.equal(k2.els.redo.disabled, true, 'redoing the old tick would change nothing');
  assert.equal(k2.els.redo.title, 'Redo');
});
