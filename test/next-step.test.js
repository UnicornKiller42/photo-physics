// A summary that says little ("Too little to check", or clean with nothing
// marked) names one hand check to try next, from what the automatic pass
// found, with a button that opens it. It is screen-only guidance: the saved
// report and Copy as text never carry it. While a mark is half made, the
// standing marking hint says which point comes next.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall, nextStep, NEXT_STEPS, CHECKS } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { reportText } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a + from.length);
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

const AI_OFF = { check: 'ai', key: 'off', status: 'info', text: 'AI generation: not checked.' };
const NO_EDGES = { check: 'perspective', key: 'none', status: 'info', text: 'x' };
const NOHZ = { check: 'perspective', key: 'nohz', status: 'info', text: 'x' };
const NO_GRAIN = { check: 'grain', key: 'level-none', status: 'info', text: 'x' };
const GRAINY = { check: 'grain', key: 'level-grainy', status: 'info', text: 'x' };
const PERSP_OK = { check: 'perspective', key: 'ok', status: 'ok', text: 'x' };

const thin = overall([NO_EDGES, NO_GRAIN, AI_OFF]);
const clean = overall([PERSP_OK, GRAINY, AI_OFF]);

test('the steps are one short sentence each, with a button label', () => {
  for (const s of Object.values(NEXT_STEPS)) {
    assert.match(s.text, /^Next step: [^.]+\.$/);
    assert.ok(s.action && s.mode);
  }
  assert.equal(NEXT_STEPS.lines.mode, 'lines');
  assert.match(NEXT_STEPS.lines.text, /open Lines and tick On ground for three sets of lines that lie on it, and then the horizon can be tested/);
  assert.equal(NEXT_STEPS.shadows.mode, 'shadow');
  assert.match(NEXT_STEPS.shadows.text, /sharp shadow tip and the exact point that casts it/);
});

test('too little to check: Shadows when nothing points elsewhere', () => {
  assert.equal(thin.title, 'Too little to check');
  assert.equal(nextStep(thin), NEXT_STEPS.shadows);
  assert.equal(nextStep(thin, { level: 2 }), NEXT_STEPS.shadows);
});

test('three or more level line groups: Lines, with the On ground tick', () => {
  const o = overall([NOHZ, NO_GRAIN, AI_OFF]);
  assert.equal(o.title, 'Too little to check');
  assert.equal(nextStep(o, { level: 3 }), NEXT_STEPS.lines);
  assert.equal(nextStep(clean, { level: 5 }), NEXT_STEPS.lines);
  // One tick starts no test: Lines stays the step, with the ticks still needed.
  const one = nextStep(clean, { level: 5, ground: 1 });
  assert.equal(one.mode, 'lines');
  assert.match(one.text, /tick On ground for two more sets of lines that lie on the flat ground/);
  // Once the strict test ran, the user has been there.
  assert.equal(nextStep(clean, { level: 5, ground: 3, ran: true }), NEXT_STEPS.shadows);
});

test('Lines stays the step until the strict test ran, counting the ticks still needed', () => {
  const step = (ground, ran = false, level = 4) => nextStep(clean, { level, ground, ran });
  // 0 ticks: the step as written.
  assert.equal(step(0), NEXT_STEPS.lines);
  // 1 and 2 ticks: still Lines, saying how many more, in words.
  for (const [ground, more] of [[1, 'two more sets of lines that lie'], [2, 'one more set of lines that lies']]) {
    const s = step(ground);
    assert.equal(s.mode, NEXT_STEPS.lines.mode);
    assert.equal(s.action, NEXT_STEPS.lines.action);
    assert.equal(s.text, `Next step: open Lines and tick On ground for ${more} on the flat ground, such as paving or a floor, and then the horizon can be tested.`);
    assert.match(s.text, /^Next step: [^.]+\.$/);
    assert.equal(nextStep(thin, { level: 4, ground }).mode, 'lines', 'too little to check alike');
  }
  // 3 ticks and the test ran: on to Shadows.
  assert.equal(step(3, true), NEXT_STEPS.shadows);
  // 3 ticks that fix no horizon yet (they point almost the same way): one more, if there is one.
  assert.match(step(3).text, /tick On ground for one more set of lines that lies/);
  assert.equal(step(3, false, 3), NEXT_STEPS.shadows);
  // Too few level groups to finish the test: Shadows.
  assert.equal(step(1, false, 2), NEXT_STEPS.shadows);
});

test('a clean answer with nothing marked gets a step; anything else does not', () => {
  assert.equal(clean.title, 'Nothing stood out');
  assert.equal(nextStep(clean), NEXT_STEPS.shadows);
  assert.equal(nextStep(clean, { manual: true }), null);
  assert.equal(nextStep(thin, { manual: true }), null);
  const lead = overall([{ check: 'perspective', key: 'flag', status: 'lead', data: { err: 9 }, text: 'x' }, AI_OFF]);
  assert.equal(nextStep(lead), null);
  const bad = overall([{ check: 'shadows', key: 'bad', status: 'bad', text: 'x' }], { manual: true });
  assert.equal(nextStep(bad), null);
  const running = overall([NO_EDGES, NO_GRAIN, { check: 'ai', key: 'running', status: 'info', text: 'x' }]);
  assert.equal(running.title, 'Still checking');
  assert.equal(nextStep(running), null);
  assert.equal(nextStep(null), null);
  // Reflections are never suggested.
  assert.ok(!Object.values(NEXT_STEPS).some((s) => s.mode === 'reflect'));
});

