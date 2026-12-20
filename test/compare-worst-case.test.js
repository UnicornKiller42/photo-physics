// Compare with another copy fed the worst realistic data: 300-character,
// right-to-left, CJK, emoji and empty file names, files missing every field,
// GB and byte-sized files, 1 x 40000 pictures, identical files, 500-character
// creator tool, lens and generator strings with control characters, and every
// kind of result. Nothing may throw, leak undefined or NaN, or break a plural;
// file text is cleaned, cut to 60 characters and isolated when right to left;
// and the page's long text wraps at 320 px.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareCard, compareMetaMore, compareCanvasText, compareAreaText, metaDiff, earlierCopy, earlierText, compareCopies, runNow } from '../src/compare.js';
import { cleanText, clipText, isolate, graphemes } from '../src/plain.js';

const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const style = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

const LEAK = /undefined|NaN|null|\[object|\s{2}|\s[.,]| \.|\b1 (areas|fields|steps)\b/;
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‪-‮⁦⁧]/;
const ISO = /[⁨⁩]/g;

const JUNK = `Adobe\u0000\u0007\u001b[31m‮evil⁦\t\n${'Photoshop®'.repeat(49)}`; // 500+ characters
const RTL = `${'صورة_العائلة_في_الحديقة_'.repeat(4)}2024`;
const HEB = 'מצלמה של אבא 2024';
const CJK = '佳能相机镜头'.repeat(30);
const EMOJI = '👨‍👩‍👧‍👦📷'.repeat(40);

const full = {
  format: 'jpeg', bytes: 5.3e9, width: 1, height: 40000, quality: { quality: 92, standard: false },
  exif: { make: RTL, model: HEB, lens: JUNK, software: CJK, dateTimeOriginal: '2020:01:01 10:00:00', modifyDate: '2020:01:01 10:00:00', gps: {}, thumb: { width: 160, height: 120 } },
  xmp: { creatorTool: JUNK, history: [{}], historyMore: false },
  c2pa: { label: 'c2pa' }, generators: [{ name: JUNK }, { name: EMOJI }, { name: JUNK }], editors: [{ name: 'x' }],
};
const bare = { format: 'png', bytes: 12, width: 40000, height: 1 };

test('file text is cleaned, cut to 60 characters and isolated when right to left', () => {
  const d = metaDiff(full, bare, { a: { w: 1, h: 40000 }, b: { w: 40000, h: 1 } });
  assert.equal(d.unread, null);
  const rows = Object.fromEntries(d.rows.map(([k, a, b]) => [k, [a, b]]));
  for (const [k, va, vb] of d.rows) {
    for (const v of [va, vb]) {
      assert.ok(!CTRL.test(v) && !/\s{2}|^\s|\s$/.test(v), `${k}: ${JSON.stringify(v)}`);
      assert.ok(graphemes(v.replace(ISO, '')).length <= 60, `${k} too long`);
    }
  }
  assert.equal(rows.Lens[0], clipText(cleanText(JUNK).replace(/\s+/g, ' ').trim(), 60));
  assert.equal(rows['Creator tool'][0], rows.Lens[0]);
  // Right-to-left camera text is isolated so "This photo: " and the ellipsis keep their places.
  assert.equal(rows.Camera[0][0], '⁨');
  assert.ok(rows.Camera[0].endsWith('⁩'));
  assert.equal(rows.Software[0], clipText(CJK, 60));
  assert.ok(!ISO.test(rows.Software[0]), 'CJK text is not isolated');
  // An emoji family is never cut in half; duplicate generators are named once.
  assert.ok(rows.Generators[0].startsWith('Adobe [31mevil Photoshop'));
  assert.equal(rows['Pixel size'].join('|'), '1 × 40000|40000 × 1');
  assert.equal(rows['File size'].join('|'), '5300.0 MB|12 bytes');
  assert.equal(rows['Editing history'][0], '1 step');
  for (const k of ['Lens', 'Camera', 'GPS', 'EXIF thumbnail', 'Credentials']) assert.equal(rows[k][1], 'none', k);
  assert.equal(compareMetaMore(d), '');
});

