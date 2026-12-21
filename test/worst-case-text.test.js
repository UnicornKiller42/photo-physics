// Worst-case text: the summary, cards and report fed extreme input (300
// character and emoji or right-to-left file names, 1 x 1 and 20000 x 20000
// photos, counts of 0, 1 and the mark limits, missing data). No sentence may
// leak undefined, NaN or null, plurals must agree, and long lists of names
// are cut ("… and N more").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall, shortText, uncheckedText, clearedText, splitName, clipText, openError, groupName, graphemes, ORDER } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { baseName, notChecked, handNote, reportFindings, renderReport, LIMITS, parseAnalysis, reportText, FORMAT } from '../src/report.js';
import { cleanText, isolate } from '../src/plain.js';
import { readFileInfo, fileRows } from '../src/metadata.js';
import { metaDiff } from '../src/compare.js';

const LEAK = /undefined|NaN|null|\[object|\s{2}|\s[.,]/;
const clean = (s, what) => assert.ok(!LEAK.test(s), `${what}: ${JSON.stringify(s)}`);
const cardText = (c) => [c.summary, c.print, ...c.body].filter((s) => s !== undefined && s !== '').join(' ');

const LONG = `${'a'.repeat(300)}.jpg`;
const EMOJI = `${'👨‍👩‍👧‍👦📷'.repeat(40)}.jpg`;
const RTL = `${'صورة_العائلة_في_الحديقة_'.repeat(10)}2024.jpg`;

const lineNeed = (k, extra = {}) => Array.from({ length: k }, (_, i) => ({
  check: 'lines', key: 'need', status: 'info', data: { group: groupName(i), more: 1, ...extra },
}));

test('every card reads cleanly with missing, zero, one and maximum inputs', () => {
  const ctxs = [{}, { count: 0 }, { count: 1 }, { count: 2 }, { count: LIMITS.shadows }, { count: undefined }, { count: NaN }];
  const data = [undefined, null, {}, { err: NaN }, { err: null }, { shrunk: undefined }, { shrunk: 0 }, { reversed: 1 }, { outliers: 1 }];
  const keys = ['ok', 'bad', 'need', 'flag', 'region', 'nohz', 'patch', 'level-clean', 'level-fairly', 'level-grainy',
    'hit', 'clean', 'error', 'wait', 'running', 'unsupported', 'hz-bad', 'strict-close', 'lens', ''];
  for (const check of ORDER) {
    for (const ctx of ctxs) {
      clean(cardText(plainCard(check, [], ctx)), `${check} empty`);
      for (const key of keys) {
        for (const d of data) clean(cardText(plainCard(check, [{ key, status: 'info', data: d }], ctx)), `${check} ${key} ${JSON.stringify(d)}`);
      }
    }
  }
  // The file card with items that carry no text at all.
  clean(cardText(plainCard('file', [{}, { text: null }])), 'file without text');
});

test('shadow counts: the right number and plural from 0 to the limit', () => {
  assert.equal(plainCard('shadows', [], { count: 0 }).summary, 'Mark 3 more to test.');
  assert.equal(plainCard('shadows', [], { count: 2 }).summary, 'Mark 1 more to test.');
  const ok = (n) => plainCard('shadows', [{ key: 'ok', status: 'ok' }], { count: n }).body[0];
  assert.match(ok(LIMITS.shadows), /^All 500 marked shadows can come/);
  assert.match(ok(undefined), /^All the marked shadows can come/);
});

test('grain: one area is singular, many are counted', () => {
  const patches = (k) => plainCard('grain', Array.from({ length: k }, () => ({ key: 'patch', status: 'lead' }))).summary;
  assert.equal(patches(1), 'One smooth area has much less grain than similar areas.');
  assert.equal(patches(2), '2 smooth areas have much less grain than similar areas.');
  assert.equal(patches(500), '500 smooth areas have much less grain than similar areas.');
});

test('short-of-marks sentences agree in number', () => {
  assert.equal(shortText([{ check: 'shadows', key: 'one', data: { more: 1 } }]), 'Shadows still need 1 more mark before they can be tested.');
  assert.equal(shortText([{ check: 'shadows', key: 'one', data: { more: 2 } }]), 'Shadows still need 2 more marks before they can be tested.');
  assert.equal(shortText(lineNeed(1)), 'Group A still needs 1 more line before it can be tested.');
  assert.equal(shortText(lineNeed(1, { more: 2 })), 'Group A still needs 2 more lines before it can be tested.');
  for (const more of [undefined, null, 0, NaN]) clean(shortText([{ check: 'reflections', key: 'need', data: { more } }]), `more ${more}`);
});

test('the summary names at most eight groups and counts the rest', () => {
  assert.equal(shortText(lineNeed(8)), 'Groups A, B, C, D, E, F, H and I still need more marks before they can be tested.');
  assert.equal(shortText(lineNeed(9)), 'Groups A, B, C, D, E, F, H, I and 1 more still need more marks before they can be tested.');
  const max = shortText(lineNeed(LIMITS.lineGroups));
  assert.equal(max, 'Groups A, B, C, D, E, F, H, I and 192 more still need more marks before they can be tested.');
  const o = overall([{ check: 'perspective', status: 'ok' }, ...lineNeed(LIMITS.lineGroups)]);
  assert.ok(o.sub.length < 300, o.sub);
  assert.ok(o.print.length < 300, o.print);
});

test('a list of groups and one other check does not read "A and B and the reflections"', () => {
  const refl = { check: 'reflections', key: 'need', data: { more: 2 } };
  assert.equal(shortText([...lineNeed(2), refl]), 'Groups A and B, and the reflections still need more marks before they can be tested.');
  assert.equal(shortText([...lineNeed(1), refl]), 'Group A and the reflections still need more marks before they can be tested.');
  assert.equal(shortText([...lineNeed(LIMITS.lineGroups), refl]),
    'Groups A, B, C, D, E, F, H, I and 192 more, and the reflections still need more marks before they can be tested.');
  for (const s of [shortText([...lineNeed(2), refl]), shortText([...lineNeed(30), refl, { check: 'shadows', key: 'one', data: { more: 1 } }])]) {
    assert.ok(!/ and [^,]+ and /.test(s), s);
  }
});

test('summaries stay whole with empty or extreme item lists', () => {
  const lists = [
    [],
    [{}],
    [{ status: 'bad' }],
    ORDER.map((check) => ({ check, status: 'bad' })),
    ORDER.map((check) => ({ check, status: 'lead' })),
    [{ check: 'ai', key: 'zzz' }],
    [{ check: 'lines', key: 'hz-need', status: 'info', data: {} }],
    Array.from({ length: LIMITS.shadows }, () => ({ check: 'shadows', status: 'bad' })),
  ];
  for (const items of lists) {
    for (const manual of [false, true]) {
      for (const failed of [false, true]) {
        const o = overall(items, { manual, failed });
        for (const s of [o.title, o.sub, o.print || '']) clean(s, JSON.stringify(items).slice(0, 80));
      }
    }
  }
  // One check failing hundreds of times is still one thing.
  assert.equal(overall(Array.from({ length: LIMITS.shadows }, () => ({ check: 'shadows', status: 'bad' }))).title, "One thing doesn't add up");
  assert.equal(overall(ORDER.map((check) => ({ check, status: 'bad' }))).title, "7 things don't add up");
  clean(uncheckedText(null), 'unchecked null');
});

test('Clear all marks counts singular and plural, up to the limits', () => {
  const m = (s, l, r) => ({ constraints: Array(s), groups: l ? [{ segments: Array(l) }] : [], reflections: Array(r) });
  assert.equal(clearedText(m(0, 0, 0)), 'Marks cleared');
  assert.equal(clearedText(m(1, 1, 1)), '1 shadow, 1 line, 1 reflection cleared');
  assert.equal(clearedText(m(LIMITS.shadows, LIMITS.lines, LIMITS.reflections)), '500 shadows, 300 lines, 40 reflections cleared');
});

test('file names: 300 characters, emoji and right-to-left text', () => {
  for (const name of [LONG, EMOJI, RTL]) {
    const [head, tail] = splitName(name);
    assert.equal(head + tail, name);
    assert.ok(tail.endsWith('.jpg') && graphemes(tail).length <= 14, tail);
    const short = clipText(name, 48);
    assert.ok(graphemes(short).length <= 48 && short.endsWith('…'), short);
    // No half emoji: every piece is whole graphemes of the name.
    assert.ok(name.startsWith(short.slice(0, -1)), short);
    const base = baseName(name);
    assert.ok(base && Array.from(base).length <= 60 && !/[/\\:*?"<>|]/.test(base), base);
  }
  assert.equal(baseName(`${'📷'.repeat(300)}.jpg`), 'image');
  assert.deepEqual(splitName(''), ['', '']);
});

test('opening 1 x 1 and 20000 x 20000 pictures, or no size at all', () => {
  assert.equal(openError('jpeg', 'a.jpg', { w: 20000, h: 20000 }), "This picture is too large for this browser to open. Try a smaller copy.");
  assert.equal(openError('jpeg', 'a.jpg', { w: 1, h: 1 }), "This picture is damaged, so the browser can't open it. Try the original file.");
  clean(openError(null), 'no sniff');
  clean(openError('jpeg', LONG, {}), 'no size');
});

test('report lines read cleanly with nothing marked or everything marked', () => {
  clean(notChecked([]), 'notChecked');
  clean(handNote([]), 'handNote');
  assert.equal(handNote([{ id: 'shadows', items: [1] }]),
    'Shadows were marked by hand by whoever made this report. A misplaced mark can make a genuine photo fail.');
  const f = reportFindings([{ id: 'zzz', status: 'weird', items: [{}, { text: null }, { print: 'x', progress: undefined }] }]);
  assert.deepEqual(f[0].detail, ['x']);
  clean(f[0].summary, 'summary');
});

// A canvas that measures each grapheme as 18 px, as in report-render-edges.
function fakeDom() {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: graphemes(String(s)).length * 18 });
          if (k === 'fillText') return (text, x) => cv.texts.push({ text: typeof text === 'string' ? text : String(text), x });
          return () => {};
        },
        set(t, k, v) { t[k] = v; return true; },
      });
      canvases.push(cv);
      return cv;
    },
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return canvases;
}

