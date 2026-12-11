// The report as it leaves the app. It is a PNG drawn on a canvas (Share and
// Save report), so it needs no stylesheet, has no links to break and no HTML
// to inject into: text from the file is drawn as text, cleaned of control and
// bidi characters. Its colours are the light palette whatever the theme, and
// its footer says when and with which version it was made. The app page
// itself, printed anyway, drops the dark palette (style.css @media print).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderReport, baseName } from '../src/report.js';
import { readFileInfo, fileFindings } from '../src/metadata.js';
import { cleanText } from '../src/plain.js';
import { APP_VERSION } from '../src/version.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const HOSTILE = '<img src=x onerror=alert(1)>';

// Every canvas records its text with the fill colour and font it was drawn in.
function fakeDom() {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], rects: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: String(s).length * 18 });
          if (k === 'fillText') return (text, x, y) => cv.texts.push({ text, x, y, font: t.font, fill: t.fillStyle });
          if (k === 'fillRect') return (x, y, w, h) => cv.rects.push({ x, y, w, h, fill: t.fillStyle });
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

// ---------- a JPEG whose metadata is hostile ----------
const enc = (s) => [...Buffer.from(s, 'utf8')];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const le32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be16 = (n) => [(n >> 8) & 255, n & 255];
const seg = (m, p) => [0xff, m, ...be16(p.length + 2), ...p];

/** Little-endian TIFF: IFD0 with ASCII fields, and an EXIF IFD with a UserComment. */
function tiff(fields, comment) {
  const ifd0 = [...fields, [0x8769, 4, null]].sort((a, b) => a[0] - b[0]);
  const exif = [[0x9286, 7, [...enc('ASCII\0\0\0'), ...enc(comment)]]];
  const size = (n) => 2 + n * 12 + 4;
  const exifAt = 8 + size(ifd0.length);
  let heap = exifAt + size(exif.length);
  const tail = [];
  const write = (entries) => {
    const b = [...le16(entries.length)];
    for (const [tag, type, v] of entries) {
      b.push(...le16(tag), ...le16(type));
      if (v === null) { b.push(...le32(1), ...le32(exifAt)); continue; }
      const bytes = type === 2 ? [...enc(v), 0] : v;
      b.push(...le32(bytes.length));
      if (bytes.length <= 4) b.push(...bytes, ...new Array(4 - bytes.length).fill(0));
      else { b.push(...le32(heap)); tail.push(...bytes); heap += bytes.length; }
    }
    b.push(...le32(0));
    return b;
  };
  return [...enc('II'), ...le16(42), ...le32(8), ...write(ifd0), ...write(exif), ...tail];
}

function hostileJpeg() {
  const app1 = seg(0xe1, [...enc('Exif\0\0'), ...tiff([
    [0x010f, 2, HOSTILE],
    [0x0110, 2, `${HOSTILE}‮gpj.exe`],
    [0x0131, 2, `Adobe Photoshop 25.0 ${HOSTILE}\u0007`],
  ], `<script>alert(1)</script> ${HOSTILE}`)]);
  const com = seg(0xfe, enc(`${HOSTILE}</text><svg onload=alert(1)>`));
  const dqt = seg(0xdb, [0, ...new Array(64).fill(1)]);
  const sof = seg(0xc0, [8, ...be16(30), ...be16(40), 1, 1, 0x11, 0]);
  const sos = seg(0xda, [1, 1, 0, 0, 63, 0]);
  return new Uint8Array([0xff, 0xd8, ...app1, ...com, ...dqt, ...sof, ...sos, 0, 0, 0xff, 0xd9]);
}

// What the app hands the report for a file named like an attack: the name as
// state.name keeps it (cleanText, see openFile in src/app.js).
const HOSTILE_NAME = `${HOSTILE}‮\u0000"'&;.jpg`;

async function hostileReport() {
  const info = await readFileInfo(hostileJpeg());
  const items = fileFindings(info, { w: 40, h: 30 });
  const canvases = fakeDom();
  renderReport(null, {
    name: cleanText(HOSTILE_NAME), w: 40, h: 30, hash: 'ab'.repeat(32), date: '2026-12-11 09:00:00 UTC', version: APP_VERSION, ids: [],
    summary: { status: 'lead', title: 'Worth a closer look', print: 'These are leads, not proof. Each finding below says where.' },
    cards: [{ id: 'file', status: 'lead', summary: 'Edited', items }],
  });
  return { info, items, page: canvases.at(-1) };
}

test('hostile EXIF, comment and file name reach the report only as drawn text', async () => {
  const { info, items, page } = await hostileReport();
  // The file really carries the attack, and the editor finding quotes it.
  assert.ok(info.exif.make.includes('<img'), 'make read');
  assert.ok(items.some((x) => (x.text || '').includes('<img')), 'a finding quotes the hostile software string');
  const all = page.texts.map((t) => t.text).join('\n');
  // Drawn as characters on a canvas: the markup shows as typed, nowhere parsed.
  assert.match(all, /<img/);
  assert.doesNotMatch(all, /&lt;|&amp;/, 'not turned into entities either');
  // No control or bidi override survives into the page (a reversed name or
  // sentence would mislead whoever reads the report).
  assert.doesNotMatch(all, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/);
  assert.ok(page.texts.some((t) => t.text.startsWith('<img src=x onerror=alert(1)>')), 'file name drawn in the footer');
});

