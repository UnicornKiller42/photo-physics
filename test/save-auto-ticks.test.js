// Save analysis keeps the On ground ticks on the detected line groups, and
// opening the analysis puts them back on the groups the detection finds
// again, matched by vanishing direction. A tick no group matches is named in
// the hint. Loading stays one undo step, ticks included. The app.js pieces
// are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHistory, snapshotMarks, sameMarks } from '../src/history.js';
import { serialize, parseAnalysis, matchAutoTicks, TICK_MATCH_DEG } from '../src/report.js';
import { normalizer, vanishingPointH } from '../src/perspective.js';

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

// A direction turned by deg degrees about the camera's vertical axis.
const turn = (v, deg) => {
  const r = (deg * Math.PI) / 180;
  return [v[0] * Math.cos(r) + v[2] * Math.sin(r), v[1], -v[0] * Math.sin(r) + v[2] * Math.cos(r)];
};
const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };

const detected = () => [
  { name: 'V1', vertical: false, flat: false, vph: unit([-3, 0.1, 1]) },
  { name: 'V2', vertical: false, flat: false, vph: unit([4, 0.12, 1]) },
  { name: 'V3', vertical: true, flat: false, vph: [0, 1, 0] },
  { name: 'V4', vertical: false, flat: false, vph: unit([0.2, 0.05, 1]) },
];

const base = { name: 'p.jpg', w: 800, h: 600, hash: null, constraints: [], groups: [], reflections: [] };
const roundTrip = (o) => parseAnalysis(JSON.parse(JSON.stringify(serialize(o))));

