// The perspective check on inputs drawn from a real pinhole camera: lines in
// one group that cannot fix a vanishing point (pieces of one edge, edges a
// few pixels apart), vanishing points at infinity and far away, a rolled
// camera, a downscaled copy, and a vertical group ticked On ground by
// mistake. The app.js pieces are lifted from its source and run against the
// real analysis, as in coincident-counts.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';

const { analyzeGroup, analyzeHorizon, horizonSegment } = perspMod;
import { plainCard } from '../src/cards.js';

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

// A 12 MP frame, focal length 3000 px.
const W = 4000, H = 3000, F = 3000;

/** Pinhole camera 1.6 m above level ground (world y up, z ahead), pitched
 *  down, then rolled about its axis. Returns world point -> image point. */
function camera(pitchDeg, rollDeg = 0) {
  const p = (pitchDeg * Math.PI) / 180, r = (rollDeg * Math.PI) / 180;
  return ([X, Y, Z]) => {
    const x = X, y = -(Y - 1.6), z = Z;
    const y1 = Math.cos(p) * y - Math.sin(p) * z, z1 = Math.sin(p) * y + Math.cos(p) * z;
    const xr = Math.cos(r) * x - Math.sin(r) * y1, yr = Math.sin(r) * x + Math.cos(r) * y1;
    return { x: W / 2 + (F * xr) / z1, y: H / 2 + (F * yr) / z1 };
  };
}
const BASES = [[-3, 0, 8], [1, 0, 10], [3, 0, 6], [-1, 0, 12]];
const DIRS = [[1, 0, 0], [0.6, 0, 0.8], [-0.6, 0, 0.8], [0, 0, 1]];
const along = (C, d, bases, len = 2) => bases.map((b) => ({ a: C(b), b: C([b[0] + d[0] * len, b[1] + d[1] * len, b[2] + d[2] * len]) }));
/** Turn a segment about its midpoint, as a hand-drawn line is off a little. */
function turn(sg, deg) {
  const m = { x: (sg.a.x + sg.b.x) / 2, y: (sg.a.y + sg.b.y) / 2 }, t = (deg * Math.PI) / 180;
  const R = (q) => ({ x: m.x + (q.x - m.x) * Math.cos(t) - (q.y - m.y) * Math.sin(t), y: m.y + (q.x - m.x) * Math.sin(t) + (q.y - m.y) * Math.cos(t) });
  return { a: R(sg.a), b: R(sg.b) };
}
const scale = (g, s) => g.map((sg) => ({ a: { x: sg.a.x * s, y: sg.a.y * s }, b: { x: sg.b.x * s, y: sg.b.y * s } }));

// Pieces of one ground edge, direction (1, 0, 0.3) through (0, 0, 8).
const C15 = camera(15);
const piece = (t0, t1) => ({ a: C15([t0, 0, 8 + 0.3 * t0]), b: C15([t1, 0, 8 + 0.3 * t1]) });
const GOOD = [[0.6, 0, 0.8], [-0.6, 0, 0.8]].map((d) => along(C15, d, BASES.slice(0, 3)));

test('three pieces of one straight edge do not fix a vanishing point', () => {
  // Before: status ok ("all 3 meet at one vanishing point") with a point
  // picked at random along the edge, and the horizon test with two genuine
  // ground groups said they cannot share one horizon (errors 6 to 8 degrees).
  const r = analyzeGroup([piece(0, 1), piece(1.5, 2.5), piece(3, 4)], W, H);
  assert.equal(r.status, 'need-more');
  assert.equal(r.vph, null);
  assert.equal(r.together, true);
});

test('one edge drawn twice does not fix a vanishing point', () => {
  const r = analyzeGroup([piece(0, 1), piece(0, 1)], W, H);
  assert.equal(r.vph, null);
  assert.equal(r.together, true);
  // Two separate edges still meet at a point, used by the horizon.
  const two = analyzeGroup(along(C15, [1, 0, 0.3], [[0, 0, 8], [2, 0, 12]]), W, H);
  assert.equal(two.status, 'need-more');
  assert.ok(two.vph);
  assert.ok(!two.together);
});

