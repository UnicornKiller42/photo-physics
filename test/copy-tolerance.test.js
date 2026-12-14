// Copy as text and the saved report say when a tolerance was changed from
// its default, so "all fit" is not read as a check at the usual tolerance.
// At the defaults the text is exactly what it was. toleranceMarks is lifted
// from src/app.js and run against stand-in marks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportText, reportFindings } from '../src/report.js';
import { CHECKS } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const from = src.indexOf('function toleranceMarks(id) {');
assert.ok(from >= 0, 'src/app.js has toleranceMarks');
const CODE = src.slice(from, src.indexOf('\n}\n', from) + 3);

function marksFor(state) {
  const env = { state, label: (n) => `S${n + 1}`, REFL_DEG: 2, perspMod: { LINE_DEG: 1 } };
  return new Function(...Object.keys(env), `${CODE}\nreturn toleranceMarks;`)(...Object.values(env));
}

const pt = (x, y) => ({ x, y });
function scene({ cast = 3, attached = 5, refl = 2, line = 1, one = null } = {}) {
  const state = {
    constraints: [
      { s: pt(1, 1), o: pt(2, 2), deg: cast },
      { s: pt(3, 1), o: pt(4, 2), deg: cast },
      { type: 'attached', p: pt(5, 1), n: pt(6, 2), deg: attached },
    ],
    reflections: [0, 1, 2].map((i) => ({ a: pt(i, 0), b: pt(i, 9), deg: refl })),
    groups: [{ name: 'A', segments: [0, 1, 2].map((i) => ({ a: pt(i, 0), b: pt(i + 1, 9), deg: line })) }],
  };
  if (one) one(state);
  const tol = marksFor(state);
  const card = (id, text, ctx) => {
    const items = [{ check: id, key: 'ok', status: 'ok', text }];
    return { id, ...CHECKS[id], ...plainCard(id, items, ctx), items, tolerances: tol(id) };
  };
  return {
    name: 'street.jpg', w: 4000, h: 3000, hash: 'b2'.repeat(32), date: '2026-12-14 08:00:00 UTC', version: 'test',
    summary: { status: 'ok', title: 'Nothing stands out', print: 'The marked checks agree.' },
    cards: [
      card('shadows', 'Shadows: all 3 can come from one light source in front of the camera.', { count: 3 }),
      card('reflections', 'Reflections: all 3 meet at one point.'),
      card('lines', 'Lines A: all 3 meet at one vanishing point.'),
    ],
  };
}

const finding = (m, id) => reportFindings(m.cards).find((f) => f.id === id);

test('at the default tolerances the copied text says nothing about tolerance', () => {
  const text = reportText(scene());
  assert.doesNotMatch(text, /tolerance/i);
  const plain = reportText({ ...scene(), cards: scene().cards.map(({ tolerances, ...c }) => c) });
  assert.equal(text, plain);
});

test('a tolerance widened on every mark of a check is stated with its default', () => {
  const m = scene({ refl: 15 });
  const text = reportText(m);
  assert.ok(finding(m, 'reflections').detail.includes('Checked with a tolerance of ±15° (default ±2°).'));
  assert.equal(text.match(/tolerance/g).length, 1, 'only the changed check mentions it');
  const s = reportText(scene({ cast: 20, attached: 20 }));
  assert.match(s, /S1 ±20° \(default ±3°\), S2 ±20° \(default ±3°\) and S3 ±20° \(default ±5°\)\./);
  const l = reportText(scene({ line: 2.5 }));
  assert.match(l, /Checked with a tolerance of ±2\.5° \(default ±1°\)\./);
});

test('one widened mark is named', () => {
  const m = scene({ one: (s) => { s.constraints[2].deg = 20; } });
  assert.match(reportText(m), / {2}- S3 was checked with a wider tolerance of ±20° \(default ±5°\)\.\n/);
  assert.doesNotMatch(reportText(m), /Checked with a tolerance/);
  const r = scene({ one: (s) => { s.reflections[1].deg = 0.5; } });
  assert.match(reportText(r), /R2 was checked with a narrower tolerance of ±0\.5° \(default ±2°\)\./);
});
