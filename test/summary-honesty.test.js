// The summary at the top must not overstate a clean result. "Nothing stood
// out" needs something that was actually tested, says what was not checked,
// and says first when a marked check is still short of marks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall, tested, shortText, uncheckedText, badScene } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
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
  assert.equal(o.sub, 'The automatic checks found too little in this photo to test, and the AI check has not run. Run it below, or mark shadows and reflections under Mark it yourself.');
  // The report's reader cannot mark the photo or run a check.
  assert.doesNotMatch(o.print, /Mark it yourself|below/);
  assert.equal(o.print, 'The automatic checks found too little in this photo to test, and the AI check has not run. Nothing was marked by hand.');
  assert.equal(overall([]).title, 'Too little to check');
  // A horizon that could not be fixed is no test either.
  assert.equal(overall([{ check: 'perspective', key: 'nohz', status: 'info' }, NO_GRAIN]).title, 'Too little to check');
});

// Phone length: the summary sub should fit about four lines at 375 px.
const PHONE = 200;

test('too little to check: the AI check that failed or cannot run is named as such', () => {
  const err = overall([NO_EDGES, NO_GRAIN, NO_EXIF, { check: 'ai', key: 'error', status: 'info' }]);
  assert.equal(err.title, 'Too little to check');
  assert.equal(err.sub, "The automatic checks found too little in this photo to test, and the AI check couldn't run. Try it again below, or mark shadows and reflections under Mark it yourself.");
  const no = overall([NO_EDGES, NO_GRAIN, NO_EXIF, { check: 'ai', key: 'unsupported', status: 'info' }]);
  assert.equal(no.sub, "The automatic checks found too little in this photo to test, and the AI check can't run in this browser. Shadows and reflections can still be checked by hand under Mark it yourself.");
  for (const o of [err, no]) assert.ok(o.sub.length <= PHONE, o.sub);
});

test('too little to check while the AI check runs says it is still checking', () => {
  for (const key of ['running', 'wait']) {
    const o = overall([NO_EDGES, NO_GRAIN, NO_EXIF, { check: 'ai', key, status: 'info' }]);
    assert.equal(o.status, 'info', key);
    assert.equal(o.title, 'Still checking', key);
    assert.equal(o.sub, 'The AI check is still running. The other automatic checks found too little in this photo to test.', key);
    assert.equal(o.print, 'The AI check was still running when this report was saved. The other automatic checks found too little in this photo to test.', key);
  }
  // Once the AI check has an answer, it is not still checking; a clean score
  // is a note, so too little was still tested, and the summary says it ran.
  const clean = overall([NO_EDGES, NO_GRAIN, { check: 'ai', key: 'clean', status: 'info' }]);
  assert.equal(clean.title, 'Too little to check');
  assert.equal(clean.sub, 'The automatic checks found too little in this photo to test. The AI check ran and found no signs, but on its own that says nothing about whether the photo is genuine. Mark shadows and reflections under Mark it yourself.');
  assert.equal(clean.print, 'The automatic checks found too little in this photo to test. The AI check ran and found no signs, but on its own that says nothing about whether the photo is genuine. Nothing was marked by hand.');
  assert.doesNotMatch(clean.sub, /has not run/);
  // A failed part of the pass is named, not blamed on the photo.
  const f = overall([NO_GRAIN, NO_EXIF, { check: 'ai', key: 'running', status: 'info' }], { failed: true });
  assert.equal(f.sub, "The AI check is still running. Some automatic checks couldn't run, and the rest found too little to test.");
});

