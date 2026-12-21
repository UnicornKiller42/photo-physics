// The Grain detail's "Smooth areas" row gives the same reason as the Grain
// card when nothing could be measured: too dark or too bright, too small, or
// too few smooth areas. app.js pieces are lifted from its source and run
// against stand-ins, as in grain-inputs.test.js.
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

function noise(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647; const u = s / 2147483647 || 1e-9;
    s = (s * 16807) % 2147483647; const v = s / 2147483647;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

function image(w, h, f) {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = Math.max(0, Math.min(255, Math.round(f(x, y))));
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

function smoothRow(grain) {
  const code = slice('function statRows(el, rows) {', '\n}\n') + '\n' + slice('function renderGrainCard() {', '\n}\n');
  const el = { textContent: '', kids: [], append(...k) { this.kids.push(...k); } };
  const document = { createElement: () => ({ textContent: '' }) };
  new Function('state', '$', 'document', 'sigmaText', `${code}\nrenderGrainCard();`)(
    { auto: { grain } }, () => el, document, sigmaText);
  for (let i = 0; i < el.kids.length; i += 2) if (el.kids[i].textContent === 'Smooth areas') return el.kids[i + 1].textContent;
  assert.fail('no Smooth areas row');
}

const W = 646, H = 486;
const cases = [
  ['blown out', 'clipped', analyzeGrain(image(W, H, () => 255), W, H), /too dark or too bright/, 'Too dark or too bright to measure.'],
  ['nearly black', 'clipped', analyzeGrain(image(W, H, (() => { const g = noise(3); return () => 5 + g() * 2; })()), W, H), /too dark or too bright/, 'Too dark or too bright to measure.'],
  ['tiny', 'small', analyzeGrain(new Float32Array(100 * 100).fill(128), 100, 100), /too small/, 'Too small to measure.'],
];

for (const [name, why, gr, row, summary] of cases) {
  test(`the Smooth areas row agrees with the Grain card on a ${name} image`, () => {
    assert.equal(gr.level, 'none');
    const items = grainItems(gr);
    assert.equal(items[0].data.why, why);
    assert.equal(plainCard('grain', items).summary, summary);
    const v = smoothRow(gr);
    assert.match(v, row);
    assert.ok(!/too few/.test(v), `"${v}" should not say too few`);
  });
}

test('a textured image still says too few smooth areas in the row', () => {
  const g = noise(5);
  const gr = analyzeGrain(image(W, H, (x, y) => 128 + 60 * Math.sin(x / 2) * Math.sin(y / 3) + g()), W, H);
  assert.equal(gr.level, 'none');
  assert.equal(grainItems(gr)[0].data.why, 'texture');
  assert.equal(smoothRow(gr), 'too few to measure');
});
