// An analysis opened with no photo on screen loads the report module first.
// When that module does not arrive (offline, or Safari keeping a failed
// import), the hint says so and asks for a reload, as the examples do, rather
// than blaming the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODULE_ERROR } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const a = src.indexOf('async function loadAnalysisFile(file) {');
const code = src.slice(a, src.indexOf('\n}\n', a) + 3);

function make(loadReport) {
  const hints = [];
  const state = { img: null, anaRun: 0, fileRun: 0, pendingAnalysis: null, loadingOwn: false, auto: null };
  const fn = new Function('hints', 'state', 'loadReport', 'MODULE_ERROR', `
    const settledSeq = 1, loadSeq = 1, summaryHold = null, reportMod = null;
    const setHint = (t) => hints.push(t);
    const holdSummary = () => {}, releaseSummary = () => {}, analyze = () => {};
    const cleanText = (t) => t, clipText = (t) => t, isolate = (t) => t;
    ${code}
    return loadAnalysisFile;
  `)(hints, state, loadReport, MODULE_ERROR);
  return { fn, hints, state };
}

const file = { size: 100, text: async () => JSON.stringify({ format: 'photo-physics/1' }) };

test('an analysis opened while the report module is missing asks for a reload', async () => {
  const t = make(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
  await t.fn(file);
  assert.deepEqual(t.hints, [MODULE_ERROR]);
  assert.equal(t.state.pendingAnalysis, null);
});

test('with the module in, the analysis is kept for the next photo', async () => {
  const t = make(() => Promise.resolve({ parseAnalysis: () => ({ image: { name: 'a.jpg' } }) }));
  await t.fn(file);
  assert.equal(t.state.pendingAnalysis, file);
  assert.match(t.hints[0], /^Analysis kept\. Now open the photo it was made on: a\.jpg\.$/);
});
