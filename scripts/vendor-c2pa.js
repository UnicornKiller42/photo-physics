// Vendors the C2PA validator (@contentauth/c2pa-web, MIT) into vendor/c2pa-web/
// and pins its files in LIB in src/c2pa.js (sizes and SHA-256), as
// scripts/split-model.js does for the AI model.
//
//   mkdir /some/empty/scratch && cd /some/empty/scratch
//   npm pack @contentauth/c2pa-web@0.17.5 highgain@0.1.0 --ignore-scripts
//   mkdir web hg && tar -xzf contentauth-c2pa-web-0.17.5.tgz -C web && tar -xzf highgain-0.1.0.tgz -C hg
//   node <repo>/scripts/vendor-c2pa.js web/package hg/package
//
// Nothing is installed and no install script runs. The app has no build step
// and must run on iOS Safari 16.0, which has no import maps, so the library's
// bare imports are resolved here, into one module with no imports at all:
//  - highgain (ISC, 1.9 KB worker RPC) is inlined;
//  - @contentauth/c2pa-utilities is replaced by a few lines (below): the
//    library needs only its Context, which in the original resolves trust
//    lists by fetching URLs, and two size checks. Photo Physics passes the
//    settings ready-made, trust lists included, so nothing is fetched.
// One patch: the validator's worker gets a fetch that always fails, so even a
// setting missed here cannot make it download a remote manifest or call an
// OCSP responder. The WebAssembly file is copied unchanged; the script checks
// it against the SRI hash the library pins.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const VERSION = '0.17.5';
const root = new URL('../', import.meta.url);
const [webDir, hgDir] = process.argv.slice(2);
if (!webDir || !hgDir) {
  console.error('usage: node scripts/vendor-c2pa.js <unpacked c2pa-web package> <unpacked highgain package>');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(webDir, 'package.json'), 'utf8'));
if (pkg.name !== '@contentauth/c2pa-web' || pkg.version !== VERSION) throw new Error(`expected @contentauth/c2pa-web ${VERSION}, got ${pkg.name} ${pkg.version}`);
const hgPkg = JSON.parse(readFileSync(join(hgDir, 'package.json'), 'utf8'));
if (hgPkg.name !== 'highgain' || hgPkg.version !== '0.1.0') throw new Error('expected highgain 0.1.0');

const dist = join(webDir, 'dist');
const builderName = readdirSync(dist).find((f) => /^builder-[\w-]+\.js$/.test(f));
if (!builderName) throw new Error('no dist/builder-*.js');
let src = readFileSync(join(dist, builderName), 'utf8');
const wasm = readFileSync(join(dist, 'resources', 'c2pa_bg.wasm'));

const once = (needle, replacement) => {
  const n = src.split(needle).length - 1;
  if (n !== 1) throw new Error(`expected one ${JSON.stringify(needle.slice(0, 60))}, found ${n}`);
  src = src.replace(needle, () => replacement);
};

// The wasm must be the one the library was built against.
const sri = src.match(/"(sha512-[A-Za-z0-9+/=]+)"/);
const wasmSri = `sha512-${createHash('sha512').update(wasm).digest('base64')}`;
if (!sri || sri[1] !== wasmSri) throw new Error('the wasm file does not match the SRI hash in the library');

// highgain, wrapped so its short names cannot clash with the library's.
let hg = readFileSync(join(hgDir, 'dist', 'index.js'), 'utf8');
const hgExport = /export\s*\{\s*h as channel,\s*M as transfer\s*\};?\s*$/;
if (!hgExport.test(hg)) throw new Error('highgain exports changed');
hg = hg.replace(hgExport, 'return { channel: h, transfer: M };');

const UTIL = `// In place of @contentauth/c2pa-utilities (MIT, Adobe): Context takes the
// settings ready-made (snake_case, trust lists as PEM text) and never fetches.
// Without settings it still turns remote manifests and OCSP off.
const __c2paUtil = (() => {
  const SAFE = '{"verify":{"remote_manifest_fetch":false,"ocsp_fetch":false}}';
  class Context {
    constructor(settings, sdkConfig) { this._settings = settings; this._sdkConfig = sdkConfig; }
    get settings() { return this._settings; }
    get sdkConfig() { return this._sdkConfig; }
    toJson() {
      const s = this._settings;
      return Promise.resolve(s == null ? SAFE : typeof s === 'string' ? s : JSON.stringify(s));
    }
  }
  const DEFAULT_MAX = 10 ** 9;
  const resolveConfiguredMaxSizeInBytes = (cfg, dflt) => {
    const max = cfg?.maxSizeInBytes ?? dflt;
    if (!Number.isFinite(max) || max <= 0) throw new RangeError('maxSizeInBytes must be a finite, positive number.');
    return max;
  };
  const validateAssetSize = (size, max) => {
    if (!Number.isFinite(size) || size < 0) throw new RangeError('sizeInBytes must be a finite, non-negative number.');
    const m = Number.isFinite(max) && max > 0 ? max : DEFAULT_MAX;
    if (size > m) throw new Error(\`The provided asset was too large. Size: \${size} bytes. Maximum: \${m}.\`);
  };
  return { Context, validateAssetSize, resolveConfiguredMaxSizeInBytes };
})();
`;