test('edges a few pixels apart, each drawn within a third of a degree, are not called bad', () => {
  // Both sides of a painted stripe, 3 to 4 px apart over 350 px. Before:
  // status bad, lines off by 3.9 and 4.4 degrees, though the true point
  // fits every line within 0.4 degrees.
  const g = along(C15, [1, 0, 0.3], [[0, 0, 8], [0, 0, 8.05], [0, 0, 8.1]], 1).map((s, i) => turn(s, [0.3, -0.3, 0.2][i]));
  const r = analyzeGroup(g, W, H);
  assert.notEqual(r.status, 'bad');
  assert.equal(r.vph, null);
  // Spread out, the same edges fix their point and pass.
  const wide = along(C15, [1, 0, 0.3], [[0, 0, 8], [0, 0, 10], [0, 0, 12]], 1).map((s, i) => turn(s, [0.3, -0.3, 0.2][i]));
  assert.equal(analyzeGroup(wide, W, H).status, 'ok');
});

test('ground groups agree for a level, tilted, rolled and straight-down camera, at any size', () => {
  for (const [pitch, roll] of [[0, 0], [15, 0], [20, 85], [20, -90], [90, 0], [89.9999, 0]]) {
    const C = camera(pitch, roll);
    const groups = DIRS.map((d) => along(C, d, BASES));
    for (const s of [1, 0.1]) {
      const rs = groups.map((g) => analyzeGroup(scale(g, s), W * s, H * s));
      for (const r of rs) assert.equal(r.status, 'ok', `pitch ${pitch} roll ${roll} scale ${s}`);
      const hr = analyzeHorizon(rs.map((r) => r.vph), W * s, H * s);
      assert.equal(hr.status, 'ok', `pitch ${pitch} roll ${roll} scale ${s}`);
      for (const e of hr.errors) assert.ok(Number.isFinite(e) && e < 0.01);
    }
  }
  // Level camera: the left-right direction runs parallel in the image.
  const lev = analyzeGroup(along(camera(0), [1, 0, 0], BASES), W, H);
  assert.equal(lev.vp.infinite, true);
  // Straight down: every ground direction is at infinity, the horizon is the
  // line at infinity, and nothing is drawn for it.
  const down = DIRS.map((d) => analyzeGroup(along(camera(90), d, BASES), W, H).vph);
  assert.equal(horizonSegment(analyzeHorizon(down, W, H).line, W, H), null);
  // Almost straight down: points about 2e9 px out stay finite numbers.
  const far = analyzeGroup(along(camera(89.9999), [0.6, 0, 0.8], BASES), W, H);
  assert.ok(Number.isFinite(far.vp.x) && Math.abs(far.vp.y) > 1e9);
});

test('a vertical group ticked On ground fails the horizon', () => {
  for (const [pitch, roll] of [[15, 0], [0, 0], [20, 85]]) {
    const C = camera(pitch, roll);
    const ground = DIRS.map((d) => analyzeGroup(along(C, d, BASES), W, H).vph);
    const up = analyzeGroup(along(C, [0, 1, 0], [[-3, 0, 8], [2, 0, 9], [0, 0, 14]]), W, H).vph;
    const hr = analyzeHorizon([...ground, up], W, H);
    assert.equal(hr.status, 'bad');
    assert.deepEqual(hr.outliers, [4]);
  }
});

// compute() and the lines part of verdictItems(), with the real analysis.
function run(groups) {
  const state = { w: W, h: H, constraints: [], reflections: [], groups, auto: null };
  const fitGroup = lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
  lift(slice('function compute() {', '\n}\n'), 'compute', { state, fitGroup, perspMod }).compute();
  const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const code = `const items = [];
    ${slice('  state.groups.forEach((g, gi) => {', '\n  });\n')}
    ${slice('  const hr = state.horizonResult;\n  if (hr) {', '\n  }\n')}`;
  return { state, items: lift(code, 'items', { state, joinList, groupBox: () => null }).items };
}

