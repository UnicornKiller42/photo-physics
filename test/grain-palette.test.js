// A GIF, or a PNG with a colour palette, holds at most 256 colours. Saving a
// photo that way replaces its grain with colour steps or dithering, so the
// grain check measured noise the file format made: a clean generated image
// saved as a dithered GIF read as "grain like a camera's", and a genuine
// photo saved as a GIF got outlined "odd areas" it does not have. The file
// reader now marks such files (info.palette) and the grain result becomes
// level 'none', why 'palette': no level, no blue squares, no odd area. app.js
// pieces are lifted from its source and run against stand-ins, as in
// grain-no-grain-lead.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { analyzeGrain, toGrayClip, paletteGrain, sigmaText } from '../src/grain.js';
import { readFileInfo } from '../src/metadata.js';
import { CHECKS } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { reportFindings } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function noise(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647; const u = s / 2147483647 || 1e-9;
    s = (s * 16807) % 2147483647; const v = s / 2147483647;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

// A clean "generated" sky: a soft blue gradient with grain of sigma 0.3.
const W = 646, H = 486;
function cleanSky() {
  const g = noise(7);
  const rgba = new Float64Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const t = (x + y) / (W + H);
      const o = (y * W + x) * 3;
      rgba[o] = 90 + 60 * t + 0.3 * g();
      rgba[o + 1] = 130 + 50 * t + 0.3 * g();
      rgba[o + 2] = 200 + 30 * t + 0.3 * g();
    }
  }
  return rgba;
}

// To RGBA bytes, each channel rounded, or snapped to steps of `step` levels
// with Floyd-Steinberg dithering, as a GIF encoder does with a small palette.
function toRgba(f, step = 0) {
  const out = new Uint8ClampedArray(W * H * 4);
  const e = Float64Array.from(f);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      for (let c = 0; c < 3; c++) {
        const i = (y * W + x) * 3 + c;
        const v = e[i];
        const q = step ? Math.max(0, Math.min(255, Math.round(v / step) * step)) : Math.round(v);
        out[(y * W + x) * 4 + c] = q;
        if (!step) continue;
        const err = v - q;
        if (x + 1 < W) e[i + 3] += (err * 7) / 16;
        if (y + 1 < H) {
          if (x > 0) e[i + 3 * W - 3] += (err * 3) / 16;
          e[i + 3 * W] += (err * 5) / 16;
          if (x + 1 < W) e[i + 3 * W + 3] += err / 16;
        }
      }
      out[(y * W + x) * 4 + 3] = 255;
    }
  }
  return out;
}

const measure = (rgba) => {
  const { gray, clip } = toGrayClip(rgba, W, H);
  return analyzeGrain(gray, W, H, clip);
};

function grainItems(grain, file = null) {
  const code = slice('const REGION_WHY =', '\n  return items;\n}\n');
  const run = new Function('state', 'sigmaText', 'BLOCK', `
    const joinList = (x) => x.join(', ');
    const groupBox = () => null;
    const lensItem = () => null;
    const grainBox = () => [0, 0, 1, 1];
    ${code}
    return autoItems();
  `);
  const state = { file, auto: { groups: [], linesFailed: true, horizon: { regions: [] }, grain }, autoStrict: null };
  return run(state, sigmaText, 32).filter((x) => x.check === 'grain');
}

function grainCard(grain) {
  const code = slice('function statRows(', '\n}\n') + slice('function renderGrainCard() {', '\n}\n');
  const keys = ['k-low', 'k-none', 'k-odd'].map((k) => ({ k, hidden: false, querySelector: (q) => (q === `.${k}` ? {} : null) }));
  const legend = { hidden: false, children: keys };
  const el = { textContent: '', kids: [], append(...k) { this.kids.push(...k); }, parentElement: { querySelector: (q) => (q === '.legend' ? legend : null) } };
  const document = { createElement: () => ({ textContent: '' }) };
  new Function('state', '$', 'document', 'sigmaText', `${code}\nrenderGrainCard();`)(
    { auto: { grain } }, () => el, document, sigmaText);
  const rows = {};
  for (let i = 0; i < el.kids.length; i += 2) rows[el.kids[i].textContent] = el.kids[i + 1].textContent || el.kids[i + 1].innerHTML.replace(/<span class="vh">.*?<\/span>|<[^>]+>/g, '');
  return { rows, legendHidden: legend.hidden };
}

// paletteCheck from app.js, run against a stand-in state.
function paletteCheck(state) {
  const code = slice('function paletteCheck() {', '\n}\n');
  new Function('state', 'paletteGrain', `${code}\npaletteCheck();`)(state, paletteGrain);
  return state;
}

test('the problem: a dithered 256-colour copy of a clean image reads as camera grain', () => {
  const sky = cleanSky();
  const full = measure(toRgba(sky));
  assert.equal(full.level, 'clean');
  // Steps of 6 levels per channel: 43^3 colours would be too many for one
  // palette, but an adaptive palette over a sky spends its 256 entries about
  // this finely, and dithering spreads the error as pixel noise.
  const gif = measure(toRgba(sky, 6));
  assert.equal(gif.level, 'grainy', `dithered copy measured σ ${sigmaText(gif.median)}`);
  assert.ok(gif.median > 1);
});