test('the ticks are saved with their directions and read back', () => {
  const g = detected();
  g[0].flat = true;
  g[3].flat = true;
  const ticks = g.filter((x) => x.flat).map((x) => ({ name: x.name, vph: Float64Array.from(x.vph) }));
  const data = serialize({ ...base, autoGround: ticks });
  assert.deepEqual(data.detectedOnGround.map((t) => t.name), ['V1', 'V4']);
  assert.ok(data.detectedOnGround.every((t) => Array.isArray(t.direction) && t.direction.length === 3));
  const back = parseAnalysis(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(back.autoGround.map((t) => t.name), ['V1', 'V4']);
  assert.ok(Math.abs(back.autoGround[1].vph[2] - g[3].vph[2]) < 1e-5);
  // None ticked is saved as none, so opening clears ticks made meanwhile.
  assert.deepEqual(roundTrip({ ...base, autoGround: [] }).autoGround, []);
});

test('files without the field load as before', () => {
  const data = serialize(base);
  assert.equal('detectedOnGround' in data, false, 'no detection to read: the field is left out');
  const back = parseAnalysis(JSON.parse(JSON.stringify(data)));
  assert.equal(back.autoGround, null);
  assert.deepEqual(back.groups, []);
});

test('a damaged tick is a readable error; an odd name is only dropped', () => {
  const bad = (t) => () => parseAnalysis({ format: 'photo-physics/1', detectedOnGround: [t] });
  assert.throws(bad({ name: 'V1', direction: [0, 0, 0] }), /invalid detected group/);
  assert.throws(bad({ name: 'V1', direction: [1, 'x', 1] }), /invalid detected group/);
  assert.throws(bad({ name: 'V1' }), /invalid detected group/);
  assert.throws(bad(null), /invalid detected group/);
  const odd = parseAnalysis({ format: 'photo-physics/1', detectedOnGround: [{ name: '<b>', direction: [0, 0, 1] }] });
  assert.equal(odd.autoGround[0].name, null);
});

test('ticks match the same groups when detection repeats itself', () => {
  const g = detected();
  const saved = [{ name: 'V2', vph: g[1].vph }, { name: 'V4', vph: g[3].vph }];
  assert.deepEqual(matchAutoTicks(saved, detected()), { ticks: [1, 3], missed: [] });
});

test('renumbered or slightly shifted groups are found by direction', () => {
  const g = detected();
  const saved = [{ name: 'V1', vph: g[0].vph }, { name: 'V2', vph: g[1].vph }];
  // The new run finds V2's direction first and V1's a little turned.
  const next = [
    { name: 'V1', vertical: false, vph: turn(g[1].vph, 0.4) },
    { name: 'V2', vertical: false, vph: turn(g[0].vph, -0.8) },
    { name: 'V3', vertical: false, vph: g[3].vph },
  ];
  assert.deepEqual(matchAutoTicks(saved, next), { ticks: [0, 1], missed: [] });
});

test('a direction gone too far, or only on a vertical group, is reported missed', () => {
  const g = detected();
  const saved = [{ name: 'V1', vph: g[0].vph }, { name: 'V3', vph: g[2].vph }];
  const next = [
    { name: 'V1', vertical: false, vph: turn(g[0].vph, TICK_MATCH_DEG + 1) },
    { name: 'V2', vertical: true, vph: g[2].vph },
  ];
  const r = matchAutoTicks(saved, next);
  assert.deepEqual(r.ticks, []);
  assert.deepEqual(r.missed.map((t) => t.name), ['V1', 'V3']);
});

test('one group takes one tick: the closer saved direction wins', () => {
  const v = detected()[0].vph;
  const saved = [{ name: 'V1', vph: turn(v, 1.5) }, { name: 'V2', vph: turn(v, 0.2) }];
  const r = matchAutoTicks(saved, [{ name: 'V1', vertical: false, vph: v }]);
  assert.deepEqual(r.ticks, [0]);
  assert.deepEqual(r.missed.map((t) => t.name), ['V1']);
});

test('a copy of another size keeps the directions (normalized frame)', () => {
  const segs = [
    { a: { x: 100, y: 400 }, b: { x: 300, y: 350 } },
    { a: { x: 120, y: 500 }, b: { x: 320, y: 430 } },
    { a: { x: 90, y: 300 }, b: { x: 280, y: 275 } },
  ];
  const s = 0.37;
  const small = segs.map((sg) => ({ a: { x: sg.a.x * s, y: sg.a.y * s }, b: { x: sg.b.x * s, y: sg.b.y * s } }));
  const big = vanishingPointH(segs, normalizer(800, 600));
  const little = vanishingPointH(small, normalizer(800 * s, 600 * s));
  assert.deepEqual(matchAutoTicks([{ name: 'V1', vph: big }], [{ name: 'V1', vertical: false, vph: little }]).ticks, [0]);
});

// ---------- the app's save and load ----------

test('the app passes the ticks to serialize, and applies them when detection finishes', () => {
  const save = slice('async function exportAnalysis() {', '\n}\n');
  assert.match(save, /serialize\(\{[^)]*autoGround/);
  const run = slice('function startAuto() {', '\n}\n');
  // The grain palette check runs between the two, on the new result.
  assert.match(run, /state\.auto = res;\s*(?:paletteCheck\(\);\s*)?const tickNote = applyAutoTicks\(\);/);
  const load = slice('async function loadAnalysisFile(file) {', '\n}\n');
  // Ticks go on before the step is committed, so they are part of it.
  assert.ok(load.indexOf('applyAutoTicks()') < load.indexOf("commit(before, 'analysis loaded')"));
});

function kit({ finished = true } = {}) {
  const hints = [];
  const env = {
    state: {
      img: {}, mode: 'view', autoRun: 3, auto: finished ? { groups: detected() } : { running: true },
      autoPending: null, constraints: [], groups: [], reflections: [], activeGroup: 0, pending: null, selected: null,
    },
    createHistory, snapshotMarks, sameMarks,
    GROUP_COLORS: ['#111111'], perspMod: { LINE_DEG: 1 }, REFL_DEG: 2,
    addGroup: () => env.state.groups.push({ name: 'A', color: '#111111', flat: false, segments: [] }),
    joinList: (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`),
    setHint: (t) => hints.push(t),
    reportMod: { matchAutoTicks },
  };
  const code = [
    slice('function applyMarks(preset) {', '\n}\n'),
    slice('function applyAutoTicks() {', '\n}\n'),
    slice('const marksHistory = createHistory();', '\n}\n'),
    slice('function restoreMarks(m) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'applyMarks, applyAutoTicks, takeMarks, commit, marksHistory, restoreMarks', env);
  // As loadAnalysisFile does it.
  const load = (preset) => {
    const before = api.takeMarks();
    api.applyMarks(preset);
    const note = env.state.auto?.groups ? api.applyAutoTicks() : '';
    api.commit(before, 'analysis loaded');
    return note;
  };
  // As startAuto does it when the detection comes back.
  const finish = (groups = detected()) => {
    env.state.auto = { groups };
    const note = api.applyAutoTicks();
    if (note) env.setHint(note);
  };
  const undo = () => api.restoreMarks(api.marksHistory.undo(api.takeMarks()).marks);
  const redo = () => api.restoreMarks(api.marksHistory.redo(api.takeMarks()).marks);
  const flats = () => env.state.auto.groups.map((g) => g.flat);
  return { env, api, load, finish, undo, redo, flats, hints };
}

const savedWith = (...names) => {
  const g = detected();
  return roundTrip({ ...base, autoGround: g.filter((x) => names.includes(x.name)).map((x) => ({ name: x.name, vph: x.vph })) });
};

test('opening after the detection finished: ticks on at once, one undo step', () => {
  const k = kit();
  assert.equal(k.load(savedWith('V1', 'V2')), '');
  assert.deepEqual(k.flats(), [true, true, false, false]);
  assert.equal(k.api.marksHistory.size, 1);
  k.undo();
  assert.deepEqual(k.flats(), [false, false, false, false], 'Undo takes the loaded ticks back');
  k.redo();
  assert.deepEqual(k.flats(), [true, true, false, false], 'Redo puts them back');
});

test('opening while detecting: ticks go on when the detection finishes', () => {
  const k = kit({ finished: false });
  k.load(savedWith('V4'));
  assert.ok(k.env.state.autoPending, 'the ticks wait');
  k.finish();
  assert.deepEqual(k.flats(), [false, false, false, true]);
  assert.equal(k.env.state.autoPending, null);
  k.undo();
  assert.deepEqual(k.flats(), [false, false, false, false]);
  k.redo();
  assert.deepEqual(k.flats(), [false, false, false, true]);
});

test('undo before the detection finishes, redo after: the ticks still arrive', () => {
  const k = kit({ finished: false });
  k.load(savedWith('V2'));
  k.undo();
  assert.equal(k.env.state.autoPending, null, 'undone: nothing waits');
  k.finish();
  assert.deepEqual(k.flats(), [false, false, false, false]);
  k.redo();
  assert.deepEqual(k.flats(), [false, true, false, false]);
});

test('a saved tick no group matches is said plainly', () => {
  const k = kit({ finished: false });
  k.load(savedWith('V1', 'V2'));
  const next = detected();
  next[0].vph = turn(next[0].vph, 10); // V1's direction is not found this time
  k.finish(next);
  assert.deepEqual(k.flats(), [false, true, false, false]);
  assert.match(k.hints.at(-1), /saved On ground tick on V1 matches none of the line groups found this time, so it is not ticked/);

  const k2 = kit();
  const g = detected();
  const off = roundTrip({ ...base, autoGround: [{ name: 'V7', vph: turn(g[0].vph, 20) }, { name: 'V8', vph: turn(g[1].vph, 20) }] });
  assert.match(k2.load(off), /^2 saved On ground ticks on V7 and V8 match none/);
});

test('an old file leaves the detected ticks alone; a new one sets them exactly', () => {
  const k = kit();
  k.env.state.auto.groups[3].flat = true;
  k.load(parseAnalysis({ format: 'photo-physics/1', lineGroups: [] }));
  assert.deepEqual(k.flats(), [false, false, false, true]);
  k.load(savedWith('V1'));
  assert.deepEqual(k.flats(), [true, false, false, false]);
});