test('a value of spaces or control characters alone is no value', () => {
  const d = metaDiff({ exif: { lens: '   ', software: '\u0000\u0007' }, xmp: { creatorTool: '' } }, { exif: {} });
  assert.deepEqual(d.rows, []);
  assert.equal(compareMetaMore(d), 'Neither file states anything to compare.');
});

test('files missing every field, unread files and identical files read cleanly', () => {
  for (const [a, b] of [[{}, {}], [{ exif: {}, xmp: {}, generators: [] }, {}], [null, {}], [{}, null], [null, null], [full, full]]) {
    const d = metaDiff(a, b);
    const more = compareMetaMore(d);
    assert.ok(!LEAK.test(more), more);
    if (a === full) assert.deepEqual([d.rows.length, more], [0, `All ${d.same} fields match.`]);
  }
  assert.equal(compareMetaMore(metaDiff(null, {})), 'This photo’s file couldn’t be read, so only the pixel sizes are compared.');
  assert.equal(compareMetaMore({ rows: [['x', 'a', 'b']], same: 1, unread: null }), '1 other field matches.');
  assert.equal(compareMetaMore({ rows: [], same: 1, unread: null }), '1 field matches.');
});

test('identical files and equal dates name neither copy as earlier', () => {
  const size = { w: 4032, h: 3024 };
  for (const [a, b] of [[full, full], [bare, bare], [null, null], [{ exif: { dateTimeOriginal: '2020:01:01 10:00:00' } }, { exif: { dateTimeOriginal: '2020:01:01 10:00:00' } }]]) {
    const e = earlierCopy(a, b, { sizeA: size, sizeB: size, kind: 'same', frame: { x: 0, y: 0, w: 1, h: 1 } });
    assert.equal(e.which, null);
    assert.equal(earlierText(e), 'Neither copy stands out as the earlier one.');
  }
  // 1 x 40000 against 40000 x 1: the same pixel count, so size gives no point.
  const e = earlierCopy(bare, bare, { sizeA: { w: 1, h: 40000 }, sizeB: { w: 40000, h: 1 } });
  assert.deepEqual(e.points, { this: 0, other: 0 });
});

test('every result kind, turned or not, reads cleanly with absurd sizes', () => {
  const meta = metaDiff(full, bare);
  const base = {
    mirror: false, frame: { x: 0, y: 0, w: 1, h: 1 }, areas: [], global: false, sizeA: { w: 1, h: 40000 }, sizeB: { w: 40000, h: 1 },
    meta, earlier: earlierCopy(full, bare, { sizeA: { w: 1, h: 40000 }, sizeB: { w: 1, h: 1 } }), small: null, flat: null,
  };
  const area = { x0: 0, y0: 0, x1: 0.001, y1: 1, share: 0.001, blocks: 1 };
  const results = [];
  for (const turn of [0, 1, 2, 3]) {
    for (const kind of ['same', 'scaled', 'mirror', 'crop', 'none', 'unsure']) {
      for (const frame of [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.4, y: 0, w: 0.0001, h: 1 }, { x: -2000, y: 0, w: 40000, h: 1 }]) {
        results.push({ ...base, kind, turn, frame, mirror: kind === 'mirror' });
        results.push({ ...base, kind, turn, frame, areas: [area] });
        results.push({ ...base, kind, turn, frame, areas: Array(9).fill(area) });
        results.push({ ...base, kind, turn, frame, global: true });
      }
    }
  }
  for (const who of ['this', 'other', 'both']) {
    results.push({ ...base, kind: 'small', small: who, frame: null });
    results.push({ ...base, kind: 'unsure', flat: who, frame: null });
  }
  for (const r of results) {
    const c = compareCard(r);
    const all = [c.title, c.sub, ...c.notes, c.earlier, c.caveat];
    for (const s of all) assert.ok(s && !LEAK.test(s) && /[.)]$/.test(s), `${r.kind} turn ${r.turn}: ${JSON.stringify(s)}`);
    assert.ok(['ok', 'lead', 'info'].includes(c.status));
    for (const show of ['diff', 'other']) {
      const t = compareCanvasText({ result: r, show });
      assert.ok(!LEAK.test(t) && /^[.,] /.test(t), t);
    }
  }
  assert.equal(compareCard({ ...base, kind: 'small', small: 'both' }).title, 'Too small to compare.');
  assert.equal(compareCard({ ...base, kind: 'unsure', flat: 'other' }).title, 'Too plain to compare.');
  assert.equal(compareCard({ ...base, kind: 'scaled', turn: 0 }).title, 'The same picture at a different size (1 × 40000 versus 40000 × 1).');
  assert.equal(compareCard({ ...base, kind: 'same', areas: [area] }).title, '1 area differs.');
  assert.equal(compareCard({ ...base, kind: 'same', areas: Array(9).fill(area) }).title, '9 areas differ.');
  assert.deepEqual(compareAreaText(area), { name: 'Middle left', sub: 'Under 1% of the picture' });
  assert.deepEqual(compareAreaText({ x0: 0, y0: 0, x1: 1, y1: 1, share: 1 }), { name: 'Centre', sub: 'About 100% of the picture' });
});

