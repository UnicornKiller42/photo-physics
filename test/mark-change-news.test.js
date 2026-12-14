// What an edit to the marks says when it moves a check into one of the newer
// states: marks along one line that count once, a reflection pair that
// straddles the meeting point, and a group On ground that waits because its
// lines don't meet. Each was silent or said something stale. The app.js
// pieces are lifted from its source and run against stand-ins, as in
// marking-lines.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a));
  assert.ok(b > a, `src/app.js contains ${to} after ${after}`);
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

const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = (x) => ({ a: { x, y: 0 }, b: { x, y: 10 } });

function kit(state, results) {
  const env = {
    hints: [],
    ui: { mark: true },
    drag: null,
    state,
    compute: () => results(state),
    setHint: (t) => env.hints.push(t),
    takeMarks: () => '',
    commit: () => 1,
    label: (i) => `S${i + 1}`,
    joinList,
    pointRef: (hit) => (hit.kind === 'refl' ? state.reflections[hit.i] : hit.kind === 'shadow' ? state.constraints[hit.i] : state.groups[hit.g].segments[hit.i]),
    refine: (p) => p,
    $: () => ({ disabled: true }),
    perspMod: { LINE_DEG: 1 },
    REFL_DEG: 1,
  };
  const code = [
    slice('const betweenOf = ', ');\n'),
    slice('function analyze() {', '\n}\n'),
    slice('// Where the check being marked stands', '\nfunction placePoint(').replace(/\nfunction placePoint\($/, ''),
    slice('function placePoint(p) {', '\n}\n'),
    slice('function markId(sel) {', '\n}\n'),
    slice('function removeSelected(sel = state.selected) {', '\n}\n'),
    slice('function finishPointDrag(d) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'analyze, placePoint, removeSelected, finishPointDrag', env);
  api.analyze();
  return { env, api };
}

// Moves one point of a mark to `to`, as a drag that ends there does.
function drag(api, state, hit, to) {
  const ref = hit.kind === 'refl' ? state.reflections[hit.i] : hit.kind === 'shadow' ? state.constraints[hit.i] : state.groups[hit.g].segments[hit.i];
  const from = ref[hit.which];
  ref[hit.which] = to;
  api.finishPointDrag({ moved: true, hit, from, before: { activeGroup: state.activeGroup }, min: 0.1 });
}

const TWO = 'Two of these run along the same line, so they count once. Mark the next one away from it.';

test('a line moved onto another\'s edge says the two count once, and moving it off says the result again', () => {
  const state = {
    img: {}, mode: 'lines', pending: null, selected: null, view: { scale: 1 }, constraints: [], reflections: [], activeGroup: 0,
    groups: [{ name: 'A', flat: false, segments: [seg(0), seg(10), seg(20)] }],
  };
  // A line whose top sits at x 0 runs along A1's edge.
  const results = (s) => {
    const segs = s.groups[0].segments;
    const same = segs.slice(1).some((sg) => sg.a.x === 0 && sg.b.x === 0);
    s.groupResults = [segs.length < 3 ? { status: 'need-more', bad: [] } : same ? { status: 'need-more', why: 'same-line', more: 1, bad: [] } : { status: 'ok', bad: [] }];
    s.horizonResult = null;
  };
  const { env, api } = kit(state, results);
  const hit = { kind: 'line', g: 0, i: 2, which: 'a' };
  drag(api, state, hit, { x: 0, y: 0 });
  drag(api, state, { ...hit, which: 'b' }, { x: 0, y: 10 });
  assert.equal(env.hints.at(-1), TWO);
  drag(api, state, hit, { x: 20, y: 0 });
  assert.equal(env.hints.at(-1), 'Lines A: all 3 meet at one point. Add more, or click Done.');
  // The same words as a third line drawn along A1's edge gets.
  state.groups[0].segments.pop();
  api.analyze();
  api.placePoint({ x: 0, y: 2 });
  api.placePoint({ x: 0, y: 8 });
  assert.equal(env.hints.at(-1), TWO);
});

test('a shadow moved so two pairs share a line says they count once', () => {
  const sh = (x) => ({ s: { x, y: 0 }, o: { x, y: 10 } });
  const state = {
    img: {}, mode: 'shadow', shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 }, groups: [], reflections: [], activeGroup: 0,
    constraints: [sh(0), sh(10), sh(20)],
  };
  const results = (s) => {
    const same = s.constraints.slice(1).some((c) => c.s.x === 0);
    s.shadowResult = { consistent: true, conflict: [], outliers: [], ...(same ? { why: 'same-line', more: 1 } : {}) };
    s.groupResults = [];
    s.horizonResult = null;
  };
  const { env, api } = kit(state, results);
  drag(api, state, { kind: 'shadow', i: 2, which: 's' }, { x: 0, y: 0 });
  assert.equal(env.hints.at(-1), TWO);
  drag(api, state, { kind: 'shadow', i: 2, which: 's' }, { x: 20, y: 0 });
  assert.equal(env.hints.at(-1), 'All 3 shadows fit one light. Add more, or click Done.');
});

test('a reflection pair that starts or stops straddling the meeting point is said, and which one', () => {
  const state = {
    img: {}, mode: 'reflect', pending: null, selected: null, view: { scale: 1 }, constraints: [], groups: [], activeGroup: 0,
    reflections: [seg(0), seg(10), seg(20), seg(30)],
  };
  // A pair whose object sits at y 5 straddles the point; R4 at x 30 misses it.
  const results = (s) => {
    const bw = s.reflections.map((r, i) => (r.a.y === 5 ? i : -1)).filter((i) => i >= 0);
    const miss = s.reflections.findIndex((r) => r.a.x === 30);
    s.reflResult = bw.length ? { status: 'bad', bad: bw, outliers: [], errors: [], reversed: [], between: bw }
      : miss >= 0 ? { status: 'bad', bad: [miss], outliers: [miss], errors: [] } : { status: 'ok', bad: [] };
    s.groupResults = [];
    s.horizonResult = null;
  };
  const { env, api } = kit(state, results);
  // From a plain miss to a pair that meets the point but straddles it.
  drag(api, state, { kind: 'refl', i: 3, which: 'a' }, { x: 31, y: 5 });
  assert.equal(env.hints.at(-1), 'The lines meet between R4’s object and its reflection, which one flat surface can’t do. Check that pair before reading anything into it.');
  // Now another pair straddles instead.
  drag(api, state, { kind: 'refl', i: 3, which: 'a' }, { x: 31, y: 0 });
  assert.equal(env.hints.at(-1), 'All 4 reflections fit one flat surface. Add more, or click Done.');
  drag(api, state, { kind: 'refl', i: 2, which: 'a' }, { x: 20, y: 5 });
  drag(api, state, { kind: 'refl', i: 1, which: 'a' }, { x: 10, y: 5 });
  assert.equal(env.hints.at(-1), 'The lines meet between the objects and reflections of R2 and R3, which one flat surface can’t do. Check those pairs before reading anything into it.');
  // And back to a plain miss.
  drag(api, state, { kind: 'refl', i: 1, which: 'a' }, { x: 10, y: 0 });
  drag(api, state, { kind: 'refl', i: 2, which: 'a' }, { x: 20, y: 0 });
  drag(api, state, { kind: 'refl', i: 3, which: 'a' }, { x: 30, y: 0 });
  // R4 alone is off, so it is named in place of the general advice.
  assert.equal(env.hints.at(-1), 'The reflections don’t meet at one point. Without R4 the others agree, so R4 is the likeliest odd one out; check it first.');
});

test('a group On ground whose lines stop meeting is named as waiting, not asked for again', () => {
  const state = {
    img: {}, mode: 'lines', pending: null, selected: null, view: { scale: 1 }, constraints: [], reflections: [], activeGroup: 2,
    groups: ['A', 'B', 'C'].map((name) => ({ name, flat: true, segments: [seg(0), seg(10), seg(20)] })),
  };
  // A group whose third line starts at x 25 misses; the horizon takes only groups that meet.
  const results = (s) => {
    s.groupResults = s.groups.map((g) => (g.segments[2].a.x === 25 ? { status: 'bad', bad: [2], outliers: [], errors: [] } : { status: 'ok', bad: [], vph: [0, 1, 0] }));
    const flat = s.groups.map((g, i) => (s.groupResults[i].status === 'ok' ? i : -1)).filter((i) => i >= 0);
    const waiting = s.groups.map((g, i) => (flat.includes(i) ? -1 : i)).filter((i) => i >= 0);
    s.horizonResult = flat.length < 2 ? null : { status: flat.length >= 3 ? 'ok' : 'need-more', outliers: [], groups: flat, waiting };
  };
  const { env, api } = kit(state, results);
  drag(api, state, { kind: 'line', g: 2, i: 2, which: 'a' }, { x: 25, y: 0 });
  const said = env.hints.at(-1);
  assert.equal(said, 'Lines C don’t meet at one point. One misplaced point or an edge that isn’t really parallel does this too, so check each line before reading anything into it. C is On ground but doesn’t fix a vanishing point yet.');
  // The waiting words are the Horizon finding's.
  const items = lift(`const items = [];\n${slice('  const hr = state.horizonResult;\n  if (hr) {', '\n  }\n')}`, 'items', { state, joinList, groupBox: () => null }).items;
  assert.ok(items[0].text.endsWith(said.slice(said.indexOf('C is On ground'))), items[0].text);
  drag(api, state, { kind: 'line', g: 2, i: 2, which: 'a' }, { x: 20, y: 0 });
  assert.equal(env.hints.at(-1), 'Lines C: all 3 meet at one point. The groups On ground share one horizon. Add more, or click Done.');
});

test('a shadow move that changes which shadows conflict names the new ones; the same set stays silent', () => {
  const sh = (x) => ({ s: { x, y: 0 }, o: { x, y: 10 } });
  const state = {
    img: {}, mode: 'shadow', shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 }, groups: [], reflections: [], activeGroup: 0,
    constraints: [sh(0), sh(10), sh(20), sh(30)],
  };
  // Shadows whose foot sits at y 5 conflict; a quick result names all of them.
  let quick = false;
  const results = (s) => {
    const conflict = s.constraints.map((c, i) => (c.s.y === 5 ? i : -1)).filter((i) => i >= 0);
    s.shadowResult = { consistent: false, dead: [], outliers: [], conflict: quick ? [0, 1, 2, 3] : conflict, ...(quick ? { quick } : {}) };
    s.groupResults = [];
    s.horizonResult = null;
  };
  state.constraints[1].s.y = 5;
  state.constraints[3].s.y = 5;
  const { env, api } = kit(state, results);
  const move = (i, y) => drag(api, state, { kind: 'shadow', i, which: 's' }, { x: state.constraints[i].s.x, y });
  // S2 and S4 conflict; S1 and S3 take their place, one move at a time.
  move(0, 5);
  move(1, 0);
  move(2, 5);
  move(3, 0);
  assert.equal(env.hints.at(-1), 'S1 and S3 can’t share one light. One misplaced point does this too, so check each pair before reading anything into it.');
  // Still S1 and S3: nothing new to say.
  const n = env.hints.length;
  drag(api, state, { kind: 'shadow', i: 1, which: 's' }, { x: 12, y: 0 });
  assert.equal(env.hints.length, n);
  // A quick result names every shadow, which is not news.
  quick = true;
  api.analyze();
  quick = false;
  api.analyze();
  assert.equal(env.hints.length, n);
});
