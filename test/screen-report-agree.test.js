// The summary on screen and the saved report give the same answer for the
// same findings: the same headline, the same count, and the same list of what
// was not checked. Unmarked lines are not a gap on either (the automatic
// perspective check covers lines), and an AI check with no answer is named
// the same way on both. cardsModel and summaryOf are lifted from src/app.js
// and run against stand-ins; the report is drawn on a stand-in canvas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHECKS, ORDER, RANK, overall, uncheckedText, graphemes } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { renderReport, notChecked, reportFindings } from '../src/report.js';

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

const CODE = `${slice('function cardsModel() {', '\n}\n')}\n${slice('function summaryOf(items) {', '\n}\n')}`;

/** The screen's summary and the report's cards for one list of findings. */
function app(items) {
  const marks = (id) => items.filter((x) => x.check === id).length;
  const state = {
    img: {}, file: {}, auto: { running: false },
    constraints: Array.from({ length: marks('shadows') }, () => ({})),
    groups: marks('lines') ? [{ segments: [{}, {}, {}] }] : [],
    reflections: Array.from({ length: marks('reflections') }, () => ({})),
    shadowResult: null,
  };
  return lift(CODE, 'cardsModel, summaryOf', {
    state, ai: { stage: '', error: '', note: '' }, verdictItems: () => items,
    ORDER, CHECKS, CHECK_RANK: RANK, cardsMod: { plainCard }, overall,
  });
}

// ---------- what each side says was not checked, in one vocabulary ----------

function screenList(text) {
  const out = new Set();
  if (/\bShadows\b/i.test(text)) out.add('shadows');
  if (/\breflections\b/i.test(text)) out.add('reflections');
  if (/\blines\b/i.test(text)) out.add('lines');
  if (/AI check has not run/i.test(text)) out.add('ai:not run');
  if (/AI check is still running/i.test(text)) out.add('ai:running');
  if (/AI check couldn't run/i.test(text)) out.add('ai:failed');
  if (/AI check can't run in this browser/i.test(text)) out.add('ai:unsupported');
  return out;
}

function reportList(text) {
  const out = new Set();
  const m = /^Not checked: (?:([^(;]+) \(nothing was marked\))?;? ?(?:AI check \(([^)]+)\))?\.$/.exec(text);
  if (!text) return out;
  assert.ok(m, `report line reads as expected: ${text}`);
  for (const n of (m[1] || '').split(', ').filter(Boolean)) out.add(n.toLowerCase());
  const why = { 'not run': 'ai:not run', 'still running': 'ai:running', 'could not run': 'ai:failed', "the browser used can't run it": 'ai:unsupported' };
  if (m[2]) {
    assert.ok(why[m[2]], `known AI wording: ${m[2]}`);
    out.add(why[m[2]]);
  }
  return out;
}

// ---------- the report as drawn ----------

const CH = 18;
const width = (s) => graphemes(String(s)).length * CH;
function fakeDom() {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: width(s) });
          if (k === 'fillText') return (text, x, y) => cv.texts.push({ text, x, y, font: t.font });
          return () => {};
        },
        set(t, k, v) { t[k] = v; return true; },
      });
      canvases.push(cv);
      return cv;
    },
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return canvases;
}

function drawn(summary, cards) {
  const canvases = fakeDom();
  renderReport(null, { name: 'photo.jpg', w: 4000, h: 3000, hash: 'ab'.repeat(32), date: '2026-12-11 08:00:00 UTC', ids: [], summary, cards });
  return canvases.at(-1).texts.map((t) => t.text).join(' ');
}

// ---------- findings ----------

const PERSP_OK = { check: 'perspective', key: 'ok', status: 'ok', text: 'Perspective: the groups agree.' };
const PERSP_NONE = { check: 'perspective', key: 'none', status: 'info', text: 'Perspective: too few straight edges.' };
const PERSP_BAD = { check: 'perspective', key: 'strict-bad', status: 'bad', text: 'Perspective: two horizons.' };
const GRAIN = { check: 'grain', key: 'level-grainy', status: 'info', text: 'Grain: ordinary.' };
const FILE = { check: 'file', status: 'info', text: 'File: no camera metadata.' };
const ai = (key, status = key === 'hit' ? 'lead' : 'info') => ({ check: 'ai', key, status, text: 'AI generation.' });
const SH_OK = { check: 'shadows', key: 'ok', status: 'ok', text: 'Shadows: all 3 agree.' };
const SH_BAD = { check: 'shadows', key: 'bad', status: 'bad', text: 'Shadows S1, S2 and S3 disagree.' };
const SH_TWO = { check: 'shadows', key: 'two', status: 'info', data: { more: 1 }, text: 'Shadows: two agree.' };
const LN_OK = { check: 'lines', key: 'ok', status: 'ok', data: { group: 'A' }, text: 'Lines A: all 3 meet.' };
const LN_BAD = { check: 'lines', key: 'bad', status: 'bad', data: { group: 'A' }, text: 'Lines A: do not meet.' };
const LN_NEED = { check: 'lines', key: 'need', status: 'info', data: { group: 'A', more: 1 }, text: 'Lines A: two lines.' };
const RF_OK = { check: 'reflections', key: 'ok', status: 'ok', text: 'Reflections: 3 agree.' };
const RF_NEED = { check: 'reflections', key: 'need', status: 'info', data: { more: 1 }, text: 'Reflections: two pairs.' };

