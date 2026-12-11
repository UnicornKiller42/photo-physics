// The summary at the top must not overstate a clean result. "Nothing stood
// out" needs something that was actually tested, says what was not checked,
// and says first when a marked check is still short of marks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall, tested, shortText, uncheckedText, badScene, plainCard } from '../src/plain.js';
import { parseAnalysis } from '../src/report.js';
import * as solverMod from '../src/solver.js';
import * as perspMod from '../src/perspective.js';
import { EXAMPLES, analysisUrl } from '../src/examples.js';

const root = new URL('../', import.meta.url);
const src = readFileSync(new URL('src/app.js', root), 'utf8');
function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a + from.length);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}
// Names the code uses but the stand-in leaves out become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const AI_OFF = { check: 'ai', key: 'off', status: 'info', text: 'x' };
const NO_EDGES = { check: 'perspective', key: 'none', status: 'info', text: 'x' };
const NO_GRAIN = { check: 'grain', key: 'level-none', status: 'info', text: 'x' };
const NO_EXIF = { check: 'file', status: 'info', text: 'x' };
const PERSP_OK = { check: 'perspective', key: 'ok', status: 'ok', text: 'x' };

// ---------- item 1: nothing really tested ----------

test('nothing tested reads "Too little to check", not "Nothing stood out"', () => {
  const o = overall([NO_EDGES, NO_GRAIN, NO_EXIF, AI_OFF]);
  assert.equal(o.status, 'info');
  assert.equal(o.title, 'Too little to check');
  assert.equal(o.sub, 'None of the automatic checks found enough in this photo to test. Shadows and reflections can still be checked by hand under Mark it yourself.');
  // The report's reader cannot mark the photo.
  assert.doesNotMatch(o.print, /Mark it yourself/);
  assert.equal(overall([]).title, 'Too little to check');
  // A horizon that could not be fixed is no test either.
  assert.equal(overall([{ check: 'perspective', key: 'nohz', status: 'info' }, NO_GRAIN]).title, 'Too little to check');
});

test('a measured grain level or an AI check that ran counts as tested', () => {
  for (const key of ['level-grainy', 'level-clean', 'level-fairly']) {
    assert.equal(tested([NO_EDGES, { check: 'grain', key, status: 'info' }]), true, key);
    assert.equal(overall([NO_EDGES, { check: 'grain', key, status: 'info' }, AI_OFF]).title, 'Nothing stood out', key);
  }
  assert.equal(tested([NO_EDGES, NO_GRAIN, { check: 'ai', key: 'clean', status: 'info' }]), true);
  assert.equal(tested([NO_EDGES, NO_GRAIN, AI_OFF, NO_EXIF]), false);
  assert.equal(tested([PERSP_OK]), true);
});

test('"Nothing stood out" names what was not checked', () => {
  const o = overall([PERSP_OK, NO_GRAIN, AI_OFF]);
  assert.equal(o.title, 'Nothing stood out');
  assert.equal(o.sub, "That doesn't prove the photo is genuine. Shadows and reflections were not checked, and the AI check has not run.");
  // The report lists what was not checked on its own line.
  assert.equal(o.print, "That doesn't prove the photo is genuine.");
  const shadows = { check: 'shadows', key: 'ok', status: 'ok' };
  assert.equal(overall([shadows, AI_OFF]).sub, "That doesn't prove the photo is genuine. Reflections were not checked, and the AI check has not run.");
  const refl = { check: 'reflections', key: 'ok', status: 'ok' };
  assert.equal(overall([shadows, refl, AI_OFF]).sub, "That doesn't prove the photo is genuine. The AI check has not run.");
  assert.equal(overall([PERSP_OK, { check: 'ai', key: 'clean', status: 'info' }]).sub, "That doesn't prove the photo is genuine. Shadows and reflections were not checked.");
  assert.equal(uncheckedText([PERSP_OK, { check: 'ai', key: 'unsupported', status: 'info' }]), "Shadows and reflections were not checked, and the AI check can't run in this browser.");
});

test('with everything checked the short form stays', () => {
  const all = [PERSP_OK, { check: 'shadows', key: 'ok', status: 'ok' }, { check: 'reflections', key: 'ok', status: 'ok' }, { check: 'ai', key: 'clean', status: 'info' }];
  const o = overall(all);
  assert.equal(o.title, 'Nothing stood out');
  assert.equal(o.sub, "That doesn't prove the photo is genuine.");
});

// ---------- item 2: marks still short ----------

