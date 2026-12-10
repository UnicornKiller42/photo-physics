// The runtime always creates a shared WebAssembly.Memory; support.js checks for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiSupport } from '../src/support.js';

class OC { getContext(t) { return t === '2d' ? {} : null; } }

test('a browser with SIMD but no shared WebAssembly memory is not offered the check', () => {
  class NoShared extends WebAssembly.Memory {
    constructor(d) { if (d?.shared) throw new TypeError('shared memory not allowed'); super(d); }
  }
  const env = { WebAssembly: { validate: WebAssembly.validate, Memory: NoShared }, OffscreenCanvas: OC };
  assert.deepEqual(aiSupport(env), { ok: false, missing: ['wasm-threads'] });
});

test('with SIMD and shared memory (Node, Safari 16.4+) the check is offered', () => {
  assert.deepEqual(aiSupport({ WebAssembly, OffscreenCanvas: OC }), { ok: true, missing: [] });
});

test('without SIMD only SIMD is reported (iOS 16.0 to 16.3)', () => {
  const env = { WebAssembly: { validate: () => false, Memory: WebAssembly.Memory } };
  assert.deepEqual(aiSupport(env).missing, ['wasm-simd', 'offscreen-canvas']);
});
