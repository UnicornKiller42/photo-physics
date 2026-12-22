// The docs state the main limits as plain numbers. These tests read the docs
// and the source as text and check that the numbers still agree, so a limit
// changed in the code cannot leave README.md or how-it-works.html behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const readme = read('README.md');
const howto = read('how-it-works.html');
const report = read('src/report.js');
const app = read('src/app.js');

/** The first capture of `re` in `text`, as a number ("1,000,000" and "16e6" too). */
function num(text, re, what) {
  const m = text.match(re);
  assert.ok(m, `found ${what}`);
  return Number(m[1].replace(/,/g, ''));
}

/** The object literal assigned to `name` in `text`, as numbers by key. */
function constObject(text, name) {
  const m = text.match(new RegExp(`const ${name} = \\{([^}]*)\\}`));
  assert.ok(m, `found ${name}`);
  return Object.fromEntries([...m[1].matchAll(/(\w+):\s*([\d.e]+)/g)].map(([, k, v]) => [k, Number(v)]));
}

test('README states the analysis file limits from src/report.js', () => {
  const L = constObject(report, 'LIMITS');
  const said = readme.match(/one with more than ([^.]*) is refused/);
  assert.ok(said, 'README lists the limits an opened analysis may hold');
  const s = said[1];
  assert.equal(num(s, /^(\d+) shadows/, 'shadows'), L.shadows);
  assert.equal(num(s, /(\d+) reflections/, 'reflections'), L.reflections);
  assert.equal(num(s, /(\d+) line groups/, 'line groups'), L.lineGroups);
  assert.equal(num(s, /(\d+) lines in a group/, 'lines in a group'), L.linesPerGroup);
  assert.equal(num(s, /(\d+) lines in all/, 'lines in all'), L.lines);
  assert.equal(num(s, /(\d+) \*\*On ground\*\* ticks/, 'On ground ticks'), L.detectedOnGround);
});

test('marking by hand stops at the limits README states', () => {
  const M = constObject(app, 'MARK_LIMITS');
  const L = constObject(report, 'LIMITS');
  for (const k of Object.keys(M)) assert.equal(M[k], L[k], `MARK_LIMITS.${k} equals LIMITS.${k}`);
  assert.match(readme, /Marking by hand stops at the same limits/);
});

test('README states the file size cap and the coordinate cap', () => {
  const mb = num(app, /file\.size > (\d+) \* 1024 \* 1024/, 'the analysis file size cap in src/app.js');
  assert.equal(num(readme, /a file over (\d+) MB is not read/, 'the size cap in README'), mb);
  const coord = num(report, /export const MAX_COORD = ([\d.e]+);/, 'MAX_COORD');
  assert.equal(num(readme, /a coordinate beyond ([\d,]+) pixels/, 'the coordinate cap in README'), coord);
});

test('both docs state the line tolerance range parseAnalysis keeps', () => {
  const m = report.match(/D\(s\.tolerance, ([\d.]+), ([\d.]+), ([\d.]+)\)/);
  assert.ok(m, 'found the line tolerance in src/report.js');
  const [, dflt, lo, hi] = m.map(Number);
  assert.equal(num(readme, /the app always saves (\d+)°/, 'the saved line tolerance'), dflt);
  assert.equal(num(readme, /kept between ([\d.]+)° and/, 'README low end'), lo);
  assert.equal(num(readme, /kept between [\d.]+° and ([\d.]+)°/, 'README high end'), hi);
  assert.equal(num(howto, /kept between ([\d.]+)° and/, 'how-it-works low end'), lo);
  assert.equal(num(howto, /kept between [\d.]+° and ([\d.]+)°/, 'how-it-works high end'), hi);
  assert.equal(num(howto, /(\d+)° for every line you draw/, 'how-it-works default'), dflt);
});

