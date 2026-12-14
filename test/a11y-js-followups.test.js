// Accessibility follow-ups on the JS side: the hint pill reaches screen
// readers once, the AI progress bar has a value only while determinate, and
// both shadow-kind buttons advertise the A key that toggles between them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function slice(start) {
  const i = app.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = app.indexOf('\n}\n', i);
  return app.slice(i, j + 2);
}

test('setHint speaks through announce(), so #hint is not a second live region', () => {
  const fn = slice('function setHint(text, said = \'\') {');
  assert.match(fn, /announce\(/);
  const tag = html.match(/<p[^>]*id="hint"[^>]*>/)[0];
  assert.doesNotMatch(tag, /aria-live|role="(status|alert)"/);
});

function fakeTrack() {
  const attrs = new Map();
  const cls = new Set();
  return {
    attrs,
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    classList: { contains: (c) => cls.has(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) },
  };
}

test('aiProgress sets value, min and max while determinate and drops the value while indeterminate', () => {
  const track = fakeTrack();
  const els = { aiBar: { style: {}, offsetWidth: 0 }, aiBarTrack: track, aiProgText: {} };
  const run = new Function('$', 'STAGE_TEXT', 'ai', 'announce', 'document',
    `${slice('function aiProgress(p) {')}\nreturn aiProgress;`);
  const aiProgress = run((id) => els[id], (p) => p.stage, { saidStage: 'quiet' }, () => {}, { querySelectorAll: () => [] });

  aiProgress({ stage: 'model', loaded: 25, total: 100 });
  assert.equal(track.attrs.get('aria-valuenow'), '25');
  assert.equal(track.attrs.get('aria-valuemin'), '0');
  assert.equal(track.attrs.get('aria-valuemax'), '100');

  aiProgress({ stage: 'infer' });
  assert.equal(track.attrs.has('aria-valuenow'), false);
  assert.ok(track.attrs.get('aria-valuetext'));
});

test('the A key toggles both shadow kinds, and both buttons say so', () => {
  assert.match(app, /key === 'a' && ui\.mark && state\.mode === 'shadow'\) \{\s*setShadowKind\(state\.shadowKind === 'cast' \? 'attached' : 'cast'\)/);
  for (const [kind, label] of [['cast', 'Cast'], ['attached', 'Attached']]) {
    const tag = html.match(new RegExp(`<button[^>]*data-kind="${kind}"[^>]*>`))[0];
    assert.match(tag, /aria-keyshortcuts="A"/, kind);
    assert.match(tag, new RegExp(`title="${label} \\(A\\)"`), kind);
  }
});
