// The worker's own resources: thread count, the decoded photo and its canvas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSession, pixels } from '../src/detector.js';

const BASE = 'https://example.test/app/';

test('the runtime is started on one thread, even when cross-origin isolated', async () => {
  const ort = { env: { wasm: {} }, InferenceSession: { create: async () => ({}) } };
  const had = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { value: true, configurable: true });
  try {
    await loadSession(BASE, () => {}, {
      fetch: async () => new Response(new Uint8Array(1)),
      caches: undefined,
      importRuntime: async () => ort,
      digest: async () => null,
      second: null,
      model: { parts: ['m/a'], sizes: [1], bytes: 1, sha256: 'x' },
      runtime: { module: 'r.mjs', wasm: 'r.wasm', bytes: 1 },
    });
  } finally {
    if (had) Object.defineProperty(globalThis, 'crossOriginIsolated', had);
    else delete globalThis.crossOriginIsolated;
  }
  assert.equal(ort.env.wasm.numThreads, 1);
});

function fakeEnv({ draw } = {}) {
  const bmp = { width: 4, height: 3, closed: 0, close() { this.closed++; } };
  const canvases = [];
  class OffscreenCanvas {
    constructor(w, h) { this.width = w; this.height = h; canvases.push(this); }
    getContext() {
      const log = this.log = [];
      return {
        set fillStyle(v) { log.push(['fillStyle', v]); },
        fillRect: (...a) => log.push(['fillRect', ...a]),
        drawImage: draw || ((...a) => log.push(['drawImage', a[1], a[2], a[3], a[4]])),
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      };
    }
  }
  return { bmp, canvases, env: { createImageBitmap: async () => bmp, OffscreenCanvas } };
}

test('the decoded photo and its canvas are released after reading the pixels', async () => {
  const { bmp, canvases, env } = fakeEnv();
  const px = await pixels(new Blob([]), env);
  assert.deepEqual([px.w, px.h, px.data.length], [4, 3, 48]);
  assert.equal(bmp.closed, 1);
  assert.deepEqual([canvases[0].width, canvases[0].height], [0, 0]);
});

test('a photo that fails to draw still frees the bitmap and the canvas', async () => {
  const { bmp, canvases, env } = fakeEnv({ draw: () => { throw new RangeError('Out of memory'); } });
  await assert.rejects(pixels(new Blob([]), env), /Out of memory/);
  assert.equal(bmp.closed, 1);
  assert.deepEqual([canvases[0].width, canvases[0].height], [0, 0]);
});

test('transparent pixels are put on white before the image is drawn, as in training', async () => {
  const { canvases, env } = fakeEnv();
  await pixels(new Blob([]), env);
  assert.deepEqual(canvases[0].log, [
    ['fillStyle', '#ffffff'],
    ['fillRect', 0, 0, 4, 3],
    ['drawImage', 0, 0, 4, 3],
  ]);
});
