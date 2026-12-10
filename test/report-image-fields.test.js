// What a saved analysis says about its image, and its detected-group ticks,
// when the file was edited by hand or written by another tool: values that
// say nothing are read as saying nothing, so the app neither claims a match
// nor a mismatch from them, and an explicit null leaves the ticks alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serialize, parseAnalysis, FORMAT } from '../src/report.js';

const HASH = 'ab'.repeat(32);
const base = { name: 'p.jpg', w: 800, h: 600, hash: HASH, constraints: [], groups: [], reflections: [] };
const strip = (o) => { const c = JSON.parse(JSON.stringify(o)); delete c.created; return c; };

test('a fingerprint in upper case is the same fingerprint', () => {
  const p = parseAnalysis({ format: FORMAT, image: { sha256: HASH.toUpperCase() } });
  assert.equal(p.image.sha256, HASH);
});

test('a fingerprint that is not 64 hex digits says nothing', () => {
  for (const sha256 of ['', 'abc', 'zz'.repeat(32), `${HASH}0`, 42, {}]) {
    assert.equal(parseAnalysis({ format: FORMAT, image: { sha256 } }).image.sha256, null, JSON.stringify(sha256));
  }
});

test('a size that is not a positive number says nothing', () => {
  // JSON.parse reads 1e400 as Infinity.
  const inf = JSON.parse(`{"format":"${FORMAT}","image":{"width":1e400,"height":-3}}`);
  assert.deepEqual([parseAnalysis(inf).image.width, parseAnalysis(inf).image.height], [0, 0]);
  for (const v of [true, '4000', null, NaN, 0, -1]) {
    assert.equal(parseAnalysis({ format: FORMAT, image: { width: v, height: 600 } }).image.width, 0, String(v));
  }
  assert.equal(parseAnalysis({ format: FORMAT, image: { width: 4000, height: 3000 } }).image.width, 4000);
});

test('a name that is not text is left out, not shown as [object Object]', () => {
  for (const name of [{}, [], ['a'], true, null]) {
    assert.equal(parseAnalysis({ format: FORMAT, image: { name } }).image.name, '', JSON.stringify(name));
  }
  assert.equal(parseAnalysis({ format: FORMAT, image: { name: 'IMG_1.jpg' } }).image.name, 'IMG_1.jpg');
  assert.equal(parseAnalysis({ format: FORMAT, image: 'x' }).image.name, '');
});

test('detectedOnGround: null leaves the ticks alone, like a file without the field', () => {
  assert.equal(parseAnalysis({ format: FORMAT, detectedOnGround: null }).autoGround, null);
  assert.deepEqual(parseAnalysis({ format: FORMAT, detectedOnGround: [] }).autoGround, []);
});

test('a saved analysis reads back and saves again unchanged', () => {
  const o = {
    ...base,
    constraints: [{ type: 'attached', p: { x: 1.234, y: 2 }, n: { x: 3, y: 4 }, deg: 5 }, { s: { x: 10, y: 20 }, o: { x: 30, y: 40 }, deg: 3 }],
    groups: [{ name: 'C', color: '#4fd1c5', dots: true, flat: true, segments: [{ a: { x: 1, y: 1 }, b: { x: 9, y: 2 }, deg: 1 }] }],
    reflections: [{ a: { x: 5, y: 6 }, b: { x: 7, y: 8 }, deg: 2 }],
    autoGround: [{ name: 'V2', vph: [0.3, 0.1, 0.9] }],
  };
  const once = strip(serialize(o));
  const p = parseAnalysis(once);
  const again = strip(serialize({
    name: p.image.name, w: p.image.width, h: p.image.height, hash: p.image.sha256,
    constraints: p.shadows, groups: p.groups, reflections: p.reflections, autoGround: p.autoGround,
  }));
  assert.deepEqual(again, once);
});
