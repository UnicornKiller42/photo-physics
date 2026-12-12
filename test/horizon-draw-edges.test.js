import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The horizon label in drawLines, lifted out of app.js and run against a
// stub canvas that records where the text goes.
const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const anchor = 'const tw = ctx.measureText(text).width;';
const from = app.indexOf(anchor) + anchor.length;
const to = app.indexOf('\n    }\n  }\n\n  state.groups.forEach', from);
const run = new Function('a', 'b', 'vb', 'tw', 'ctx', 'blockAt', 'text', 'trusted', 'COLORS', app.slice(from, to));

const vb = { x: 0, y: 0, w: 800, h: 600 };
const tw = 56;
const place = (a, b) => {
  const out = [];
  const ctx = { globalAlpha: 1, fillText: (s, x, y) => out.push({ x, y: y + 6 }) };
  run(a, b, vb, tw, ctx, () => {}, 'horizon', true, { horizon: '#fff', bad: '#f00' });
  return out;
};

test('a level horizon keeps its label near the right edge, on the line', () => {
  assert.deepEqual(place({ x: 0, y: 300 }, { x: 800, y: 300 }), [{ x: 800 - 56 - tw, y: 300 }]);
});

test('an upright horizon still gets a label, beside the line near the top', () => {
  const out = place({ x: 400, y: 16 }, { x: 400, y: 584 });
  assert.equal(out.length, 1, 'one label');
  const [p] = out;
  assert.ok(p.y > 18 && p.y < 150, `near the top: ${p.y}`);
  // Beside the line, not across it, and inside the view.
  assert.ok(p.x > 400 || p.x + tw < 400, `x ${p.x}`);
  assert.ok(p.x >= vb.x && p.x + tw <= vb.x + vb.w);
});

test('an upright horizon at the right edge puts its label on the left of it', () => {
  const [p] = place({ x: 790, y: 16 }, { x: 790, y: 584 });
  assert.ok(p, 'a label');
  assert.ok(p.x + tw < 790 && p.x >= vb.x, `x ${p.x}`);
});
