// A smooth area of its own brightness fills its own brightness band, so the
// comparison with similar areas cannot call it odd. The Grain card used to
// say the blue squares "don't gather" and "no area stands out" while they
// formed one solid block. It now says there is such an area, that a sky or a
// wall can cause it, and leaves it as something to look at: a note, no lead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeGrain, grainResult, sigmaText } from '../src/grain.js';
import { plainCard } from '../src/cards.js';
import { overall } from '../src/plain.js';
import { reportFindings } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function grainCard(grain) {
  const a = src.indexOf('function autoItems() {'), end = '\n  return items;\n}\n';
  const code = src.slice(a, src.indexOf(end, a) + end.length);
  const run = new Function('state', 'sigmaText', `const PATCH_WHY = ''; const lensItem = () => null; const grainBox = () => null; ${code} return autoItems();`);
  const items = run({ auto: { groups: [], grain } }, sigmaText).filter((x) => x.check === 'grain');
  return { items, card: { id: 'grain', ...plainCard('grain', items), items } };
}

/** A 1280 x 960 grey picture with this grain and squares [x, y, side, level, grain or 0.2]. */
function picture(squares, grain = 3) {
  let s = 5;
  const u = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const g = new Float32Array(1280 * 960);
  for (let y = 0, i = 0; y < 960; y++) {
    for (let x = 0; x < 1280; x++, i++) {
      const q = squares.find(([x0, y0, d]) => x >= x0 && x < x0 + d && y >= y0 && y < y0 + d);
      const n = Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
      g[i] = Math.round(q ? q[3] + (q[4] ?? 0.2) * n : 128 + grain * n);
    }
  }
  return analyzeGrain(g, 1280, 960);
}

