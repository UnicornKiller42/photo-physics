// Opening a saved analysis from someone else: odd values that used to slip
// through parseAnalysis and break later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serialize, parseAnalysis, matchAutoTicks, FORMAT } from '../src/report.js';

const resave = (p) => serialize({ name: 'x.jpg', w: 100, h: 100, hash: null, constraints: [], groups: [], reflections: [], autoGround: p.autoGround });

test('an On ground tick with a huge direction still matches and saves again', () => {
  const p = parseAnalysis({ format: FORMAT, detectedOnGround: [{ name: 'V1', direction: [1.7e308, 1.7e308, 1.7e308] }] });
  const s = Math.sqrt(1 / 3);
  // Before: the angle came out NaN, so the tick matched nothing.
  assert.deepEqual(matchAutoTicks(p.autoGround, [{ name: 'V1', vph: [s, s, s] }]).ticks, [0]);
  // Before: it was saved as [0, 0, 0], a file the app then refused.
  const again = parseAnalysis(JSON.parse(JSON.stringify(resave(p))));
  for (const x of again.autoGround[0].vph) assert.ok(Math.abs(x - s) < 1e-6);
});

test('a format that is not text is not called an unsupported format', () => {
  for (const format of [[FORMAT], null, 1, {}]) {
    let err = null;
    try { parseAnalysis({ format }); } catch (e) { err = e; }
    assert.equal(err?.constructor, Error, JSON.stringify(format));
    assert.equal(err.message, 'That file is not a Photo Physics analysis.');
  }
});

// Before, a TypeError: the app showed its catch-all words, not this message.
test('a format object with a broken toString gets a plain message, not a TypeError', () => {
  let err = null;
  try { parseAnalysis(JSON.parse('{"format":{"toString":1}}')); } catch (e) { err = e; }
  assert.equal(err?.constructor, Error);
});
