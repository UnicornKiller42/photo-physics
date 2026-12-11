// On ground ticks on detected line groups count as changed marks, as Save
// analysis keeps them. The detection finishes after the photo or analysis
// opened, so ticks it puts on then must not count as a change. The app.js
// pieces are lifted from its source and run against stand-ins, as in
// desktop-open.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

// What the detection hands back: two ground-like groups and a vertical one.
const found = () => ({
  groups: [
    { vertical: false, vph: unit([-3, 0.1, 1]), segments: [] },
    { vertical: false, vph: unit([4, 0.12, 1]), segments: [] },
    { vertical: true, vph: [0, 1, 0], segments: [] },
  ],
  horizon: { flagged: [] },
  segCount: 9,
});

function kit() {
  const env = {
    hints: [],
    state: { img: {}, w: 800, h: 600, constraints: [], reflections: [], groups: [], auto: null, autoPending: null, autoRun: 0, baseMarks: '' },
    ui: {},
    document: { body: { classList: { add() {}, remove() {} } } },
    GROUP_COLORS: ['#a', '#b', '#c'],
    AUTO_VERTICAL: '#v',
    autoGroupName: (i) => `V${i + 1}`,
    joinList: (l) => l.join(', '),
    setHint: (t) => env.hints.push(t),
    listFocus: () => () => {},
    reportMod: { matchAutoTicks },
    autoMod: {
      runAuto: () => new Promise((res, rej) => { env.finish = () => res(found()); env.fail = () => rej(new Error('x')); }),
    },
  };
  const code = slice('function marksKey() {', '\n}\n') + slice('const marksChanged = ', ';\n')
    + slice('function startAuto() {', '\n}\n') + slice('function applyAutoTicks() {', '\n}\n');
  return { env, ...lift(code, 'marksKey, marksChanged, startAuto', env) };
}

test('a tick on a detected group is a changed mark; unticking it again is not', () => {
  const { env, marksKey, marksChanged } = kit();
  const s = env.state;
  s.auto = { groups: found().groups.map((g, i) => ({ ...g, name: `V${i + 1}`, flat: false })) };
  s.baseMarks = marksKey();
  assert.equal(marksChanged(), false);
  s.auto.groups[0].flat = true;
  assert.equal(marksChanged(), true);
  s.auto.groups[0].flat = false;
  assert.equal(marksChanged(), false);
  // A vertical group is never saved as on the ground, so it does not count.
  s.auto.groups[2].flat = true;
  assert.equal(marksChanged(), false);
});

test('while the detection runs, ticks an opened analysis left waiting count', () => {
  const { env, marksKey, marksChanged } = kit();
  const s = env.state;
  s.auto = { running: true };
  s.autoPending = [{ name: 'V1', vph: [0, 0, 1] }];
  s.baseMarks = marksKey();
  assert.equal(marksChanged(), false);
  s.autoPending = null; // Undo of the load, say
  assert.equal(marksChanged(), true);
});

test('marksKey picks the detected ticks the way Save analysis does', () => {
  const pick = 'state.auto.groups.filter((g) => g.flat && !g.vertical && g.vph)';
  assert.ok(slice('function marksKey() {', '\n}\n').includes(pick));
  assert.ok(slice('async function exportAnalysis(', '\n}\n').includes(pick));
  assert.match(slice('function marksKey() {', '\n}\n'), /: \(state\.autoPending \|\| \[\]\)/);
});

test('a fresh photo whose detection finishes later is not changed', async () => {
  const { env, marksKey, marksChanged, startAuto } = kit();
  env.state.baseMarks = marksKey();
  startAuto();
  assert.equal(marksChanged(), false, 'while detecting');
  env.finish();
  await tick();
  assert.ok(env.state.auto.groups.length === 3);
  assert.equal(marksChanged(), false, 'after detecting');
});