test('too little to check after part of the automatic pass failed says so', () => {
  const o = overall([NO_GRAIN, NO_EXIF, AI_OFF], { failed: true });
  assert.equal(o.title, 'Too little to check');
  assert.equal(o.sub, "Some automatic checks couldn't run, and the rest found too little to test. Run the AI check below, or mark shadows and reflections under Mark it yourself.");
  assert.equal(o.print, "Some automatic checks couldn't run, and the rest found too little to test. Nothing was marked by hand.");
  const err = overall([NO_GRAIN, { check: 'ai', key: 'error', status: 'info' }], { failed: true });
  assert.match(err.sub, /\. Try the AI check again below, or mark shadows/);
  // The app passes lines or grain failures through.
  assert.match(src, /return overall\(items, \{ manual, failed: !!\(a\?\.failed \|\| a\?\.linesFailed \|\| a\?\.grainFailed\) \}\);/);
  // The saved report uses the same summary as the screen.
  assert.match(slice('async function buildReport() {', '\n}\n'), /const summary = summaryOf\(items\);/);
  assert.match(slice('function renderSummary(items) {', '\n}\n'), /const o = summaryOf\(items\);/);
});

test('too little to check with only the File card: the picture itself had too little', () => {
  const o = overall([NO_EXIF, AI_OFF]);
  assert.equal(o.title, 'Too little to check');
  assert.equal(o.sub, 'None of the checks of the picture itself found enough to test, and the file data alone proves nothing. Run the AI check below, or mark shadows and reflections under Mark it yourself.');
  assert.ok(o.sub.length <= PHONE, o.sub);
  assert.equal(o.sub.split('. ').length, 2, 'two sentences');
  assert.equal(overall([NO_EXIF]).sub, 'None of the checks of the picture itself found enough to test, and the file data alone proves nothing. Shadows and reflections can still be checked by hand under Mark it yourself.');
  assert.equal(overall([NO_EXIF, { check: 'ai', key: 'running', status: 'info' }]).sub, 'The AI check is still running. None of the other checks of the picture itself found enough to test.');
  // Perspective or grain had a go: that is the automatic wording again.
  assert.match(overall([NO_EDGES, NO_EXIF, AI_OFF]).sub, /^The automatic checks found too little/);
});

