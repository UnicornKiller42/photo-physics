// The saved report seen on a phone: a 12 MP phone photo is drawn about a
// quarter size, so two grain areas a few blocks apart sit only a few page
// pixels apart, and their G labels must not land on top of each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderReport } from '../src/report.js';

const CH = 18;

function fakeDom() {
  const canvases = [];
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => {
      const cv = { width: 0, height: 0, texts: [], getContext() { return ctx; } };
      const ctx = new Proxy({ canvas: cv }, {
        get(t, k) {
          if (k in t) return t[k];
          if (k === 'measureText') return (s) => ({ width: String(s).length * CH });
          if (k === 'fillText') return (text, x, y) => cv.texts.push({ text, x, y });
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

test('grain labels of two nearby areas on a phone photo do not cover each other', () => {
  const canvases = fakeDom();
  // Two thin clean strips of sky, one 32 px block row apart, in a 4032 × 3024 photo.
  const box = (y) => [1, y, 193, y + 32];
  const items = [box(321), box(385), box(449)].map((b) => ({ key: 'patch', status: 'lead', box: b, text: 'Lead: smooth area' }));
  renderReport({ width: 1000, height: 750 }, {
    name: 'phone.jpg', w: 4032, h: 3024, hash: null, date: '', ids: [],
    summary: { status: 'lead', title: 'Worth a closer look', sub: '' },
    cards: [{ id: 'grain', status: 'lead', items }],
  });
  const page = canvases.at(-1);
  const plates = ['G1', 'G2', 'G3'].map((id) => {
    const l = page.texts.find((t) => t.text === id);
    assert.ok(l, `${id} drawn`);
    return { id, x: l.x - 8, y: l.y - 24, w: id.length * CH + 16, h: 32 };
  });
  for (let i = 0; i < plates.length; i++) {
    for (let j = i + 1; j < plates.length; j++) {
      const a = plates[i], b = plates[j];
      const hit = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      assert.ok(!hit, `${a.id} at ${a.y} and ${b.id} at ${b.y} overlap`);
    }
  }
});
