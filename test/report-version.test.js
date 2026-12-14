// The report image names the app version that made it: src/version.js holds
// it, src/app.js passes it to the report, and the offline shell and the
// preloads carry the new module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_VERSION } from '../src/version.js';
import { renderReport } from '../src/report.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('APP_VERSION is a release date, with an optional same-day number', () => {
  assert.match(APP_VERSION, /^\d{4}-\d{2}-\d{2}(\.\d+)?$/);
  assert.ok(!Number.isNaN(Date.parse(APP_VERSION.slice(0, 10))));
});

test('buildReport passes APP_VERSION to the report, imported statically', () => {
  const app = read('src/app.js');
  assert.match(app, /^import \{ APP_VERSION \} from '\.\/version\.js';$/m);
  const a = app.indexOf('async function buildReport() {');
  const body = app.slice(a, app.indexOf('\n}\n', a));
  const from = body.indexOf('renderReport(figure, {');
  const call = body.slice(from, body.indexOf('});', from));
  assert.match(call, /^ +version: APP_VERSION,$/m);
});

test('the offline shell and the preloads list src/version.js', () => {
  assert.match(read('sw.js'), /^ {2}'src\/version\.js',$/m);
  assert.match(read('index.html'), /<link rel="modulepreload" href="src\/version\.js">/);
});

test('the page footer says the report was made with this version', () => {
  const texts = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: String(s).length * 18 });
          if (k === 'fillText') return (text) => texts.push(text);
          return () => {};
        },
        set(t, k, v) { t[k] = v; return true; },
      });
      return cv;
    },
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  renderReport(null, {
    name: 'photo.jpg', w: 40, h: 30, hash: null, date: '2026-12-11 08:00:00 UTC', ids: [], cards: [],
    summary: { status: 'ok', title: 'Nothing found', sub: '' }, version: APP_VERSION,
  });
  assert.ok(texts.join(' ').includes(`Report made 2026-12-11 08:00:00 UTC with Photo Physics version ${APP_VERSION}`));
});
