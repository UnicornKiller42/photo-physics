// Detect again keeps the On ground ticks: they wait for the new run like an
// opened analysis's ticks and go back on the groups found again. Undo and
// Redo skip steps that would only change an earlier detection's ticks, the
// old rows go while detecting, and Clear all of empty groups is a step. The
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
const A = unit([-3, 0.1, 1]);
const B = unit([4, 0.12, 1]);

// What a detection hands back; order says which name each direction gets.
const found = (dirs = [A, B]) => ({
  groups: [...dirs.map((vph) => ({ vertical: false, vph, segments: [] })), { vertical: true, vph: [0, 1, 0], segments: [] }],
  horizon: { flagged: [] },
  segCount: 9,
});

function kit() {
  const env = {
    hints: [],
    calls: [],
    state: {
      img: {}, w: 800, h: 600, mode: 'view', constraints: [], reflections: [], groups: [], activeGroup: 0,
      auto: null, autoPending: null, autoRun: 0, baseMarks: '', pending: null, selected: null,
    },
    ui: { mark: true },
    drag: null,
    cleared: null,
    undoPill: null,
    document: { body: { classList: { add() {}, remove() {} } }, activeElement: null },
    GROUP_COLORS: ['#a', '#b', '#c'],
    AUTO_VERTICAL: '#v',
    autoGroupName: (i) => `V${i + 1}`,
    joinList: (l) => l.join(', '),
    setHint: (t) => env.hints.push(t),
    announce: (t) => env.calls.push(`said ${t}`),
    renderLists: () => env.calls.push('renderLists'),
    draw: () => env.calls.push('draw'),
    listFocus: () => () => {},
    reportMod: { matchAutoTicks },
    createHistory, snapshotMarks, sameMarks,
    autoMod: {
      runAuto: () => new Promise((res, rej) => { env.finish = (dirs) => res(found(dirs)); env.fail = () => rej(new Error('x')); }),
    },
  };
  const code = [
    slice('function marksKey() {', '\n}\n'),
    slice('const marksChanged = ', ';\n'),
    slice('function startAuto() {', '\n}\n'),
    slice('function applyAutoTicks() {', '\n}\n'),
    slice('const marksHistory = createHistory();', '\n}\n'),
    slice('function restoreMarks(m) {', '\n}\n'),
    slice('function stepHistory(dir) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'marksKey, marksChanged, startAuto, takeMarks, commit, marksHistory, stepHistory', env);
  const detect = async (dirs) => {
    api.startAuto();
    env.finish(dirs);
    await tick();
  };
  const flats = () => env.state.auto.groups.map((g) => g.flat);
  return { env, api, detect, flats, s: env.state };
}

test('Detect again puts the ticks back on the groups found again, by direction', async () => {
  const { env, api, detect, flats, s } = kit();
  await detect();
  s.auto.groups[1].flat = true; // V2, direction B
  s.baseMarks = api.marksKey();
  api.startAuto();
  // While detecting the tick waits, in the shape an opened analysis's does.
  assert.deepEqual(s.autoPending.map((t) => [t.name, t.vph]), [['V2', B]]);
  assert.equal(api.marksChanged(), false);
  env.finish([B, A]); // found in the other order this time
  await tick();
  assert.deepEqual(flats(), [true, false, false], 'B is V1 now, and ticked');
  assert.equal(s.autoPending, null);
  assert.equal(api.marksChanged(), false, 'no unsaved changes after a plain Detect again');
  assert.deepEqual(env.hints, []);
});

test('a kept tick no new group matches is named, without calling it saved', async () => {
  const { env, detect, flats, s } = kit();
  await detect();
  s.auto.groups[0].flat = true;
  await detect([B]);
  assert.deepEqual(flats(), [false, false]);
  assert.equal(env.hints.at(-1), 'The On ground tick on V1 matches none of the line groups found this time, so it is not ticked. Tick the group again if it is still there.');
});

test('ticks an opened analysis left waiting are not replaced by Detect again', async () => {
  const { api, s } = kit();
  api.startAuto();
  s.autoPending = [{ name: 'V9', vph: B }];
  api.startAuto(); // still detecting: nothing to carry, the file's ticks stay
  assert.deepEqual(s.autoPending, [{ name: 'V9', vph: B }]);
});

test('Detect again drops a detected-group selection and redraws the lists', async () => {
  const { env, api, detect, s } = kit();
  await detect();
  s.selected = { kind: 'auto', g: 0 };
  env.calls.length = 0;
  api.startAuto();
  assert.equal(s.selected, null);
  assert.ok(env.calls.includes('renderLists') && env.calls.includes('draw'));
  s.selected = { kind: 'shadow', i: 0 };
  api.startAuto();
  assert.deepEqual(s.selected, { kind: 'shadow', i: 0 }, 'other selections stay');
});

test('a mark made while detecting, taken back afterwards, leaves the marks as opened', async () => {
  const { env, api, s } = kit();
  api.startAuto();
  // An analysis opened while detecting, with its tick under another name.
  s.autoPending = [{ name: 'V7', vph: A }, { name: 'V8', vph: unit([0, -1, 0.01]) }];
  s.baseMarks = api.marksKey();
  s.constraints.push({ s: { x: 1, y: 1 }, o: { x: 2, y: 2 }, deg: 2 });
  env.finish();
  await tick();
  assert.equal(api.marksChanged(), true);
  s.constraints = [];
  assert.equal(api.marksChanged(), false);
  s.auto.groups[0].flat = false;
  assert.equal(api.marksChanged(), true, 'the tick as it went on is part of the baseline');
});

test('Undo skips steps that only change an earlier detection\'s ticks', async () => {
  const { env, api, detect, flats, s } = kit();
  await detect();
  s.constraints.push({ s: { x: 1, y: 1 }, o: { x: 2, y: 2 }, deg: 2 });
  api.commit({ ...api.takeMarks(), constraints: [] }, 'S1 added');
  const before = api.takeMarks();
  s.auto.groups[0].flat = true;
  api.commit(before, 'group V1 on the ground');
  await detect();
  assert.deepEqual(flats(), [true, false, false]);
  env.calls.length = 0;
  // The tick step belongs to the old run: Undo goes straight to S1.
  assert.equal(api.stepHistory(-1), true);
  assert.deepEqual(env.calls.filter((c) => c.startsWith('said')), ['said Undone: S1 added.']);
  assert.deepEqual(s.constraints, []);
  assert.deepEqual(flats(), [true, false, false], 'the new run keeps its ticks');
  assert.equal(api.stepHistory(-1), false, 'nothing left that would change anything');
  assert.equal(api.marksHistory.canUndo, false);
  assert.equal(api.stepHistory(1), true);
  assert.equal(s.constraints.length, 1);
  assert.equal(api.stepHistory(1), false);
});

test('an older step leaves ticks waiting for the new run alone', async () => {
  const { env, api, detect, flats, s } = kit();
  await detect();
  s.auto.groups[0].flat = true;
  s.constraints.push({ s: { x: 1, y: 1 }, o: { x: 2, y: 2 }, deg: 2 });
  api.commit({ ...api.takeMarks(), constraints: [] }, 'S1 added');
  api.startAuto();
  api.stepHistory(-1);
  assert.deepEqual(s.constraints, []);
  assert.deepEqual(s.autoPending.map((t) => t.name), ['V1']);
  env.finish();
  await tick();
  assert.deepEqual(flats(), [true, false, false]);
});

test('the history drops steps the caller says would change nothing', () => {
  const h = createHistory();
  h.push({ n: 1 }, 'one');
  h.push({ n: 2 }, 'two');
  h.push({ n: 3 }, 'three');
  const step = h.undo({ n: 4 }, (m) => m.n === 3);
  assert.equal(step.label, 'two');
  assert.equal(h.size, 1, 'the dropped step is gone');
  assert.equal(h.redo({ n: 2 }, (m) => m.n === 4), null);
  assert.equal(h.canRedo, false);
  assert.equal(h.undo({ n: 2 }, () => true), null);
  assert.equal(h.canUndo, false);
});

test('Clear all of only empty groups is a step in the history', () => {
  const code = [slice('function commit(before, label) {', '\n}\n'), slice('function clearMarks() {', '\n}\n')].join('\n');
  const history = createHistory();
  const state = { constraints: [], reflections: [], mode: 'lines', pending: null, groups: [
    { name: 'A', flat: false, segments: [] }, { name: 'B', flat: false, segments: [] },
  ] };
  const env = {
    state, drag: null, cleared: null, marksHistory: history, sameMarks,
    takeMarks: () => snapshotMarks(state),
    addGroup: () => state.groups.push({ name: 'A', flat: false, segments: [] }),
  };
  const api = lift(code, 'clearMarks', env);
  history.push({ any: 1 }, 'x');
  history.undo({ any: 2 }); // something to redo
  api.clearMarks();
  assert.equal(state.groups.length, 1);
  assert.equal(history.undoLabel, 'Clear all marks');
  assert.equal(history.canRedo, false, 'the redo stack goes, as with any change');
  // Nothing to clear: no step.
  api.clearMarks();
  assert.equal(history.size, 1);
});
