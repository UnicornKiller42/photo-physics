// What a screen reader hears, and when: the summary waits for a point drag,
// a slide or an AI run that started on its own; a refusal is said once; an
// action comes before the result it caused; a mark's result is not read again
// by the summary. src/app.js runs against the page, so the pieces are lifted
// from its source and run on a fake clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall } from '../src/plain.js';
import { serialize, parseAnalysis, matchAutoTicks } from '../src/report.js';
import { createHistory, snapshotMarks, sameMarks } from '../src/history.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Runs `code` with every free name looked up in `env` first; names that
// neither env nor the global object has are no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

// A fake clock: timers run in order as time is advanced.
function clock() {
  const c = { now: 0, timers: [] };
  c.setTimeout = (f, ms = 0) => { const t = { at: c.now + ms, f }; c.timers.push(t); return t; };
  c.clearTimeout = (t) => { const i = c.timers.indexOf(t); if (i >= 0) c.timers.splice(i, 1); };
  c.advance = (ms) => {
    const end = c.now + ms;
    for (;;) {
      c.timers.sort((a, b) => a.at - b.at);
      const t = c.timers[0];
      if (!t || t.at > end) break;
      c.timers.shift();
      c.now = t.at;
      t.f();
    }
    c.now = end;
  };
  return c;
}

const ANNOUNCE = slice('let sayQueue = [];', '\n}\n');
const SUMMARY = slice("let summarySaid = '';", '/** The one answer at the top').replace('/** The one answer at the top', '');

// The live region and the summary's timing, with what is heard and when.
function speech(extra = {}) {
  const c = clock();
  const heard = [];
  const region = { set textContent(v) { if (v) heard.push([c.now, v]); }, get textContent() { return ''; } };
  const env = {
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout,
    $: (id) => (id === 'announce' ? region : extra.els?.[id] || null),
    drag: null, sliding: false, quickRun: false, ui: { mark: false },
    ...extra,
  };
  return { c, heard, env };
}

const OK = "Nothing stood out. That doesn't prove the photo is genuine.";
const BAD = "One thing doesn't add up. Open Shadows below to see which marks disagree.";

function summaryKit() {
  const k = speech();
  k.api = lift(`${ANNOUNCE}\n${SUMMARY}`, 'announce, sayResult, summaryHeard', k.env);
  return k;
}

// ---------- 1: not in the middle of a drag or a slide ----------

test('the summary waits while a point is dragged, and the drop says the one it settles on', () => {
  const k = summaryKit();
  k.api.sayResult(OK);
  k.c.advance(1000);
  assert.deepEqual(k.heard.map((h) => h[1]), [OK]);
  // The drag makes the shadows disagree, then the finger rests on the point.
  k.env.drag = { kind: 'point', moved: true };
  for (let t = 0; t < 300; t += 16) { k.api.sayResult(BAD); k.c.advance(16); }
  k.c.advance(2000);
  assert.equal(k.heard.length, 1, 'nothing is said while the point is held');
  // Dropped somewhere that still disagrees: the full analysis says it once.
  k.env.drag = null;
  k.api.sayResult(BAD);
  k.c.advance(1000);
  assert.deepEqual(k.heard.map((h) => h[1]), [OK, BAD]);
});

test('a drag that goes back to where the answer was says nothing new', () => {
  const k = summaryKit();
  k.api.sayResult(OK);
  k.c.advance(600);
  k.env.drag = { kind: 'point', moved: true };
  k.api.sayResult(BAD);
  k.c.advance(1200);
  k.api.sayResult(OK);
  k.env.drag = null;
  k.api.sayResult(OK); // the drop's full analysis
  k.c.advance(1000);
  assert.deepEqual(k.heard.map((h) => h[1]), [OK]);
});

test('a slide or a quick run holds the summary too, and the last one is said once it ends', () => {
  const k = summaryKit();
  k.env.sliding = true;
  k.api.sayResult(BAD);
  k.c.advance(1500);
  assert.equal(k.heard.length, 0);
  // Let go where it began: no change event, only the release. The answer
  // that was waiting is said, without another call.
  k.env.sliding = false;
  k.c.advance(700);
  assert.deepEqual(k.heard.map((h) => h[1]), [BAD]);
  k.env.quickRun = true;
  k.api.sayResult(OK);
  k.c.advance(1500);
  assert.equal(k.heard.length, 1);
  k.env.quickRun = false;
  k.c.advance(700);
  assert.deepEqual(k.heard.map((h) => h[1]), [BAD, OK]);
});

