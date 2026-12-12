// Report review: right-to-left metadata in a finding's detail row keeps its
// word order on the PNG page. Drawn on a stand-in canvas that measures every
// character (grapheme) as 18 px and records each fillText call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderReport } from '../src/report.js';
import { graphemes, isolate } from '../src/plain.js';

const width = (s) => graphemes(String(s)).length * 18;

function fakeDom() {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: width(s) });
          if (k === 'fillText') return (text, x, y) => cv.texts.push({ text, x, y, font: t.font });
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

const meta = (cards) => ({
  name: 'photo.jpg', w: 4000, h: 3000, hash: null, date: '2026-12-12 12:00:00 UTC', ids: [],
  summary: { status: 'lead', title: 'Worth a closer look', sub: '' }, cards,
});

test('a right-to-left phrase in a detail row is drawn in one piece, so the canvas keeps its word order', () => {
  // A canvas orders right-to-left text only within one fillText call. Drawn
  // word by word from left to right, "שלום עולם" would read backwards.
  const phrase = 'עורך תמונות חדש';
  const text = `Editor “${isolate(phrase)}”.`;
  const canvases = fakeDom();
  renderReport(null, meta([{ id: 'file', status: 'lead', summary: 'Edited', items: [{ status: 'lead', text }] }]));
  const detail = canvases.at(-1).texts.filter((t) => /\b34px\b/.test(t.font || ''));
  assert.ok(detail.some((t) => t.text.includes(phrase)), `phrase split across calls: ${JSON.stringify(detail.map((t) => t.text))}`);
});

test('a detail line drawn in one piece still sits where its words were measured, chips included', () => {
  const canvases = fakeDom();
  const items = [{ status: 'bad', text: 'S1 points away from S2, by 4°.' }];
  renderReport(null, { ...meta([{ id: 'shadows', status: 'bad', summary: 'Off', items }]), ids: ['S1', 'S2'] });
  const detail = canvases.at(-1).texts.filter((t) => /\b34px\b/.test(t.font || '') || /500 30px/.test(t.font || ''));
  // Chips stay their own calls; the plain words between them are one call each.
  assert.deepEqual(detail.map((t) => t.text), ['S1', ' points away from ', 'S2', ', by 4°.']);
  // Each piece starts where the previous one ended (plain runs measure as drawn).
  for (let i = 1; i < detail.length; i++) assert.ok(detail[i].x >= detail[i - 1].x + width(detail[i - 1].text), detail[i].text);
});
