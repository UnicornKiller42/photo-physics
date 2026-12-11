// Marking by hand stops at the limits an opened analysis may hold, so the
// app never saves a file it would refuse to open. The limit is said before
// a first point is placed, so no half-made mark is lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIMITS, parseAnalysis, serialize } from '../src/report.js';
import { EXAMPLES, analysisUrl } from '../src/examples.js';
import { groupName } from '../src/plain.js';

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

const seg = (x) => ({ a: { x, y: 0 }, b: { x, y: 10 }, deg: 1 });
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));

function kit(state) {
  const env = {
    hints: [], announced: [], listeners: {},
    ui: { mark: true },
    state: { img: {}, shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 }, constraints: [], groups: [], reflections: [], activeGroup: 0, ...state },
    setHint: (t) => env.hints.push(t),
    announce: (t) => env.announced.push(t),
    refine: (p) => p,
    takeMarks: () => '',
    commit: () => 1,
    perspMod: { LINE_DEG: 1 },
    REFL_DEG: 2,
    $: (id) => ({ disabled: true, addEventListener: (type, f) => { env.listeners[id] = f; } }),
    addGroup: () => { env.state.groups.push({ name: 'N', segments: [] }); env.state.activeGroup = env.state.groups.length - 1; },
  };
  const api = lift([
    slice('const MARK_LIMITS = ', ';\n'),
    slice('function markLimit() {', '\n}\n'),
    slice('function placePoint(p) {', '\n}\n'),
    slice('function addPoint(p, { keys = false } = {}) {', '\n}\n'),
    slice("$('newGroup').addEventListener('click'", '\n});\n'),
  ].join('\n'), 'MARK_LIMITS, placePoint, addPoint', env);
  return { env, state: env.state, ...api };
}

test('hand marking uses the same limits as opening a file', () => {
  const { MARK_LIMITS } = kit();
  const { detectedOnGround, ...rest } = LIMITS;
  assert.deepEqual(MARK_LIMITS, rest);
  // On ground ticks go on detected groups, which detection keeps far fewer of.
  assert.ok(detectedOnGround >= 32);
});

test('a full check refuses the first point and keeps the marks as they were', () => {
  const cases = [
    [{ mode: 'shadow', constraints: many(500, () => ({ s: { x: 0, y: 0 }, o: { x: 1, y: 1 }, deg: 3 })) }, '500 shadows is the most the check can handle.'],
    [{ mode: 'shadow', shadowKind: 'attached', constraints: many(500, () => ({ type: 'attached', p: { x: 0, y: 0 }, n: { x: 1, y: 1 }, deg: 5 })) }, '500 shadows is the most the check can handle.'],
    [{ mode: 'reflect', reflections: many(40, seg) }, '40 reflection pairs is the most the check can handle.'],
    [{ mode: 'lines', groups: [{ name: 'A', segments: many(30, seg) }] }, 'Group A has 30 lines, the most one group can check. Start a new group for more.'],
    [{ mode: 'lines', groups: [...many(10, () => ({ name: 'A', segments: many(30, seg) })), { name: 'L', segments: [] }], activeGroup: 10 }, '300 lines in all is the most the check can handle.'],
  ];
  for (const [state, hint] of cases) {
    const k = kit(state);
    const before = JSON.stringify(k.state);
    assert.deepEqual(k.placePoint({ x: 5, y: 5 }), { full: hint });
    assert.equal(k.state.pending, null, 'no half-made mark');
    assert.equal(JSON.stringify(k.state), before);
    assert.deepEqual(k.env.hints, [hint]);
    // From the keyboard the same words are read out.
    k.addPoint({ x: 5, y: 5 }, { keys: true });
    assert.deepEqual(k.env.announced, [hint]);
  }
});

test('one below the limit, a mark is still made', () => {
  for (const state of [
    { mode: 'shadow', constraints: many(499, () => ({ s: { x: 0, y: 0 }, o: { x: 1, y: 1 }, deg: 3 })) },
    { mode: 'reflect', reflections: many(39, seg) },
    { mode: 'lines', groups: [{ name: 'A', segments: many(29, seg) }] },
  ]) {
    const k = kit(state);
    assert.deepEqual(k.placePoint({ x: 5, y: 5 }), { first: true });
    k.placePoint({ x: 50, y: 50 });
    const n = k.state.constraints.length + k.state.reflections.length + k.state.groups.reduce((s, g) => s + g.segments.length, 0);
    assert.equal(n, state.mode === 'shadow' ? 500 : state.mode === 'reflect' ? 40 : 30);
  }
});

