// Report page drawing at the edges: a grain label at the photo's edge stays on
// the photo, a cut row's ellipsis stays in the text column, long or
// unbreakable names of any script stay on the page, and the footer can say
// which version of the app made the report. Drawn on a stand-in canvas that
// measures every character (grapheme) as 18 px.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderReport, MAX_PAGE_PIXELS } from '../src/report.js';
import { graphemes } from '../src/plain.js';

const CH = 18;
const width = (s) => graphemes(String(s)).length * CH;

// Every canvas gets its own recording context; the page is the last one made.
function fakeDom() {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], images: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: width(s) });
          if (k === 'fillText') return (text, x, y) => cv.texts.push({ text, x, y, font: t.font });
          if (k === 'drawImage') return (img, x, y, w, h) => cv.images.push({ img, x, y, w, h });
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

const meta = (extra = {}) => ({
  name: 'photo.jpg', w: 4000, h: 3000, hash: null, date: '2026-12-10 12:00:00 UTC', ids: [],
  summary: { status: 'lead', title: 'Worth a closer look', sub: '' }, cards: [], ...extra,
});

// The page's text edge (M + PAD) and the right end of its text column.
const X = 84;
const RIGHT = 1080 - 40 - 44;

test('a grain label at the top or right edge of the photo is drawn on the photo, not clipped off', () => {
  for (const box of [[1, 1, 800, 800], [3990, 1500, 4000, 1600], [0, 2990, 50, 3000]]) {
    const canvases = fakeDom();
    const figure = { width: 1000, height: 750 };
    const cards = [{ id: 'grain', status: 'lead', items: [{ key: 'patch', status: 'lead', box, text: 'Lead: one smooth area' }] }];
    renderReport(figure, meta({ cards }));
    const page = canvases.at(-1);
    const f = page.images.find((d) => d.img === figure);
    const l = page.texts.find((t) => t.text === 'G1');
    assert.ok(l, 'G1 drawn');
    // The label's 32 px plate starts 8 px left of the text and 24 px above its baseline.
    const plate = { x: l.x - 8, y: l.y - 24, w: width('G1') + 16, h: 32 };
    assert.ok(plate.y >= f.y && plate.y + plate.h <= f.y + f.h, `label inside vertically for ${box}: ${plate.y} in ${f.y}..${f.y + f.h}`);
    assert.ok(plate.x >= f.x && plate.x + plate.w <= f.x + f.w, `label inside horizontally for ${box}`);
  }
});

test('a row cut short for a crowded page ends in an ellipsis that stays in the text column', () => {
  const canvases = fakeDom();
  // Many rows of one unbreakable string each (a hash or software string), so
  // the page must cut rows and lines to stay under Safari's limit.
  const items = Array.from({ length: 30 }, (_, i) => ({ status: 'info', text: `${'x'.repeat(700)}${i}` }));
  const cards = [{ id: 'file', status: 'info', summary: 'Metadata', items }];
  renderReport(null, meta({ cards }));
  const page = canvases.at(-1);
  assert.ok(page.width * page.height <= MAX_PAGE_PIXELS);
  const detail = page.texts.filter((t) => /\b34px\b/.test(t.font || ''));
  assert.ok(detail.some((t) => t.text.endsWith(' …')), 'a cut row ends in an ellipsis');
  // Runs of a line are drawn left to right; the line's right end is the
  // furthest any of its runs reaches.
  for (const t of detail) assert.ok(t.x + width(t.text) <= RIGHT, `"${t.text.slice(0, 12)}" at ${t.x} ends past ${RIGHT}`);
  // The footer is still on the page.
  assert.ok(page.texts.some((t) => t.text.startsWith('https://')));
});

test('long names without spaces, in any script or with emoji, stay inside the page and whole', () => {
  const names = [
    `${'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen'.repeat(3)}.jpg`,
    `${'東京駅の夜景写真'.repeat(20)}.png`,
    `${'صورة'.repeat(40)} final.jpg`,
    `${'👨‍👩‍👧‍👦🏳️‍🌈'.repeat(40)}-IMG_1234.heic`,
    `https://example.com/${'a/'.repeat(80)}photo.jpg`,
  ];
  for (const name of names) {
    const canvases = fakeDom();
    renderReport({ width: 1000, height: 750 }, meta({ name }));
    const page = canvases.at(-1);
    for (const t of page.texts) {
      assert.ok(t.x >= 0 && t.x + width(t.text) <= RIGHT, `"${t.text.slice(0, 20)}…" overflows for ${name.slice(0, 20)}`);
      // No line starts or ends inside an emoji or a surrogate pair.
      assert.equal(t.text, t.text.toWellFormed ? t.text.toWellFormed() : t.text);
    }
    const nameLines = page.texts.filter((t) => /^600 32px/.test(t.font || '') && !t.text.startsWith('https://unicornkiller42'));
    assert.ok(nameLines.length >= 1 && nameLines.length <= 2, `name on at most two lines: ${nameLines.length}`);
    // The end of the name, which tells files apart, is kept.
    const tail = graphemes(name).slice(-8).join('');
    assert.ok(nameLines.map((t) => t.text).join(' ').endsWith(tail), `tail kept for ${name.slice(0, 20)}`);
  }
});

test('the footer names the app version when given, and names none without one', () => {
  let canvases = fakeDom();
  renderReport(null, meta({ version: '2026-12-10.4' }));
  const texts = canvases.at(-1).texts.map((t) => t.text);
  assert.ok(texts.join(' ').includes('Report made 2026-12-10 12:00:00 UTC with Photo Physics version 2026-12-10.4'));
  canvases = fakeDom();
  renderReport(null, meta());
  assert.ok(canvases.at(-1).texts.some((t) => t.text === 'Report made 2026-12-10 12:00:00 UTC'));
  assert.ok(!canvases.at(-1).texts.some((t) => /version|with Photo Physics/i.test(t.text)));
  // No credit line on the page, only the tool's name and its link.
  assert.ok(!canvases.at(-1).texts.some((t) => /created by|generated by/i.test(t.text)));
});

test('a tiny or a panorama figure gives a page Safari can encode, the photo at least 1 px tall', () => {
  for (const figure of [{ width: 2, height: 2 }, { width: 1000, height: 3 }, { width: 1000, height: 1 }]) {
    const canvases = fakeDom();
    renderReport(figure, meta());
    const page = canvases.at(-1);
    const f = page.images.find((d) => d.img === figure);
    assert.ok(f.h >= 1 && f.w >= 1 && f.w <= 1000);
    assert.equal(page.width, 1080);
    assert.ok(page.width * page.height <= MAX_PAGE_PIXELS);
  }
});
