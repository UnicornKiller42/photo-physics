// The crash notice for large photos. Before a photo decodes, src/app.js notes
// it in sessionStorage ('pp-opening': its size in bytes, then its pixel size
// once known) and removes the note when the automatic pass ends or the open
// fails. A note still there at the next start means the tab died on that
// photo: a calm message says so, once. The app pieces run on fake storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as keep from '../src/keep.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function fakeSession(entries = []) {
  const m = new Map(entries);
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

const OPENING = slice('const opening = (v) =>', 'catch {} };');
const BOOT = slice("try {\n  const v = sessionStorage.getItem('pp-opening');", '} catch {}\n');

function boot(sessionStorage) {
  const hints = [];
  let imports = 0;
  const env = { sessionStorage, document: { hidden: false }, setHint: (t) => hints.push(t), loadKeep: async () => { imports++; return keep; } };
  new Function('env', `with (env) { ${OPENING}\n${BOOT} }`)(env);
  return { hints, imports: () => imports };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test('a note left by the last start shows the calm message once, with the photo\'s size', async () => {
  const store = fakeSession([['pp-opening', '8064×6048']]);
  const b = boot(store);
  assert.equal(store.getItem('pp-opening'), null, 'removed at once, before any new photo can note itself');
  await tick();
  assert.deepEqual(b.hints, ["The last photo (8064×6048) may have been too large for this device's memory. Try a smaller copy, or a computer."]);
  // The next start says nothing.
  const again = boot(store);
  await tick();
  assert.deepEqual(again.hints, []);
  assert.equal(again.imports(), 0, 'a normal start loads nothing for it');
});

test('a note from before the size was known names the file size', async () => {
  const b = boot(fakeSession([['pp-opening', '48213000']]));
  await tick();
  assert.match(b.hints[0], /^The last photo \(48 MB\) may have been too large/);
  assert.match(keep.crashText('3500000'), /\(3\.5 MB\)/);
});

test('storage that throws never stops the start', () => {
  const broken = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); } };
  assert.doesNotThrow(() => boot(broken));
  const env = { sessionStorage: broken };
  const opening = new Function('env', `with (env) { ${OPENING}\n return opening; }`)(env);
  assert.doesNotThrow(() => { opening('1×1'); opening(); });
});

test('opening a file notes its size before it decodes, and its pixel size on load', () => {
  const store = fakeSession();
  const env = { sessionStorage: store, document: { hidden: false } };
  const opening = new Function('env', `with (env) { ${OPENING}\n return opening; }`)(env);
  opening('12000000');
  assert.equal(store.getItem('pp-opening'), '12000000');
  opening();
  assert.equal(store.getItem('pp-opening'), null);
  // Where src/app.js writes and clears it.
  const lf = slice('function loadFile(file) {', '\n}\n');
  assert.ok(lf.indexOf('opening(String(file.size));') < lf.indexOf('loadImage('), 'noted before the image starts decoding');
  const li = slice('function loadImage(url', '\n}\n');
  assert.ok(li.includes('opening(`${img.naturalWidth}×${img.naturalHeight}`);'));
  assert.ok(li.indexOf('opening(`') < li.indexOf('makePreview('), 'the pixel size is noted before the reduced copies are drawn');
});

test('the note goes when the automatic pass ends or the open fails, and on a reload', () => {
  const fin = slice('function startAuto() {', '\n}\n');
  assert.match(fin, /\.finally\(\(\) => \{\n\s*if \(run !== state\.autoRun\) return;\n(\s*\/\/[^\n]*\n)?\s*if \(settledSeq === loadSeq \|\| !state\.loadingOwn\) opening\(\);/);
  assert.match(slice('function failLoad(', '\n}\n'), /if \(seq !== loadSeq\) return false;\n\s*settledSeq = seq;\n\s*opening\(\);/);
  assert.match(src, /addEventListener\('pagehide', \(\) => opening\(\)\);/);
});

test('the boot check sits before data-booted', () => {
  assert.ok(src.indexOf(BOOT) < src.indexOf("document.documentElement.setAttribute('data-booted', '');"));
});

// ---------- a tab discarded in the background ----------
// iOS discards hidden tabs and fires no pagehide: the note is marked '~' while
// hidden, so the next start knows it was no crash.

const VIS = slice("document.addEventListener('visibilitychange', () => {", '\n});\n');

function tab(store) {
  const env = { sessionStorage: store, document: { hidden: false, addEventListener: (t, f) => { env.onVis = f; } }, keepMarks: () => {} };
  const opening = new Function('env', `with (env) { ${OPENING}\n${VIS}\n return opening; }`)(env);
  const vis = (hidden) => { env.document.hidden = hidden; env.onVis(); };
  return { env, opening, vis };
}

test('a note left while the tab was hidden is no crash: the next start says nothing', async () => {
  const store = fakeSession();
  const t = tab(store);
  t.opening('12000000');
  t.vis(true);
  assert.equal(store.getItem('pp-opening'), '~12000000');
  // Still decoding in the background: the pixel size keeps the mark.
  t.opening('8064×6048');
  assert.equal(store.getItem('pp-opening'), '~8064×6048');
  // Discarded here. The next start clears the note and shows nothing.
  const b = boot(store);
  await tick();
  assert.deepEqual(b.hints, []);
  assert.equal(b.imports(), 0);
  assert.equal(store.getItem('pp-opening'), null);
});

test('back in view, the mark goes, so a real crash afterwards is still told', async () => {
  const store = fakeSession();
  const t = tab(store);
  t.opening('8064×6048');
  t.vis(true);
  t.vis(false);
  assert.equal(store.getItem('pp-opening'), '8064×6048');
  const b = boot(store);
  await tick();
  assert.match(b.hints[0], /^The last photo \(8064×6048\)/);
  // With no note, hiding writes nothing.
  t.vis(true);
  assert.equal(store.getItem('pp-opening'), null);
});