test('New group stops at 200 groups', () => {
  const k = kit({ mode: 'lines', groups: many(199, () => ({ name: 'A', segments: [] })) });
  k.env.listeners.newGroup({ detail: 1 });
  assert.equal(k.state.groups.length, 200);
  k.env.listeners.newGroup({ detail: 1 });
  assert.equal(k.state.groups.length, 200);
  assert.equal(k.env.hints.at(-1), '200 groups is the most the check can handle.');
  // setHint says it out loud; it is not announced a second time.
  assert.ok(!k.env.announced.includes('200 groups is the most the check can handle.'));
});

test('a file saved at the limits opens again', () => {
  const k = (i) => ({ s: { x: i, y: 1 }, o: { x: i, y: 9 }, deg: 3 });
  const file = serialize({
    name: 'a.jpg', w: 100, h: 100, hash: null,
    constraints: many(500, k),
    groups: many(10, (g) => ({ name: 'A', color: '#000000', segments: many(30, seg) })),
    reflections: many(40, (i) => ({ a: { x: i, y: 1 }, b: { x: i, y: 9 }, deg: 2 })),
  });
  const p = parseAnalysis(JSON.parse(JSON.stringify(file)));
  assert.equal(p.shadows.length + p.reflections.length + p.groups.length, 550);
});

test('200 groups at the 300-line limit, half On ground, save and open again', () => {
  // 100 groups with 2 lines and 100 with 1: 300 lines in all.
  const groups = many(200, (i) => ({ name: groupName(i), color: '#123456', flat: i % 2 === 0, segments: many(i < 100 ? 2 : 1, (j) => seg(i * 3 + j)) }));
  const file = serialize({ name: 'a.jpg', w: 1000, h: 1000, hash: null, constraints: [], groups, reflections: [] });
  const p = parseAnalysis(JSON.parse(JSON.stringify(file)));
  assert.equal(p.groups.length, 200);
  assert.equal(p.groups.reduce((n, g) => n + g.segments.length, 0), 300);
  assert.deepEqual(p.groups.map((g) => g.name), groups.map((g) => g.name), 'the names come back');
  assert.equal(p.groups.filter((g) => g.flat).length, 100);
  assert.deepEqual(p.groups[199].segments, groups[199].segments.map((s) => ({ a: s.a, b: s.b, deg: s.deg })));
  // One more group is refused, as is one more line.
  const more = JSON.parse(JSON.stringify(file));
  more.lineGroups.push({ name: 'ZZ', lines: [] });
  assert.throws(() => parseAnalysis(more), /more than 200 line groups/);
  const longer = JSON.parse(JSON.stringify(file));
  longer.lineGroups[150].lines.push(longer.lineGroups[150].lines[0]);
  assert.throws(() => parseAnalysis(longer), /more than 300 lines/);
});

test('64 On ground ticks on detected groups save and open again; 65 are refused', () => {
  const ticks = many(64, (i) => {
    const a = (i / 64) * Math.PI;
    return { name: `V${i + 1}`, vph: Float64Array.from([Math.cos(a), Math.sin(a), 0.5]) };
  });
  const file = serialize({ name: 'a.jpg', w: 1000, h: 1000, hash: null, constraints: [], groups: [], reflections: [], autoGround: ticks });
  const p = parseAnalysis(JSON.parse(JSON.stringify(file)));
  assert.equal(LIMITS.detectedOnGround, 64);
  assert.deepEqual(p.autoGround.map((t) => t.name), ticks.map((t) => t.name));
  p.autoGround.forEach((t, i) => {
    const v = ticks[i].vph;
    const n = Math.hypot(...v);
    t.vph.forEach((x, j) => assert.ok(Math.abs(x - v[j] / n) < 1e-6));
  });
  const more = JSON.parse(JSON.stringify(file));
  more.detectedOnGround.push({ name: 'V65', direction: [1, 0, 0] });
  assert.throws(() => parseAnalysis(more), /more than 64 On ground ticks/);
});

test('the examples are well inside the limits', () => {
  // Undo and Redo only bring back marks the app had before, so they stay
  // inside the limits too; examples are the other way marks arrive (the
  // sample case is drawn in the browser, with a handful of marks).
  for (const c of EXAMPLES.filter((e) => e.id !== 'sample')) {
    const a = parseAnalysis(JSON.parse(readFileSync(new URL(`../${analysisUrl(c)}`, import.meta.url), 'utf8')));
    assert.ok(a.shadows.length <= LIMITS.shadows && a.reflections.length <= LIMITS.reflections);
    assert.ok(a.groups.every((g) => g.segments.length <= LIMITS.linesPerGroup));
  }
});