test('both docs leave the AI threshold to the weights file and state the large-photo size', () => {
  // The threshold lives only in the probes' weights files and changes with
  // each refit. how-it-works.html names no number for it; README.md names
  // both, rounded, so they must follow the files.
  const t = JSON.parse(read('models/commfor-384-probe/probe.json')).threshold;
  const t2 = JSON.parse(read('models/siglip2-b16-probe/probe.json')).threshold;
  assert.ok(Number.isFinite(t) && Number.isFinite(t2));
  for (const doc of [readme, howto]) {
    assert.match(doc, /at or above its threshold/i);
    assert.doesNotMatch(doc, /score of [\d.]+ or more|threshold of [\d.]+/);
  }
  assert.doesNotMatch(howto, /threshold,? [\d.]+/);
  assert.equal(num(readme, /The threshold, ([\d.]+) on the averaged score/, 'README fused threshold'), Math.round(t2 * 100) / 100);
  assert.equal(num(readme, /The first model's own threshold, ([\d.]+),/, 'README first-model threshold'), Math.round(t * 100) / 100);
  const px = num(read('src/canvas.js'), /export const MAX_CANVAS_PIXELS = ([\d.e]+);/, 'MAX_CANVAS_PIXELS');
  assert.equal(num(readme, /larger than about (\d+) megapixels/, 'README large photos') * 1e6, px);
  assert.equal(num(howto, /A photo over (\d+) megapixels/, 'how-it-works large photos') * 1e6, px);
});

test('README states the drag slop for a finger and a mouse', () => {
  const m = app.match(/slopFor = \(e\) => \(e\.pointerType === 'mouse' \? (\d+) : (\d+)\)/);
  assert.ok(m, 'found slopFor in src/app.js');
  const said = readme.match(/about (\d+) for a finger, (\d+) for a mouse/);
  assert.ok(said, 'README states the slop');
  assert.equal(Number(said[1]), Number(m[2]));
  assert.equal(Number(said[2]), Number(m[1]));
});

test('both docs state the numbers Compare with another copy uses', () => {
  const cmp = read('src/compare.js');
  const A = constObject(cmp, 'ALIGN');
  const D = constObject(cmp, 'DIFF');
  const T = constObject(cmp, 'TIGHT');
  const side = num(cmp, /export const SIDE = (\d+);/, 'SIDE');
  for (const [doc, name] of [[readme, 'README'], [howto, 'how-it-works']]) {
    assert.equal(num(doc, /drawn upright at (\d+) pixels/, `${name} side`), side);
    assert.equal(num(doc, /at (\d+) sizes from half to full width/, `${name} scales`), A.scales);
    assert.equal(A.minScale, 0.5, 'half');
    assert.equal(num(doc, /a tighter crop is looked for at (\d+) more sizes from a fifth to half of the width/, `${name} band scales`), T.scales);
    assert.equal(T.minScale, 0.2, 'a fifth');
    assert.match(doc, /Crops down to a fifth of the picture are found when the copy is not also turned or mirrored/);
    assert.equal(num(doc, /cross-correlation on a (\d+)-cell grid/, `${name} coarse grid`), A.grid);
    assert.equal(num(doc, /overlap[^.]*?(?:compared on|resampled to) a (\d+)-pixel grid/, `${name} diff grid`), D.grid);
    assert.equal(num(doc, /fewer, down to (\d+), when the smaller copy/, `${name} diff grid floor`), D.minGrid);
    assert.equal(num(doc, /(\d+)-pixel block/, `${name} block`), D.block);
    assert.equal(num(doc, /at least (\d+) levels/, `${name} floor`), D.floor);
    assert.match(doc, /\bsix robust spreads\b/);
    assert.equal(D.k, 6);
  }
  assert.equal(num(howto, /A match of ([\d.]+) or more is a crop/, 'crop NCC'), A.crop);
  assert.equal(num(howto, /under ([\d.]+) the copies are probably different photos/, 'none NCC'), A.none);
  assert.equal(num(howto, /more than (\d+)% of the blocks differ/, 'global share') / 100, D.global);
  assert.equal(num(howto, /with (\d+) or more agreeing it is a crop/, 'cells for a crop'), A.cells);
  assert.equal(num(howto, /with (\d+) or fewer the copies are different photos/, 'cells for none'), A.fewCells);
  assert.equal(num(howto, /the best (\d+) places on the/, 'band peaks'), T.keep);
  assert.equal(num(howto, /places on the (\d+)-cell grid are scored again/, 'band coarse grid'), T.coarse);
  assert.equal(num(howto, /scored again on the (\d+)-cell grid/, 'band base grid'), T.base);
  assert.equal(num(howto, /Such a crop counts only with a match of ([\d.]+) or more/, 'band NCC'), T.crop);
  assert.equal(num(howto, /and (\d+) or more agreeing cells, and only/, 'band cells'), T.cells);
  assert.match(howto, /beats the best match more than a quarter of its width away/);
  assert.equal(T.apart, 0.25, 'a quarter');
  assert.equal(num(howto, /of its width away by ([\d.]+) on the/, 'band margin'), T.margin);
  assert.equal(num(howto, /In an (\d+) × \d+ grid of the cut-out copy/, 'band fine cells'), T.fine);
  assert.equal(num(howto, /at least (\d+) cells must have detail of their own in both copies/, 'band detail cells'), T.minDetail);
  assert.match(howto, /at least three quarters of those must match/);
  assert.equal(T.detailShare, 0.75, 'three quarters');
  assert.equal(num(howto, /unless it ends at ([\d.]+) or more and passes the usual ones/, 'usual floor'), T.usual);
  assert.equal(Math.round((Math.pow(A.minScale / T.minScale, 1 / T.scales) - 1) * 100), num(howto, /each about (\d+)% larger than the last/, 'band step'));
  assert.equal(num(howto, /outlined as C1 to C(\d+)/, 'most areas'), D.maxAreas);
});

test('both docs state the content-credentials download and README the version and snapshot age', async () => {
  const { gzipSync } = await import('node:zlib');
  const c2pa = read('src/c2pa.js');
  const files = [/module: '([^']+)'/, /wasm: '([^']+)'/, /path: '([^']+)'/].map((re) => c2pa.match(re)[1]);
  const wire = files.reduce((n, p) => n + gzipSync(readFileSync(new URL(`../${p}`, import.meta.url)), { level: 6 }).length, 0);
  const mb = Math.round(wire / 1e5) / 10;
  assert.equal(num(readme, /about ([\d.]+) MB over the wire/, 'README download'), mb);
  assert.equal(num(howto, /about ([\d.]+)&nbsp;MB from this site/, 'how-it-works download'), mb);
  assert.equal(readme.match(/`@contentauth\/c2pa-web` ([\d.]+)\./)[1], c2pa.match(/version: '([^']+)'/)[1]);
  const age = num(read('test/c2pa-trust.test.js'), /const MAX_AGE_DAYS = (\d+);/, 'MAX_AGE_DAYS');
  assert.equal(num(readme, /once it is more than (\d+) days old/, 'README snapshot age'), age);
});

test('both docs say a GIF has its content credentials read, as src/metadata.js does', () => {
  assert.match(read('src/metadata.js'), /'C2PA_GIF'/, 'the GIF reader takes the C2PA_GIF extension');
  assert.match(readme, /A GIF has no place for camera data, but XMP and content credentials in it are read\./);
  assert.match(howto, /a GIF has no place for camera data, but XMP and content credentials in it are read\./);
});

test('README names camera RAW files as openError does', async () => {
  const { openError, RAW_EXT } = await import('../src/plain.js');
  const said = readme.match(/- \*\*Camera RAW:\*\*([^\n]*)/);
  assert.ok(said, 'README has a Camera RAW bullet under File formats');
  // Told apart by their first bytes, not the name (src/metadata.js sniffFormat).
  for (const f of ['cr3', 'raf']) {
    assert.ok(RAW_EXT.test(`x.${f}`));
    assert.match(said[1], new RegExp(`\\b${f.toUpperCase()}\\b[^.]*from their first bytes|first bytes[^.]*\\b${f.toUpperCase()}\\b`));
    assert.match(openError(f, 'photo.bin'), new RegExp(`like this ${f.toUpperCase()}\\.`));
  }
  const quote = said[1].match(/"(This browser can't open camera RAW files like this (\w+)\.[^"]*)"/);
  assert.ok(quote, 'README quotes the message');
  assert.equal(openError('tiff', `photo.${quote[2].toLowerCase()}`), quote[1]);
});