once('import { channel as V, transfer as C } from "highgain";', 'const { channel: V, transfer: C } = __highgain;');
once('import { Context as R, validateAssetSize as M, resolveConfiguredMaxSizeInBytes as E } from "@contentauth/c2pa-utilities";',
  'const { Context: R, validateAssetSize: M, resolveConfiguredMaxSizeInBytes: E } = __c2paUtil;');
// The worker (an inline script) may not use the network at all.
once(`G = '(function(){"use strict";`, `G = '(function(){"use strict";self.fetch=function(){return Promise.reject(new TypeError("no network in the C2PA worker"))};`);
once('export {\n  P as B,\n  U as R,\n  de as c,\n  fe as e\n};', 'export { U as Reader, de as createC2pa, R as Context };');
if (/^\s*import\s/m.test(src) || /\bfrom\s+"[^".]/.test(src)) throw new Error('an import is left');

const head = `// @contentauth/c2pa-web ${VERSION} (MIT, Adobe), dist/${builderName}, with
// highgain 0.1.0 (ISC, Eli Mensch) inlined and @contentauth/c2pa-utilities
// replaced, by scripts/vendor-c2pa.js. Licences: vendor/c2pa-web/LICENSE.
// Do not edit by hand: run the script again.
const __highgain = (() => {
${hg.trim()}
})();
${UTIL}`;
const out = Buffer.from(head + src, 'utf8');

const dir = new URL('vendor/c2pa-web/', root);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL('c2pa-web.js', dir), out);
copyFileSync(join(dist, 'resources', 'c2pa_bg.wasm'), new URL('c2pa_bg.wasm', dir));

const license = readFileSync(join(webDir, 'LICENSE'), 'utf8').trim();
writeFileSync(new URL('LICENSE', dir), `vendor/c2pa-web/ holds code from three npm packages.

@contentauth/c2pa-web ${VERSION} and @contentauth/c2pa-utilities 0.5.3
(https://github.com/contentauth/c2pa-js), both under this licence:

${license}

highgain 0.1.0 (https://www.npmjs.com/package/highgain), under the ISC licence:

Copyright (c) Eli Mensch

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
`);

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
const manifest = {
  package: '@contentauth/c2pa-web',
  version: VERSION,
  licence: 'MIT (c2pa-web, c2pa-utilities), ISC (highgain)',
  source: `npm pack @contentauth/c2pa-web@${VERSION} highgain@0.1.0`,
  built: `dist/${builderName} with highgain inlined and c2pa-utilities replaced; worker fetch blocked`,
  files: {
    'c2pa-web.js': { bytes: out.length, sha256: sha256(out) },
    'c2pa_bg.wasm': { bytes: wasm.length, sha256: sha256(wasm), sri: wasmSri },
  },
};
writeFileSync(new URL('manifest.json', dir), `${JSON.stringify(manifest, null, 2)}\n`);

// Pin the files in src/c2pa.js.
const path = new URL('src/c2pa.js', root);
let code = readFileSync(path, 'utf8');
const block = code.match(/export const LIB = \{[\s\S]*?\n\};/);
if (!block) throw new Error('src/c2pa.js has no LIB block');
let lib = block[0];
const fields = {
  version: `'${VERSION}'`,
  moduleBytes: String(out.length),
  moduleSha256: `'${sha256(out)}'`,
  wasmBytes: String(wasm.length),
  wasmSha256: `'${sha256(wasm)}'`,
};
for (const [k, v] of Object.entries(fields)) {
  const re = new RegExp(`\\n  ${k}: [^\\n]*,\\n`);
  if (!re.test(lib)) throw new Error(`LIB has no ${k} line`);
  lib = lib.replace(re, `\n  ${k}: ${v},\n`);
}
writeFileSync(path, code.replace(block[0], lib));
console.log(`vendor/c2pa-web/c2pa-web.js ${out.length} bytes, c2pa_bg.wasm ${wasm.length} bytes; LIB in src/c2pa.js updated.`);