test('the home row and the caption clean, cut and isolate any file name', () => {
  // As loadCompareFile names the other copy, and the row and caption quote it.
  const nameOf = (n) => cleanText(n || '').trim() || 'Pasted picture';
  assert.match(app, /name: cleanText\(file\.name \|\| ''\)\.trim\(\) \|\| 'Pasted picture'/);
  const names = ['', '   ', `${'a'.repeat(300)}.jpg`, `${RTL}.jpg`, `${HEB}.png`, `${CJK}.heic`, `${EMOJI}.jpg`, `‮gpj.exe\u0000.jpg`];
  for (const n of names) {
    const name = nameOf(n);
    for (const [shown, max] of [[`Compared with ${isolate(clipText(name, 60))}`, 60], [`Other copy: ${isolate(clipText(name, 40))}`, 40]]) {
      assert.ok(!CTRL.test(shown) && !/undefined|null/.test(shown), JSON.stringify(shown));
      const quoted = shown.replace(/^(Compared with|Other copy:) /, '');
      assert.ok(graphemes(quoted.replace(ISO, '')).length <= max);
      // A right-to-left name is isolated; others are left alone.
      assert.equal(ISO.test(quoted), /[֐-ࣿ]/.test(quoted), quoted);
      ISO.lastIndex = 0;
    }
  }
  assert.equal(nameOf('   '), 'Pasted picture');
});

test('the compare page lets long file text wrap at 320 px', () => {
  for (const sel of ['.row-title', '.fthumbs figcaption', '.stats dd', '.sum-title']) {
    const rule = style.match(new RegExp(`(^|\\n)${sel.replace(/\./g, '\\.')}\\s*\\{[^}]*\\}`));
    assert.ok(rule && /overflow-wrap:\s*anywhere/.test(rule[0]), sel);
  }
  // The values sit in .cmp-v spans inside the dd, which inherit its wrapping.
  assert.match(app, /className: 'cmp-v', textContent: `This photo: \$\{va\}`/);
  assert.match(style, /\.stats \{[^}]*grid-template-columns: auto minmax\(0, 1fr\)/);
  assert.match(style, /\.stats dd \{[^}]*min-width: 0/);
});

