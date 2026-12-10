import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAnalysis, FORMAT } from '../src/report.js';

const line = (tolerance) => ({ a: { x: 0, y: 0 }, b: { x: 10, y: 5 }, tolerance });
const degs = (tols) => parseAnalysis({ format: FORMAT, lineGroups: [{ name: 'A', lines: tols.map(line) }] })
  .groups[0].segments.map((s) => s.deg);

test('a saved line tolerance is kept to 0.5 to 5 degrees, since lines have no slider', () => {
  assert.deepEqual(degs([1, 60, 0.1, 3]), [1, 5, 0.5, 3]);
});

test('a missing or damaged line tolerance gets the 1 degree default', () => {
  assert.deepEqual(degs([undefined, -2, 99, 'x']), [1, 1, 1, 1]);
});