test('summaryStep counts level detected groups and On ground ticks from the automatic pass', () => {
  const code = slice('function summaryStep(o) {', '\n}\n');
  const run = (auto, marks = {}, autoStrict = null) => lift(code, 'summaryStep', {
    nextStep,
    state: { auto, autoStrict, constraints: marks.constraints || [], groups: marks.groups || [], reflections: [] },
  }).summaryStep(thin);
  const g = (vertical, flat = false) => ({ vertical, flat });
  assert.equal(run(null), NEXT_STEPS.shadows);
  assert.equal(run({ groups: [g(true), g(false), g(false)] }), NEXT_STEPS.shadows);
  assert.equal(run({ groups: [g(true), g(false), g(false), g(false)] }), NEXT_STEPS.lines);
  // One or two ticks run no strict test (autoStrict null, or need-more): still Lines.
  assert.match(run({ groups: [g(false), g(false), g(false, true)] }).text, /two more sets of lines/);
  assert.match(run({ groups: [g(false), g(false, true), g(false, true)] }, {}, { status: 'need-more' }).text, /one more set of lines/);
  // Three ticks: the test ran, ok or bad, so Shadows is next.
  const three = { groups: [g(false, true), g(false, true), g(false, true)] };
  assert.equal(run(three, {}, { status: 'ok' }), NEXT_STEPS.shadows);
  assert.equal(run(three, {}, { status: 'bad' }), NEXT_STEPS.shadows);
  assert.equal(run({ groups: [g(false), g(false), g(false)] }, { constraints: [{}] }), null);
  // An empty user group (Lines opened, nothing drawn) is not a mark.
  assert.equal(run({ groups: [g(false), g(false), g(false)] }, { groups: [{ segments: [] }] }), NEXT_STEPS.lines);
});

test('the summary shows the step as a real button that opens the check, wired outside renderSummary', () => {
  const body = slice('function renderSummary(items) {', '\n}\n');
  assert.match(body, /const step = summaryStep\(o\);/);
  assert.match(body, /document\.createElement\('button'\), \{ type: 'button', className: 'btn tint', textContent: step\.action \}/);
  assert.match(body, /b\.dataset\.next = step\.mode;/);
  assert.doesNotMatch(body, /addEventListener/);
  // data-mode would be pressed and unpressed by setMode.
  assert.doesNotMatch(body, /dataset\.mode/);
  // One listener at the top level opens the named check, as Mark it yourself does.
  assert.match(src, /\n\$\('summary'\)\.addEventListener\('click', \(e\) => \{\n {2}const b = e\.target\.closest\?\.\('button\[data-next\]'\);\n {2}if \(b\) openMark\(b\.dataset\.next, \{ animate: e\.detail !== 0 \}\);\n\}\);/);
  // The answer read out leaves the step out: a clean one is said with its
  // limit line, any other as its title and sub.
  assert.match(body, /sayResult\(limit \? `\$\{o\.title\}\. \$\{limit\.textContent\}\$\{sub\.textContent \? ` \$\{sub\.textContent\}` : ''\}` : `\$\{o\.title\}\. \$\{o\.sub\}`\);/);
  assert.doesNotMatch(body, /sayResult\([^\n]*step/);
});

test('the step stays off the report and Copy as text', () => {
  for (const o of [thin, clean]) {
    for (const s of Object.values(NEXT_STEPS)) {
      assert.ok(!o.sub.includes(s.text) && !(o.print || '').includes(s.text));
    }
    const cards = [{ id: 'ai', ...CHECKS.ai, ...plainCard('ai', [AI_OFF]), items: [AI_OFF] }];
    const text = reportText({ name: 'photo.jpg', w: 10, h: 10, summary: o, cards });
    for (const s of Object.values(NEXT_STEPS)) {
      assert.ok(!text.includes(s.text), 'not in the copied text');
      assert.ok(!text.includes(s.action), 'no button label in the copied text');
    }
  }
  const report = readFileSync(new URL('../src/report.js', import.meta.url), 'utf8');
  assert.doesNotMatch(report, /nextStep|NEXT_STEPS/);
});

test('a half-made mark keeps its next point in the standing hint', () => {
  const code = slice('function defaultHint() {', '\n}\n');
  const hint = (state) => lift(code, 'defaultHint', { state: { img: {}, groups: [], activeGroup: 0, shadowKind: 'cast', ...state } }).defaultHint();
  assert.equal(hint({ mode: 'shadow', pending: { x: 1, y: 1 } }), 'Now click the exact point on the object that made that shadow tip.');
  assert.equal(hint({ mode: 'shadow', shadowKind: 'attached', pending: { x: 1, y: 1 } }), 'Now click a short way from it, into the lit part.');
  assert.equal(hint({ mode: 'lines', pending: { x: 1, y: 1 } }), 'Now click the other end of the edge.');
  assert.equal(hint({ mode: 'reflect', pending: { x: 1, y: 1 } }), 'Now click the same point in the reflection.');
  // With no point placed, the first step as before.
  assert.match(hint({ mode: 'shadow', pending: null }), /^Click the tip of a shadow first/);
  // The same words placePoint shows after the first point.
  const place = slice('function placePoint(p) {', '\n}\n');
  for (const t of ['Now click the exact point on the object that made that shadow tip.', 'Now click a short way from it, into the lit part.', 'Now click the other end of the edge.', 'Now click the same point in the reflection.']) {
    assert.ok(place.includes(`'${t}'`), t);
  }
});