test('ticks from an opened analysis that go on when the detection finishes are not a change', async () => {
  const { env, marksKey, marksChanged, startAuto } = kit();
  const s = env.state;
  startAuto();
  // Saved under other names and one of them matches no group: the detection
  // ticks by direction, so the key changes, but the marks are as opened.
  s.autoPending = [{ name: 'V7', vph: unit([-3, 0.1, 1]) }, { name: 'V9', vph: unit([0, -1, 0.01]) }];
  s.baseMarks = marksKey();
  env.finish();
  await tick();
  assert.deepEqual(s.auto.groups.map((g) => g.flat), [true, false, false]);
  assert.equal(marksChanged(), false);
  assert.equal(env.hints.length, 1, 'the missed tick is named');
  s.auto.groups[0].flat = false;
  assert.equal(marksChanged(), true);
});

test('marks changed while detecting stay changed once it finishes', async () => {
  const { env, marksKey, marksChanged, startAuto } = kit();
  const s = env.state;
  startAuto();
  s.autoPending = [{ name: 'V1', vph: unit([-3, 0.1, 1]) }];
  s.baseMarks = marksKey();
  s.constraints.push({ s: { x: 1, y: 1 }, o: { x: 2, y: 2 }, deg: 2 });
  env.finish();
  await tick();
  assert.equal(marksChanged(), true);
  // Taking the shadow back leaves the marks as opened: the tick matched its own name.
  s.constraints = [];
  assert.equal(marksChanged(), false);
});

test('Detect again keeps ticks the user made: nothing reads as changed', async () => {
  const { env, marksKey, marksChanged, startAuto } = kit();
  const s = env.state;
  startAuto();
  env.finish();
  await tick();
  s.auto.groups[1].flat = true;
  s.baseMarks = marksKey(); // saved
  startAuto();
  assert.equal(marksChanged(), false, 'the tick waits for the new run');
  env.finish();
  await tick();
  assert.deepEqual(s.auto.groups.map((g) => g.flat), [false, true, false]);
  assert.equal(marksChanged(), false);
});

test('a failed detection keeps waiting ticks and moves no baseline', async () => {
  const { env, marksKey, marksChanged, startAuto } = kit();
  const s = env.state;
  startAuto();
  s.autoPending = [{ name: 'V1', vph: [0, 0, 1] }];
  s.baseMarks = marksKey();
  env.fail();
  await tick();
  assert.equal(marksChanged(), false);
});

test('a new photo drops the last photo\'s detection before its baseline is taken', () => {
  const load = slice('function loadImage(', '\n}\n');
  const drop = load.indexOf('state.auto = null;');
  const base = load.indexOf('state.baseMarks = marksKey();');
  assert.ok(drop > 0 && drop < base);
  assert.ok(base < load.indexOf('startAuto();'));
  // Without the drop, the last photo's ticks would sit in the baseline and the
  // fresh photo would read as changed for good.
  const { env, marksKey, marksChanged } = kit();
  const s = env.state;
  const old = () => ({ groups: [{ name: 'V1', flat: true, vertical: false, vph: [0, 0, 1] }] });
  s.auto = old();
  s.baseMarks = marksKey();
  s.auto = { running: true };
  assert.equal(marksChanged(), true, 'the trap');
  s.auto = old();
  s.auto = null;
  s.baseMarks = marksKey();
  s.auto = { running: true };
  assert.equal(marksChanged(), false);
});

test('an opened analysis takes its baseline after its ticks went on a finished detection', () => {
  const load = slice('async function loadAnalysisFile(', '\n}\n');
  const ticks = load.indexOf('applyAutoTicks()');
  const base = load.indexOf('state.baseMarks = marksKey();');
  assert.ok(ticks > 0 && base > ticks);
  // Run that order: names and misses differ from the file, yet nothing changed.
  const { env, marksKey, marksChanged } = kit();
  const s = env.state;
  s.auto = { groups: found().groups.map((g, i) => ({ ...g, name: `V${i + 1}`, flat: false })) };
  s.autoPending = [{ name: 'V5', vph: unit([4, 0.12, 1]) }, { name: 'V6', vph: unit([0, -1, 0.01]) }];
  const { ticks: on } = matchAutoTicks(s.autoPending, s.auto.groups);
  s.autoPending = null;
  s.auto.groups.forEach((g, i) => { g.flat = on.includes(i); });
  s.baseMarks = marksKey();
  assert.equal(marksChanged(), false);
});
