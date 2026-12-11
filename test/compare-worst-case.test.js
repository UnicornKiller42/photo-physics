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
import { compareCard, compareMetaMore, compareCanvasText, compareAreaText, metaDiff, earlierCopy, earlierText } from '../src/compare.js';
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
  assert.equal(rows['File size'].join('|'), '5300.0 MB|1 KB');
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
