// A copy for Compare that the browser can't open gets the same reason as a
// photo that fails to open: a header claiming a picture far too large says
// "too large", not "damaged" (which sends the user looking for an original).
// loadCompareFile is lifted from src/app.js and run with the real readers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as meta from '../src/metadata.js';
import { openError, OPEN_ERRORS } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const slice = (from) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, from);
  return src.slice(a, src.indexOf('\n}\n', a) + 3);
};

// Free names not in env become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

// A PNG signature and IHDR only: what a decompression-bomb header looks like.
function pngHeader(w, h) {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b.set([8, 6, 0, 0, 0], 24);
  return b;
}

async function failWith(bytes, name, read = async () => bytes.slice().buffer) {
  const hints = [];
  class NoImage { decode() { return Promise.reject(new Error('EncodingError')); } }
  const env = {
    state: { img: {}, w: 800, h: 600, cmp: null, cmpRun: 0 },
    ui: { view: 'home', check: null },
    Image: NoImage,
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
    IMAGE_EXT: /\.(jpe?g|png)$/i,
    cleanText: (s) => s,
    openError,
    setHint: (t) => hints.push(t),
    loadMetadata: async () => meta,
    loadCompare: async () => ({}),
  };
  const api = lift([slice('function dropCompare(c) {'), slice('function failCompare(text) {'), slice('async function loadCompareFile(file) {')].join('\n'), 'loadCompareFile', env);
  await api.loadCompareFile({ name, type: 'image/png', arrayBuffer: read });
  return hints;
}

test('a copy whose header claims 100000 x 100000 pixels is too large, not damaged', async () => {
  assert.deepEqual(await failWith(pngHeader(100000, 100000), 'bomb.png'), [OPEN_ERRORS.tooBig]);
});

test('an empty copy and an ordinary unreadable one keep their own reasons', async () => {
  assert.deepEqual(await failWith(new Uint8Array(0), 'empty.png'), [OPEN_ERRORS.empty]);
  assert.deepEqual(await failWith(pngHeader(4000, 3000), 'cut.png'), [OPEN_ERRORS.damaged]);
  assert.deepEqual(await failWith(new TextEncoder().encode('%PDF-1.7\n'), 'scan.png'), [OPEN_ERRORS.notImage]);
});

test('a copy whose bytes cannot be read says so, not that it is no picture', async () => {
  const gone = async () => { throw new DOMException('gone', 'NotReadableError'); };
  assert.deepEqual(await failWith(null, 'IMG_0002.JPG', gone), [OPEN_ERRORS.unread]);
  assert.equal(openError('unread', 'a.heic'), OPEN_ERRORS.unread);
  assert.match(OPEN_ERRORS.unread, /couldn't be read/);
});