test('the report footer keeps worst-case names to two lines inside the page, for 1 x 1 and 20000 x 20000', () => {
  for (const [name, w, h] of [[LONG, 1, 1], [EMOJI, 20000, 20000], [RTL, 20000, 1]]) {
    const canvases = fakeDom();
    renderReport({ width: Math.min(w, 2000), height: Math.min(h, 2000) }, {
      name, w, h, hash: 'f'.repeat(64), ids: [], date: '2026-12-11 12:00:00 UTC',
      summary: { status: 'info', title: 'Too little to check', print: 'x' }, cards: [],
    });
    const texts = canvases.at(-1).texts.map((t) => t.text);
    for (const t of texts) {
      clean(t, 'report text');
      assert.ok(graphemes(t).length * 18 <= 1080 - 84 - 84, `too wide: ${t}`);
    }
    assert.ok(texts.includes(`${w} × ${h} px`), `${w} × ${h}`);
    const nameLines = texts.filter((t) => t.includes('…') || name.includes(t.replace('…', '')));
    assert.ok(nameLines.length >= 1 && nameLines.length <= 2, nameLines.join(' | '));
    assert.ok(texts.some((t) => t.endsWith('.jpg')), 'the end of the name shows');
  }
});

test('style.css lets long unbroken text wrap in the summary, cards and file info', () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  for (const sel of ['.sum-title', '.card-text', '.tech li', '.ftk', '.ftv']) {
    const rule = css.match(new RegExp(`${sel.replace('.', '\\.')}\\s*\\{[^}]*\\}`));
    assert.ok(rule && /overflow-wrap:\s*anywhere/.test(rule[0]), sel);
  }
  // The file name in the bar is cut in the middle instead of wrapping.
  assert.match(css, /\.fname\s*\{[^}]*white-space:\s*nowrap[^}]*overflow:\s*hidden/);
  assert.match(css, /\.fn-head\s*\{[^}]*text-overflow:\s*ellipsis/);
});

