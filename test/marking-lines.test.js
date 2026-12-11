// Marking lines and reflections by hand: the hint follows drags, removals
// and the horizon; a tap on another group's point does not move the next
// line into that group; examples open on their own check; the phone's sheet
// comes down to show the photo. The app.js pieces are lifted from its source
// and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXAMPLES } from '../src/examples.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a));
  assert.ok(b > a, `src/app.js contains ${to} after ${after}`);
  return src.slice(a, b + to.length);
}

// Free names not in env become no-op functions, as in load-photo.test.js.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const seg = (x) => ({ a: { x, y: 0 }, b: { x, y: 10 } });

// The marking state, analyze and the edits that end in it. `results` stands
// in for the analysis: it sets the results from the marks.
function kit(state, results) {
  const env = {
    hints: [],
    ui: { mark: true },
    drag: null,
    state,
    compute: () => results(state),
    setHint: (t) => env.hints.push(t),
    takeMarks: () => JSON.stringify([state.constraints, state.groups, state.reflections]),
    commit: () => 1,
    label: (i) => `S${i + 1}`,
    joinList: (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`),
    pointRef: (hit) => (hit.kind === 'refl' ? state.reflections[hit.i] : state.groups[hit.g].segments[hit.i]),
    refine: (p) => p,
    $: () => ({ disabled: true }),
    perspMod: { LINE_DEG: 1 },
    REFL_DEG: 1,
  };
  const code = [
    slice('function analyze() {', '\n}\n'),
    slice('// Where the check being marked stands', '\nfunction placePoint(').replace(/\nfunction placePoint\($/, ''),
    slice('function placePoint(p) {', '\n}\n'),
    slice('function markId(sel) {', '\n}\n'),
    slice('function removeSelected(sel = state.selected) {', '\n}\n'),
    slice('function finishPointDrag(d) {', '\n}\n'),
    slice('function takeGroupOf(hit) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'analyze, placePoint, removeSelected, finishPointDrag, takeGroupOf, horizonNews', env);
  return { env, api };
}

const reflState = (n) => ({
  img: {}, mode: 'reflect', shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 },
  constraints: [], groups: [], reflections: Array.from({ length: n }, (_, i) => seg(i * 10)), activeGroup: 0,
});
// Reflections: R4 (x 30) is the odd one out while it is there.
const reflResults = (s) => {
  const bad = s.reflections.findIndex((r) => r.a.x === 30);
  s.reflResult = s.reflections.length < 3 ? { status: 'need-more' }
    : bad >= 0 ? { status: 'bad', bad: [bad], outliers: [bad], errors: [] } : { status: 'ok' };
  s.groupResults = [];
  s.horizonResult = null;
};

// ---------- 1. the hint after a drag or a delete ----------

test('removing the odd reflection says the rest now fit', () => {
  const { env, api } = kit(reflState(4), reflResults);
  api.analyze();
  assert.equal(env.hints.length, 0, 'the first analysis says nothing');
  env.state.selected = { kind: 'refl', i: 3 };
  assert.equal(api.removeSelected(), 'R4 removed.');
  assert.equal(env.hints.at(-1), 'All 3 reflections fit one flat surface. Add more, or click Done.');
});

test('dragging the odd point into place says so, and an unchanged result leaves the hint', () => {
  const { env, api } = kit(reflState(4), reflResults);
  api.analyze();
  const hit = { kind: 'refl', i: 3, which: 'a' };
  env.state.reflections[3].a = { x: 31, y: 0 };
  api.finishPointDrag({ moved: true, hit, before: 'B', min: 0.1 });
  assert.equal(env.hints.at(-1), 'All 4 reflections fit one flat surface. Add more, or click Done.');
  const n = env.hints.length;
  env.state.reflections[2].a = { x: 21, y: 0 };
  api.finishPointDrag({ moved: true, hit: { kind: 'refl', i: 2, which: 'a' }, before: 'B', min: 0.1 });
  assert.equal(env.hints.length, n, 'still fits: the hint stays');
  // Dragged back to the odd place: the result changes again.
  env.state.reflections[3].a = { x: 30, y: 0 };
  api.finishPointDrag({ moved: true, hit, before: 'B', min: 0.1 });
  assert.equal(env.hints.at(-1), 'The reflections don’t meet at one point. One misplaced point or a curved surface does this too, so check each pair before reading anything into it.');
});

test('with too few marks left to test, the hint goes back to the usual instruction', () => {
  const { env, api } = kit(reflState(3), reflResults);
  api.analyze();
  env.state.selected = { kind: 'refl', i: 0 };
  api.removeSelected();
  assert.equal(env.hints.at(-1), null, 'setHint(null) shows the default hint');
});

test('removeSelected and finishPointDrag leave the saying to analyze, which only full analyses update', () => {
  const an = slice('function analyze() {', '\n}\n');
  assert.match(an, /const was = seeMarks\(\);/);
  assert.match(an, /if \(!markQuiet\) sayMarkChange\(was, markSeen\);/);
  assert.doesNotMatch(slice('function reanalyze() {', '\n}\n'), /seeMarks|markSeen/, 'a drag in progress keeps the snapshot from before it');
  // placePoint says its own result, once.
  assert.match(slice('function placePoint(p) {', '\n}\n'), /markQuiet = true;\s*try \{ analyze\(\); \} finally \{ markQuiet = false; \}/);
});

// ---------- 2. a tap on another group's point ----------

test('a tap on another group\'s point selects it without switching the group', () => {
  const down = slice("canvas.addEventListener('pointerdown'", '\n});\n');
  assert.doesNotMatch(down, /state\.activeGroup = /);
  const move = slice("canvas.addEventListener('pointermove'", '\n});\n');
  // The group is taken only once the press passes the slop.
  assert.match(move, /if \(Math\.hypot\(p\.x - drag\.start\.x, p\.y - drag\.start\.y\) <= drag\.slop\) return;\s*drag\.took = true;\s*drag\.moved = true;\s*takeGroupOf\(drag\.hit\);/);
});

test('dragging a point takes its group, and the hint names it', () => {
  const state = {
    img: {}, mode: 'lines', pending: { x: 1, y: 1 }, selected: null, view: { scale: 1 }, constraints: [], reflections: [], activeGroup: 0,
    groups: [{ name: 'A', flat: false, segments: [seg(0)] }, { name: 'B', flat: false, segments: [seg(0), seg(10), seg(30)] }],
  };
  const results = (s) => {
    s.groupResults = s.groups.map((g) => (g.segments.length < 3 ? { status: 'need-more' }
      : g.segments.some((x) => x.a.x === 30) ? { status: 'bad', bad: [2], outliers: [2], errors: [] } : { status: 'ok' }));
    s.horizonResult = null;
  };
  const { env, api } = kit(state, results);
  let named = 0;
  env.setLinesHint = () => { named++; env.hints.push(null); };
  api.analyze();
  api.takeGroupOf({ kind: 'line', g: 1, i: 2 });
  assert.equal(state.activeGroup, 1);
  assert.equal(state.pending, null, 'a half-made line is dropped, not finished in another group');
  assert.equal(named, 1);
  state.groups[1].segments[2].a = { x: 20, y: 0 };
  api.finishPointDrag({ moved: true, hit: { kind: 'line', g: 1, i: 2, which: 'a' }, before: 'B', min: 0.1 });
  assert.equal(env.hints.at(-1), 'Lines B: all 3 meet at one point. Add more, or click Done.');
  // The group already active: nothing changes.
  api.takeGroupOf({ kind: 'line', g: 1, i: 0 });
  assert.equal(named, 1);
});

// ---------- 3. the horizon ----------

function horizonKit() {
  const state = {
    img: {}, mode: 'lines', pending: null, selected: null, view: { scale: 1 }, constraints: [], reflections: [], activeGroup: 2,
    groups: ['A', 'B', 'C'].map((name) => ({ name, flat: true, segments: [seg(0), seg(10), seg(20)] })),
  };
  let hz = null;
  const results = (s) => {
    s.groupResults = s.groups.map(() => ({ status: 'ok' }));
    const flat = s.groups.map((g, i) => (g.flat ? i : -1)).filter((i) => i >= 0);
    s.horizonResult = flat.length < 2 ? null : flat.length < 3 ? { status: 'need-more', outliers: [], groups: flat } : { ...hz, groups: flat };
  };
  const kitted = kit(state, results);
  return { ...kitted, state, setHz: (h) => { hz = h; } };
}

test('the horizon result shows in the hint when it changes', () => {
  const { env, api, state, setHz } = horizonKit();
  setHz({ status: 'ok', outliers: [] });
  state.groups[2].flat = false;
  api.analyze();
  // Ticking On ground for C makes three: the horizon can be tested.
  state.groups[2].flat = true;
  api.analyze();
  assert.equal(env.hints.at(-1), 'The groups On ground share one horizon. Add more, or click Done.');
  // C moved so it disagrees, and is the odd one out.
  setHz({ status: 'bad', outliers: [2] });
  api.analyze();
  assert.equal(env.hints.at(-1), 'The groups On ground don’t share one horizon. C is the likeliest odd one out. Add more, or click Done.');
  // Back to two groups On ground.
  state.groups[0].flat = false;
  api.analyze();
  assert.equal(env.hints.at(-1), 'Mark a third group On ground to test the horizon.');
  // None left to compare: the usual instruction.
  state.groups[1].flat = false;
  api.analyze();
  assert.equal(env.hints.at(-1), null);
  const n = env.hints.length;
  api.analyze();
  assert.equal(env.hints.length, n, 'nothing changed, nothing said');
  for (const t of env.hints.filter(Boolean)) assert.doesNotMatch(t, /!|flat group|lie flat/);
});

test('a line that completes a group says the horizon news with it', () => {
  const { env, api, state, setHz } = horizonKit();
  setHz({ status: 'ok', outliers: [] });
  state.groups[2].segments = [seg(0), seg(10)];
  const results = env.compute;
  env.compute = () => { results(); if (state.groups[2].segments.length < 3) { state.groupResults[2] = { status: 'need-more' }; state.horizonResult = { status: 'need-more', outliers: [], groups: [0, 1] }; } };
  api.analyze();
  api.placePoint({ x: 40, y: 0 });
  const done = api.placePoint({ x: 40, y: 50 });
  assert.equal(done.result, 'Lines C: all 3 meet at one point. The groups On ground share one horizon. Add more, or click Done.');
  assert.equal(env.hints.filter((t) => t === done.result).length, 1, 'said once');
});

test('point tags keep off the horizon label, even when every side covers something', () => {
  const labels = slice('let tagBounds = null;', '\n}\n', 'function placeLabels() {');
  const plates = [];
  const ctx = {
    globalAlpha: 1,
    beginPath() {}, fill() {},
    measureText: (t) => ({ width: t.length * 7 }),
    roundRect: (x, y, w, h) => plates.push({ x, y, w, h }),
    fillText: (t) => { plates[plates.length - 1].t = t; },
  };
  const bounds = { x: 0, y: 52, w: 319, h: 500 };
  const api = new Function('ctx', 'MONO', `${labels}
    tagBounds = ${JSON.stringify(bounds)};
    return { start() { tagQueue = []; }, tag, markAt, blockAt, placeLabels };`)(ctx, '');
  api.start();
  // The horizon text across both places above the point (as on a phone, where
  // "best-fit horizon (groups disagree)" spans most of the width), and marks
  // in both places below it.
  const block = { x: 20, y: 205, w: 240, h: 16 };
  api.blockAt(block.x, block.y, block.w, block.h);
  api.markAt({ x: 160, y: 243 }, 4);
  api.markAt({ x: 120, y: 243 }, 4);
  api.tag({ x: 140, y: 230 }, 'B1', '#fff');
  api.placeLabels();
  const b1 = plates.find((p) => p.t === 'B1');
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  assert.ok(!overlap(b1, block), 'B1 is not over the horizon text');
  assert.ok(b1.y > 230, 'below its point, over a mark rather than the text');
});

test('the horizon label is placed inside the part of the view that shows, and blocks later labels', () => {
  const lines = slice('function drawLines() {', '\n}\n');
  assert.match(lines, /const vb = tagBounds \|\|/);
  assert.match(lines, /const lx = Math\.max\(vb\.x \+ 4, vb\.x \+ vb\.w - 56 - tw\);/);
  // The block is read before any label is set down, whatever its place in the queue.
  const place = slice('function placeLabels() {', '\n}\n');
  assert.ok(place.indexOf('tagTaken = q.filter((e) => e.block)') < place.indexOf('tag(e.p, e.text, e.color)'));
});

// ---------- 4. an example opens on its own check ----------

test('an example loads in the mode its notes are about', () => {
  const { exampleMode } = new Function(`${slice('function exampleMode(c) {', '\n}\n')} return { exampleMode };`)();
  assert.match(src, /loadImage\(URL\.createObjectURL\(blob\), c\.title, preset, blob\.arrayBuffer\(\), null, \{ owned: true, mode: exampleMode\(c\) \}\);/);
  const monge = EXAMPLES.find((c) => c.id === 'beaune');
  assert.equal(exampleMode(monge), 'lines');
  for (const c of EXAMPLES) {
    const m = exampleMode(c);
    if (['shadow', 'lines', 'reflect'].includes(c.note?.mode)) assert.equal(m, c.note.mode, c.id);
    else assert.equal(m, null, `${c.id} keeps the last mode`);
  }
});

// ---------- 5. the phone's sheet after picking or adding a group ----------

test('picking or adding a group brings a full sheet down to half', () => {
  const calls = [];
  const sheet = { enabled: true, detent: 'full', to: (d, o) => calls.push([d, o.animate]) };
  const lower = new Function('sheet', `${slice('function lowerSheet(animate) {', '\n}\n')} return lowerSheet;`)(sheet);
  lower(true);
  assert.deepEqual(calls, [['half', true]]);
  sheet.detent = 'half';
  lower(false);
  sheet.detent = 'peek';
  lower(true);
  assert.equal(calls.length, 1, 'a lower sheet stays where it is');
  assert.match(slice("pick.addEventListener('click', (e) => { state.activeGroup = gi;", '});'), /lowerSheet\(e\.detail !== 0\)/);
  assert.match(slice("$('newGroup').addEventListener('click'", '\n});\n'), /lowerSheet\(e\.detail !== 0\);/);
});