test('a solid smooth area at another brightness is said, as a note', () => {
  for (const [side, level] of [[320, 116], [256, 98], [480, 98]]) {
    const gr = picture([[322, 162, side, level]]);
    assert.equal(gr.level, 'grainy');
    assert.equal(gr.patches.length, 0, 'the comparison itself is unchanged');
    assert.equal(gr.smooth, 1);
    const { items, card } = grainCard(gr);
    const all = [card.summary, ...card.body].join(' ');
    assert.doesNotMatch(all, /no (large )?area stands out|don't gather/);
    assert.equal(card.summary, "Grain like a camera's, but one area has far less.");
    assert.match(all, /A smooth subject such as sky or a wall can cause this/);
    assert.match(all, /worth a look, not proof/);
    assert.equal(card.status, 'info');
    assert.notEqual(overall(items).status, 'lead');
    // The report and the copied text list the item's own words.
    assert.match(reportFindings([card])[0].detail[0], /One area has far less grain\. A smooth subject such as sky or a wall can cause this/);
  }
});

test('several such areas are counted', () => {
  const { items, card } = grainCard(picture([[65, 65, 256, 98], [705, 481, 256, 160]]));
  assert.equal(card.summary, "Grain like a camera's, but 2 areas have far less.");
  assert.match(items[0].text, /2 areas have far less grain/);
});

test('an area already outlined as a lead is not said twice', () => {
  const gr = picture([[322, 162, 256, 128]]);
  assert.equal(gr.patches.length, 1);
  const { items } = grainCard(gr);
  assert.deepEqual(items.map((x) => x.key), ['level-grainy', 'patch']);
  assert.doesNotMatch(items[0].text, /far less/);
});

test('scattered smooth blocks keep the text as it was', () => {
  // Every third block along a diagonal pattern has hardly any grain.
  const blocks = Array.from({ length: 600 }, (_, i) => ({ x: i % 30, y: Math.floor(i / 30) }))
    .map(({ x, y }) => ({ x, y, sigma: (x + 2 * y) % 5 ? 3 : 0.2, mean: 120, slope: 1 }));
  for (const gr of [grainResult(blocks, 30, 20, 600), picture([])]) {
    assert.equal(gr.smooth, 0);
    const { items, card } = grainCard(gr);
    assert.equal(card.summary, "Grain like a camera's. Generators and editors can add it too.");
    assert.match(card.body[0], /and no large area stands out\.$/);
    assert.match(items[0].text, /^Grain: smooth areas show grain like a camera's \(grain strength σ [\d.]+\)\.$/);
  }
  assert.match(grainCard(grainResult(blocks, 30, 20, 600)).card.body[1], /no large solid area of them has far less\.$/);
});

test('an area with some grain left is not said to have hardly any', () => {
  // All its squares are the paler blue, "little grain" in the legend.
  const gr = picture([[322, 162, 256, 98, 0.7]]);
  assert.equal(gr.smooth, 1);
  assert.ok(gr.blocks.every((b) => b.sigma >= 0.3));
  const { items, card } = grainCard(gr);
  assert.doesNotMatch([items[0].text, card.summary, card.body[0]].join(' '), /hardly any/);
  assert.match(card.summary, /one area has far less\.$/);
});

test('a solid blue area with nearly as much grain as the rest is not said not to gather', () => {
  const gr = picture([[322, 162, 256, 98, 0.7]], 1.5);
  assert.equal(gr.level, 'grainy');
  assert.equal(gr.smooth, 0);
  // The blue squares form one solid block of 8 by 8.
  const blue = gr.blocks.filter((b) => b.sigma < 1);
  assert.equal(blue.length, 64);
  for (const k of ['x', 'y']) assert.equal(new Set(blue.map((b) => b[k])).size, 8);
  const { card } = grainCard(gr);
  assert.doesNotMatch(card.body.join(' '), /gather/);
  assert.match(card.body[1], /no large solid area of them has far less\.$/);
});

/** 78 x 58 squares with grain; those `clean` picks have far less and a dark tone of their own. */
const strewn = (clean) => grainResult(Array.from({ length: 78 * 58 }, (_, i) => {
  const x = i % 78, y = Math.floor(i / 78), c = clean(x, y);
  const sigma = c ? 0.4 : 3;
  return { x, y, sigma, mean: c ? 25 : 125, slope: 0.28 * sigma + 0.1 };
}), 78, 58, 78 * 58);

test('squares strewn at random are not called solid areas', () => {
  let s = 12345;
  const u = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (const [share, most] of [[0.1, 0], [0.15, 0], [0.2, 1], [0.3, 3]]) {
    let said = 0;
    for (let i = 0; i < 20; i++) {
      const gr = strewn(() => u() < share);
      assert.equal(gr.level, 'grainy');
      if (gr.smooth) said++;
    }
    assert.ok(said <= most, `${share}: ${said} of 20 pictures`);
  }
});

test('an area is solid once it holds a full 3 by 3 block, whatever hangs on to it', () => {
  const box = (w, h) => (x, y) => x >= 20 && x < 20 + w && y >= 20 && y < 20 + h;
  assert.equal(strewn(box(3, 3)).smooth, 1);
  assert.equal(strewn((x, y) => box(3, 3)(x, y) || box(30, 1)(x, y)).smooth, 1);
  assert.equal(strewn(box(2, 30)).smooth, 0);
  // A ring has the width and height, but no full block.
  assert.equal(strewn((x, y) => box(3, 3)(x, y) && !(x === 21 && y === 21)).smooth, 0);
  const { card } = grainCard(strewn(box(2, 30)));
  assert.match(card.body[0], /and no large area stands out\.$/);
  assert.match(card.body[1], /no large solid area of them has far less\.$/);
});

test('a lead still needs only six touching squares', () => {
  // Same brightness as the rest, two squares wide.
  const blocks = strewn((x, y) => x >= 20 && x < 22 && y >= 20 && y < 23).blocks.map((b) => ({ ...b, mean: 125 }));
  const gr = grainResult(blocks, 78, 58, 78 * 58);
  assert.deepEqual(gr.patches, [{ blocks: 6, x0: 20, y0: 20, x1: 22, y1: 23 }]);
});