test('a measured grain level counts as tested; a clean AI check, a note, does not', () => {
  for (const key of ['level-grainy', 'level-clean', 'level-fairly']) {
    assert.equal(tested([NO_EDGES, { check: 'grain', key, status: 'info' }]), true, key);
    assert.equal(overall([NO_EDGES, { check: 'grain', key, status: 'info' }, AI_OFF]).title, 'Nothing stood out', key);
  }
  assert.equal(tested([NO_EDGES, NO_GRAIN, { check: 'ai', key: 'clean', status: 'info' }]), false);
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

test('"Nothing stood out" says what the AI check is doing, not just that it has not run', () => {
  const ai = (key) => uncheckedText([PERSP_OK, { check: 'ai', key, status: 'info' }]);
  assert.equal(ai('running'), 'Shadows and reflections were not checked, and the AI check is still running.');
  assert.equal(ai('wait'), 'Shadows and reflections were not checked, and the AI check is still running.');
  assert.equal(ai('error'), "Shadows and reflections were not checked, and the AI check couldn't run.");
  assert.equal(ai('off'), 'Shadows and reflections were not checked, and the AI check has not run.');
  assert.equal(ai('unsupported'), "Shadows and reflections were not checked, and the AI check can't run in this browser.");
  const all = [{ check: 'shadows', key: 'ok', status: 'ok' }, { check: 'reflections', key: 'ok', status: 'ok' }];
  assert.equal(overall([...all, { check: 'ai', key: 'error', status: 'info' }]).sub, "That doesn't prove the photo is genuine. The AI check couldn't run.");
});

test('with everything checked the short form stays', () => {
  const all = [PERSP_OK, { check: 'shadows', key: 'ok', status: 'ok' }, { check: 'reflections', key: 'ok', status: 'ok' }, { check: 'ai', key: 'clean', status: 'info' }];
  const o = overall(all);
  assert.equal(o.title, 'Nothing stood out');
  assert.equal(o.sub, "That doesn't prove the photo is genuine.");
});

// ---------- item 2: marks still short ----------

test('a marked check short of marks is said first, then that this proves nothing', () => {
  const two = { check: 'shadows', key: 'two', status: 'info', data: { behind: false, more: 1 } };
  const o = overall([PERSP_OK, two, AI_OFF], { manual: true });
  assert.equal(o.title, 'Nothing stood out');
  // The title already says "Nothing stood out": the sub does not say it again.
  assert.equal(o.sub, "Shadows still need 1 more mark before they can be tested. That doesn't prove the photo is genuine. Reflections were not checked, and the AI check has not run.");
  assert.match(o.print, /^Shadows still need 1 more mark before they can be tested\. Nothing else stood out/);
  const one = { check: 'shadows', key: 'one', status: 'info', data: { more: 2 } };
  assert.match(overall([PERSP_OK, one], { manual: true }).sub, /^Shadows still need 2 more marks before they can be tested\./);
  const lines = { check: 'lines', key: 'need', status: 'info', data: { group: 'B', more: 1 } };
  assert.match(overall([PERSP_OK, lines], { manual: true }).sub, /^Group B still needs 1 more line before it can be tested\./);
  const refl = { check: 'reflections', key: 'need', status: 'info', data: { more: 2 } };
  assert.match(overall([PERSP_OK, refl], { manual: true }).sub, /^Reflections still need 2 more pairs before they can be tested\./);
  // The horizon is not a count of marks, and nothing short leaves the plain form.
  assert.equal(shortText([{ check: 'lines', key: 'hz-need', status: 'info' }]), '');
});

test('each short check reads with its own unit and verb', () => {
  const sh = (data) => ({ check: 'shadows', key: 'one', status: 'info', data });
  const ln = (data) => ({ check: 'lines', key: 'need', status: 'info', data });
  const rf = (data) => ({ check: 'reflections', key: 'need', status: 'info', data });
  assert.equal(shortText([sh({ more: 1 })]), 'Shadows still need 1 more mark before they can be tested.');
  assert.equal(shortText([sh({})]), 'Shadows need more marks before they can be tested.');
  assert.equal(shortText([sh({ together: true })]), 'Shadows need marks farther apart before they can be tested.');
  assert.equal(shortText([rf({ more: 1 })]), 'Reflections still need 1 more pair before they can be tested.');
  assert.equal(shortText([rf({ together: true })]), 'Reflections need pairs farther apart before they can be tested.');
  assert.equal(shortText([ln({ group: 'A', more: 2 })]), 'Group A still needs 2 more lines before it can be tested.');
  assert.equal(shortText([ln({ together: true, group: 'A' })]), 'Group A needs lines farther apart before it can be tested.');
  assert.equal(shortText([ln({ group: 'A' })]), 'Group A needs more lines before it can be tested.');
  assert.equal(shortText([ln({ more: 2 })]), 'Your lines need more marks before they can be tested.');
  // One group said twice is one sentence.
  assert.equal(shortText([ln({ group: 'A', more: 2 }), ln({ group: 'A', more: 2 })]), 'Group A still needs 2 more lines before it can be tested.');
});

test('two or more short checks share one sentence', () => {
  const items = [
    PERSP_OK,
    { check: 'lines', key: 'need', status: 'info', data: { group: 'A', more: 2 } },
    { check: 'lines', key: 'need', status: 'info', data: { group: 'B', more: 1 } },
    { check: 'reflections', key: 'need', status: 'info', data: { more: 1 } },
    { check: 'shadows', key: 'one', status: 'info', data: { more: 2 } },
    { check: 'ai', key: 'clean', status: 'info' },
  ];
  const o = overall(items, { manual: true });
  assert.equal(o.sub, "Groups A and B, the reflections and the shadows still need more marks before they can be tested. That doesn't prove the photo is genuine.");
  assert.ok(o.sub.length <= PHONE, o.sub);
  const apart = [
    { check: 'lines', key: 'need', status: 'info', data: { together: true, group: 'B' } },
    { check: 'reflections', key: 'need', status: 'info', data: { together: true } },
  ];
  assert.equal(shortText(apart), 'Group B and the reflections need marks farther apart before they can be tested.');
  assert.equal(shortText([apart[0], items[4]]), 'Group B and the shadows still need more marks, or marks farther apart, before they can be tested.');
  assert.equal(shortText([items[3], { check: 'shadows', key: 'two', status: 'info', data: { more: 1 } }]), 'The reflections and the shadows still need more marks before they can be tested.');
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
  assert.equal(o.sub, "Your marks can't all be true with one light. Most often a point is misplaced or there is a second light. Less often, something was altered. Open Shadows below to see which marks disagree.");
  assert.match(o.print, /Less often, something was altered\. The findings below show which marks disagree\.$/);
  assert.match(badScene(['lines']), /one camera\. Most often a point is misplaced or an edge isn't really parallel/);
  assert.match(badScene(['reflections']), /one flat mirror surface\. Most often a point is misplaced or the surface is curved/);
  assert.match(badScene(['shadows', 'lines']), /with one light and one camera\./);
});

test('a second light is named only when shadows alone fail', () => {
  const generic = /Most often a point is misplaced or the scene breaks one of the checks' assumptions\./;
  for (const ids of [['shadows', 'lines'], ['shadows', 'reflections'], ['shadows', 'perspective'], ['lines', 'reflections'], []]) {
    assert.match(badScene(ids), generic, ids.join('+'));
    assert.doesNotMatch(badScene(ids), /second light/, ids.join('+'));
  }
  assert.match(badScene(['shadows']), /or there is a second light\./);
  const both = overall([{ check: 'shadows', status: 'bad' }, { check: 'lines', key: 'bad', status: 'bad' }]);
  assert.match(both.sub, generic);
});

test('lines that fail only on the horizon name the ground, not the edges', () => {
  const hz = { check: 'lines', key: 'hz-bad', status: 'bad' };
  const o = overall([hz, PERSP_OK]);
  assert.equal(o.sub, "Your marks can't all be true with one camera. Most often a point is misplaced or a group marked On ground isn't really level. Less often, something was altered. Open Your lines below to see which marks disagree.");
  // A group whose own lines miss still points at the edges.
  const mixed = overall([hz, { check: 'lines', key: 'bad', status: 'bad' }]);
  assert.match(mixed.sub, /an edge isn't really parallel to the others\./);
  assert.match(badScene(['lines'], { horizon: true }), /a group marked On ground isn't really level\./);
  // With perspective failing too, both point at the ground.
  assert.match(badScene(['perspective', 'lines'], { horizon: true }), /On ground isn.t really level\./);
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

test('the AI score shown never contradicts its classification', () => {
  const line = src.slice(src.indexOf('const fmtScore = '), src.indexOf(';\n', src.indexOf('const fmtScore = ')) + 1);
  const fmtScore = new Function(`${line} return fmtScore;`)();
  // The probe's score is shown only as its distance from the threshold.
  const t = 1.645401120185852;
  // Just below never reads "0.00 below" (or above).
  assert.equal(fmtScore(t - 1e-9, t), '0.01 below its threshold');
  assert.equal(fmtScore(-2.053, t), '3.70 below its threshold');
  assert.equal(fmtScore(t - 0.5, t), '0.50 below its threshold');
  // At or above it, ordinary rounding, never "below".
  assert.equal(fmtScore(t, t), '0.00 above its threshold');
  assert.equal(fmtScore(2.673, t), '1.03 above its threshold');
  for (const thr of [0, 1.2, 1.645401120185852, 2.7]) {
    for (let s = -3; s < 5; s += 0.0137) assert.equal(fmtScore(s, thr).endsWith('above its threshold'), s >= thr);
  }
});

test('the findings list AI button: off while a run is going, download named only when it will happen', () => {
  const body = src.slice(src.indexOf("if (c.id === 'ai' && act) {"), src.indexOf('li.append(ab);'));
  assert.match(body, /ab\.disabled = ai\.running;/);
  assert.match(body, /AI check\$\{ai\.cached \? '' : `, \$\{aiSize\(\)\}`\}/);
});