const CASES = {
  'all passing': [PERSP_OK, GRAIN, FILE, SH_OK, LN_OK, RF_OK, ai('clean')],
  'one failing': [PERSP_OK, GRAIN, FILE, SH_BAD, ai('clean')],
  'two failing': [PERSP_BAD, GRAIN, FILE, SH_BAD, LN_BAD, ai('off')],
  'a lead from the AI check': [PERSP_OK, GRAIN, FILE, ai('hit')],
  'nothing marked, AI not run': [PERSP_OK, GRAIN, FILE, ai('off')],
  'nothing marked, AI running': [PERSP_OK, GRAIN, FILE, ai('running')],
  'nothing marked, AI waiting to run': [PERSP_OK, GRAIN, FILE, ai('wait')],
  'nothing marked, AI failed': [PERSP_OK, GRAIN, FILE, ai('error')],
  'nothing marked, AI unsupported': [PERSP_OK, GRAIN, FILE, ai('unsupported')],
  'nothing marked, no AI card': [PERSP_OK, GRAIN, FILE],
  'only lines marked': [PERSP_OK, GRAIN, FILE, LN_OK, ai('clean')],
  'only lines marked, AI not run': [PERSP_OK, GRAIN, FILE, LN_OK, ai('off')],
  'shadows and reflections marked, lines not': [PERSP_OK, GRAIN, FILE, SH_OK, RF_OK, ai('clean')],
  'only too few marks': [PERSP_NONE, FILE, SH_TWO, LN_NEED, RF_NEED, ai('off')],
  'too few marks beside a pass': [PERSP_OK, GRAIN, FILE, SH_TWO, ai('clean')],
  'too little in the photo': [PERSP_NONE, FILE, ai('off')],
  'too little in the photo, AI running': [PERSP_NONE, FILE, ai('running')],
};

for (const [name, items] of Object.entries(CASES)) {
  test(`screen and report agree: ${name}`, () => {
    const { cardsModel, summaryOf } = app(items);
    const { items: its, cards } = cardsModel();
    const screen = summaryOf(its);
    const text = drawn(screen, cards);

    // The same headline.
    for (const word of screen.title.split(' ')) assert.ok(text.includes(word), `report shows "${screen.title}"`);

    // The same count: the number in the headline is the number of report rows with that status.
    const rows = reportFindings(cards);
    const n = /^(One|\d+) thing/.exec(screen.title);
    if (n) {
      const count = n[1] === 'One' ? 1 : Number(n[1]);
      assert.equal(rows.filter((r) => r.status === screen.status).length, count, 'headline count matches the report rows');
    }

    // The same not-checked list. The screen says it under a clean answer;
    // the report always does, so it is compared to what the screen would say.
    const said = uncheckedText(its);
    if (screen.status === 'ok') assert.ok(!said || screen.sub.includes(said), 'a clean answer on screen names what was not checked');
    const line = notChecked(cards);
    assert.deepEqual([...reportList(line)].sort(), [...screenList(said)].sort(), `screen: "${said}" / report: "${line}"`);
    if (line) assert.ok(text.includes(line.split(' ').slice(0, 3).join(' ')), 'the report draws its not-checked line');

    // Neither side calls unmarked lines unchecked.
    assert.ok(!screenList(said).has('lines') && !reportList(line).has('lines'));
  });
}

test('the report names an unmarked check the way the screen does', () => {
  const { cardsModel, summaryOf } = app([PERSP_OK, GRAIN, FILE, LN_OK, ai('off')]);
  const { items, cards } = cardsModel();
  assert.equal(summaryOf(items).sub, "That doesn't prove the photo is genuine. Shadows and reflections were not checked, and the AI check has not run.");
  assert.equal(notChecked(cards), 'Not checked: Shadows, Reflections (nothing was marked); AI check (not run).');
});
