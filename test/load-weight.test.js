// Download budgets for a first visit, which may well be on mobile data.
//
// Two sets of files are weighed, raw and gzipped (GitHub Pages serves text
// gzipped; JPEG and PNG barely shrink):
//   - the critical path: what index.html needs before its first paint, i.e.
//     its stylesheets, its module scripts and everything they import
//     statically (the same walk as the modulepreload test in pwa.test.js);
//   - the offline shell: every file sw.js precaches once the page has loaded.
// Modules loaded with import() are in the shell but not on the critical path.
//
// Measured on 11 Dec 2026, with Compare with another copy: critical path
// 513,094 bytes raw, about 160,000 gzipped (src/app.js is 91,000 of that);
// shell 1,203,069 raw, about 604,000 gzipped, half of it the seven example
// thumbnails (src/compare.js, loaded on demand, is 29,000 raw of it). The
// budgets were not raised for it: they now leave about 2% headroom on the
// critical path raw, 3% gzipped, and 4-6% on the shell. If one trips, first
// look for what grew; raise a budget only on purpose, and note the new
// measurement here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const bytes = (p) => readFileSync(new URL(p, root));
const read = (p) => bytes(p).toString('utf8');
const gz = (b) => gzipSync(b, { level: 9 }).length;

const BUDGET = {
  critical: { raw: 525_000, gzip: 165_000 },
  // The offline shell was 1,249,498 bytes raw on 2026-12-12 with about 20 KB
  // of gzip headroom. Raw got room so comments that explain reasons can stay;
  // the gzip limit, which is what goes over the wire, and the critical path stay.
  // Raised by 10 KB raw on 2026-12-13 for the AI check's second model: the
  // worker (src/detector.js, precached) loads and releases two models now, and
  // the docs describe both. Measured then: about 1,303,000 raw, 637,100
  // gzipped; the model code itself (src/siglip.js) is loaded on demand.
  // Raised again later on 2026-12-13 by exactly src/siglip.js (7,775 bytes
  // raw, 3,226 gzipped at level 9), now precached so that the worker always
  // gets the copy of its own version. Measured then: 1,317,717 raw, 642,510
  // gzipped. The critical path is unchanged.
  // 2026-12-13 evening: raised on purpose for the audit fixes (GPS reading,
  // animated-image note, clearer AI and credential wording, the how-it-works
  // summary). Measured then: 1,325,000 raw, 644,852 gzip.
  // 2026-12-15: raised by exactly src/c2pa.js (30,901 raw, 9,569 gzipped),
  // now precached so a page never pairs it with another release's modules
  // (test/offline-c2pa-version.test.js). Measured then: 1,356,152 raw,
  // 650,455 gzipped.
  // 2026-12-15 later: raised by 2,500 raw on purpose for how-it-works.html
  // describing today's user-visible changes (hidden characters, hover text,
  // the AI download's stall and what is still missing) and the AI helper that
  // tells a fully kept download from none. Measured then: 1,359,232 raw,
  // 651,407 gzipped; the gzip limit is unchanged.
  // 2026-12-16: raised by 20,000 raw on Erik's decision, instead of trimming
  // comments that give reasons, after duplicate helpers and restating JSDoc
  // were removed. Gzip raised by 7,000 to match (about 35% of raw). Measured
  // then: 1,360,447 raw, 651,874 gzipped.
  // 2026-12-19: 1,380,995 raw (5 bytes under), 658,790 gzipped. Not raised:
  // room was made by removing code nothing ships uses (validatorCached in
  // src/c2pa.js, feasibleRegion in src/solver.js, getMeta in sw.js) and the
  // helpers src/vanish.js defined three times. Measured then: 1,379,225 raw,
  // 658,579 gzipped.
  // 2026-12-20: after the 20 December patches, 6 bytes under. Not raised:
  // room was made by sharing helpers written twice (src/cards.js, compare.js,
  // metadata.js, vanish.js) and dropping a duplicate CSS rule. Measured then:
  // 1,379,926 raw, 659,337 gzipped.
  // 2026-12-20 later: 2,167 bytes freed by sharing the group rows' builders
  // (src/app.js), the template step (src/compare.js) and the normalization
  // (src/perspective.js). Measured then: 1,378,756 raw, 660,334 gzipped.
  // 2026-12-20, patch 24: the PNG Software and Creation Time rows fit by
  // sharing sha256Hex, hex and MONTHS (src/plain.js), the phone makers' lists
  // and waitNote's wording in placePoint. Measured then: 1,380,516 raw.
  // 2026-12-20, patch 27: the nesting scan before JSON.parse fits by sharing
  // the lens fit's not-measured fields (src/lens.js). Measured then: 1,380,935 raw.
  // 2026-12-21, patch 1: GPS seconds of 60.00 read (src/metadata.js), with
  // no room made. Measured then: 1,380,998 raw.
  // 2026-12-21, patch 2: 2,017 bytes freed by sharing drain (src/lens.js,
  // auto.js), the thumbnail and crosshair drawing (src/app.js), and pointing
  // comments README.md already covers there (src/c2pa.js, sw.js). Measured
  // then: 1,378,981 raw, 661,128 gzipped.
  // 2026-12-21, patch 3: HEIC and AVIF orientation read from irot
  // (src/metadata.js), with no room made. Measured then: 1,379,342 raw,
  // 661,272 gzipped.
  // 2026-12-21, patch 4: the EXIF thumbnail and EXIF size follow the HEIF
  // irot orientation (src/metadata.js, app.js), with no room made. Measured
  // then: 1,379,463 raw, 661,310 gzipped.
  // 2026-12-21, patch 5: a copy for Compare that fails to open is checked
  // against its header size, as a photo is (src/app.js), with no room made.
  // Measured then: 1,379,650 raw, 661,370 gzipped.
  // 2026-12-21, patch 6 measured: plain HEIF (mif1 brand) turns by irot too
  // (src/metadata.js), with no room made. Measured then: 1,379,652 raw,
  // 661,370 gzipped.
  // 2026-12-21, patch 7 measured: HEIF imir mirroring maps to EXIF 2, 4, 5
  // and 7 (src/metadata.js), with no room made. Measured then: 1,379,944
  // raw, 661,498 gzipped.
  // 2026-12-21, patch 8 measured: how-it-works.html says HEIF orientation
  // comes from irot and imir, with no room made. Measured then: 1,380,087
  // raw, 661,552 gzipped.
  // 2026-12-21, patch 9 measured: a GPS date the month does not have gives
  // no GPS time (src/metadata.js), with no room made. Measured then:
  // 1,380,120 raw, 661,567 gzipped.
  // 2026-12-21, patch 10 measured: an animated WebP cut inside its EXIF or
  // XMP chunk, after the last frame, is not called cut off (src/metadata.js),
  // with no room made. Measured then: 1,380,287 raw, 661,619 gzipped.
  // 2026-12-21, patch 11 measured: Adobe ImageReady and Picasa count as
  // editors (src/metadata.js), with no room made. Measured then: 1,380,305
  // raw, 661,627 gzipped.
  // 2026-12-21, patch 13 measured: the compare Credentials row compares
  // signature checks only when both files have one (src/compare.js), with
  // no room made. Measured then: 1,380,554 raw, 661,706 gzipped.
  // 2026-12-21, patch 14 measured: a TIFF-based camera RAW file that fails
  // to open is named by its extension, not as TIFF (src/plain.js), with no
  // room made. Measured then: 1,380,846 raw, 661,818 gzipped.
  // 2026-12-21, patch 15 measured: room made by pointing the module headers
  // of src/grain.js, src/solver.js, src/lens.js and src/perspective.js, and
  // the shrinker note in src/auto.js, at the README sections that already
  // explain them; no code changed. Measured then: 1,379,462 raw, 661,293
  // gzipped.
  // 2026-12-21, patch 16 measured: damaged metadata gets its own File card
  // words, not "Nothing unusual" (src/plain.js, src/cards.js), with no room
  // made. Measured then: 1,379,973 raw, 661,413 gzipped.
  // 2026-12-21, patch 17 measured: a bare JPEG XL's File card says no camera
  // data is expected (src/cards.js), with no room made. Measured then:
  // 1,380,183 raw, 661,464 gzipped.
  // 2026-12-21, patch 18 measured: the photo's label on the compare page
  // says a mirrored copy shown in its place is mirrored (src/compare.js),
  // with no room made. Measured then: 1,380,344 raw, 661,522 gzipped.
  // 2026-12-21, patch 19 measured: the top bar's Open and Examples stay
  // hidden on the start screen, where the hero has its own (style.css), with
  // no room made. Measured then: 1,380,765 raw, 661,682 gzipped.
  // 2026-12-21, patch 20 measured: GPS that Android wiped to zero bytes,
  // references too, reads as blank (src/metadata.js), with no room made.
  // Measured then: 1,380,973 raw, 661,771 gzipped.
  // 2026-12-21, patch 22 measured: NRW, SR2, SRF, ERF, 3FR, MEF, ORF, RW2
  // and RWL files that fail to open are named as camera RAW, not TIFF or not
  // a picture (src/plain.js, src/metadata.js), with no room made. Measured
  // then: 1,380,994 raw, 661,847 gzipped.
  // 2026-12-21, patch 23 measured: 2,228 bytes freed by moving notes on
  // pixels, result states and the Updated pill from src/detector.js,
  // siglip.js, c2pa.js and pwa.js to README.md, "Notes on the code"; no code
  // changed. Measured then: 1,378,766 raw, 661,009 gzipped.
  // 2026-12-21, patch 24 measured: a RAW file handed over as
  // application/octet-stream or a vendor type is opened, so a failed open
  // names it as camera RAW (src/app.js, src/plain.js), with no room made.
  // Measured then: 1,378,886 raw, 661,060 gzipped.
  // 2026-12-21, patch 25 measured: Canon CR3 and Fujifilm RAF are told
  // from their first bytes and named as camera RAW on a failed open
  // (src/metadata.js, src/plain.js), with no room made. Measured then:
  // 1,379,063 raw, 661,138 gzipped.
  // 2026-12-21, patch 26 measured: a RAW file dropped or pasted counts as
  // a photo, so on the compare page it is the other copy (src/app.js), with
  // no room made. Measured then: 1,379,087 raw, 661,143 gzipped.
  // 2026-12-21, patch 27 measured: a blank GPS block no longer counts as
  // camera data when guessing the earlier copy (src/compare.js), with no
  // room made. Measured then: 1,379,185 raw, 661,173 gzipped.
  // 2026-12-21, patch 28 measured: an EXIF date of blanks and colons reads
  // as no date (src/metadata.js), with no room made. Measured then:
  // 1,379,306 raw, 661,218 gzipped.
  // 2026-12-21, patch 29 measured: a JPEG comment stays in the File
  // section's text when the EXIF UserComment names a generator (src/app.js),
  // with no room made. Measured then: 1,379,382 raw, 661,276 gzipped.
  // 2026-12-21, patch 30 measured: the AI a parent or component ingredient's
  // manifest declares counts in the credentials check (src/c2pa.js), with no
  // room made. Measured then: 1,380,159 raw, 661,538 gzipped.
  // 2026-12-21, patch 31 measured: a DigitalSourceType under any prefix
  // bound to the IPTC Extension namespace is read (src/metadata.js), with no
  // room made. Measured then: 1,380,275 raw, 661,589 gzipped.
  // 2026-12-21, patch 32 measured: a GIF's C2PA_GIF extension is read as
  // content credentials (src/metadata.js), with no room made. Measured
  // then: 1,380,701 raw, 661,710 gzipped.
  // 2026-12-21, patch 33 measured: 2,475 bytes freed by moving the notes on
  // compareCopies' result and TIGHT's fields (src/compare.js) and on
  // faceSteps (src/vanish.js) to README.md, "Notes on the code"; no code
  // changed. Measured then: 1,378,226 raw, 660,981 gzipped.
  // 2026-12-21, patch 34 measured: GoPro GPR, Kodak DCR and KDC, Leaf MOS
  // and Hasselblad FFF count as camera RAW (src/plain.js). Measured then:
  // 1,378,246 raw, 661,004 gzipped.
  // 2026-12-21, patch 35 measured: Make "LG Electronics" counts among the
  // phone makers that write the common JPEG tables (src/metadata.js).
  // Measured then: 1,378,252 raw, 661,003 gzipped.
  // 2026-12-21, patch 36 measured: a line or reflection pair missing by
  // just over its tolerance reads "off by just over 1.0°", not "off by
  // 1.0°" (src/app.js). Measured then: 1,378,606 raw, 661,139 gzipped.
  // 2026-12-21, patch 37 measured: two shadow pairs that agree read
  // "Shadows: both can come", not "all 2" (src/app.js). Measured then:
  // 1,378,649 raw, 661,152 gzipped.
  // 2026-12-21, patch 38 measured: On ground ticks alone no longer drop the
  // marks kept for a photo (src/keep.js). Measured then: 1,378,883 raw,
  // 661,231 gzipped.
  // 2026-12-21, patch 39 measured: a very thin strip keeps a 1 px side on
  // its way to the AI check's 1,024 long side (src/detector.js). Measured
  // then: 1,378,946 raw, 661,252 gzipped.
  // 2026-12-21, patch 40 measured: the AI card asks for a reload when
  // src/detector.js did not load, not for another try (src/app.js).
  // Measured then: 1,378,972 raw, 661,263 gzipped.
  // 2026-12-21, patch 41 measured: how-it-works.html says a GIF's content
  // credentials are read, as patch 32 made them. Measured then: 1,378,997
  // raw, 661,268 gzipped.
  // 2026-12-21, patch 44 measured: a line that misses its vanishing point
  // is dashed as well as red (src/app.js). Measured then: 1,379,166 raw,
  // 661,306 gzipped.
  // 2026-12-21, patch 45 measured: the x/y readout empties when the
  // pointer leaves the photo, marking ends or another photo opens
  // (src/app.js). Measured then: 1,379,349 raw, 661,362 gzipped.
  // 2026-12-21, patch 46 measured: keyboard focus on the Undo or Restore
  // pill moves on when a new photo ends the pill (src/app.js, src/keep.js).
  // Measured then: 1,379,490 raw, 661,419 gzipped.
  // 2026-12-21, patch 47 measured: a requested AI check says each stage once,
  // not again for a model read back (src/app.js). Measured then: 1,379,548
  // raw, 661,448 gzipped.
  // 2026-12-21, patch 48 measured: a model stage begun from this device says
  // so when it goes on to download (src/app.js). Measured then: 1,379,631
  // raw, 661,476 gzipped.
  // 2026-12-21, patch 49 measured: a file whose bytes can't be read says so,
  // not that it isn't a picture (src/app.js, src/plain.js). Measured then:
  // 1,379,835 raw, 661,560 gzipped.
  // 2026-12-21, patch 50 measured: credentials whose checker module did not
  // load say to reload the page (src/metadata.js). Measured then: 1,379,837
  // raw, 661,572 gzipped.
  // 2026-12-21, patch 51 measured: the + and - keys zoom around the visible
  // middle, as the buttons do (src/app.js). Measured then: 1,379,808 raw,
  // 661,588 gzipped.
  // 2026-12-21, patch 52 measured: a lens bend that rounds to zero shows no
  // minus sign (src/app.js). Measured then: 1,379,891 raw, 661,631 gzipped.
  // 2026-12-21, patch 53 measured: a right-to-left file name in the top bar
  // reads in its own direction (index.html). Measured then: 1,379,902 raw,
  // 661,637 gzipped.
  // 2026-12-21, patch 54 measured: the tab title cuts a long name between
  // whole characters, not inside a flag or family emoji (src/app.js).
  // Measured then: 1,379,825 raw, 661,604 gzipped.
  // 2026-12-21, patch 55 measured: a single RAW file pasted opens, or is
  // the compare page's other copy, whatever its type (src/app.js).
  // Measured then: 1,379,963 raw, 661,646 gzipped.
  // 2026-12-21, patch 56 measured: a shadow or reflection tolerance read
  // from a file is put on the slider's half-degree step (src/report.js).
  // Measured then: 1,380,102 raw, 661,703 gzipped.
  // 2026-12-21, patch 57 measured: a line group an opened analysis gives no
  // colour takes a look no other group has (src/app.js). Measured then:
  // 1,380,341 raw, 661,782 gzipped.
  // 2026-12-21, patch 58 measured: an opened analysis that names its photo
  // but gives no size or fingerprint says so, not that it names none
  // (src/app.js). Measured then: 1,380,434 raw, 661,809 gzipped.
  // 2026-12-21, patch 59 measured: a very tall picture beside another on
  // the compare page, or in the EXIF thumbnail check, is capped in height
  // (style.css). Measured then: 1,380,473 raw, 661,818 gzipped.
  // 2026-12-21, patch 63 measured: a missing lens or grain stat is read as
  // "not measured", and the grain legend says "0.3 to 1" (src/app.js,
  // index.html). The stats rows' builder is shared, so it fits. Measured
  // then: 1,380,587 raw, 661,928 gzipped.
  // 2026-12-21, patch 64 measured: the single-key note names Enter and
  // Space on the photo among the keys that keep working (index.html).
  // Measured then: 1,380,619 raw, 661,938 gzipped.
  // 2026-12-21, patch 65 measured: the shortcuts list says X swaps a cast
  // shadow (index.html). Measured then: 1,380,624 raw, 661,941 gzipped.
  // 2026-12-21, patch 66 measured: with single keys off, the zoom buttons'
  // tooltips stop naming +, - and 0 (src/app.js). Measured then: 1,380,746
  // raw, 661,992 gzipped.
  // 2026-12-21, patch 67 measured: the shortcuts list names the up and
  // down keys on the panel grip (index.html). Measured then: 1,380,879 raw,
  // 662,029 gzipped.
  // 2026-12-21, patch 73 measured: an analysis opened with no photo while
  // the report module is missing asks for a reload (src/app.js). Measured
  // then: 1,380,988 raw, 662,060 gzipped.
  shell: { raw: 1_381_000, gzip: 662_100 },
  thumb: 60_000,
  icon: 16_000,
};

