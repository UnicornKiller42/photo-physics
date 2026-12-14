// On iOS the report page canvas, made right after the large figure, is the one
// most likely to get no 2D context once canvas memory runs out. renderReport
// then throws; buildReport must still free the figure, or that memory stays
// taken and every later save fails too. The buildReport piece is lifted from
// src/app.js and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const a = src.indexOf('async function buildReport() {');
const code = src.slice(a, src.indexOf('\n}\n', a) + 3);

async function attempt(renderReport) {
  const figure = { width: 1200, height: 900 };
  const released = [];
  const state = { img: {}, fileRun: 1, name: 'big.jpg', w: 8000, h: 6000, hashPromise: Promise.resolve('h') };
  const run = new Function('env', `
    const { state, reportMod, renderFigure, releaseCanvas } = env;
    const checking = () => false;
    const cardsModel = () => ({ items: [], cards: [] });
    const summaryOf = () => ({ title: 't' });
    const reportKey = () => ({ text: 'k' });
    const currentIds = () => [];
    const APP_VERSION = 'test';
    ${code}
    return buildReport;
  `);
  const buildReport = run({
    state,
    reportMod: { renderReport, figureChecks: () => [], baseName: () => 'big' },
    renderFigure: () => figure,
    releaseCanvas: (cv) => { released.push(cv); },
  });
  let error = null;
  let result = null;
  try { result = await buildReport(); } catch (e) { error = e; }
  return { error, result, figure, released };
}

test('a report page with no context still frees the figure', async () => {
  const out = await attempt(() => { throw new TypeError("null is not an object (evaluating 'g.fillStyle')"); });
  assert.ok(out.error, 'the save is told it failed');
  assert.ok(out.released.includes(out.figure), 'the large figure canvas is freed at once');
});

test('a report that draws frees the figure and the page once', async () => {
  const page = { toBlob: (cb) => cb('png') };
  const out = await attempt(() => page);
  assert.equal(out.error, null);
  assert.equal(out.result.blob, 'png');
  assert.equal(out.released.filter((c) => c === out.figure).length, 1);
  assert.ok(out.released.includes(page));
});
