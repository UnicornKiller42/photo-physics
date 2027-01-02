// A file with many long metadata rows: the report wraps only the text it can
// show, so the page is quick to build and keeps its footer. Drawn on a
// stand-in canvas that measures every character as 18 px.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderReport, wrapRich, MAX_PAGE_PIXELS } from '../src/report.js';

function fakeDom(counter) {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => { counter.n++; return { width: String(s).length * 18 }; };
          if (k === 'fillText') return (text) => cv.texts.push(text);
          return () => {};
        },
        set(t, k, v) { t[k] = v; return true; },
      });
      canvases.push(cv);
      return cv;
    },
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return canvases;
}

test('60 rows of 1000 characters give a capped page quickly, with few measurements', () => {
  const counter = { n: 0 };
  const canvases = fakeDom(counter);
  const items = Array.from({ length: 60 }, (_, i) => ({ status: 'info', text: `${i} ${'x'.repeat(1000)}` }));
  const t0 = performance.now();
  renderReport(null, {
    name: 'photo.jpg', w: 4000, h: 3000, hash: null, date: '', ids: [],
    summary: { status: 'info', title: 'Metadata', sub: '' }, cards: [{ id: 'file', status: 'info', summary: 'Metadata', items }],
  });
  const ms = performance.now() - t0;
  const page = canvases.at(-1);
  assert.ok(page.width * page.height <= MAX_PAGE_PIXELS);
  assert.ok(page.texts.some((t) => t.endsWith(' …')), 'cut rows end in an ellipsis');
  // A line's words are drawn as one run between chips.
  assert.match(page.texts.join(''), /…and 48 more not shown\./);
  assert.ok(page.texts.some((t) => t.startsWith('https://')), 'footer kept');
  // Wrapping everything on every layout took about 370,000 measurements.
  assert.ok(counter.n < 60000, `${counter.n} measurements`);
  assert.ok(ms < 10000, `${Math.round(ms)} ms`); // the count above is the real guard
});

test('wrapRich with maxLines gives the first lines of the full wrap', () => {
  const g = { font: '', measureText: (s) => ({ width: String(s).length * 10 }) };
  const f = { size: 16, chip: 14 };
  for (const text of ['S1, word '.repeat(60), 'y'.repeat(500), `(S2) ${'z'.repeat(90)} S1.`]) {
    const all = JSON.stringify(wrapRich(g, text, 200, ['S1', 'S2'], f));
    for (const n of [1, 2, 3]) {
      const cut = wrapRich(g, text, 200, ['S1', 'S2'], f, n);
      assert.ok(cut.length <= n);
      assert.deepEqual(cut, JSON.parse(all).slice(0, n));
    }
  }
});
