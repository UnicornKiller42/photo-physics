// The offline shell's version stamp: a hash of every file sw.js precaches.
//
// sw.js names its caches after VERSION, and src/version.js carries the same
// value as SHELL_VERSION so a page knows which version it runs. Any change to
// a precached file changes the stamp, so sw.js changes, browsers install the
// new worker, and the old cache is dropped. test/pwa-update.test.js fails
// when the recorded stamp no longer matches the files.
//
//   node scripts/shell-version.js           print the stamp, and whether it is recorded
//   node scripts/shell-version.js --write   record it in sw.js and src/version.js
//
// --write first pins src/siglip.js (not precached) by size and SHA-256 in
// SECOND.code in src/detector.js (precached), so the worker only ever imports
// the copy that belongs to its own version.
//
// Nothing here is needed to run the site: the stamp is a plain constant in
// both files. sw.js computes the same hash when it installs and refuses a
// set of files that does not match (a deploy still on its way).
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root));

// SHELL_VERSION's own value is left out of the hash: it is the hash.
export const VERSION_LINE = /(SHELL_VERSION = ')[^']*(')/;

/** The SHELL list in sw.js, in its order. */
export function shellList(source = read('sw.js').toString('utf8')) {
  const block = source.match(/const SHELL = \[([\s\S]*?)\];/);
  if (!block) throw new Error('sw.js has no SHELL list');
  return [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/**
 * The stamp of a list of [path, bytes]: the SHA-256 of one line per file,
 * "<sha256 of the file> <path>\n", cut to 16 hex digits. sw.js does the same.
 */
export function stampOf(files) {
  let list = '';
  for (const [path, bytes] of files) {
    const data = path === 'src/version.js' ? Buffer.from(bytes.toString('utf8').replace(VERSION_LINE, '$1$2'), 'utf8') : bytes;
    list += `${sha256(data)} ${path}\n`;
  }
  return sha256(Buffer.from(list, 'utf8')).slice(0, 16);
}

/** The stamp the files on disk have now. */
export function shellVersion() {
  return stampOf(shellList().map((p) => [p, read(p)]));
}

/** The stamps recorded in sw.js (VERSION) and src/version.js (SHELL_VERSION). */
export function recordedVersions() {
  const sw = read('sw.js').toString('utf8').match(/^const VERSION = '([^']*)';$/m);
  const page = read('src/version.js').toString('utf8').match(/^export const SHELL_VERSION = '([^']*)';$/m);
  return { sw: sw ? sw[1] : null, page: page ? page[1] : null };
}

const CODE_LINE = /(\n  code: \{ path: '(src\/siglip\.js)', bytes: )\d+(, sha256: ')[0-9a-f]*(' \},\n)/;

/** The pin SECOND.code in src/detector.js should hold for src/siglip.js now. */
export function codePin() {
  const body = read('src/siglip.js');
  return { bytes: body.length, sha256: sha256(body) };
}

/** Writes codePin() into src/detector.js; returns it. */
export function writeCodePin() {
  const pin = codePin();
  const path = new URL('src/detector.js', root);
  const det = readFileSync(path, 'utf8');
  if (!CODE_LINE.test(det)) throw new Error("src/detector.js has no SECOND.code line for 'src/siglip.js'");
  writeFileSync(path, det.replace(CODE_LINE, `$1${pin.bytes}$3${pin.sha256}$4`));
  return pin;
}

/** Writes the current stamp into both files; returns it. */
export function writeVersion() {
  const v = shellVersion();
  const swPath = new URL('sw.js', root);
  const pagePath = new URL('src/version.js', root);
  const sw = readFileSync(swPath, 'utf8');
  const page = readFileSync(pagePath, 'utf8');
  if (!/^const VERSION = '[^']*';$/m.test(sw)) throw new Error("sw.js has no line const VERSION = '...';");
  if (!/^export const SHELL_VERSION = '[^']*';$/m.test(page)) throw new Error("src/version.js has no line export const SHELL_VERSION = '...';");
  writeFileSync(swPath, sw.replace(/^const VERSION = '[^']*';$/m, `const VERSION = '${v}';`));
  writeFileSync(pagePath, page.replace(/^export const SHELL_VERSION = '[^']*';$/m, `export const SHELL_VERSION = '${v}';`));
  return v;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--write')) {
    const pin = writeCodePin();
    console.log(`pinned src/siglip.js (${pin.bytes} bytes) in src/detector.js`);
    console.log(`recorded ${writeVersion()} in sw.js and src/version.js`);
  } else {
    const v = shellVersion();
    const rec = recordedVersions();
    const ok = rec.sw === v && rec.page === v;
    console.log(ok ? `${v} (recorded)` : `${v} (sw.js has ${rec.sw}, src/version.js has ${rec.page}; run: node scripts/shell-version.js --write)`);
    const pin = codePin();
    const pinned = readFileSync(new URL('src/detector.js', root), 'utf8').includes(`bytes: ${pin.bytes}, sha256: '${pin.sha256}'`);
    if (!pinned) console.log('src/siglip.js is not pinned in src/detector.js; run: node scripts/shell-version.js --write');
    process.exitCode = ok && pinned ? 0 : 1;
  }
}
