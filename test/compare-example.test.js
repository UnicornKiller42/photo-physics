// The doctored examples' notes offer Compare with the untouched copy: the
// pairing is data in src/examples.js, set only on real edits with both files
// on disk, and the button hands the fetched original to loadCompareFile as a
// file named after that example. The app.js pieces are lifted from its
// source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { EXAMPLES, imageUrl } from '../src/examples.js';

const root = new URL('../', import.meta.url);
const src = readFileSync(new URL('src/app.js', root), 'utf8');
const html = readFileSync(new URL('index.html', root), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

const byId = (id) => EXAMPLES.find((c) => c.id === id);

test('only the two doctored copies are paired with an original', () => {
  const paired = EXAMPLES.filter((c) => c.compareWith).map((c) => [c.id, c.compareWith]);
  assert.deepEqual(paired, [['bollards-doctored', 'bollards'], ['beaune-crate', 'beaune']]);
  // Not image edits: the drawn sample and the wrong pairing (the same photo).
  assert.equal(byId('sample').compareWith, undefined);
  assert.equal(byId('bollards-pairing').compareWith, undefined);
});

test('each pairing has both images on disk, and the original is a gallery example', () => {
  for (const c of EXAMPLES.filter((x) => x.compareWith)) {
    const orig = byId(c.compareWith);
    assert.ok(orig, `${c.compareWith} is an example`);
    assert.ok(!orig.image, `${c.compareWith} has an image of its own`);
    assert.ok(existsSync(new URL(imageUrl(c), root)), imageUrl(c));
    assert.ok(existsSync(new URL(imageUrl(orig), root)), imageUrl(orig));
    assert.notEqual(imageUrl(c), imageUrl(orig));
  }
});

test('the notes have the button, shown only for a paired case', () => {
  assert.match(html, /<div class="d-actions" id="tourActs" hidden>\s*<button class="btn tint" id="tourCompare" type="button">Compare with the untouched copy<\/button>/);
  const notes = html.slice(html.indexOf('id="tour"'), html.indexOf('</section>', html.indexOf('id="tour"')));
  assert.ok(notes.includes('id="tourCompare"'), 'the button sits in the case notes');
  assert.match(src, /\$\('tourActs'\)\.hidden = !stepsMeta\.original;/);
  assert.match(src, /stepsMeta = \{ label: 'Case notes', credit: c\.credit, original: c\.compareWith \|\| null \};/);
  assert.match(src, /\n\$\('tourCompare'\)\.addEventListener\('click', compareUntouched\);\n/);
});

function kit({ ok = true, original = 'bollards', swap = false } = {}) {
  const code = slice('async function compareUntouched(', '\n}\n');
  const log = { fetched: [], files: [], hints: [] };
  const state = { img: {} };
  class FakeFile {
    constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts.type; }
  }
  const fetch = async (url) => {
    log.fetched.push(url);
    if (swap) state.img = {};
    if (!ok) throw new TypeError('offline');
    return { ok: true, blob: async () => ({ type: 'image/jpeg' }) };
  };
  const run = new Function('env', `with (env) { ${code}\n return compareUntouched; }`)({
    stepsMeta: { original },
    state,
    fetch,
    File: FakeFile,
    imageUrl,
    setHint: (t) => log.hints.push(t),
    loadCompareFile: (f) => log.files.push(f),
  });
  return { run, log };
}

test('the button fetches the original and compares it under its own name', async () => {
  for (const [id, file] of [['bollards', 'bollards.jpg'], ['beaune', 'beaune.jpg']]) {
    const { run, log } = kit({ original: id });
    await run();
    assert.deepEqual(log.fetched, [`examples/${file}`]);
    assert.equal(log.files.length, 1);
    assert.equal(log.files[0].name, file);
    assert.equal(log.files[0].type, 'image/jpeg');
    assert.deepEqual(log.hints, []);
  }
});

test('an original that cannot be loaded says so and starts no comparison', async () => {
  const { run, log } = kit({ ok: false });
  await run();
  assert.equal(log.files.length, 0);
  assert.equal(log.hints.length, 1);
  assert.match(log.hints[0], /untouched copy could not be loaded/);
});

test('another photo opened meanwhile is not compared', async () => {
  const { run, log } = kit({ swap: true });
  await run();
  assert.equal(log.files.length, 0);
});

test('notes without a pairing do nothing', async () => {
  const { run, log } = kit({ original: null });
  await run();
  assert.deepEqual(log.fetched, []);
});

test('the data-booted line stays near the end of app.js', () => {
  const lines = src.split('\n');
  const at = lines.findIndex((l) => l.includes("setAttribute('data-booted'"));
  assert.ok(at >= 0 && lines.length - at <= 15);
});