test('a group On ground along one edge is left out of the horizon and says why', () => {
  const groups = [
    { name: 'A', flat: true, segments: GOOD[0] },
    { name: 'B', flat: true, segments: GOOD[1] },
    { name: 'C', flat: true, segments: [piece(0, 1), piece(1.5, 2.5), piece(3, 4)] },
  ];
  const { state, items } = run(groups);
  // Before: the horizon test ran on A, B and C and said they cannot share one.
  assert.deepEqual(state.horizonResult.groups, [0, 1]);
  assert.equal(state.horizonResult.status, 'need-more');
  const c = items.find((x) => /^Lines C/.test(x.text));
  assert.equal(c.key, 'need');
  assert.match(c.text, /^Lines C: the 3 lines lie too close to one line to show where they meet\./);
  assert.doesNotMatch(c.text, /Add 0 more/);
  // The horizon names C as marked but not yet usable, instead of asking for a
  // third group On ground.
  const hz = items.find((x) => x.key === 'hz-need');
  assert.match(hz.text, /^Horizon drawn from groups A and B\. C is On ground but doesn’t fix a vanishing point yet\.$/);
});

test('a group On ground with one line is named, not counted as missing', () => {
  const groups = [
    { name: 'A', flat: true, segments: GOOD[0] },
    { name: 'B', flat: true, segments: GOOD[1] },
    { name: 'C', flat: true, segments: [piece(0, 1)] },
  ];
  const hz = run(groups).items.find((x) => x.key === 'hz-need');
  // Before: "Mark a third group On ground to test it." with C ticked.
  assert.doesNotMatch(hz.text, /Mark a third group/);
  assert.match(hz.text, /C is On ground but doesn’t fix a vanishing point yet/);
  // With no third group ticked, the old instruction stands.
  const two = run(groups.slice(0, 2)).items.find((x) => x.key === 'hz-need');
  assert.equal(two.text, 'Horizon drawn from groups A and B. Mark a third group On ground to test it.');
});

test('the plain cards say to spread lines out, not to add a third', () => {
  const text = (c) => [c.summary, ...c.body].join(' ');
  const lines = plainCard('lines', [{ key: 'need', status: 'info', data: { together: true } }]);
  assert.match(text(lines), /farther apart/);
  assert.doesNotMatch(text(lines), /at least three/);
  // A group that only needs more lines keeps the old wording.
  const mixed = plainCard('lines', [{ key: 'need', status: 'info', data: { together: true } }, { key: 'need', status: 'info' }]);
  assert.match(mixed.summary, /at least three lines/);
  const passed = plainCard('lines', [{ key: 'ok', status: 'ok' }, { key: 'need', status: 'info', data: { together: true } }]);
  assert.match(text(passed), /too close together/);
  const refl = plainCard('reflections', [{ key: 'need', status: 'info', data: { together: true } }]);
  assert.match(text(refl), /farther apart/);
  assert.doesNotMatch(text(refl), /at least three/);
});

test('reflection pairs along one line say so', () => {
  const state = { w: W, h: H, reflections: [piece(0, 1), piece(1.5, 2.5), piece(3, 4)], groups: [] };
  const fitGroup = lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
  state.reflResult = fitGroup(state.reflections);
  const code = `const items = [];
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  const [it] = lift(code, 'items', { state, joinList: (a) => a.join(', '), segBox: () => null }).items;
  // Before: "all 3 lines from objects to their reflections meet at one point".
  assert.equal(it.key, 'need');
  assert.match(it.text, /^Reflections: the 3 lines lie too close to one line/);
});

test('marking lines along one edge says to spread them out', () => {
  const state = {
    w: W, h: H, mode: 'lines', shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 },
    constraints: [], reflections: [], activeGroup: 0, groups: [{ name: 'A', segments: [] }],
  };
  const fitGroup = lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
  const env = {
    hints: [], state,
    compute() {
      state.reflResult = null;
      state.groupResults = state.groups.map((g) => (g.segments.length ? fitGroup(g.segments) : null));
      state.horizonResult = null;
    },
    setHint: (t) => env.hints.push(t), takeMarks: () => '', commit: () => 1,
    joinList: (a) => a.join(', '), $: () => ({ disabled: true }), perspMod, REFL_DEG: 1,
  };
  const code = [
    slice('function analyze() {', '\n}\n'),
    slice('// Where the check being marked stands', '\nfunction placePoint(').replace(/\nfunction placePoint\($/, ''),
    slice('function placePoint(p) {', '\n}\n'),
    slice('function markId(sel) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'analyze, placePoint', env);
  api.analyze();
  for (const s of [piece(0, 1), piece(1.5, 2.5), piece(3, 4)]) { api.placePoint(s.a); api.placePoint(s.b); }
  // Before: no hint at all after the third line, and no result.
  assert.match(env.hints.at(-1), /^These lie too close to one line/);
});
