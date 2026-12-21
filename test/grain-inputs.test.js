// The Grain check on awkward real inputs: blown skies beside grainy walls,
// very dark or white images, tiny images, very large photos the pass shrinks,
// and sigma values next to a level's threshold. The app.js pieces are lifted
// from its source and run against stand-ins, as in finding-reframe.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeGrain, sigmaText } from '../src/grain.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// A seeded Gaussian, so every run sees the same grain.
function noise(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647; const u = s / 2147483647 || 1e-9;
    s = (s * 16807) % 2147483647; const v = s / 2147483647;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

/** An 8-bit grey image, f(x, y) clipped and rounded as a decoder would. */
function image(w, h, f) {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = Math.max(0, Math.min(255, Math.round(f(x, y))));
  return g;
}

// autoItems with only the grain result set, as after a failed line pass.
function grainItems(grain) {
  const code = slice('const REGION_WHY =', '\n  return items;\n}\n');
  const run = new Function('state', 'sigmaText', 'BLOCK', `
    const joinList = (x) => x.join(', ');
    const groupBox = () => null;
    const lensItem = () => null;
    const grainBox = () => [0, 0, 1, 1];
    ${code}
    return autoItems();
  `);
  const state = { auto: { groups: [], linesFailed: true, horizon: { regions: [] }, grain }, autoStrict: null };
  return run(state, sigmaText, 32).filter((x) => x.check === 'grain');
}

// renderGrainCard against a stand-in <dl>; returns its rows as [term, value].
function grainStats(grain) {
  const code = slice('function statRows(el, rows) {', '\n}\n') + '\n' + slice('function renderGrainCard() {', '\n}\n');
  const el = { textContent: '', kids: [], append(...k) { this.kids.push(...k); } };
  const document = { createElement: () => ({ textContent: '' }) };
  new Function('state', '$', 'document', 'sigmaText', `${code}\nrenderGrainCard();`)(
    { auto: { grain } }, () => el, document, sigmaText);
  const rows = [];
  for (let i = 0; i < el.kids.length; i += 2) rows.push([el.kids[i].textContent, el.kids[i + 1].textContent]);
  return Object.fromEntries(rows);
}

test('blown sky over a grainy wall does not read as a clean, pasted strip', () => {
  // Blown sky (255) down to row 247, which cuts block row 7 two thirds of the
  // way down; a grainy wall at 200 below it; a bright grainy area at 236 top
  // left gives blocks of the same brightness to compare with. The straddling
  // blocks have a mean of 238 and only a third of the wall's grain, all of it
  // from the wall: no part of the picture has less grain than the camera left.
  const W = 646, H = 486, g = noise();
  const img = image(W, H, (x, y) => {
    if (y < 1 + 32 * 7 + 22) return x < 320 && y < 128 ? 236 + g() * 2 : 255;
    return 200 + g() * 2;
  });
  const r = analyzeGrain(img, W, H);
  assert.equal(r.level, 'grainy');
  assert.deepEqual(r.patches, [], 'no odd area along the edge of the blown sky');
  assert.ok(!r.blocks.some((b) => b.y === 7), 'blocks that are mostly blown out are not measured');
});

test('a block with a small blown part is still measured', () => {
  // A blown strip a few pixels tall at the top of each block row leaves most
  // of the block grainy: it stays in the count.
  const W = 646, H = 486, g = noise(11);
  const img = image(W, H, (x, y) => ((y - 1) % 32 < 4 ? 255 : 150 + g() * 2));
  const r = analyzeGrain(img, W, H);
  assert.equal(r.total, r.cols * r.rows);
});

test('sigma is shown rounded down, so it never shows the next level\'s threshold', () => {
  assert.equal(sigmaText(0.996), '0.99');
  assert.equal(sigmaText(0.499), '0.49');
  assert.equal(sigmaText(0.29), '0.29');
  assert.equal(sigmaText(1), '1.00');
  assert.equal(sigmaText(0), '0.00');
  // "Fairly clean" with a median just under 1 used to read "σ 1.0", the same
  // number an ordinary grainy photo shows, and the stats row said σ 0.96.
  const blocks = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0, sigma: 0.96, mean: 120 }));
  const gr = { blocks, cols: 20, rows: 1, measured: 20, total: 20, median: 0.96, level: 'low', patches: [] };
  const [lvl] = grainItems(gr);
  assert.equal(lvl.key, 'level-fairly');
  assert.match(lvl.text, /σ 0\.96\)/);
  assert.equal(grainStats(gr)['Typical grain'], 'σ 0.96');
});