// ---------- hostile names and metadata ----------
// File names and metadata strings an attacker or an odd file system can
// produce: markup, bidi overrides, control characters, emoji with joiners,
// stacked marks, nothing but spaces, and very long text.
const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const style = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const HOSTILE = [
  '', '   ', '\t\n', LONG, EMOJI, RTL, 'IMG_\u202Egpj.exe', 'שלום\u202Bעולם\u202C.png',
  '<img src=x onerror=alert(1)>.jpg', 'a\tb\nc\r\n.jpg', 'nul\u0000byte\u0000.jpg',
  'e\u0301\u0301\u0301\u0301\u0301\u0301\u0301\u0301.jpg', '../../etc/passwd', 'C:\\Windows\\x.jpg', '.hidden.jpg',
  '\u0000'.repeat(50), '👨‍👩‍👧‍👦'.repeat(100),
];
const CTRL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\u200e\u200f]/;

test('no file or metadata text reaches innerHTML: every assignment is empty or a fixed string', () => {
  for (const f of ['app', 'compare', 'report', 'metadata', 'plain', 'pwa', 'glyphs', 'sheet', 'examples', 'demo']) {
    const code = readFileSync(new URL(`../src/${f}.js`, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /insertAdjacentHTML|outerHTML\s*=|document\.write|srcdoc|DOMParser/, f);
    for (const m of code.matchAll(/\.innerHTML\s*=\s*([^;\n]+)/g)) {
      assert.match(m[1], /^(''|'[^'$`]*'|P\[name\] \|\| '')$/, `${f}: innerHTML = ${m[1]}`);
    }
  }
});

test('the opened photo\'s name: one clean line, a capped tab title, and a fallback for empty names', () => {
  const a = app.indexOf('    state.name = cleanText(name)');
  const b = app.indexOf('\n', app.indexOf('document.title =', a));
  assert.ok(a > 0 && b - a < 500, 'name lines found');
  const run = new Function('cleanText', 'clipText', 'name', 'state', 'document', `${app.slice(a, b)}\nreturn [state.name, document.title];`);
  for (const name of HOSTILE) {
    const [n, title] = run(cleanText, clipText, name, {}, {});
    assert.ok(!CTRL.test(n) && !CTRL.test(title), JSON.stringify(n));
    assert.equal(n, n.trim());
    assert.doesNotMatch(n, /\s{2}/);
    assert.ok(graphemes(title).length <= 80 + ' – Photo Physics'.length, title);
    assert.ok(n ? title.endsWith(' – Photo Physics') && !title.startsWith(' ') : title === 'Photo Physics', JSON.stringify(title));
  }
  // The summary's photo label and the report footer fall back on no name.
  assert.match(app, /let t = state\.name \|\| 'The photo';/);
  assert.match(app, /name: cleanText\(file\.name \|\| ''\)\.trim\(\) \|\| 'Pasted picture'/);
});

test('download names: no path separators, control or bidi characters, hidden files, or more than 60 characters', () => {
  for (const name of HOSTILE) {
    const base = baseName(cleanText(name).replace(/\s+/g, ' ').trim());
    assert.ok(base.length > 0 && Array.from(base).length <= 60, JSON.stringify(base));
    assert.doesNotMatch(base, /[/\\:*?"<>|\s]|^\./, JSON.stringify(base));
    assert.ok(!CTRL.test(base), JSON.stringify(base));
  }
  assert.equal(baseName('<img src=x onerror=alert(1)>.jpg'), 'img-src-x-onerror-alert-1');
});

test('a saved analysis\'s file name is shown clean, cut and bidi-isolated in the "open the photo" hint', () => {
  const hint = (img) => {
    const p = parseAnalysis({ format: FORMAT, image: img });
    // As loadAnalysis words it.
    const name = p.image?.name ? clipText(cleanText(p.image.name).trim(), 48) : '';
    return `Analysis kept. Now open the photo it was made on${name ? `: ${isolate(name)}` : ''}.`;
  };
  assert.match(app, /const name = preset\.image\?\.name \? clipText\(cleanText\(preset\.image\.name\)\.trim\(\), 48\) : '';\n\s*setHint\(`Analysis kept\. Now open the photo it was made on\$\{name \? `: \$\{isolate\(name\)\}` : ''\}\.`\);/);
  for (const name of [...HOSTILE, 'x'.repeat(5000), 12345, 1e308, null, { toString: () => 'x' }, ['a']]) {
    const t = hint({ name });
    // Tabs and newlines show as spaces in the pill (white-space: normal).
    assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e]/.test(t), JSON.stringify(t));
    assert.ok(graphemes(t).length <= 48 + 60, t);
    assert.doesNotMatch(t.replace(/\s+/g, ' '), /undefined|null|object|NaN|: \.$|\s{2}/);
  }
  assert.equal(hint({ name: '   ' }), 'Analysis kept. Now open the photo it was made on.');
  assert.equal(hint({ name: '\u202Eשלום.jpg' }), 'Analysis kept. Now open the photo it was made on: \u2068שלום.jpg\u2069.');
  // Huge or negative sizes and a bad fingerprint say nothing.
  const p = parseAnalysis({ format: FORMAT, image: { width: -5, height: 1e309, sha256: '<script>' } });
  assert.deepEqual([p.image.width, p.image.height, p.image.sha256], [0, 0, null]);
});

test('Copy as text keeps a hostile name on one clean line, and an empty one reads Untitled image', () => {
  for (const name of HOSTILE) {
    const t = reportText({ name, w: 1, h: 1, summary: { title: 'x' }, cards: [] });
    const line = t.split('\n').find((l) => l.startsWith('File: '));
    assert.ok(line && !CTRL.test(line), JSON.stringify(line));
    if (!cleanText(name).trim()) assert.equal(line, 'File: Untitled image');
  }
});

const be16 = (n) => [(n >> 8) & 255, n & 255];
const le16b = (n) => [n & 255, (n >> 8) & 255];
const le32b = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
/** A JPEG with a comment and an EXIF block whose IFD0 has the Orientation and
 * whose EXIF IFD has the pixel size, each as [type, 4 value bytes or 8 data bytes]. */
function oddJpeg({ orientation, pixelX, pixelY, comment }) {
  const extra = [];
  const ifd = (entries, at) => {
    const out = [...le16b(entries.length)];
    let data = at + 2 + 12 * entries.length + 4;
    for (const [tag, type, bytes] of entries) {
      out.push(...le16b(tag), ...le16b(type), ...le32b(1));
      if (bytes.length <= 4) out.push(...bytes, ...Array(4 - bytes.length).fill(0));
      else { out.push(...le32b(data + extra.length)); extra.push(...bytes); }
    }
    return out;
  };
  // IFD0 at 8 with two entries ends at 8 + 2 + 24 + 4 = 38, then its data; the EXIF IFD follows.
  const at = 38 + (orientation[1].length > 4 ? 8 : 0);
  const ifd0 = ifd([[0x0112, ...orientation], [0x8769, 4, le32b(at)]], 8);
  const ifd0Bytes = [...ifd0, ...le32b(0), ...extra.splice(0)];
  assert.equal(8 + ifd0Bytes.length, at);
  const exifIfd = ifd([[0xa002, ...pixelX], [0xa003, ...pixelY]], at);
  const tiff = [0x49, 0x49, ...le16b(42), ...le32b(8), ...ifd0Bytes, ...exifIfd, ...le32b(0), ...extra];
  const app1 = [...Buffer.from('Exif\0\0'), ...tiff];
  const com = [...Buffer.from(comment, 'utf8')];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...be16(app1.length + 2), ...app1,
    0xff, 0xfe, ...be16(com.length + 2), ...com, 0xff, 0xd9]);
}
const rational = (n, d) => [5, [...le32b(n), ...le32b(d)]];

test('EXIF numbers of the wrong type, fractions or past 2^53, never show as odd numbers', async () => {
  const info = await readFileInfo(oddJpeg({
    orientation: rational(1, 3), pixelX: rational(1, 3), pixelY: rational(0xffffffff, 1),
    comment: 'x',
  }));
  const rows = Object.fromEntries(fileRows(info, { w: 10, h: 10 }));
  assert.equal(rows.Orientation, undefined, rows.Orientation);
  assert.equal(rows['EXIF size'], undefined, rows['EXIF size']);
  for (const [k, v] of fileRows(info)) assert.doesNotMatch(v, /\d\.\d{4,}|e\+|Infinity|NaN|-\d/, `${k}: ${v}`);
  // Whole numbers still show.
  const ok = await readFileInfo(oddJpeg({ orientation: [3, le16b(6)], pixelX: [4, le32b(4000)], pixelY: [3, le16b(3000)], comment: 'x' }));
  const okRows = Object.fromEntries(fileRows(ok));
  assert.equal(okRows['EXIF size'], '4000 × 3000');
  assert.match(okRows.Orientation, /\(6\)$/);
});

test('a 10,000-character comment with markup, NUL bytes, newlines and RTL overrides is one short clean line', async () => {
  const comment = `<img src=x onerror=alert(1)>\u0000\n\t\u202E${'ש'.repeat(3000)}${'a'.repeat(7000)}`;
  const info = await readFileInfo(oddJpeg({ orientation: [3, le16b(1)], pixelX: [3, le16b(1)], pixelY: [3, le16b(1)], comment }));
  const c = info.text.find((t) => t.key === 'Comment');
  assert.ok(c && !/[\u0000\u202E]/.test(c.value), 'comment kept, cleaned');
  // As the File section shows a text line.
  const shown = clipText(String(c.value).replace(/\s+/g, ' '), 400);
  assert.ok(graphemes(shown).length <= 400 && !CTRL.test(shown));
  assert.match(app, /p\.textContent = clipText\(s, 400\);/);
  // The compare page cuts every value to 60 characters.
  const d = metaDiff({ exif: { software: comment, make: '\u0000', model: 'x'.repeat(10000) } }, { exif: {} });
  // (Right-to-left text also gets its two isolate marks.)
  for (const [, va] of d.rows) assert.ok(graphemes(va.replace(/[\u2068\u2069]/g, '')).length <= 60, va);
});

test('long unbroken names wrap in the hint pill, the compare row and the compare caption at 320 px', () => {
  for (const sel of ['.hint-pill', '.row-title', '.fthumbs figcaption']) {
    const rule = style.match(new RegExp(`(^|\\n)${sel.replace(/\./g, '\\.')}\\s*\\{[^}]*\\}`));
    assert.ok(rule && /overflow-wrap:\s*anywhere/.test(rule[0]), sel);
  }
  // A name inside a sentence is isolated wherever it sits.
  assert.match(app, /`Compared with \$\{isolate\(clipText\(done\.name, 60\)\)\}`/);
  assert.match(app, /`Other copy: \$\{isolate\(clipText\(c\.name, 40\)\)\}`/);
  assert.match(app, /const named = name \? ` \(\$\{isolate\(name\)\}\)` : '';/);
});
