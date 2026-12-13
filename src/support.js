// The few facts about the AI check that the page needs before it ever runs:
// whether this browser can run it and its measured accuracy. (Its threshold
// lives only in the probes' weights files, MODEL.probe and SECOND.probe in
// src/detector.js, which the worker loads and reports with every result.)
// Kept apart from src/detector.js so the first load does not fetch the whole
// detector; src/detector.js imports and re-exports these.

// A tiny module that only validates with SIMD (i32.const 0, i8x16.splat,
// i8x16.popcnt), the probe wasm-feature-detect uses. The runtime needs SIMD.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

/**
 * Whether this browser can run the AI check: WebAssembly with SIMD (iOS 16.4+)
 * and shared memory, and OffscreenCanvas with a 2d context, which the worker draws the image on.
 * Checked before anything downloads. `env` defaults to the global scope and
 * can be swapped for a stub in tests.
 * @returns {{ok: boolean, missing: string[]}}
 */
export function aiSupport(env = globalThis) {
  const missing = [];
  try {
    if (!env.WebAssembly?.validate?.(SIMD_PROBE)) missing.push('wasm-simd');
  } catch {
    missing.push('wasm-simd');
  }
  // The runtime's only build always makes a shared WebAssembly.Memory, even
  // when it runs on one thread: where that throws, the 200 MB download would
  // end in a runtime error. Checked only once SIMD is there.
  if (!missing.length) {
    try {
      new env.WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
    } catch {
      missing.push('wasm-threads');
    }
  }
  try {
    if (typeof env.OffscreenCanvas !== 'function' || !new env.OffscreenCanvas(1, 1).getContext('2d')) missing.push('offscreen-canvas');
  } catch {
    missing.push('offscreen-canvas');
  }
  return { ok: missing.length === 0, missing };
}

// Measured in research/ai-probe.md and research/ship/PREPROCESS_siglip2.md
// (the hardest test set, at the 1.5% threshold, with the int8 second model
// the app ships): 414 Flickr and Wikimedia Commons images, current consumer
// generators against 14 kinds of hard genuine scene, none used in training,
// scored by both models together. Shown with every result; every sentence
// that uses these reads correctly for any value.
export const ACCURACY = {
  aiCaught: 115, aiTotal: 149, // AI-generated images flagged
  realFlagged: 12, realTotal: 265, // genuine photos flagged
  gptCaught: 48, gptTotal: 60, // ChatGPT images flagged (GPT-4o and GPT Image)
};