test('a release ends the slide, and the drag or slide end runs the full analysis', () => {
  assert.match(src, /window\.addEventListener\(type, \(\) => \{\s*sliding = false;/);
  for (const name of ['R', 'S']) {
    const at = src.indexOf(`range.setAttribute('aria-label', \`Tolerance for ${name}`);
    const body = src.slice(at, src.indexOf("range.addEventListener('focus'", at));
    assert.match(body, /before \|\|= takeMarks\(\);\s*sliding = true;/);
    assert.match(body, /addEventListener\('change', \(\) => \{ sliding = false;/);
  }
  assert.match(slice('function speakSummary() {', '\n}\n'), /drag\?\.kind === 'point' \|\| sliding \|\| quickRun \|\| summaryHold/);
});

// ---------- 2: the refusal at 200 groups ----------

test('New group at 200 groups is said once', () => {
  const listeners = {};
  const hint = { hidden: true, textContent: '' };
  const k = speech({
    els: { hint, newGroup: { addEventListener: (type, f) => { listeners.newGroup = f; } } },
    ui: { mark: true },
    state: { img: {}, mode: 'lines', groups: Array.from({ length: 200 }, () => ({ name: 'A', segments: [] })) },
    MARK_LIMITS: { lineGroups: 200 },
    hintQuiet: false,
    coarse: { matches: false },
  });
  lift([ANNOUNCE, slice('const touchWords = ', ';\n'), slice("function setHint(text, said = '') {", '\n}\n'),
    slice("$('newGroup').addEventListener('click', (e) => {", '\n});\n')].join('\n'), '', k.env);
  listeners.newGroup({ detail: 1 });
  k.c.advance(1000);
  const full = '200 groups is the most the check can handle.';
  assert.equal(hint.textContent, full);
  assert.deepEqual(k.heard.map((h) => h[1]), [full]);
});

// ---------- 8: tap, not click, on a touch screen ----------

test('on a touch screen the spoken hint says tap, and a shorter spoken text can stand in', () => {
  const hint = { hidden: true, textContent: '' };
  const k = speech({ els: { hint }, ui: { mark: true }, state: { img: {} }, hintQuiet: false, coarse: { matches: true } });
  const api = lift([ANNOUNCE, slice('const touchWords = ', ';\n'), slice("function setHint(text, said = '') {", '\n}\n')].join('\n'),
    'setHint, touchWords', k.env);
  api.setHint('All 3 shadows fit one light. Add more, or click Done.');
  k.c.advance(200);
  assert.equal(hint.textContent, 'All 3 shadows fit one light. Add more, or tap Done.');
  api.setHint('A long hint to read on screen.', 'Short. Click Done.');
  k.c.advance(200);
  assert.equal(hint.textContent, 'A long hint to read on screen.');
  assert.deepEqual(k.heard.map((h) => h[1]), ['All 3 shadows fit one light. Add more, or tap Done.', 'Short. Tap Done.']);
  // Keyboard placement says its result through the same swap.
  assert.match(slice('function addPoint(', '\n}\n'), /announce\(touchWords\(keyPointText\(/);
  assert.doesNotMatch(src, /Tap Share again/);
  assert.match(src, /The report is ready\. Choose Share again to send it\./);
});

// ---------- 3: an AI run that started on its own ----------

function aiKit({ auto = true } = {}) {
  const img = {};
  const ai = { running: false, img, status: 'idle', score: null, error: '', cached: true, stage: '', note: '', auto };
  const k = speech({
    els: {},
    aiOk: true,
    ai,
    state: { img, src: 'blob:x' },
    AI_THRESHOLD: 0.5,
    AI_ERRORS: { failed: 'The check failed.' },
    fetch: async () => ({ blob: async () => ({}) }),
    loadDetector: async () => ({ runAiSignal: () => new Promise((res) => { k.finish = res; }) }),
  });
  const stub = { replaceChildren() {}, setAttribute() {}, removeAttribute() {}, hidden: true };
  const $ = k.env.$;
  k.env.$ = (id) => $(id) || stub;
  // The summary the verdict shows, as the AI check stands.
  k.summary = () => (ai.status === 'running' ? "Still checking. The AI check is still running." : OK);
  k.env.renderVerdict = () => k.api.sayResult(k.summary());
  k.api = lift([ANNOUNCE, SUMMARY, slice('const fmtScore = ', ';\n'), slice('async function runAi() {', '\n}\n')].join('\n'),
    'sayResult, runAi', k.env);
  return k;
}
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

test('an AI run on its own: the result, then the summary once', async () => {
  const k = aiKit();
  k.api.sayResult(OK); // the detection's own result, just before the run
  const run = k.api.runAi();
  await flush();
  k.c.advance(4000);
  assert.equal(k.heard.length, 0, 'nothing while the model runs');
  k.finish({ score: 0.1, timings: { load: 10, infer: 900 } });
  await run;
  k.c.advance(1000);
  assert.deepEqual(k.heard.map((h) => h[1]), ['AI check: no signs detected, score 0.10.', OK]);
});

test('an AI run on its own that never ends holds the summary 15 s at most', async () => {
  const k = aiKit();
  k.api.runAi();
  await flush();
  k.c.advance(14000);
  assert.equal(k.heard.length, 0);
  k.c.advance(1700);
  assert.deepEqual(k.heard.map((h) => h[1]), ['Still checking. The AI check is still running.']);
});

test('an AI run the user asked for does not hold the summary', async () => {
  const k = aiKit({ auto: false });
  k.api.runAi();
  await flush();
  k.c.advance(1000);
  assert.deepEqual(k.heard.map((h) => h[1]), ['Still checking. The AI check is still running.']);
});

// ---------- 7: a mark's result, then the same in the summary ----------

test('a mark result said in the hint counts the summary as said', () => {
  const k = summaryKit();
  k.env.ui.mark = true;
  k.api.sayResult(BAD);
  k.api.summaryHeard();
  k.c.advance(1000);
  assert.equal(k.heard.length, 0);
  // A later, different answer is said as usual.
  k.api.sayResult(OK);
  k.c.advance(1000);
  assert.deepEqual(k.heard.map((h) => h[1]), [OK]);
  // Outside marking there is no mark result: the summary is said.
  k.env.ui.mark = false;
  k.api.sayResult(BAD);
  k.api.summaryHeard();
  k.c.advance(1000);
  assert.deepEqual(k.heard.map((h) => h[1]), [OK, BAD]);
  // Both places that say a mark's result in the hint call it.
  assert.match(slice('function sayMarkChange(was, now) {', '\n}\n'), /setHint\(markResultText\(now\.status\)\);\s*summaryHeard\(\);/);
  assert.match(slice('function placePoint(p) {', '\n}\n'), /setHint\(result\);\s*summaryHeard\(\);/);
});

// ---------- 6: shorter answers ----------

test('two checks that disagree point to the findings without naming each', () => {
  const two = overall([{ check: 'shadows', status: 'bad' }, { check: 'reflections', status: 'bad' }]);
  assert.match(two.sub, / Open the findings below to see which marks disagree\.$/);
  const all = overall(['perspective', 'shadows', 'lines', 'reflections'].map((check) => ({ check, status: 'bad' })));
  assert.match(all.sub, / Open the findings below to see which marks disagree\.$/);
  assert.doesNotMatch(all.sub, /Your lines|Reflections and/);
  // One check is still named, so it is easy to find.
  assert.match(overall([{ check: 'shadows', status: 'bad' }]).sub, /Open Shadows below to see which marks disagree\.$/);
});

test('"Nothing stood out" with checks short of marks says "stood out" once', () => {
  const o = overall([{ check: 'perspective', status: 'ok' }, { check: 'shadows', key: 'one', status: 'info', data: { more: 1 } }], { manual: true });
  assert.equal(o.title, 'Nothing stood out');
  assert.match(o.sub, /before they can be tested\. That doesn't prove the photo is genuine\./);
  assert.equal(`${o.title}. ${o.sub}`.match(/stood out/g).length, 1);
});

test('an analysis that loads with a tick note: no mark result first, and a short tick note read out', async () => {
  const hints = [];
  const env = {
    loadSeq: 1, settledSeq: 1,
    state: { img: {}, fileRun: 1, anaRun: 0, hashPromise: Promise.resolve(null), w: 800, h: 600, mode: 'view', constraints: [], groups: [], reflections: [], activeGroup: 0 },
    reportMod: { parseAnalysis, matchAutoTicks },
    perspMod: { LINE_DEG: 1 }, REFL_DEG: 2,
    setHint: (t, said) => hints.push([t, said]),
    marksKey: () => '',
    marksHistory: createHistory(), snapshotMarks, sameMarks,
    clipText: (s) => s, cleanText: (s) => s, isolate: (s) => s,
    joinList: (l) => l.join(', '),
    quiet: [],
  };
  env.analyze = () => env.quiet.push(env.markQuiet);
  const api = lift([
    slice('const GROUP_COLORS = ', ';\n'),
    'const takeMarks = () => snapshotMarks(state);',
    slice('function addGroup() {', '\n}\n'),
    slice('function groupLook(groups) {', '\n}\n'),
    slice('function applyMarks(preset) {', '\n}\n'),
    slice('function commit(before, label) {', '\n}\n'),
    slice('function scalePreset(preset, sx, sy) {', '\n}\n'),
    slice('async function loadAnalysisFile(file) {', '\n}\n'),
    slice('let tickMissed = 0;', '\n}\n'),
  ].join('\n'), 'loadAnalysisFile', env);
  env.state.auto = { groups: [{ name: 'V1', vph: new Float64Array([1, 0, 0]) }] };
  const data = serialize({ name: 'x.jpg', w: 800, h: 600, hash: null, constraints: [], groups: [], reflections: [], autoGround: [{ name: 'V2', vph: [0, 1, 0] }] });
  await api.loadAnalysisFile({ size: 100, text: async () => JSON.stringify(data) });
  assert.deepEqual(env.quiet, [true], 'the analysis runs quiet');
  assert.equal(hints.length, 1);
  const [shown, said] = hints[0];
  assert.match(shown, /^Analysis loaded\. The photo size matches\. The saved On ground tick on V2 matches none of the line groups found this time/);
  assert.equal(said, 'Analysis loaded. The photo size matches. One On ground tick matches no group found and is not ticked.');
  assert.ok(said.length < shown.length);
});

// ---------- 9: order and wording ----------

test('× says the removal first, then the result it caused', () => {
  const k = speech({ listFocus: () => () => {} });
  let click = null;
  k.env.document = { createElement: () => ({ setAttribute() {}, addEventListener: (t, f) => { click = f; } }) };
  const api = lift([ANNOUNCE, slice('function deleteButton(aria, onClick) {', '\n}\n')].join('\n'), 'announce, deleteButton', k.env);
  api.deleteButton('Remove S3', () => {
    api.announce("S1 and S2 can't share one light."); // the hint, from the analysis
    return 'S3 removed.';
  });
  click();
  k.c.advance(200);
  assert.deepEqual(k.heard.map((h) => h[1]), ["S3 removed. S1 and S2 can't share one light."]);
  // Delete, the line's Remove and Undo or Redo put theirs first too.
  assert.match(src, /removeSelected\(delSel\);\s*back\(\);\s*announce\(`\$\{id\} removed\.`, true\);/);
  assert.match(slice('function removeLine(gi) {', '\n}\n'), /announce\(said, true\);/);
  assert.match(slice('function stepHistory(dir) {', '\n}\n'), /First point dropped\.' : ''\}`, true\);/);
});

test('an action leads only what it caused, not what earlier key presses said', async () => {
  const k = speech();
  const api = lift(ANNOUNCE, 'announce', k.env);
  const tick = () => new Promise((r) => setImmediate(r));
  // Keys pressed quickly while marking, each its own task, all within 150 ms.
  api.announce('First end placed.');
  api.announce('Snapped to an edge.');
  await tick();
  api.announce('Now the other end.');
  await tick();
  api.announce('A1 added.');
  api.announce('A1 moved.', true);
  await tick();
  k.c.advance(200);
  assert.deepEqual(k.heard.map((h) => h[1]),
    ['First end placed. Snapped to an edge. Now the other end. A1 moved. A1 added.']);
  // Within one task an action still leads its result, in the order they came.
  api.announce('Result.');
  api.announce('S3 removed.', true);
  api.announce('S2 removed.', true);
  k.c.advance(200);
  assert.equal(k.heard.at(-1)[1], 'S3 removed. S2 removed. Result.');
});

test('Esc on a half-made mark says so from anywhere; on a point pressed but not moved, nothing', () => {
  // The window's handler cancels and says it; the photo's own handler is quiet.
  assert.match(src, /\} else if \(state\.pending\) \{\s*state\.pending = null;\s*setHint\(null\);\s*renderLists\(\);\s*draw\(\);\s*announce\('Mark cancelled\.'\);/);
  assert.equal(src.match(/announce\('Mark cancelled\.'\)/g).length, 1);
  const said = [];
  const env = {
    drag: null, canvas: { classList: { remove() {} } }, state: {},
    announce: (t) => said.push(t), markId: () => 'S1', pointRef: () => ({}),
  };
  const api = lift(slice('function cancelPointDrag(d = drag) {', '\n}\n'), 'cancelPointDrag', env);
  env.drag = { kind: 'point', moved: false, hit: { kind: 'shadow', i: 0, which: 's' } };
  assert.equal(api.cancelPointDrag(), true);
  assert.deepEqual(said, []);
  env.drag = { kind: 'point', moved: true, from: { x: 1, y: 1 }, hit: { kind: 'shadow', i: 0, which: 's' } };
  api.cancelPointDrag();
  assert.deepEqual(said, ['Move cancelled. S1 is back where it was.']);
});

function autoKit() {
  const k = speech({
    state: { img: {}, w: 800, h: 600, auto: null, autoPending: null, autoRun: 0, baseMarks: '', selected: null },
    ui: { mark: true },
    document: { body: { classList: { add() {}, remove() {} } }, activeElement: null },
    GROUP_COLORS: ['#a'],
    hints: [],
    tickNote: '',
    listFocus: () => () => {},
    marksKey: () => '',
    autoMod: { runAuto: () => new Promise((res) => { k.finish = () => res({ groups: [], horizon: { flagged: [] } }); }) },
  });
  k.env.setHint = (t) => k.env.hints.push(t);
  k.env.applyAutoTicks = () => k.env.tickNote;
  k.env.analyze = () => k.api.sayResult(OK);
  k.api = lift([ANNOUNCE, SUMMARY, slice("let heldTick = '';", '\n}\n'), slice('function startAuto() {', '\n}\n')].join('\n'),
    'sayResult, startAuto, sayHeldTick', k.env);
  return k;
}

test('Detect again says its result even when it reads as before', async () => {
  const k = autoKit();
  k.api.sayResult(OK);
  k.c.advance(1000);
  assert.equal(k.heard.length, 1);
  // A fast detection: done before "Checking the photo" would be said.
  k.api.startAuto();
  k.finish();
  await flush();
  k.c.advance(1000);
  assert.deepEqual(k.heard.map((h) => h[1]), [OK, OK]);
});

test('a tick note from a detection that finishes mid drag waits for the drop', async () => {
  const k = autoKit();
  k.env.tickNote = 'The On ground tick on V2 matches none of the line groups found this time, so it is not ticked.';
  k.env.drag = { kind: 'point', moved: true };
  k.api.startAuto();
  k.finish();
  await flush();
  assert.deepEqual(k.env.hints, []);
  k.api.sayHeldTick();
  assert.deepEqual(k.env.hints, [], 'still held while the point is');
  k.env.drag = null;
  k.api.sayHeldTick();
  k.api.sayHeldTick();
  assert.deepEqual(k.env.hints, [k.env.tickNote], 'said once, at the drop');
  // A release anywhere asks for it.
  assert.match(src, /setTimeout\(\(\) => \{ settleQuick\(\); sayHeldTick\(\); \}\);/);
});

// ---------- 4 and 5: focus after a late rebuild, and the gallery note ----------

test('lists rebuilt later keep focus in their row', () => {
  assert.match(slice('function startAuto() {', '\n}\n'), /const back = listFocus\(\);[\s\S]*else analyze\(\);\s*back\(\);/);
  assert.match(src, /checkThumb\(fileRun\);\s*if \(!state\.img\) return;\s*const back = listFocus\(\);\s*analyze\(\);\s*back\(\);/);
  assert.match(slice('function setShadowKind(kind) {', '\n}\n'), /const back = listFocus\(\);\s*renderLists\(\);\s*draw\(\);\s*back\(\);/);
});

test('the gallery note is a live region that stays on the page', () => {
  assert.match(html, /<p class="gal-note" id="galNote" role="status"><\/p>/);
  assert.match(css, /\.gal-note:empty \{ margin: 0; \}/);
  assert.doesNotMatch(slice('function mayReplace(again) {', '\n}\n'), /note\.hidden|hidden: /);
});