test('a marked check short of marks is said first, before "nothing else"', () => {
  const two = { check: 'shadows', key: 'two', status: 'info', data: { behind: false, more: 1 } };
  const o = overall([PERSP_OK, two, AI_OFF], { manual: true });
  assert.equal(o.title, 'Nothing stood out');
  assert.equal(o.sub, "Shadows still needs 1 more mark before it can be tested. Nothing else stood out, which doesn't prove the photo is genuine. Reflections were not checked, and the AI check has not run.");
  assert.match(o.print, /^Shadows still needs 1 more mark before it can be tested\. Nothing else stood out/);
  const one = { check: 'shadows', key: 'one', status: 'info', data: { more: 2 } };
  assert.match(overall([PERSP_OK, one], { manual: true }).sub, /^Shadows still needs 2 more marks /);
  const lines = { check: 'lines', key: 'need', status: 'info', data: { group: 'B', more: 1 } };
  assert.match(overall([PERSP_OK, lines], { manual: true }).sub, /^Lines B still needs 1 more line before it can be tested\./);
  const refl = { check: 'reflections', key: 'need', status: 'info', data: { more: 2 } };
  assert.match(overall([PERSP_OK, refl], { manual: true }).sub, /^Reflections still needs 2 more pairs before it can be tested\./);
  const along = { check: 'lines', key: 'need', status: 'info', data: { together: true, group: 'A' } };
  assert.equal(shortText([along]), 'Lines A needs marks farther apart before it can be tested.');
  // The horizon is not a count of marks, and nothing short leaves the plain form.
  assert.equal(shortText([{ check: 'lines', key: 'hz-need', status: 'info' }]), '');
});

test('with nothing passed, short marks still read "Not enough marks yet"', () => {
  const two = { check: 'shadows', key: 'two', status: 'info', data: { more: 1 } };
  assert.equal(overall([NO_EDGES, two], { manual: true }).title, 'Not enough marks yet');
});

test('the items carry how many marks are missing', () => {
  assert.match(src, /key: 'one', status: 'info', data: \{ more: 3 \}/);
  assert.match(src, /key: 'one', status: 'info', data: \{ more: 2 \}/);
  assert.match(src, /data: \{ group: g\.name, more: 3 - \(k - dead\.length\) \}/);
  assert.match(src, /data: \{ together: true, group: g\.name \}/);
  assert.match(src, /check: 'reflections', key: 'need', status: 'info', data: \{ more: 3 - \(k - dead\.length\) \}/);
});

// ---------- item 4: what doesn't add up ----------

test('"doesn\'t add up" puts the ordinary causes first, per check', () => {
  const o = overall([{ check: 'shadows', status: 'bad' }]);
  assert.equal(o.sub, "Your marks can't all be true in one photo with one light. Most often a point is misplaced or the scene has more than one light. Less often, something was altered. Open Shadows below to see which marks disagree.");
  assert.match(o.print, /Less often, something was altered\. The findings below show which marks disagree\.$/);
  assert.match(badScene(['lines']), /one camera\. Most often a point is misplaced or an edge isn’t really parallel/);
  assert.match(badScene(['reflections']), /one flat mirror surface\. Most often a point is misplaced or the surface is curved/);
  assert.match(badScene(['shadows', 'lines']), /with one light and one camera\./);
});

// ---------- item 5: grain words ----------

test('clean grain names the ordinary causes first', () => {
  const c = plainCard('grain', [{ check: 'grain', key: 'level-clean', status: 'info' }]);
  assert.equal(c.summary, 'Very clean. Phones, editors and generators all do this.');
  assert.match(c.body[0], /^Smooth areas show almost no camera grain\. Phone processing, denoising, resizing and compression all remove it, and generated images often lack it too\. On its own this says nothing either way\.$/);
  const f = plainCard('grain', [{ check: 'grain', key: 'level-fairly', status: 'info' }]);
  assert.equal(f.summary, 'Fairly clean. Phones, editors and generators all do this.');
});

// ---------- the bundled examples keep their titles ----------

