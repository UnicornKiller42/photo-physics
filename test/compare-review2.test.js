// Second review of Compare with another copy: file text that differs only
// past the 60 characters shown, and two files pasted where the first has no
// picture type (the clipboard item then belongs to the second file).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { metaDiff } from '../src/compare.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

test('file text that differs only past the shown 60 characters still differs', () => {
  const head = 'Adobe Photoshop Lightroom Classic for macOS, build from the long branch ';
  const a = { exif: { software: `${head}13.0` } };
  const b = { exif: { software: `${head}14.2` } };
  const d = metaDiff(a, b);
  assert.equal(d.same, 0);
  assert.equal(d.rows.length, 1);
  assert.equal(d.rows[0][0], 'Software');
  // Identical long text still matches.
  assert.deepEqual(metaDiff(a, { exif: { software: a.exif.software } }).rows, []);
});

// The main paste handler, lifted from src/app.js and run against stand-ins.
function pasteKit() {
  const a = src.indexOf("window.addEventListener('paste', (e) => {\n  const item");
  const b = src.indexOf('\n});', a);
  assert.ok(a >= 0 && b > a);
  const env = {
    loaded: [], loadSeq: 0, listeners: {},
    state: { pendingCompare: null },
    mayReplace: () => true,
    IMAGE_EXT: /\.(jpe?g|png|hei[cf])$/i,
    window: { addEventListener: (t, f) => { env.listeners[t] = f; } },
    loadFile: (f) => { env.loaded.push(f); env.loadSeq += 1; },
  };
  const isPhoto = (f) => f.type.startsWith('image/') || env.IMAGE_EXT.test(f.name);
  new Function('env', 'isPhoto', `with (env) { ${src.slice(a, b + 4)} }`)(env, isPhoto);
  return env;
}

test('two pasted files: the first opens and the second is compared, even when the first has no picture type', () => {
  const env = pasteKit();
  const a = { name: 'a.heic', type: '' };
  const b = { name: 'b.jpg', type: 'image/jpeg' };
  // Only b has an image/ item; a is a picture by its extension alone.
  const items = [a, b].map((f) => ({ type: f.type, getAsFile: () => f }));
  env.listeners.paste({ clipboardData: { items, files: [a, b] } });
  assert.deepEqual(env.loaded, [a], 'the first file opens');
  assert.equal(env.state.pendingCompare?.file, b, 'and is compared with the second, not with itself');
});
