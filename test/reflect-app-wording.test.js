// The app's side of two geometry rules: reflection pairs are checked for
// direction (every reflection lies beyond its object, on the same side), and
// groups On ground that point the same way fix no horizon. The app.js pieces
// are lifted from its source and run against the real analysis, as in
// coincident-counts.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';

const { analyzeHorizon } = perspMod;
import { overall } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a) + after.length);
  assert.ok(b > a, `src/app.js contains ${to} after ${after}`);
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
// Objects above still water, reflections straight below: all head down.
const DOWN = [[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400]];
const UP = (x) => [x, 400, x, 100];

const HELPERS = slice('const REFL_SIDE', '\n}\n', 'function wrongSide');

// compute() with the real analysis; shadows are not part of this.
function run(state) {
  const env = { state, perspMod, solverMod: { analyzeShadows: () => null }, joinList };
  lift(`${slice('function fitGroup(segs) {', '\n}\n')}\n${slice('function compute() {', '\n}\n')}`, 'compute', env).compute();
  return state;
}

// The reflections and horizon parts of verdictItems().
function findings(state) {
  const code = `${HELPERS}
    const items = [];
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}
    ${slice('  const hr = state.horizonResult;\n  if (hr) {\n', '\n  }\n')}`;
  return lift(code, 'items', { state, joinList, groupBox: () => null, segBox: () => null }).items;
}

const reflState = (pairs) => run({ w: W, h: H, reflections: pairs.map(seg), groups: [], constraints: [] });

