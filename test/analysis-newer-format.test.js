// An analysis saved by a newer release, opened in an older copy of the app
// (an offline shell that has not updated yet), says so in words a reader can
// act on instead of "Unsupported analysis format: photo-physics/2". Other
// formats keep the plain refusal, and every non-analysis reads the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAnalysis, FORMAT } from '../src/report.js';

const refusal = (obj) => {
  try { parseAnalysis(obj); } catch (e) { return e.message; }
  return null;
};

test('a newer photo-physics format asks for an update', () => {
  const next = `photo-physics/${Number(FORMAT.split('/')[1]) + 1}`;
  for (const format of [next, 'photo-physics/10', 'photo-physics/999999']) {
    const msg = refusal({ format, shadows: [] });
    assert.match(msg, /newer version of Photo Physics/, format);
    assert.match(msg, /Reload the page while online/, format);
    assert.doesNotMatch(msg, /Unsupported/, format);
  }
});

test('the current format still loads', () => {
  assert.equal(refusal({ format: FORMAT }), null);
});

test('older, odd or foreign formats keep the plain refusal', () => {
  for (const format of ['photo-physics/0', 'photo-physics/01', 'photo-physics/2.0', 'photo-physics/1234567', 'Photo-Physics/2', 'other/2']) {
    assert.match(refusal({ format }), /^Unsupported analysis format: /, format);
  }
});

test('anything that is not an analysis reads the same', () => {
  for (const obj of [null, 5, 'x', [], {}, { format: 2 }]) {
    assert.equal(refusal(obj), 'That file is not a Photo Physics analysis.', JSON.stringify(obj));
  }
});
