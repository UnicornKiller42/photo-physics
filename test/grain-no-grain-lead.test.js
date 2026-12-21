// When the grain check finds no measurable grain (level 'none'), it names no
// odd area either: an area can only have far less grain than the rest when
// the rest has some. The card, the report row and the print text all agree.
// The card also says what the blue squares the Grain view still paints are,
// and the colour key in Details lists only what is drawn. app.js pieces are
// lifted from its source and run against stand-ins, as in
// grain-stats-why.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeGrain, findPatches, sigmaText } from '../src/grain.js';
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

const W = 646, H = 486;
function image(f) {
  const g = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = Math.max(0, Math.min(255, Math.round(f(x, y))));
  return g;
}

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

// renderGrainCard against a stand-in <dl> with the colour key after it.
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
  const shown = legend.hidden ? [] : keys.filter((x) => !x.hidden).map((x) => x.k);
  return { rows, shown };
}

// Left: a large perfectly flat area at 60. Right: a grainy area at 200 with
// a 3 x 3 block flat square in it, which by itself would read as an odd area.
// Most measured blocks are flat, so there is no grain to measure.
const flatWithSquare = (() => {
  const g = noise(11);
  return image((x, y) => {
    if (x < 1 + 12 * 32) return 60;
    const inSquare = x >= 1 + 14 * 32 && x < 1 + 17 * 32 && y >= 1 + 5 * 32 && y < 1 + 8 * 32;
    return inSquare ? 200 : 200 + 2 * g();
  });
})();

test('no measurable grain names no odd area, though the blocks alone would', () => {
  const gr = analyzeGrain(flatWithSquare, W, H);
  assert.equal(gr.level, 'none');
  assert.equal(gr.why, 'flat');
  assert.ok(findPatches(gr.blocks).length > 0, 'the image does hold a clean square among grainy blocks');
  assert.deepEqual(gr.patches, []);

  const items = grainItems(gr);
  assert.deepEqual(items.map((x) => x.key), ['level-none']);
  assert.ok(items[0].data.squares > 0);

  const card = plainCard('grain', items);
  assert.equal(card.summary, 'No grain to measure: the smooth areas are flat or smoothly shaded.');
  assert.match(card.body.join(' '), /Blue squares on the photo mark the smooth areas with little or no grain; the bright ones have almost none\./);
  assert.doesNotMatch(card.body.join(' '), /outlined|much less grain/);

  // The report row says what the card says, with no lead under it.
  const row = reportFindings([{ id: 'grain', ...CHECKS.grain, ...card, items }])[0];
  assert.equal(row.summary, card.summary);
  assert.doesNotMatch(JSON.stringify(row), /Lead:/);

  const { rows, shown } = grainCard(gr);
  assert.equal(rows['Smooth areas'], 'flat or smoothly shaded, no grain');
  assert.equal(rows['Odd areas'], '–');
  assert.ok(shown.includes('k-none'));
  assert.ok(!shown.includes('k-odd'));
});

test('a stored no-grain result with patches still gives no lead', () => {
  // As grainResult gave before it dropped them.
  const blocks = Array.from({ length: 40 }, (_, i) => ({ x: i % 20, y: Math.floor(i / 20), sigma: 0, mean: 120 }));
  const gr = { blocks, cols: 20, rows: 2, measured: 40, total: 40, colour: 0, median: 0, level: 'none', why: 'flat', patches: [{ blocks: 6, x0: 0, y0: 0, x1: 3, y1: 2 }] };
  const items = grainItems(gr);
  assert.ok(!items.some((x) => x.key === 'patch'));
  assert.equal(grainCard(gr).rows['Odd areas'], '–');
});

test('other no-grain reasons explain the squares in their own words', () => {
  const blocks = [{ x: 0, y: 0, sigma: 0.5, mean: 120 }];
  const gr = { blocks, cols: 20, rows: 15, measured: 1, total: 300, colour: 0, median: 0.5, level: 'none', why: 'few', patches: [] };
  const items = grainItems(gr);
  assert.equal(items[0].data.why, 'texture');
  assert.equal(items[0].data.squares, 1);
  const body = plainCard('grain', items).body.join(' ');
  assert.match(body, /Blue squares on the photo mark the few smooth areas that could be measured/);
  // Nothing drawn, nothing said.
  const none = grainItems({ ...gr, blocks: [], measured: 0, median: null });
  assert.equal(none[0].data.squares, 0);
  assert.doesNotMatch(plainCard('grain', none).body.join(' '), /Blue squares/);
});

test('the colour key lists only what the Grain view draws', () => {
  const grainy = (() => { const g = noise(7); return image(() => 128 + 2 * g()); })();
  const gr = analyzeGrain(grainy, W, H);
  assert.equal(gr.level, 'grainy');
  assert.ok(gr.blocks.every((b) => b.sigma >= 1), 'no block is drawn');
  assert.deepEqual(grainCard(gr).shown, []);
  const low = { ...gr, blocks: [...gr.blocks, { x: 0, y: 0, sigma: 0.6, mean: 128 }] };
  assert.deepEqual(grainCard(low).shown, ['k-low']);
  const odd = { ...low, patches: [{ blocks: 6, x0: 0, y0: 0, x1: 3, y1: 2 }] };
  assert.deepEqual(grainCard(odd).shown, ['k-low', 'k-odd']);
  // Before any photo, nothing.
  assert.deepEqual(grainCard(null).shown, []);
});