// ---------- worst-case pairs, through compareCopies ----------
// Very different sizes, extreme shapes, identical files, a turned copy, a
// black-and-white copy, a file with no metadata and a reader giving NaN.

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scene(seed) {
  const r = rng(seed);
  const blobs = Array.from({ length: 60 }, () => ({ u: r(), v: r(), s: 0.01 + 0.05 * r(), a: [r() * 140 - 70, r() * 140 - 70, r() * 140 - 70] }));
  const waves = Array.from({ length: 5 }, () => ({ fu: 10 + 40 * r(), fv: 10 + 40 * r(), p: 6.28 * r(), a: 6 + 10 * r() }));
  return (u, v) => {
    const c = [70 + 60 * u, 60 + 50 * v, 120 - 40 * u];
    for (const b of blobs) {
      const du = (u - b.u) * 1.333;
      const dv = v - b.v;
      const k = Math.exp(-(du * du + dv * dv) / (2 * b.s * b.s));
      if (k < 1e-3) continue;
      c[0] += b.a[0] * k; c[1] += b.a[1] * k; c[2] += b.a[2] * k;
    }
    let w = 0;
    for (const q of waves) w += q.a * Math.sin(q.fu * u + q.fv * v + q.p);
    return [c[0] + w, c[1] + w * 0.8, c[2] + w * 0.6];
  };
}

function render(f, rect, w, h, seed = 1) {
  const data = new Uint8ClampedArray(w * h * 4);
  const r = rng(seed);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = f(rect.x + ((x + 0.5) / w) * rect.w, rect.y + ((y + 0.5) / h) * rect.h);
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = p[k] + (r() - 0.5) * 4;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

const ALL = { x: 0, y: 0, w: 1, h: 1 };
const F = scene(7);
const A = render(F, ALL, 512, 384);
const gray = (img) => {
  const d = new Uint8ClampedArray(img.data);
  for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return { data: d, width: img.width, height: img.height };
};
/** Turned clockwise a quarter turn, as a copy that lost its EXIF orientation. */
const quarter = (img) => {
  const { width: w, height: h } = img;
  const d = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(img.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4), (x * h + (h - 1 - y)) * 4);
  return { data: d, width: h, height: w };
};
const paste = (img, x0, y0, s) => {
  const d = new Uint8ClampedArray(img.data);
  for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) { const i = (y * img.width + x) * 4; d[i] = d[i + 1] = d[i + 2] = 250; }
  return { data: d, width: img.width, height: img.height };
};