test('the report path has no HTML sink and sends only the PNG', () => {
  const report = read('src/report.js');
  for (const sink of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'text/html', 'srcdoc']) {
    assert.ok(!report.includes(sink), `report.js uses ${sink}`);
  }
  const app = read('src/app.js');
  const slice = (head) => { const a = app.indexOf(head); assert.ok(a >= 0, head); return app.slice(a, app.indexOf('\n}\n', a)); };
  const build = slice('async function buildReport() {');
  assert.match(build, /page\.toBlob\(resolve, 'image\/png'\)/);
  assert.match(build, /filename: `\$\{baseName\(state\.name\)\}-photo-physics-report\.png`/);
  const share = slice('async function shareReport() {');
  // Only the file goes to the share sheet: no title or text carrying the name.
  assert.match(share, /const data = \{ files: \[new File\(\[r\.blob\], r\.filename, \{ type: 'image\/png' \}\)\] \};/);
  // The name the report prints was cleaned when the photo opened.
  assert.match(app, /state\.name = cleanText\(name\)\.replace\(\/\\s\+\/g, ' '\)\.trim\(\);/);
});

test('a hostile file name makes a plain download name', () => {
  for (const n of [HOSTILE_NAME, '../../etc/passwd', '<script>.png', 'a"b\'c&d.jpg', '‮gpj.exe']) {
    const b = baseName(n);
    assert.match(b, /^[\p{L}\p{N}\p{M}_.-]+$/u, `${JSON.stringify(n)} -> ${b}`);
    assert.ok(!b.startsWith('.'), b);
  }
});

test('the page is drawn in the light palette, with dark text on a light page', async () => {
  const { page } = await hostileReport();
  // The background is painted, not left transparent for a dark viewer to show through.
  assert.equal(page.rects[0].fill, '#f2f2f7');
  assert.ok(page.rects[0].w >= page.width && page.rects[0].h >= page.height);
  const lum = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  // Every word outside the photo's G labels is at least 3:1 on white and on the page.
  for (const t of page.texts.filter((x) => /^#[0-9a-f]{6}$/i.test(x.fill || '') && !/^G\d/.test(x.text))) {
    for (const bg of ['#ffffff', '#f2f2f7']) assert.ok(ratio(t.fill, bg) >= 3, `${t.text.slice(0, 20)} in ${t.fill} on ${bg}`);
  }
});

test('the footer says when, with which version, of which file, and that leads are not proof', async () => {
  const { page } = await hostileReport();
  const all = page.texts.map((t) => t.text).join('\n');
  const flat = all.replace(/\n/g, ' ');
  assert.match(flat, new RegExp(`Report made 2026-12-11 09:00:00 UTC with Photo Physics version ${APP_VERSION.replace(/\./g, '\\.')}`));
  assert.match(all, /SHA-256 of the file checked:/);
  assert.match(all, new RegExp(`(ab){16}`));
  assert.match(flat, /Leads are not proof\./);
  assert.match(all, /^https:\/\//m);
  // buildReport stamps the time in UTC, so a reader elsewhere is not misled.
  assert.match(read('src/app.js'), /date: `\$\{new Date\(\)\.toISOString\(\)\.replace\('T', ' '\)\.slice\(0, 19\)\} UTC`,/);
});

// ---------- printing the app page ----------
function block(src, head, from = 0) {
  const at = src.indexOf(head, from);
  assert.ok(at >= 0, `has ${head}`);
  let i = src.indexOf('{', at) + 1;
  const start = i;
  for (let depth = 1; depth; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
  }
  return src.slice(start, i - 1);
}
const tokens = (body) => Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

test('the app page printed from dark mode prints in the light palette', () => {
  const css = read('style.css');
  const at = css.indexOf('@media print {');
  assert.ok(at >= 0, 'style.css has a print block');
  assert.equal(css.indexOf('@media print {', at + 1), -1, 'one print block');
  // Last in the file, so it wins over the dark and high-contrast blocks.
  for (const q of ['@media (prefers-color-scheme: dark)', '@media (prefers-contrast: more)', '@media (max-width: 759px)']) {
    assert.ok(at > css.lastIndexOf(q), `print block after ${q}`);
  }
  const print = block(css, '@media print {');
  const root = block(print, ':root {');
  assert.match(root, /color-scheme: light;/);
  const light = tokens(block(css, ':root {'));
  const printed = tokens(root);
  const dark = tokens(block(block(css, '@media (prefers-color-scheme: dark) {'), ':root {'));
  for (const name of Object.keys(dark)) {
    assert.ok(name in printed, `print resets ${name}`);
    if (name.startsWith('--shadow')) assert.equal(printed[name], 'none', name);
    else assert.equal(printed[name], light[name], `${name} prints as in light mode`);
  }
  // The phone sheet's darker cards, set on .panel, step back too.
  assert.match(block(print, '.panel {'), /--card: #ffffff;/);
  // White glyphs on coloured discs keep their disc on paper.
  const exact = print.slice(0, print.indexOf('print-color-adjust: exact'));
  for (const sel of ['.sum-glyph', '.badge', '.step-mark']) assert.ok(exact.includes(sel), `${sel} prints its colour`);
  assert.match(print, /\.hint-pill, \.undo-pill, \.zoom, \.pwa-pill \{ display: none !important; \}/);
});
