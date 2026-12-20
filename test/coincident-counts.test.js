// Lines and reflection pairs whose two points coincide (only a loaded
// analysis file can hold one) have no direction and do not count. The
// findings, the hint after a placed mark and the result text must leave them
// out of their counts, and a loaded tolerance must fit its slider. The app.js
// pieces are lifted from its source and run against the real analysis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';
import { parseAnalysis, FORMAT } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Free names not in env become no-op functions, as in marking-lines.test.js.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const W = 1000, H = 1000;
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg: 1 });
// Three vertical lines and one with both ends on one spot.
const PARALLEL = [[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400]];
const DOT = [200, 200, 200, 200];

function fitFor(state) {
  return lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
}

// The lines and reflections parts of verdictItems().
function findings(state) {
  const fitGroup = fitFor(state);
  state.reflResult = state.reflections.length ? fitGroup(state.reflections) : null;
  state.groupResults = state.groups.map((g) => (g.segments.length ? fitGroup(g.segments) : null));
  const code = `const items = [];
    ${slice('  state.groups.forEach((g, gi) => {', '\n  });\n')}
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  return lift(code, 'items', { state, joinList, groupBox: () => null, segBox: () => null }).items;
}

const linesState = (lines) => ({ w: W, h: H, reflections: [], groups: [{ name: 'A', segments: lines.map(seg) }] });
const reflState = (pairs) => ({ w: W, h: H, reflections: pairs.map(seg), groups: [] });

test('a line with both ends on one spot is not counted towards the three', () => {
  // Before: "Lines A: 3 drawn. Add 0 more for a real test".
  const [one] = findings(linesState([PARALLEL[0], DOT, PARALLEL[1]]));
  assert.equal(one.key, 'need');
  assert.equal(one.text, 'Lines A: 3 drawn. A2 has both ends on the same spot, so it doesn’t count. Add 1 more for a real test; two lines always meet.');
  const [two] = findings(linesState([DOT, PARALLEL[0], DOT]));
  assert.equal(two.text, 'Lines A: 3 drawn. A1 and A3 have both ends on the same spot, so they don’t count. Add 2 more for a real test; two lines always meet.');
  const [plain] = findings(linesState([PARALLEL[0], PARALLEL[1]]));
  assert.equal(plain.text, 'Lines A: 2 drawn. Add 1 more for a real test; two lines always meet.');
});

test('a passing group or set of pairs counts only the real ones', () => {
  // Before: "all 4", with one of the four having no direction.
  const [lines] = findings(linesState([...PARALLEL, DOT]));
  assert.equal(lines.key, 'ok');
  assert.equal(lines.text, 'Lines A: all 3 meet at one vanishing point.');
  const [refl] = findings(reflState([DOT, ...PARALLEL]));
  assert.equal(refl.key, 'ok');
  assert.match(refl.text, /^Reflections: all 3 lines from objects to their reflections/);
  const [full] = findings(reflState(PARALLEL));
  assert.match(full.text, /^Reflections: all 3 lines/);
});

// placePoint with the real analysis behind it.
function kit(state) {
  const fitGroup = fitFor(state);
  const env = {
    hints: [],
    state,
    compute() {
      state.reflResult = state.reflections.length ? fitGroup(state.reflections) : null;
      state.groupResults = state.groups.map((g) => (g.segments.length ? fitGroup(g.segments) : null));
      state.horizonResult = null;
    },
    setHint: (t) => env.hints.push(t),
    takeMarks: () => '',
    commit: () => 1,
    label: (i) => `S${i + 1}`,
    joinList,
    $: () => ({ disabled: true }),
    perspMod,
    REFL_DEG: 1,
  };
  const code = [
    slice('function analyze() {', '\n}\n'),
    slice('// Where the check being marked stands', '\nfunction placePoint(').replace(/\nfunction placePoint\($/, ''),
    slice('function placePoint(p) {', '\n}\n'),
    slice('function markId(sel) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'analyze, placePoint, markResultText', env);
  api.analyze();
  return { env, api };
}

const marking = (mode, marks) => ({
  w: W, h: H, mode, shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 }, constraints: [], activeGroup: 0,
  reflections: mode === 'reflect' ? marks.map(seg) : [],
  groups: [{ name: 'A', segments: mode === 'lines' ? marks.map(seg) : [] }],
});

test('a third mark beside a coincident one still asks for another', () => {
  // Two real pairs and one on a single spot: the new pair is only the third
  // real one, so the hint asks for more and no result is claimed.
  for (const mode of ['reflect', 'lines']) {
    const { env, api } = kit(marking(mode, [PARALLEL[0], DOT]));
    api.placePoint({ x: 300, y: 100 });
    const done = api.placePoint({ x: 300, y: 400 });
    assert.equal(done.more, true, `${mode}: before, two real marks plus a dot read as three`);
    assert.equal(done.result, '', mode);
    assert.match(env.hints.at(-1), mode === 'reflect' ? /^Good\. Pick another object/ : /^Group A: draw another edge/);
    // The real third one makes it testable, and the count leaves the dot out.
    api.placePoint({ x: 500, y: 100 });
    const third = api.placePoint({ x: 500, y: 400 });
    assert.equal(third.more, false, mode);
    assert.equal(third.result, mode === 'reflect'
      ? 'All 3 reflections fit one flat surface. Add more, or click Done.'
      : 'Lines A: all 3 meet at one point. Add more, or click Done.');
  }
});

test('loaded tolerances are brought to the range their slider can show', () => {
  // Before: a reflection at 30° showed the slider at 15 with the caption
  // ±30.0°, and the first nudge dropped it to 14.5.
  const P = { x: 1, y: 1 }, Q = { x: 2, y: 2 };
  const a = parseAnalysis({
    format: FORMAT,
    shadows: [{ shadow: P, object: Q, tolerance: 45 }, { kind: 'attached', point: P, litSide: Q, tolerance: 0.2 }, { shadow: P, object: Q, tolerance: 12.5 }],
    reflections: [{ object: P, reflection: Q, tolerance: 30 }, { object: P, reflection: Q, tolerance: 0.1 }, { object: P, reflection: Q, tolerance: 7 }],
    lineGroups: [{ lines: [{ a: P, b: Q, tolerance: 40 }, { a: P, b: Q, tolerance: 0.2 }] }],
  });
  assert.deepEqual(a.shadows.map((k) => k.deg), [30, 0.5, 12.5]);
  assert.deepEqual(a.reflections.map((r) => r.deg), [15, 0.5, 7]);
  // Lines have no slider, so a hidden loose tolerance is kept to 0.5 to 5.
  assert.deepEqual(a.groups[0].segments.map((s) => s.deg), [5, 0.5]);
  // A damaged value still gets the default.
  const d = parseAnalysis({ format: FORMAT, reflections: [{ object: P, reflection: Q, tolerance: 99 }] });
  assert.equal(d.reflections[0].deg, 2);
});

test('the clamps match the sliders in app.js', () => {
  const report = readFileSync(new URL('../src/report.js', import.meta.url), 'utf8');
  // The lists share toleranceRow: one min, and each list passes its max.
  const max = (id) => Number(src.match(new RegExp(`toleranceRow\\(list, id, k, '${id}', '\\w+', i, '(\\d+)'\\);`))[1]);
  const min = () => Number(slice('function toleranceRow(', '\n}\n').match(/range\.min = '([\d.]+)';/)[1]);
  assert.match(report, new RegExp(`D\\(k\\.tolerance, 3, ${min('S')}, ${max('S')}\\)`));
  assert.match(report, new RegExp(`D\\(r\\.tolerance, 2, ${min('R')}, ${max('R')}\\)`));
});