// The examples' marks run through the app's own compute() and verdictItems(),
// with the automatic items their notes describe: the generated ones have a
// measured grain level and no horizon, the AI check has not run.
const AUTO = {
  'generated-tailor': [{ check: 'perspective', key: 'nohz', status: 'info' }, { check: 'grain', key: 'level-clean', status: 'info' }],
  'generated-lake': [{ check: 'perspective', key: 'nohz', status: 'info' }, { check: 'grain', key: 'level-grainy', status: 'info' }],
};
function exampleSummary(c) {
  const a = parseAnalysis(JSON.parse(readFileSync(new URL(analysisUrl(c), root))));
  const state = {
    w: a.image.width, h: a.image.height, constraints: a.shadows, groups: a.groups, reflections: a.reflections,
    auto: { groups: [] }, groupResults: [],
  };
  const env = {
    state, solverMod, perspMod, quickRun: false, QUICK_SHADOWS: Infinity, fullShadowKey: '',
    autoItems: () => (AUTO[c.id] || [{ check: 'grain', key: 'level-grainy', status: 'info' }]).map((x) => ({ ...x, text: 'x' })),
    aiItem: () => ({ ...AI_OFF }),
  };
  const code = [
    slice('const REFL_SIDE = ', '\n'),
    slice('function wrongSide(', '\n}\n'),
    slice('function fitGroup(segs) {', '\n}\n'),
    slice('function compute() {', '\n}\n'),
    slice('const label = (n) =>', '\n'),
    slice('function joinList(', '\n}\n'),
    slice('function verdictItems() {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'compute, verdictItems', env);
  api.compute();
  const items = api.verdictItems();
  const manual = state.constraints.length || state.groups.some((g) => g.segments.length) || state.reflections.length;
  return overall(items, { manual });
}

const TITLES = {
  bollards: 'Nothing stood out',
  beaune: 'Nothing stood out',
  'tsov-er': 'Nothing stood out',
  'generated-tailor': 'Nothing stood out',
  'generated-lake': 'Nothing stood out',
  'bollards-doctored': 'One thing doesn\'t add up',
  'beaune-crate': 'One thing doesn\'t add up',
  'bollards-pairing': 'One thing doesn\'t add up',
};

for (const c of EXAMPLES.filter((e) => e.id !== 'sample')) {
  test(`example "${c.title}" keeps its summary title`, () => {
    const o = exampleSummary(c);
    assert.ok(TITLES[c.id], `${c.id} has an expected title`);
    assert.equal(o.title, TITLES[c.id]);
  });
}

test('the clean examples say what they did not check', () => {
  const by = Object.fromEntries(EXAMPLES.filter((e) => e.id !== 'sample').map((c) => [c.id, exampleSummary(c).sub]));
  assert.equal(by.bollards, "That doesn't prove the photo is genuine. Reflections were not checked, and the AI check has not run.");
  assert.equal(by.beaune, "That doesn't prove the photo is genuine. Shadows and reflections were not checked, and the AI check has not run.");
  assert.equal(by['tsov-er'], "That doesn't prove the photo is genuine. Shadows were not checked, and the AI check has not run.");
  assert.equal(by['generated-lake'], "That doesn't prove the photo is genuine. Shadows and reflections were not checked, and the AI check has not run.");
});

// ---------- the marking hints and other first-time words ----------

test('a disagreement while marking names the ordinary cause in the hint', () => {
  const state = { mode: 'lines', activeGroup: 0, groups: [{ name: 'A', segments: [{}, {}, {}] }], groupResults: [{ status: 'bad' }] };
  const { markResultText } = lift(`${slice('function joinList(', '\n}\n')}\n${slice('function markResultText(status) {', '\n}\n')}`, 'markResultText', { state, hzNews: '', label: (n) => `S${n + 1}` });
  assert.equal(markResultText('bad'), 'Lines A don’t meet at one point. One misplaced point or an edge that isn’t really parallel does this too, so check each line before reading anything into it.');
  Object.assign(state, { mode: 'shadow', constraints: [{}, {}, {}], shadowResult: { conflict: [0, 1, 2] } });
  assert.equal(markResultText('bad'), 'S1, S2 and S3 can’t share one light. One misplaced point does this too, so check each pair before reading anything into it.');
});

test('the first shadow hints say tip first, then the exact point, then another object', () => {
  assert.match(src, /return 'Click the tip of a shadow first, such as the shadow of a post\\u2019s top\. Then click the top of the post itself\.';/);
  assert.match(src, /'Now click the exact point on the object that made that shadow tip\.'/);
  assert.match(src, /live <= 1 \? 'Good\. Now the shadow of a different object, away from the first\.'/);
  // On touch screens the hint pill turns Click into Tap.
  assert.match(src, /t\.replace\(\/\\bClick\/g, 'Tap'\)\.replace\(\/\\bclick\/g, 'tap'\)/);
});

test('Mark it yourself and Save report say what they do', () => {
  const html = readFileSync(new URL('index.html', root), 'utf8');
  assert.match(html, /<span class="row-sub">Test shadows or reflections you can see clearly\. Takes a few minutes\.<\/span>/);
  assert.match(src, /setHint\('Report saved as a picture in your downloads\. It lists what was and wasn\\u2019t checked\.'\);/);
});
