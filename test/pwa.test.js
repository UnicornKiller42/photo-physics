import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

// The precache list in sw.js: one quoted path per line between SHELL = [ and ];
function shellList() {
  const block = read('sw.js').match(/const SHELL = \[([\s\S]*?)\];/);
  assert.ok(block, 'sw.js has a SHELL list');
  return [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

test('every precached file exists', () => {
  const shell = shellList();
  assert.ok(shell.length > 10);
  for (const p of shell) assert.ok(existsSync(new URL(p, root)), `sw.js precaches ${p}, which does not exist`);
  assert.equal(new Set(shell).size, shell.length, 'no duplicates');
});

// Modules loaded only for some files, and useless offline before their own
// first download: src/c2pa.js checks content credentials and needs the 3.4 MB
// validator from the network the first time anyway. Kept out of the shell's
// budget; the service worker caches them on first use.
const ON_DEMAND = new Set(['src/c2pa.js']);

test('the precache covers every module and thumbnail, and never the model', () => {
  const shell = new Set(shellList());
  for (const f of readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js'))) {
    if (ON_DEMAND.has(`src/${f}`)) {
      assert.ok(!shell.has(`src/${f}`), `src/${f} is loaded on demand and must not be precached`);
      continue;
    }
    assert.ok(shell.has(`src/${f}`), `src/${f} is missing from the precache list in sw.js`);
  }
  for (const f of readdirSync(new URL('examples/thumbs/', root)).filter((f) => f.endsWith('.jpg'))) {
    assert.ok(shell.has(`examples/thumbs/${f}`), `examples/thumbs/${f} is missing from the precache list in sw.js`);
  }
  for (const p of shell) assert.ok(!/^(models|vendor)\//.test(p), `${p} must be cached on first use, not precached`);
});

test('manifest parses and its icons exist', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const i of m.icons) assert.ok(existsSync(new URL(i.src, root)), `manifest icon ${i.src} does not exist`);
});

test('index.html links the manifest, icon, styles and script the app needs offline', () => {
  const html = read('index.html');
  const shell = new Set(shellList());
  for (const [, ref] of html.matchAll(/(?:href|src)="(?!data:|https?:|#|\.\/)([^"]+)"/g)) {
    assert.ok(shell.has(ref), `index.html uses ${ref}, which sw.js does not precache`);
  }
  assert.match(html, /rel="manifest"/);
  assert.match(html, /rel="apple-touch-icon"/);
  assert.match(html, /src="src\/pwa\.js"/);
});

// The static imports of a module, resolved to paths like src/plain.js.
function staticImports(path) {
  const src = read(path);
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  return [...src.matchAll(/^(?:import|export)\s[^;]*?\sfrom\s+'(\.[^']+)'/gm)].map((m) => new URL(m[1], new URL(dir, 'file:///')).pathname.slice(1));
}

test('index.html preloads exactly what src/app.js needs to start, and nothing loaded later', () => {
  const need = new Set();
  const walk = (p) => {
    if (need.has(p)) return;
    need.add(p);
    for (const q of staticImports(p)) walk(q);
  };
  walk('src/app.js');
  const preload = new Set([...read('index.html').matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...preload].sort(), [...need].sort());
  // Loaded on demand with import(), with vanish.js behind auto.js. None may
  // come back as a static import. (src/lens.js, and src/segments.js behind
  // it, come with the photo modules; test/load-lens-deferred.test.js. So do
  // src/solver.js and src/perspective.js; test/load-solver-deferred.test.js.)
  assert.ok(!need.has('src/vanish.js'), 'src/vanish.js is loaded on demand, so no startup module may import it statically');
  for (const lazy of ['auto', 'report', 'metadata', 'demo', 'detector', 'lens', 'solver', 'perspective']) {
    assert.ok(!need.has(`src/${lazy}.js`), `src/${lazy}.js is loaded on demand, so no startup module may import it statically`);
    assert.ok(read('src/app.js').includes(`import('./${lazy}.js')`), `src/app.js loads src/${lazy}.js with import()`);
  }
});

// src/siglip.js is precached, so a worker gets the copy of its own version,
// and the worker also pins it by size and SHA-256 and imports only those
// bytes; scripts/shell-version.js --write records the pin.
test('src/siglip.js is precached with the worker and pinned in it, so both come from one release', async () => {
  const { codePin } = await import('../scripts/shell-version.js');
  const pin = codePin();
  assert.ok(read('src/detector.js').includes(`code: { path: 'src/siglip.js', bytes: ${pin.bytes}, sha256: '${pin.sha256}' }`), 'run node scripts/shell-version.js --write');
  assert.ok(!ON_DEMAND.has('src/siglip.js') && shellList().includes('src/siglip.js'));
  // It imports nothing, so a blob: import of it can never load a second copy of src/detector.js.
  assert.doesNotMatch(read('src/siglip.js'), /^\s*import\s/m);
});
