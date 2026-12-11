// Compare page accessibility: choosing an area from the list switches the
// photo back to the differences, so the photo's description (labelCanvas,
// via compareCanvasText) must follow, not keep saying the other copy is shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareCanvasText } from '../src/compare.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

test('showCompareArea relabels the photo after leaving the other copy', () => {
  const code = slice('function showCompareArea(', '\n}\n');
  const state = {
    w: 100, h: 100,
    cmp: { show: 'other', sel: -1, busy: false, result: { kind: 'same', areas: [{ x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.2 }] } },
  };
  const labels = [];
  const buttons = [{ dataset: { cmp: 'diff' }, attrs: {} }, { dataset: { cmp: 'other' }, attrs: {} }];
  for (const b of buttons) b.setAttribute = (k, v) => { b.attrs[k] = v; };
  const env = {
    state,
    $: () => ({ querySelectorAll: () => buttons }),
    labelCanvas: () => labels.push(compareCanvasText(state.cmp)),
    zoomToBox: () => {},
    draw: () => {},
  };
  const fn = new Function(...Object.keys(env), `${code}\nreturn showCompareArea;`)(...Object.values(env));
  fn(0, false);
  assert.equal(state.cmp.show, 'diff');
  assert.equal(labels.length, 1, 'the photo is relabelled once');
  assert.doesNotMatch(labels[0], /other copy in its place/);
  assert.match(labels[0], /outlining/);
  assert.equal(buttons[0].attrs['aria-pressed'], 'true');
  assert.equal(buttons[1].attrs['aria-pressed'], 'false');
});