test('reflection pairs are checked for direction; line groups are not', () => {
  const pairs = [...DOWN, UP(700)];
  const r = reflState(pairs).reflResult;
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.reversed, [3]);
  assert.deepEqual(r.outliers, [3]);
  // The same four segments as a group of lines all meet at one point.
  const g = run({ w: W, h: H, reflections: [], constraints: [], groups: [{ name: 'A', segments: pairs.map(seg) }] }).groupResults[0];
  assert.equal(g.status, 'ok');
  assert.equal(g.reversed, undefined);
  // compute() hands the reflections, and only them, to the oriented check.
  assert.match(src, /perspMod\.analyzeGroup\(segs, state\.w, state\.h, \{ oriented: segs === state\.reflections, size: /);
  assert.match(src, /state\.reflResult = state\.reflections\.length \? fitGroup\(state\.reflections\) : null;/);
});

test('one reversed pair is named in words, not as an angle near 180°', () => {
  const state = reflState([...DOWN, UP(700)]);
  const [it] = findings(state);
  assert.equal(it.key, 'bad');
  assert.equal(it.text, 'R4’s reflection lies on the wrong side of its object: in one flat surface every reflection lies beyond its object, on the same side. It may have been marked reflection first, or it belongs to another surface.');
  assert.doesNotMatch(it.text, /off by|°/);
  assert.deepEqual(it.data, { outliers: 1, reversed: 1, tie: false });
  const card = plainCard('reflections', [it]);
  assert.equal(card.status, 'bad');
  assert.equal(card.summary, 'One reflection lies on the wrong side of its object.');
  assert.match(card.body[0], /every reflection lies beyond its object, on the same side/);
});

test('several reversed pairs use the plural; half against half names no wrong side', () => {
  const many = findings(reflState([...DOWN, [700, 100, 700, 400], UP(800), UP(900)]))[0];
  assert.equal(many.text, 'R5 and R6 have their reflections on the wrong side of their objects: in one flat surface every reflection lies beyond its object, on the same side. They may have been marked reflection first, or they belong to another surface.');
  assert.equal(plainCard('reflections', [many]).summary, 'Some reflections lie on the wrong side of their objects.');
  const half = findings(reflState([DOWN[0], UP(300), DOWN[2], UP(700)]))[0];
  assert.equal(half.text, 'R2 and R4 run the opposite way to the other pairs: in one flat surface every reflection lies beyond its object, on the same side. Either side may have been marked reflection first, or belong to another surface.');
});

test('pairs that all head one way still pass, and a line that misses keeps its angle', () => {
  assert.equal(findings(reflState(DOWN))[0].key, 'ok');
  const miss = findings(reflState([...DOWN, [700, 100, 760, 400]]))[0];
  assert.equal(miss.key, 'bad');
  assert.match(miss.text, /^Reflections do not meet at one point: R4 \(off by \d+\.\d°\)/);
  assert.equal(plainCard('reflections', [miss]).summary, "One reflection doesn't match the others.");
});

test('the hint while marking reflections says which pair is on the wrong side', () => {
  const state = reflState([...DOWN, UP(700)]);
  state.mode = 'reflect';
  const env = { state, joinList, hzNews: '' };
  const { markStatus, markResultText } = lift(`${HELPERS}\n${slice('function markStatus() {', '\n}\n')}\n${slice('function markResultText(status) {', '\n}\n')}`, 'markStatus, markResultText', env);
  const s = markStatus();
  assert.equal(s, 'bad-rev3');
  assert.equal(markResultText(s), 'R4’s reflection lies on the wrong side of its object. Press X to swap its ends. Add more, or click Done.');
  // Dragging R4 round to head down like the others is news: the status changes.
  state.reflections[3] = seg([700, 100, 700, 400]);
  run(state);
  assert.equal(markStatus(), 'ok');
  assert.equal(markResultText('ok'), 'All 4 reflections fit one flat surface. Add more, or click Done.');
  // Plain misses keep the old words.
  assert.equal(markResultText('bad'), 'The reflections don’t meet at one point. One misplaced point or a curved surface does this too, so check each pair before reading anything into it.');
});

// Two kerbs of one street marked as groups A and B (from horizon-close.test.js).
const SAME = [[1.5, 0.1, 1], [1.5004, 0.1003, 1]];
function hzState(vphs, waiting = []) {
  const hr = analyzeHorizon(vphs, W, H);
  const groups = vphs.map((_, i) => ({ name: 'ABCD'[i], flat: true, segments: [] }));
  return { w: W, h: H, reflResult: null, reflections: [], groups, horizonResult: { ...hr, drawLine: hr.line, groups: vphs.map((_, i) => i), waiting } };
}

test('groups On ground that point the same way: no horizon, and the finding says why', () => {
  const state = hzState(SAME);
  assert.equal(state.horizonResult.line, null);
  const [it] = findings(state);
  assert.equal(it.key, 'hz-need');
  assert.equal(it.text, 'Horizon: groups A and B point the same way, so they can’t fix a horizon. Tick On ground for a group that runs in another direction.');
  assert.deepEqual(it.data, { close: true, line: false });
  const o = overall([it], { manual: true });
  assert.equal(o.title, 'Not enough marks yet');
  assert.equal(o.sub, 'Tick On ground for a group that runs in another direction to test the horizon.');
});

test('a horizon from two directions with a third group pointing like one of them asks for a third direction', () => {
  const state = hzState([...SAME, [-0.3, -0.9, 1]]);
  assert.ok(state.horizonResult.line);
  const [it] = findings(state);
  assert.equal(it.text, 'Horizon drawn from groups A, B and C. Some of them point nearly the same way, so they give only two directions. Tick On ground for a group that runs in a third direction to test it.');
  assert.equal(overall([it], { manual: true }).sub, 'Tick On ground for a group that runs in a third direction to test the horizon.');
  // Two groups clearly apart keep the old words.
  const apart = findings(hzState([[1.5, 0.1, 1], [-2, 0.1, 1]]))[0];
  assert.equal(apart.text, 'Horizon drawn from groups A and B. Mark a third group On ground to test it.');
  assert.equal(overall([apart], { manual: true }).sub, 'Mark a third group On ground to test the horizon.');
});

test('the hint after an On ground tick says the groups point the same way', () => {
  const state = hzState(SAME);
  const env = { state, joinList };
  const { horizonNews } = lift(slice('function horizonNews(was, now) {', '\n}\n', 'function horizonCloseText'), 'horizonNews', env);
  assert.equal(horizonNews({ mode: 'lines', hz: 'none' }, { mode: 'lines', hz: 'close' }), 'A and B point the same way, so they can’t fix a horizon. Tick On ground for a group that runs in another direction.');
  // markNow tells the close cases apart from a plain wait for a third group.
  assert.match(src, /hr\.close \? \(hr\.line \? 'close-line' : 'close'\) : 'need'/);
});

test('detected groups ticked On ground that point the same way get a note on the Perspective card', () => {
  const groups = [
    { name: 'V1', flat: true, vph: SAME[0], segments: [] },
    { name: 'V2', flat: true, vph: SAME[1], segments: [] },
    { name: 'V3', flat: false, vertical: true, vph: [0, 1, 0], segments: [] },
  ];
  const state = { w: W, h: H, groups: [], reflections: [], constraints: [], auto: { groups, segCount: 40, horizon: { flagged: [], status: 'ok', flat: [] } } };
  const env = { state, perspMod, joinList, groupBox: () => null };
  lift(slice('function compute() {', '\n}\n'), 'compute', { ...env, fitGroup: () => null, solverMod: { analyzeShadows: () => null } }).compute();
  assert.equal(state.autoStrict.close, true);
  assert.equal(state.autoStrict.line, null);
  const items = lift(slice('function autoItems() {', '\n}\n'), 'autoItems', env).autoItems();
  const note = items.find((x) => x.key === 'strict-close');
  assert.ok(note, 'a strict-close note');
  assert.equal(note.status, 'info');
  assert.equal(note.text, 'Perspective: the detected groups marked On ground (V1 and V2) point the same way, so they can’t fix a horizon. Tick On ground for a group that runs in another direction.');
  // The automatic answer still stands beside it.
  assert.ok(items.some((x) => x.key === 'ok'));
  const card = plainCard('perspective', items);
  assert.equal(card.summary, 'Straight edges agree on one horizon.');
  assert.ok(card.body.some((t) => /point the same way, so they can’t fix a horizon/.test(t)));
});

test('the File card names the formats read, and expects no camera data in a GIF', () => {
  const unread = plainCard('file', [{ check: 'file', status: 'info', text: 'File: BigTIFF. Camera metadata in BigTIFF files is not read by this tool.' }]);
  assert.equal(unread.body[0], 'The File check reads camera data from JPEG, PNG, WebP, HEIC, HEIF, AVIF, TIFF and GIF files. This file may hold camera data too, but the tool cannot read it, so the check has nothing to say either way.');
  const gif = plainCard('file', [{ check: 'file', status: 'info', text: 'File: GIF with no camera metadata. The GIF format has no place for camera data (EXIF), and this file has no XMP, so that is normal for a GIF and says nothing about where the picture came from.' }]);
  assert.deepEqual(gif.body, ['GIF files have no place for camera data, so none is expected.']);
  const jpeg = plainCard('file', [{ check: 'file', status: 'info', text: 'File: JPEG with no camera metadata (EXIF, XMP). That is common and says nothing on its own.' }]);
  assert.deepEqual(jpeg.body, ['Most platforms and messaging apps strip camera data on upload, and so do many editors.']);
});
