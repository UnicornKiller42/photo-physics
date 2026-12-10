// Reflections have a direction: the object is marked first, then its
// reflection. In one flat mirror the reflection of every object lies behind
// the surface, so the line from each object to its reflection heads to the
// same side of the meeting point (the vanishing point of the surface's
// normal). A pair marked the other way round fits the meeting point as a
// line but cannot come from the same surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeGroup } from '../src/perspective.js';
import { parseAnalysis } from '../src/report.js';

const W = 1000, H = 1000;
const P = (a, deg = 2) => a.map(([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg }));
const O = { oriented: true };

test('a reflection above its object over still water is caught', () => {
  const pairs = P([[100, 100, 100, 400], [300, 100, 300, 400], [500, 400, 500, 100], [700, 120, 700, 380]]);
  // As lines, these are four parallel verticals and pass.
  assert.equal(analyzeGroup(pairs, W, H).status, 'ok');
  const r = analyzeGroup(pairs, W, H, O);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.bad, [2]);
  assert.deepEqual(r.reversed, [2]);
  assert.deepEqual(r.outliers, [2]);
  assert.ok(r.errors[2] > 170, `R3 off by ${r.errors[2]}`);
  assert.ok(r.errors[0] < 1e-6 && r.errors[1] < 1e-6 && r.errors[3] < 1e-6);
});

test('a reversed pair among converging ones is caught; with three, nobody is named', () => {
  const v = { x: 500, y: 2000 };
  const pairs = [100, 400, 800].map((x) => [x, 100, x + (v.x - x) * 0.2, 100 + (v.y - 100) * 0.2]);
  assert.equal(analyzeGroup(P(pairs), W, H, O).status, 'ok');
  pairs[1] = [pairs[1][2], pairs[1][3], pairs[1][0], pairs[1][1]];
  const r = analyzeGroup(P(pairs), W, H, O);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.reversed, [1]);
  assert.deepEqual(r.outliers, []);
});

test('pairs heading away from a meeting point behind the camera pass', () => {
  // Camera looking up at a ceiling mirror... or any case where the normal's
  // vanishing point lies beyond the objects: all pairs head away from it.
  const v = { x: 500, y: -1500 };
  const pairs = [100, 400, 800, 950].map((x) => [x + (v.x - x) * 0.1, 300 + (v.y - 300) * 0.1, x, 300]);
  const r = analyzeGroup(P(pairs), W, H, O);
  assert.equal(r.status, 'ok');
  assert.ok(r.errors.every((e) => e < 0.01), r.errors.join());
});

test('without the option, lines keep ignoring direction', () => {
  const pairs = P([[100, 100, 100, 400], [300, 400, 300, 100], [500, 100, 500, 400]]);
  assert.equal(analyzeGroup(pairs, W, H).status, 'ok');
});

test('a pair with both points on one spot does not count as reversed', () => {
  const r = analyzeGroup(P([[100, 100, 100, 400], [300, 200, 300, 200], [500, 100, 500, 400], [700, 50, 700, 450]]), W, H, O);
  assert.equal(r.status, 'ok');
});

test('the lake example passes with direction taken into account', () => {
  const a = parseAnalysis(JSON.parse(readFileSync(new URL('../examples/tsov-er.json', import.meta.url))));
  assert.equal(analyzeGroup(a.reflections, a.image.width, a.image.height, O).status, 'ok');
});