const run = (a, b, opts) => runNow(compareCopies(a, b, opts));
/** Every string a result and its card show, checked for leaks. */
function clean(r) {
  const card = compareCard(r);
  const shown = [card.title, card.sub, card.earlier, card.caveat, ...card.notes, compareMetaMore(r.meta),
    compareCanvasText({ result: r }), compareCanvasText({ result: r, show: 'other' }), ...r.meta.rows.flat(), ...r.areas.map((a) => Object.values(compareAreaText(a)).join(' '))];
  for (const t of shown) {
    assert.equal(typeof t, 'string');
    assert.doesNotMatch(t, /undefined|NaN|Infinity|null|\[object/, t);
  }
  assert.ok(card.title, 'a title');
  return card;
}

const camInfo = (over = {}) => ({
  format: 'jpeg', bytes: 2.4e6, width: 8000, height: 6000, quality: { quality: 95, standard: false },
  exif: { make: 'Canon', model: 'Canon EOS R5', dateTimeOriginal: '2024:05:01 12:00:00', gps: { lat: 1, lon: 2 }, thumb: { width: 160, height: 120 } },
  ...over,
});

test('identical files: no edits, every field matches, neither copy earlier', () => {
  const info = camInfo();
  const r = run(A, A, { infoA: info, infoB: info, sizeA: { w: 8000, h: 6000 }, sizeB: { w: 8000, h: 6000 } });
  assert.equal(r.kind, 'same');
  assert.equal(r.areas.length, 0);
  assert.equal(r.gray, null);
  const card = clean(r);
  assert.equal(card.status, 'ok');
  assert.equal(r.meta.rows.length, 0);
  assert.match(compareMetaMore(r.meta), /^All \d+ fields match\.$/);
  assert.equal(r.earlier.which, null);
});

test('100 x 75 against 8000 x 6000: the same picture at another size, the larger one hinted earlier', () => {
  const small = render(F, ALL, 100, 75, 3);
  const r = run(A, small, { sizeA: { w: 8000, h: 6000 }, sizeB: { w: 100, h: 75 } });
  assert.equal(r.kind, 'scaled');
  assert.equal(r.areas.length, 0);
  const card = clean(r);
  assert.match(card.title, /8000 × 6000 versus 100 × 75/);
  assert.deepEqual(r.earlier.points, { this: 1, other: 0 }); // one point: no copy named
  assert.equal(r.earlier.which, null);
});

test('a 100 x 100 cut of an 8000 x 6000 photo reads as a crop, not a mismatch', () => {
  // 60% of the width: the search goes down to half (ALIGN.minScale).
  const cut = render(F, { x: 0.25, y: 0.1, w: 0.6, h: 0.8 }, 100, 100, 4);
  const r = run(A, cut, { sizeA: { w: 8000, h: 6000 }, sizeB: { w: 100, h: 100 } });
  assert.equal(r.kind, 'crop');
  assert.equal(r.turn, 0);
  const card = clean(r);
  assert.match(card.title + card.sub, /cut differently/);
});

test('extreme shapes: 1 x 4000 and 100 x 4000 say too small or too thin; a 4000 x 200 strip still compares', () => {
  const line = render(F, ALL, 1, 512);
  const strip = render(F, { x: 0.4, y: 0, w: 0.025, h: 1 }, 13, 512); // 100 x 4000, shrunk
  let r = run(line, A, { sizeA: { w: 1, h: 4000 }, sizeB: { w: 8000, h: 6000 } });
  assert.equal(r.kind, 'small');
  assert.equal(r.small, 'this');
  assert.equal(clean(r).title, 'Too small to compare.');
  r = run(A, strip, { sizeA: { w: 8000, h: 6000 }, sizeB: { w: 100, h: 4000 } });
  assert.equal(r.kind, 'small');
  assert.equal(clean(r).title, 'Too thin to compare.');
  r = run(line, line, { sizeA: { w: 1, h: 4000 }, sizeB: { w: 1, h: 4000 } });
  assert.equal(r.small, 'both');
  clean(r);
  const wide = render(F, { x: 0, y: 0.45, w: 1, h: 0.05 }, 512, 26);
  r = run(wide, render(F, { x: 0, y: 0.45, w: 1, h: 0.05 }, 512, 26, 9), { sizeA: { w: 4000, h: 200 }, sizeB: { w: 8000, h: 400 } });
  assert.equal(r.kind, 'scaled');
  assert.equal(r.areas.length, 0);
  clean(r);
  // Zero pixels (a failed decode) is too small, not a throw.
  r = run({ data: new Uint8ClampedArray(0), width: 0, height: 0 }, A, {});
  assert.equal(r.kind, 'small');
  clean(r);
});

test('a copy turned a quarter turn (EXIF orientation lost) is the same photo, turned', () => {
  const t = quarter(A);
  const r = run(A, t, { sizeA: { w: 4000, h: 3000 }, sizeB: { w: 3000, h: 4000 } });
  assert.equal(r.kind, 'same');
  assert.ok(r.turn === 1 || r.turn === 3, String(r.turn));
  assert.equal(r.areas.length, 0);
  const card = clean(r);
  assert.equal(card.title, 'The same photo, turned.');
  // Turned sides are no size difference and no "larger" point.
  assert.equal(r.earlier.points.this + r.earlier.points.other, 0);
});

test('a black-and-white copy is no edit; colour is not compared, but a real edit still shows', () => {
  const g = gray(render(F, ALL, 512, 384, 2));
  let r = run(A, g, {});
  assert.equal(r.gray, 'other');
  assert.equal(r.kind, 'same');
  assert.equal(r.areas.length, 0);
  assert.equal(r.global, false);
  let card = clean(r);
  assert.notEqual(card.status, 'ok'); // colour removed: never "No edits found"
  assert.equal(card.title, 'The same picture, without its colour.');
  assert.match(card.sub, /^The other copy is black and white/);
  r = run(g, A, {});
  assert.equal(r.gray, 'this');
  assert.equal(r.areas.length, 0);
  // A scene whose colours alone once read as 2 edited areas.
  const F11 = scene(11);
  r = run(render(F11, ALL, 512, 384), gray(render(F11, ALL, 512, 384, 2)), {});
  assert.equal(r.gray, 'other');
  assert.equal(r.areas.length, 0);
  assert.equal(r.global, false);
  // Both black and white: nothing to leave out, no note.
  r = run(gray(A), g, {});
  assert.equal(r.gray, 'both');
  card = clean(r);
  assert.equal(card.status, 'ok');
  assert.equal(card.notes.length, 0);
  // An edit to the black-and-white copy is still found.
  r = run(A, paste(g, 300, 150, 48), {});
  assert.ok(r.areas.length >= 1);
  card = clean(r);
  assert.equal(card.status, 'lead');
  assert.ok(card.notes.some((t) => /black and white/.test(t)));
});

test('a file with no metadata at all against a camera file', () => {
  const bare = { format: 'png' };
  const r = run(A, render(F, ALL, 512, 384, 5), { infoA: camInfo(), infoB: bare, sizeA: { w: 8000, h: 6000 }, sizeB: { w: 8000, h: 6000 } });
  assert.equal(r.kind, 'same');
  clean(r);
  assert.ok(r.meta.rows.every(([, x, y]) => x && y));
  assert.deepEqual(r.meta.rows.find(([l]) => l === 'Camera'), ['Camera', 'Canon EOS R5', 'none']);
  // Empty info, and no info at all (unreadable), read cleanly too.
  for (const infoB of [{}, null]) clean(run(A, A, { infoA: camInfo(), infoB }));
  const none = run(A, A, { infoA: {}, infoB: {} });
  assert.equal(compareMetaMore(none.meta), '1 field matches.'); // pixel size only
});

test('missing or NaN fields from the metadata reader never show, count or throw', () => {
  const broken = {
    format: 'jpeg', bytes: NaN, width: NaN, height: undefined, quality: { quality: NaN, standard: undefined },
    exif: { make: NaN, model: undefined, lens: NaN, software: {}, dateTimeOriginal: NaN, modifyDate: undefined, thumb: { width: 160, height: NaN } },
    xmp: { creatorTool: NaN, history: 'not a list' }, generators: 'x', editors: 'x', c2pa: { check: { short: NaN } },
  };
  const odd = { bytes: Infinity, width: Infinity, height: -1, quality: { standard: true }, exif: { thumb: {} }, generators: [{}, { name: NaN }, null] };
  for (const [x, y] of [[broken, camInfo()], [camInfo(), broken], [broken, broken], [odd, broken], [odd, {}]]) {
    const d = metaDiff(x, y, { a: { w: NaN, h: NaN }, b: { w: Infinity, h: 4 } });
    for (const t of d.rows.flat()) assert.doesNotMatch(t, /undefined|NaN|Infinity|null|\[object/, t);
    assert.ok(Number.isInteger(d.same));
  }
  assert.deepEqual(metaDiff(broken, {}).rows.map(([l]) => l), ['Format', 'EXIF thumbnail', 'Credentials']);
  // Unknown quality or table kinds give no point; nor do NaN sizes.
  assert.deepEqual(earlierCopy({ quality: { quality: NaN } }, { quality: { quality: 90, standard: false } }).points, { this: 0, other: 0 });
  assert.deepEqual(earlierCopy({ quality: { quality: 90 } }, { quality: { quality: 90, standard: true } }).points, { this: 0, other: 0 });
  assert.deepEqual(earlierCopy({}, {}, { sizeA: { w: NaN, h: 3 }, sizeB: { w: 2, h: 2 } }).points, { this: 0, other: 0 });
  // Through the whole comparison, with NaN and missing pixel sizes.
  const r = run(A, A, { infoA: broken, infoB: odd, sizeA: { w: NaN, h: NaN }, sizeB: { w: 0 } });
  assert.equal(r.kind, 'same'); // the decoded sizes stand in: no false "different size"
  assert.deepEqual(r.sizeA, { w: 512, h: 384 });
  clean(r);
  assert.equal(earlierText(r.earlier), 'Neither copy stands out as the earlier one.');
});

