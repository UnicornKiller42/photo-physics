// Two wording fixes: a reduced grain copy is never said as measured at 100%
// size, and an AI error that comes from the photo itself doesn't say "Try again".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { plainCard } from '../src/cards.js';
import { AI_ERRORS } from '../src/plain.js';
import { grainFit } from '../src/auto.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const START = 'const shrunk = gr.reduced';
// The line in autoItems (src/app.js) that turns the grain scale into a percentage.
function shrunkOf(gr) {
  assert.equal(src.split(START).length, 2, `${START} appears once`);
  const line = src.slice(src.indexOf(START)).split('\n')[0];
  return new Function('gr', `${line} return shrunk;`)(gr);
}

test('a photo just over 16 MP is never said as measured at 100% size', () => {
  const fit = grainFit(4032, 4000);
  assert.ok(fit.scale < 1 && fit.scale > 0.995, `scale ${fit.scale}`);
  const shrunk = shrunkOf({ reduced: true, scale: fit.scale });
  assert.equal(shrunk, 99);
  const c = plainCard('grain', [{ check: 'grain', key: 'level-fairly', status: 'info', data: { shrunk } }]);
  const text = [c.summary, ...c.body].join(' ');
  assert.doesNotMatch(text, /100% size/);
  assert.match(text, /measured at 99% size/);
});

test('other reduced copies keep their rounded percentage, and full size says none', () => {
  assert.equal(shrunkOf({ reduced: true, scale: 0.5 }), 50);
  assert.equal(shrunkOf({ reduced: true, scale: 0.984 }), 98);
  assert.equal(shrunkOf({ reduced: false, scale: 1 }), null);
});

test('the AI card says "on this photo" when the photo could not be prepared', () => {
  const c = plainCard('ai', [{ check: 'ai', key: 'error', status: 'info' }], { aiError: AI_ERRORS.image });
  assert.equal(c.summary, "Couldn't run on this photo.");
  assert.deepEqual(c.body, [AI_ERRORS.image]);
});

test('every other AI error still says "Try again."', () => {
  for (const code of ['network', 'http', 'incomplete', 'memory', 'runtime', 'failed']) {
    const c = plainCard('ai', [{ check: 'ai', key: 'error', status: 'info' }], { aiError: AI_ERRORS[code] });
    assert.equal(c.summary, "Couldn't run. Try again.", code);
  }
  assert.equal(plainCard('ai', [{ check: 'ai', key: 'error', status: 'info' }]).summary, "Couldn't run. Try again.");
});
