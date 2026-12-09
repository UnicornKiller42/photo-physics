import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serialize, parseAnalysis, baseName, sha256, FORMAT } from '../src/report.js';

const sample = {
  name: 'street.jpg',
  w: 4000,
  h: 3000,
  hash: 'ab'.repeat(32),
  constraints: [{ s: { x: 10.123, y: 20 }, o: { x: 30, y: 40 }, deg: 3 }],
  groups: [{ name: 'A', flat: true, segments: [{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, deg: 1 }] }],
  reflections: [{ a: { x: 5, y: 6 }, b: { x: 7, y: 8 }, deg: 2 }],
};

test('an analysis survives a save and load round trip', () => {
  const json = JSON.parse(JSON.stringify(serialize(sample)));
  assert.equal(json.format, FORMAT);
  assert.equal(json.image.sha256, sample.hash);
  const p = parseAnalysis(json);
  assert.deepEqual(p.shadows, [{ s: { x: 10.12, y: 20 }, o: { x: 30, y: 40 }, deg: 3 }]);
  assert.deepEqual(p.groups, [{ flat: true, segments: [{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, deg: 1 }] }]);
  assert.deepEqual(p.reflections, [{ a: { x: 5, y: 6 }, b: { x: 7, y: 8 }, deg: 2 }]);
  assert.equal(p.image.width, 4000);
});

test('foreign or broken files are refused with a readable message', () => {
  assert.throws(() => parseAnalysis(null), /not a Photo Physics analysis/);
  assert.throws(() => parseAnalysis({ format: 'something/2' }), /Unsupported analysis format/);
  assert.throws(
    () => parseAnalysis({ format: FORMAT, shadows: [{ shadow: { x: 'a', y: 1 }, object: { x: 1, y: 1 } }] }),
    /invalid point/,
  );
});

test('missing sections and silly tolerances fall back to defaults', () => {
  const p = parseAnalysis({ format: FORMAT, shadows: [{ shadow: { x: 1, y: 1 }, object: { x: 2, y: 2 }, tolerance: 999 }] });
  assert.equal(p.shadows[0].deg, 3);
  assert.deepEqual(p.groups, []);
  assert.deepEqual(p.reflections, []);
});

test('file names are made safe for downloads', () => {
  assert.equal(baseName('Holiday photo (1).JPEG'), 'Holiday-photo-1');
  assert.equal(baseName(''), 'image');
  assert.equal(baseName('../../etc/passwd'), '..-..-etc-passwd');
});

test('sha256 matches a known digest', async () => {
  const h = await sha256(new TextEncoder().encode('abc').buffer);
  assert.equal(h, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('attached shadows survive a save and load round trip', () => {
  const withAttached = { ...sample, constraints: [...sample.constraints, { type: 'attached', p: { x: 1, y: 2 }, n: { x: 3, y: 4 }, deg: 5 }] };
  const p = parseAnalysis(JSON.parse(JSON.stringify(serialize(withAttached))));
  assert.deepEqual(p.shadows[1], { type: 'attached', p: { x: 1, y: 2 }, n: { x: 3, y: 4 }, deg: 5 });
  assert.equal(p.shadows[0].type, undefined);
});
