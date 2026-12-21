// The lens bend k1 is shown to three decimals with its sign. A measured bend
// just below zero, such as -0.0003 from the fit between grid steps, read
// "−0.000": a barrel-side sign on a value that shows as none, in the Lens
// finding ("lens bend k1 −0.000 ± 0.004") and the Lens table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

const fmtK = new Function(`${slice('function fmtK(k) {', '\n}\n')}\nreturn fmtK;`)();

test('a bend that rounds to zero shows no minus sign', () => {
  for (const k of [-0.0003, -0.0004999, -0, 0, 0.0003]) assert.equal(fmtK(k), '+0.000', String(k));
});

test('other bends keep their sign and three decimals', () => {
  assert.equal(fmtK(-0.0005), '−0.001');
  assert.equal(fmtK(-0.0123), '−0.012');
  assert.equal(fmtK(0.0456), '+0.046');
  assert.equal(fmtK(-0.6), '−0.600');
  assert.equal(fmtK(0.6), '+0.600');
});

test('the Lens finding never says "−0.000"', () => {
  const lensItem = new Function('fmtK', `${slice('function lensItem(a) {', '\n}\n')}\nreturn lensItem;`)(fmtK);
  const a = { groups: [{}], lens: { k1: -0.0003, sigma: 0.004, lines: 9, chains: 12, measured: true, corrected: false, bow: 0.0001 } };
  const it = lensItem(a);
  assert.match(it.text, /lens bend k1 \+0\.000 ± 0\.004/);
  assert.doesNotMatch(it.text, /−0\.000/);
});
