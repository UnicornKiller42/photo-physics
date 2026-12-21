// Compare with another copy (src/compare.js): only this photo's content
// credentials get a signature check (src/app.js runs verifyCredentials on it
// alone), so the other copy's always read "not verified". The Credentials row
// compares check results only when both files have one: the same signed file
// opened twice matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaDiff } from '../src/compare.js';

const info = (c2pa) => ({ format: 'jpeg', bytes: 1000, exif: null, xmp: null, c2pa, generators: [], editors: [], text: [] });
const size = { w: 400, h: 300 };
const cred = (rows) => rows.find(([l]) => l === 'Credentials');

test('the same signed file twice, checked on this photo only, has no Credentials row', () => {
  const a = info({ label: 'c2pa', check: { short: 'signature checks out' } });
  const b = info({ label: 'c2pa' });
  const m = metaDiff(a, b, { a: size, b: size });
  assert.equal(cred(m.rows), undefined);
  assert.deepEqual(m.rows, []);
});

test('checked on both sides, the results are compared', () => {
  const a = info({ label: 'c2pa', check: { short: 'signature checks out' } });
  const b = info({ label: 'c2pa', check: { short: 'file changed after signing' } });
  assert.deepEqual(cred(metaDiff(a, b, { a: size, b: size }).rows), ['Credentials', 'C2PA, signature checks out', 'C2PA, file changed after signing']);
});

test('a signed copy against an unsigned one keeps its check result', () => {
  const a = info({ label: 'c2pa', check: { short: 'signature checks out' } });
  assert.deepEqual(cred(metaDiff(a, info(null), { a: size, b: size }).rows), ['Credentials', 'C2PA, signature checks out', 'none']);
  assert.deepEqual(cred(metaDiff(info(null), info({ label: 'c2pa' }), { a: size, b: size }).rows), ['Credentials', 'none', 'C2PA, not verified']);
});
