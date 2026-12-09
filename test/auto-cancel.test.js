import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAuto } from '../src/auto.js';

// runAuto in node: a fake canvas that hands back flat grey pixels and
// records every canvas made, so a test can see what was read and released.
function fakeDocument() {
  const canvases = [];
  const reads = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const cv = {
        width: 0,
        height: 0,
        getContext: () => ({
          clearRect() {},
          drawImage() {},
          getImageData(x, y, w, h) {
            reads.push({ cv, w, h });
            return { data: new Uint8ClampedArray(w * h * 4).fill(128) };
          },
        }),
      };
      canvases.push(cv);
      return cv;
    },
  };
  return { canvases, reads };
}

const W = 96, H = 64;

test('runAuto finishes on a flat image and releases its canvases', async () => {
  const { canvases } = fakeDocument();
  const res = await runAuto({}, W, H);
  assert.equal(res.grainFailed, false);
  assert.ok(res.grain);
  assert.ok(canvases.length >= 2);
  for (const cv of canvases) assert.deepEqual([cv.width, cv.height], [0, 0]);
});

test('the grain stage stops once another photo has opened', async () => {
  const { canvases, reads } = fakeDocument();
  const steps = [];
  // The first canvas is the line pass's; once the grain canvas has been
  // read, the result is no longer wanted.
  const stale = () => reads.some((r) => r.cv !== canvases[0]);
  await assert.rejects(runAuto({}, W, H, (s) => steps.push(s), stale), { message: 'superseded' });
  assert.equal(reads.filter((r) => r.cv !== canvases[0]).length, 1, 'grain pixels read once');
  assert.ok(steps.some((s) => /grain/i.test(s)), 'reached the grain stage');
  for (const cv of canvases) assert.deepEqual([cv.width, cv.height], [0, 0]);
});

test('a photo opened before the grain stage stops runAuto there', async () => {
  fakeDocument();
  let n = 0;
  // Fresh through the line pass, stale from the check before grain.
  await assert.rejects(runAuto({}, W, H, () => {}, () => ++n > 1), { message: 'superseded' });
});