test('an image that is nearly all black or blown out says so, not that it lacks smooth areas', () => {
  const W = 646, H = 486, g = noise(3);
  for (const img of [image(W, H, () => 255), image(W, H, () => 5 + g() * 2)]) {
    const gr = analyzeGrain(img, W, H);
    assert.equal(gr.level, 'none');
    const items = grainItems(gr);
    assert.equal(items[0].data.why, 'clipped');
    assert.match(items[0].text, /too dark or too bright/);
    const card = plainCard('grain', items);
    assert.equal(card.summary, 'Too dark or too bright to measure.');
    assert.ok(!/too few of them/.test(card.body.join(' ')));
  }
});

test('an image too small for eight blocks says it is too small', () => {
  const gr = analyzeGrain(new Float32Array(100 * 100).fill(128), 100, 100);
  assert.equal(gr.level, 'none');
  const items = grainItems(gr);
  assert.equal(items[0].data.why, 'small');
  assert.equal(plainCard('grain', items).summary, 'Too small to measure.');
  // A textured photo still gets the usual words.
  const W = 646, H = 486, g = noise(5);
  const busy = analyzeGrain(image(W, H, (x, y) => 128 + 60 * Math.sin(x / 2) * Math.sin(y / 3) + g()), W, H);
  assert.equal(busy.level, 'none');
  const words = plainCard('grain', grainItems(busy));
  assert.equal(words.summary, 'Too few smooth areas to measure.');
});

test('the share of smooth areas counts the blown-out part of the image', () => {
  // Top half blown out, bottom half a smooth grainy wall: half the image is
  // measured, not all of it.
  const W = 646, H = 486, g = noise(9);
  const gr = analyzeGrain(image(W, H, (x, y) => (y < 240 ? 255 : 120 + g() * 2)), W, H);
  assert.equal(gr.level, 'grainy');
  const share = parseInt(grainStats(gr)['Smooth areas'], 10);
  assert.ok(share > 40 && share < 55, `${share}%`);
});

test('a grainy photo explains the blue squares the Grain view still draws', () => {
  const blocks = [...Array.from({ length: 30 }, (_, i) => ({ x: i, y: 0, sigma: 1.6, mean: 120 })), { x: 0, y: 1, sigma: 0.7, mean: 120 }];
  const gr = { blocks, cols: 30, rows: 2, measured: 31, total: 60, median: 1.6, level: 'grainy', patches: [] };
  const items = grainItems(gr);
  assert.equal(items[0].data.squares, 1);
  assert.match(plainCard('grain', items).body.join(' '), /Blue squares/);
  // None drawn, none mentioned.
  const none = grainItems({ ...gr, blocks: blocks.slice(0, 30), measured: 30 });
  assert.ok(!/Blue squares/.test(plainCard('grain', none).body.join(' ')));
});

test('a clean result from a photo the pass shrank says it was shrunk', () => {
  const blocks = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0, sigma: 0.7, mean: 120 }));
  const gr = { blocks, cols: 20, rows: 1, measured: 20, total: 20, median: 0.7, level: 'low', patches: [], reduced: true, scale: 0.577 };
  const items = grainItems(gr);
  assert.match(items[0].text, /measured at 58% size/);
  assert.match(plainCard('grain', items).body.join(' '), /measured at 58% size, and shrinking smooths some grain away/);
  const full = grainItems({ ...gr, reduced: false, scale: 1 });
  assert.ok(!/measured at/.test(plainCard('grain', full).body.join(' ')));
});