test('paletteGrain keeps nothing measured: no level, squares or odd areas', () => {
  const gr = measure(toRgba(cleanSky(), 6));
  gr.patches = [{ blocks: 6, x0: 0, y0: 0, x1: 3, y1: 2 }];
  const p = paletteGrain(gr);
  assert.equal(p.level, 'none');
  assert.equal(p.why, 'palette');
  assert.deepEqual(p.blocks, []);
  assert.deepEqual(p.patches, []);
  assert.equal(p.measured, 0);
  assert.equal(p.median, null);
  // The grid and the measuring scale are kept.
  assert.equal(p.cols, gr.cols);
  assert.equal(p.rows, gr.rows);
  assert.equal(paletteGrain(p), p);
  assert.equal(paletteGrain(null), null);
  // The measured result itself is left as it was.
  assert.equal(gr.level, 'grainy');
});

test('the Grain card, report row and Details say why, with no lead and no squares', () => {
  const gr = paletteGrain(measure(toRgba(cleanSky(), 6)));
  const items = grainItems(gr);
  assert.deepEqual(items.map((x) => x.key), ['level-none']);
  assert.equal(items[0].data.why, 'palette');
  assert.equal(items[0].data.squares, 0);
  assert.match(items[0].text, /^Grain: this file holds at most 256 colours, as GIF files and palette PNGs do\./);
  assert.doesNotMatch(items[0].text, /camera's|Lead:/);

  const card = plainCard('grain', items);
  assert.equal(card.summary, 'No grain to measure: the file holds at most 256 colours.');
  assert.match(card.body.join(' '), /colour steps or dithering/);
  assert.doesNotMatch(card.body.join(' '), /Blue squares|outlined/);

  const row = reportFindings([{ id: 'grain', ...CHECKS.grain, ...card, items }])[0];
  assert.equal(row.summary, card.summary);
  assert.doesNotMatch(JSON.stringify(row), /Lead:/);

  const { rows, legendHidden } = grainCard(gr);
  assert.equal(rows['Smooth areas'], 'not measured, the file holds at most 256 colours');
  assert.equal(rows['Typical grain'], '–');
  assert.equal(rows['Odd areas'], '–');
  assert.ok(legendHidden, 'no colour key, as nothing is drawn');
});

test('a palette file too small for the grid still gives the palette reason', () => {
  const gr = paletteGrain({ blocks: [], cols: 1, rows: 1, measured: 0, total: 0, colour: 0, clear: 0, median: null, level: 'none', patches: [], why: 'few' });
  assert.equal(grainItems(gr)[0].data.why, 'palette');
});

test('paletteCheck turns the grain result only for a palette file, whichever arrives last', () => {
  const measured = () => ({ blocks: [{ x: 0, y: 0, sigma: 2, mean: 120, slope: 0.5 }], cols: 10, rows: 10, measured: 1, total: 1, median: 2, level: 'grainy', patches: [], why: null });
  // The automatic checks first, the file's details later.
  const s1 = paletteCheck({ file: null, auto: { grain: measured() } });
  assert.equal(s1.auto.grain.level, 'grainy');
  s1.file = { format: 'gif', palette: true };
  paletteCheck(s1);
  assert.equal(s1.auto.grain.why, 'palette');
  // The file first, the checks later, or still running.
  assert.doesNotThrow(() => paletteCheck({ file: { palette: true }, auto: { running: true } }));
  assert.doesNotThrow(() => paletteCheck({ file: { palette: true }, auto: null }));
  // A full-colour file keeps its result.
  const s3 = paletteCheck({ file: { format: 'png', palette: false }, auto: { grain: measured() } });
  assert.equal(s3.auto.grain.level, 'grainy');
  // Both arrivals call it.
  assert.match(slice('function startAuto() {', '\n}\n'), /state\.auto = res;\n\s*paletteCheck\(\);/);
  assert.match(src, /state\.file = info;\n\s*paletteCheck\(\);/);
});

// ---------- the file reader ----------

const enc = (s) => [...Buffer.from(s, 'latin1')];
const be32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const chunk = (type, data) => [...be32(data.length), ...enc(type), ...data, 0, 0, 0, 0];

function png(depth, colour) {
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
  const rowBytes = 1 + Math.ceil((4 * channels * depth) / 8);
  const z = [...deflateSync(Buffer.alloc(4 * rowBytes))];
  return Uint8Array.from([
    0x89, ...enc('PNG\r\n\x1a\n'),
    ...chunk('IHDR', [...be32(4), ...be32(4), depth, colour, 0, 0, 0]),
    ...(colour === 3 ? chunk('PLTE', [0, 0, 0, 255, 255, 255]) : []),
    ...chunk('IDAT', z),
    ...chunk('IEND', []),
  ]);
}

test('the file reader marks GIFs and palette or low-bit grey PNGs as at most 256 colours', async () => {
  assert.equal((await readFileInfo(png(8, 3))).palette, true, 'palette PNG');
  assert.equal((await readFileInfo(png(4, 3))).palette, true, '4-bit palette PNG');
  assert.equal((await readFileInfo(png(4, 0))).palette, true, '4-bit grey PNG');
  assert.equal((await readFileInfo(png(8, 0))).palette, false, '8-bit grey PNG');
  assert.equal((await readFileInfo(png(16, 0))).palette, false, '16-bit grey PNG');
  assert.equal((await readFileInfo(png(8, 2))).palette, false, 'RGB PNG');
  assert.equal((await readFileInfo(png(16, 6))).palette, false, '16-bit RGBA PNG');

  // A 1 x 1 GIF89a with a two-colour global table.
  const gif = Uint8Array.from([
    ...enc('GIF89a'), 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255,
    0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0, 0x3b,
  ]);
  const g = await readFileInfo(gif);
  assert.equal(g.format, 'gif');
  assert.equal(g.palette, true);

  // A JPEG is never a palette file.
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  assert.ok(!(await readFileInfo(jpeg)).palette);
});
