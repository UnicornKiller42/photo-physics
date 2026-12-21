// A requested AI check says each of its stages once. On a device short of
// memory the worker reads each model back (model, prepare, running again), so
// a stage seen before is not said a second time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(start) {
  const i = app.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  return app.slice(i, app.indexOf('\n}\n', i) + 2);
}

function setup() {
  const said = [];
  const track = { setAttribute() {}, removeAttribute() {}, classList: { contains: () => false, toggle() {} } };
  const els = { aiBar: { style: {}, offsetWidth: 0 }, aiBarTrack: track, aiProgText: {} };
  const ai = { saidStage: '' };
  const run = new Function('$', 'STAGE_TEXT', 'ai', 'announce', 'document',
    `${slice('function aiProgress(p) {')}\nreturn aiProgress;`);
  const aiProgress = run((id) => els[id], (p) => `${p.stage}${p.cached === false ? ' download' : ''}`, ai, (t) => said.push(t), { querySelectorAll: () => [] });
  return { said, aiProgress };
}

test('a model read back for the second run does not say its stages again', () => {
  const { said, aiProgress } = setup();
  for (const p of [
    { stage: 'runtime' }, { stage: 'model', loaded: 1, total: 2, cached: true }, { stage: 'prepare' },
    { stage: 'infer', loaded: 0, total: 6 }, { stage: 'infer', loaded: 5, total: 6 },
    { stage: 'model', loaded: 1, total: 2, cached: true }, { stage: 'prepare' }, { stage: 'infer', loaded: 6, total: 6 },
  ]) aiProgress(p);
  assert.deepEqual(said, ['AI check: runtime', 'AI check: model', 'AI check: prepare', 'AI check: infer']);
});

test('a model stage that began from this device says so when it goes on to download', () => {
  const { said, aiProgress } = setup();
  for (const p of [
    { stage: 'runtime' }, { stage: 'model', loaded: 1, total: 4, cached: true },
    { stage: 'model', loaded: 2, total: 4, cached: false }, { stage: 'model', loaded: 3, total: 4, cached: false },
  ]) aiProgress(p);
  assert.deepEqual(said, ['AI check: runtime', 'AI check: model', 'AI check: model download']);
});