function shellList() {
  const block = read('sw.js').match(/const SHELL = \[([\s\S]*?)\];/);
  assert.ok(block, 'sw.js has a SHELL list');
  return [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

function staticImports(path) {
  const src = read(path);
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  return [...src.matchAll(/^(?:import|export)\s[^;]*?\sfrom\s+'(\.[^']+)'/gm)].map((m) => new URL(m[1], new URL(dir, 'file:///')).pathname.slice(1));
}

/** index.html, its stylesheets, its module scripts and their static imports. */
function criticalPath() {
  const html = read('index.html');
  const files = new Set(['index.html']);
  for (const [, href] of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) files.add(href);
  const walk = (p) => {
    if (files.has(p)) return;
    files.add(p);
    for (const q of staticImports(p)) walk(q);
  };
  for (const [, src] of html.matchAll(/<script type="module" src="([^"]+)"/g)) walk(src);
  return [...files];
}

function weigh(files) {
  let raw = 0;
  let zipped = 0;
  for (const p of files) {
    const b = bytes(p);
    raw += b.length;
    zipped += gz(b);
  }
  return { raw, gzip: zipped };
}

/** Width and height from a JPEG's first SOF marker. */
function jpegSize(b) {
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

test('the critical path stays within its budget', () => {
  const files = criticalPath();
  assert.ok(files.includes('style.css') && files.includes('src/app.js') && files.includes('src/pwa.js'), `critical path: ${files.join(', ')}`);
  const w = weigh(files);
  assert.ok(w.raw <= BUDGET.critical.raw, `critical path is ${w.raw} bytes raw, budget ${BUDGET.critical.raw}`);
  assert.ok(w.gzip <= BUDGET.critical.gzip, `critical path is ${w.gzip} bytes gzipped, budget ${BUDGET.critical.gzip}`);
});

test('the precached shell stays within its budget', () => {
  const w = weigh(shellList());
  assert.ok(w.raw <= BUDGET.shell.raw, `shell is ${w.raw} bytes raw, budget ${BUDGET.shell.raw}`);
  assert.ok(w.gzip <= BUDGET.shell.gzip, `shell is ${w.gzip} bytes gzipped, budget ${BUDGET.shell.gzip}`);
});

test('example thumbnails stay small and 640 x 400', () => {
  const thumbs = shellList().filter((p) => p.startsWith('examples/thumbs/'));
  assert.ok(thumbs.length > 0);
  for (const p of thumbs) {
    const b = bytes(p);
    assert.ok(b.length <= BUDGET.thumb, `${p} is ${b.length} bytes, budget ${BUDGET.thumb}`);
    assert.deepEqual(jpegSize(b), { width: 640, height: 400 }, `${p} is 640 x 400 (the gallery shows it at 16:10, about 2x its CSS size)`);
  }
});

test('precached PNG icons stay small', () => {
  for (const p of shellList().filter((f) => f.endsWith('.png'))) {
    const n = bytes(p).length;
    assert.ok(n <= BUDGET.icon, `${p} is ${n} bytes, budget ${BUDGET.icon}`);
  }
});