test('README names the start screen\'s own buttons, since the top bar hides Open and Examples there', () => {
  assert.match(read('style.css'), /body\.no-img \.bar-btn\s*\{[^}]*visibility:\s*hidden/);
  const hero = read('index.html').match(/<div class="hero-actions">([\s\S]*?)<\/div>/);
  assert.ok(hero, 'found the hero buttons');
  const labels = [...hero[1].matchAll(/>([^<>]+)<\/(?:label|button)>/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['Open a photo', 'Try an example']);
  for (const l of labels) assert.ok(readme.includes(`**${l}** on the start screen`), `README names ${l}`);
});

test('README states the size of each downloaded part as pinned in the code', () => {
  // Sizes in the docs are decimal: 1 KB is 1,000 bytes, 1 MB 1,000,000.
  const kb = (b) => Math.round(b / 1e3);
  const mb = (b) => Math.round(b / 1e6);
  const c2pa = read('src/c2pa.js');
  const said = readme.match(/a ([\d.]+) MB WebAssembly file that compresses to [\d.]+ MB, (\d+) KB of JavaScript and a (\d+) KB trust snapshot/);
  assert.ok(said, 'README lists the parts of the content-credentials checker');
  assert.equal(Number(said[1]), Math.round(num(c2pa, /wasmBytes: (\d+),/, 'wasmBytes') / 1e5) / 10);
  assert.equal(Number(said[2]), kb(num(c2pa, /moduleBytes: (\d+),/, 'moduleBytes')));
  assert.equal(Number(said[3]), kb(num(c2pa, /path: '[^']+',\s*bytes: (\d+),/, 'the trust snapshot bytes')));
  const det = read('src/detector.js');
  const ai = readme.match(/(\d+) MB for the first model, (\d+) MB for the second, (\d+) MB for the WebAssembly runtime that runs them, and (\d+) KB and (\d+) KB for the two classifiers' weights/);
  assert.ok(ai, 'README lists the parts of the AI download');
  const [first, second] = [...det.matchAll(/^ {2}bytes: (\d+),/gm)].map((m) => Number(m[1]));
  const [p1, p2] = [...det.matchAll(/probe: \{ path: '[^']+', bytes: (\d+),/g)].map((m) => Number(m[1]));
  const runtime = num(det, /bytes: (\d+), \/\/ of the wasm file/, 'runtime wasm') + num(det, /moduleBytes: (\d+),/, 'runtime module');
  assert.deepEqual(ai.slice(1).map(Number), [mb(first), mb(second), mb(runtime), kb(p1), kb(p2)]);
});

test('README names the buttons of the next step under the answer', async () => {
  const { NEXT_STEPS } = await import('../src/plain.js');
  const said = readme.match(/a next step names the one hand check[^\n]*/);
  assert.ok(said, 'README describes the next step');
  for (const { action } of Object.values(NEXT_STEPS)) assert.ok(said[0].includes(`**${action}**`), `README names ${action}`);
});

test('README says what Save analysis writes besides the marks', async () => {
  const { serialize } = await import('../src/report.js');
  const data = serialize({ name: 'IMG_1.jpg', w: 4, h: 3, hash: 'a'.repeat(64), constraints: [], groups: [], reflections: [] });
  assert.deepEqual(Object.keys(data.image).sort(), ['height', 'name', 'sha256', 'width']);
  assert.equal(data.image.name, 'IMG_1.jpg');
  assert.ok(!Number.isNaN(Date.parse(data.created)), 'the time it was saved');
  assert.match(readme, /It also holds the photo's file name, pixel size and SHA-256 fingerprint, and when it was saved, but not the photo itself/);
});

test('README names the file types Open with offers the app for, as manifest.webmanifest registers them', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  const exts = m.file_handlers.flatMap((h) => Object.values(h.accept).flat());
  const names = new Set(exts.map((e) => (e === '.jpg' ? 'JPEG' : e.slice(1).toUpperCase())));
  const said = readme.match(/\*\*Open with\*\* menu, which offers it for ([^;]*) files, the types it registers;/);
  assert.ok(said, 'README says which files Open with offers the app for');
  const listed = new Set(said[1].split(/, | and /).map((n) => n.toUpperCase()));
  assert.deepEqual([...listed].sort(), [...names].sort());
  // GIF and TIFF open in the app but are not registered, so README points elsewhere.
  for (const t of ['image/gif', 'image/tiff']) assert.ok(!m.file_handlers.some((h) => t in h.accept), `${t} is not registered`);
  assert.match(readme, /for a GIF, TIFF, camera RAW or other file, use \*\*Open\*\* or drop it on the page/);
});

test('README says the share sheet and Open with take only the first of several photos', () => {
  const keep = read('src/keep.js');
  const sw = read('sw.js');
  assert.ok(keep.includes('p?.files?.[0]?.getFile?.()'), 'launchQueue opens only its first file');
  assert.ok(sw.includes(".formData()).get('photo')"), 'the share target keeps only the first photo');
  assert.match(readme, /Both open one photo: of several shared or opened together, only the first opens, so to compare two, drop both on the page or use \*\*Compare with another copy\*\*\./);
});

test('README states the horizon tolerance analyzeHorizon uses for On ground groups', () => {
  const persp = read('src/perspective.js');
  const tol = num(persp, /export function analyzeHorizon\(vphs, w, h, tolDeg = ([\d.]+),/, 'the horizon tolerance in src/perspective.js');
  assert.ok(!/analyzeHorizon\([^)]*,[^)]*,[^)]*,[^)]*\)/.test(app), 'src/app.js keeps the default horizon tolerance');
  assert.equal(num(readme, /each may miss the horizon by up to ([\d.]+)°, whatever tolerance the lines themselves have/, 'the horizon tolerance in README'), tol);
  assert.equal(num(readme, /more than twice that [\d.]+°, so ([\d.]+)°, apart before a horizon is drawn/, 'the spacing in README'), 2 * tol);
});

test('README states the starting tolerance and slider range of shadows and reflections', () => {
  const cast = num(app, /state\.constraints\.push\(\{ s: state\.pending, o: p, deg: ([\d.]+) \}\)/, 'the cast shadow default');
  const attached = num(app, /state\.constraints\.push\(\{ type: 'attached', p: state\.pending, n: p, deg: ([\d.]+) \}\)/, 'the attached shadow default');
  const refl = num(app, /const REFL_DEG = ([\d.]+);/, 'REFL_DEG');
  const sMax = num(app, /toleranceRow\(list, id, k, 'S', 'shadow', i, '([\d.]+)'\)/, 'the shadow slider max');
  const rMax = num(app, /toleranceRow\(list, id, k, 'R', 'refl', i, '([\d.]+)'\)/, 'the reflection slider max');
  assert.equal(num(app, /range\.step = '([\d.]+)';/, 'the slider step'), 0.5);
  const s = readme.match(/A cast shadow starts at ±([\d.]+)° and an attached one at ±([\d.]+)°; the slider goes up to ±([\d.]+)° in half-degree steps\./);
  assert.ok(s, 'README gives the shadow tolerances');
  assert.deepEqual(s.slice(1).map(Number), [cast, attached, sMax]);
  const r = readme.match(/Each reflection starts with a tolerance of ±([\d.]+)°; where it is blurred, widen it with its slider, up to ±([\d.]+)° in half-degree steps\./);
  assert.ok(r, 'README gives the reflection tolerance');
  assert.deepEqual(r.slice(1).map(Number), [refl, rMax]);
  assert.equal(num(readme, /within the match's tolerance \(±([\d.]+)° unless you widen it\)/, 'the wedge default'), cast);
  assert.equal(num(readme, /by more than their tolerance \(±([\d.]+)° unless you widen it\)/, 'the reflection default'), refl);
});

test('both docs state the crop SigLIP 2 looks at, from src/siglip.js', () => {
  const sg = read('src/siglip.js');
  const resize = num(sg, /export const SG_RESIZE = (\d+);/, 'SG_RESIZE');
  const crop = num(sg, /export const SG_CROP = (\d+);/, 'SG_CROP');
  // Not the first model's 440 short side: SigLIP 2 has a resize of its own.
  const h = howto.match(/SigLIP 2 looks once, at the middle (\d+) × (\d+) of the image reduced to (\d+) on its short side/);
  assert.ok(h, 'how-it-works describes the SigLIP 2 crop');
  assert.deepEqual(h.slice(1).map(Number), [crop, crop, resize]);
  const r = readme.match(/reduced to (\d+) pixels on its short side and cropped to the middle (\d+) × (\d+)/);
  assert.ok(r, 'README describes the SigLIP 2 crop');
  assert.deepEqual(r.slice(1).map(Number), [resize, crop, crop]);
});

test('both docs name a file that could not be read among the open errors', async () => {
  const { OPEN_ERRORS } = await import('../src/plain.js');
  assert.match(OPEN_ERRORS.unread, /couldn't be read/);
  assert.match(readme, /the message says why in plain words: it is empty, it could not be read,/);
  assert.match(howto, /gets one plain line saying why: empty, unreadable,/);
});

test('README names the File notes on thumbnail tables and a phone photo without a position', async () => {
  const { fileFindings } = await import('../src/metadata.js');
  const base = { format: 'jpeg', bytes: 1000, xmp: null, c2pa: null, text: [], generators: [], editors: [] };
  const say = (info) => fileFindings({ ...base, ...info }, { w: 100, h: 100 }).map((x) => x.text).join('\n');
  const thumb = say({ quality: { standard: true, quality: 85 }, exif: { thumb: { quality: { standard: false } } } });
  assert.match(thumb, /standard library tables \(quality 85\), but its EXIF thumbnail has different, non-standard tables/);
  assert.match(readme, /Standard tables in the image beside non-standard ones in its EXIF thumbnail get a note too/);
  const phone = { make: 'Apple', model: 'iPhone 15' };
  assert.match(say({ exif: phone }), /names a phone, but there is no location \(GPS\)\. Browsers/);
  assert.match(say({ exif: { ...phone, gps: { blank: true } } }), /names a phone, but there is no location \(GPS\): its GPS fields hold only zeros/);
  // A GPS block with no position that reads ("present") gets neither note.
  assert.doesNotMatch(say({ exif: { ...phone, gps: { lat: null, lon: null, alt: 34, time: null } } }), /names a phone/);
  assert.match(readme, /A photo whose camera data names a phone but has no GPS fields gets a note that browsers often remove the location/);
  assert.match(readme, /and one with zeros a note that phones write them with no fix/);
});

test('README names the could-not-be-read File note for unread HEIC, AVIF, BigTIFF, ORF and RW2 headers', async () => {
  const { readFileInfo, fileFindings, fileRows } = await import('../src/metadata.js');
  const { fileKey } = await import('../src/plain.js');
  const head = (s, n = 32) => Uint8Array.from({ length: n }, (_, i) => (i < s.length ? s.charCodeAt(i) : 0));
  const cases = [
    ['HEIC', head('\0\0\0\x10ftyphevx\0\0\0\0', 16)],
    ['AVIF', head('\0\0\0\x10ftypxxxxavif', 16)],
    ['BigTIFF', head('II+\0\x04\0\0\0\x10\0\0\0\0\0\0\0')],
    ['TIFF', head('IIRO\x08\0\0\0')], // Olympus ORF
    ['TIFF', head('IIU\0\x18\0\0\0')], // Panasonic RW2
  ];
  for (const [name, u8] of cases) {
    const info = await readFileInfo(u8);
    assert.match(fileRows(info)[0][1], new RegExp(`^${name} · `));
    const note = fileFindings(info).find((x) => fileKey(x.text) === 'unread');
    assert.match(note?.text || '', new RegExp(`metadata in this ${name} file could not be read`));
  }
  assert.match(readme, /such as a HEIC or AVIF file with ftyp brands it does not know, a BigTIFF header whose offset size is not 8, or an Olympus ORF or Panasonic RW2 file, which starts like a TIFF but with the maker's own header, gets a File note that the metadata in this file could not be read/);
  assert.match(readme, /The note names the format as the \*\*Format\*\* row does: BigTIFF for such a BigTIFF header, TIFF for ORF and RW2\./);
});
