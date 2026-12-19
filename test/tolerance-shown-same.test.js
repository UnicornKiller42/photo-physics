// A tolerance an opened analysis sets just off its default, such as 3.04
// against 3, reads as the default once rounded to one decimal, so the report
// must not call it wider than itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toleranceText } from '../src/report.js';

test('a tolerance that rounds to its default is not named', () => {
  assert.equal(toleranceText([{ label: 'S1', deg: 3.04, dflt: 3 }, { label: 'S2', deg: 3, dflt: 3 }]), '');
  assert.equal(toleranceText([{ label: 'S1', deg: 2.96, dflt: 3 }, { label: 'S2', deg: 20, dflt: 3 }]),
    'S2 was checked with a wider tolerance of ±20° (default ±3°).');
});

test('marks whose tolerances differ only past the shown decimal get the single sentence', () => {
  assert.equal(toleranceText([{ label: 'S1', deg: 2.51, dflt: 3 }, { label: 'S2', deg: 2.54, dflt: 3 }]),
    'Checked with a tolerance of ±2.5° (default ±3°).');
});
