import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const body = app.slice(app.indexOf('function drawAuto() {'), app.indexOf('\n}\n', app.indexOf('function drawAuto() {')));
const decl = body.match(/const line = [^\n]+;/)[0];
const lineFor = (state, a) => new Function('state', 'a', `${decl} return line;`)(state, a);

test('a detected horizon whose points sit too close together is not drawn', () => {
  const fitted = [0, 1, -300];
  assert.equal(lineFor({}, { horizon: { status: 'no-test', reason: 'weak-horizon', detail: 'too-close', line: fitted } }), null);
});

test('other detected horizons still draw, and the strict line wins', () => {
  const fitted = [0, 1, -300];
  const strict = [0, 1, -250];
  assert.equal(lineFor({}, { horizon: { status: 'ok', detail: null, line: fitted } }), fitted);
  assert.equal(lineFor({}, { horizon: { status: 'no-test', reason: 'weak-horizon', detail: 'not-square', line: fitted } }), fitted);
  assert.equal(lineFor({ autoStrict: { line: strict } }, { horizon: { detail: 'too-close', line: fitted } }), strict);
});
