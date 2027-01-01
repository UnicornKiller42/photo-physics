// CREDITS.md names the licences of the code compiled into the two WebAssembly
// files. Their texts must be in the repository, since these licences ask for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const credits = read('CREDITS.md');
const linked = [...credits.matchAll(/\]\((?!https?:)([^)#]+)\)/g)].map((m) => m[1]);

test('every file CREDITS.md links to is there and holds a licence text', () => {
  assert.ok(linked.length >= 8, `only ${linked.length} files linked`);
  for (const p of linked) {
    const text = read(p).trim();
    // A saved error page is a few words or HTML.
    assert.ok(text.length > 200 && !text.startsWith('<'), `${p} holds no licence text`);
  }
});

test('CREDITS.md names the version of c2pa-web that is in vendor', () => {
  const { version } = JSON.parse(read('vendor/c2pa-web/manifest.json'));
  assert.ok(credits.includes(`## c2pa-web ${version} `), version);
});

test('the README links CREDITS.md, and the offline shell leaves the texts out', () => {
  assert.match(read('README.md'), /\]\(CREDITS\.md\)/);
  const list = /const SHELL = \[([\s\S]*?)\];/.exec(read('sw.js'))[1];
  assert.doesNotMatch(list, /CREDITS|LICENSE|vendor\//);
});

test('scripts/vendor-c2pa.js keeps the licence files next to its own', () => {
  const code = read('scripts/vendor-c2pa.js');
  assert.doesNotMatch(code, /\b(?:rm|rmdir|unlink|rename)(?:Sync)?\b/);
  // It writes LICENSE there itself, so the texts added by hand need other names.
  const written = [...code.matchAll(/new URL\('([^'/]+)', dir\)/g)].map((m) => m[1]);
  assert.ok(written.includes('LICENSE'));
  const byHand = linked.filter((p) => p.startsWith('vendor/c2pa-web/') && !p.endsWith('/LICENSE'));
  assert.ok(byHand.length);
  for (const p of byHand) assert.ok(!written.includes(p.split('/').pop()), `${p} would be overwritten`);
});
