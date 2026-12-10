// The shadows' light area comes from src/solver.js as non-overlapping pieces
// (frontAll / behindAll); front and behind are only the largest piece. The
// point of the area nearest the shadows (for framing the finding), nearest
// the photo's centre (for the off-screen arrow), and the area's corners near
// that point (for keeping it clear of the zoom buttons) come from every piece,
// so a smaller piece close by is not skipped for a big one far away. The
// app.js pieces are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

const square = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
// The largest piece lies far below; a small one sits just right of the shadows.
const big = square(300, 2000, 700, 2600);
const small = square(560, 250, 600, 300);

const lightPoint = (box) => new Function('state', 'shadowBox',
  `${slice('function shadowLightPoint(', '\n}\n')} ${slice('function nearestTo(', '\n}\n')} return shadowLightPoint;`)(
  { w: 1000, h: 800 }, () => box);

test('the nearest light point is found in a smaller piece than the largest', () => {
  const fn = lightPoint([300, 200, 500, 400]);
  assert.deepEqual(fn({ front: big, frontAll: [big, small], behind: [], behindAll: [] }), { x: 560, y: 300 });
  // Behind the camera the same.
  assert.deepEqual(fn({ front: [], frontAll: [], behind: big, behindAll: [small, big] }), { x: 560, y: 300 });
  // Without the pieces (an older result), the largest piece as before.
  assert.equal(fn({ front: big, behind: [] }), null, 'far off the photo, so none');
  assert.equal(fn({ front: [], frontAll: [], behind: [], behindAll: [] }), null);
});

test('nearestToAll looks at every piece, and the arrow uses it', () => {
  const fn = new Function(`${slice('function nearestTo(', '\n}\n')} ${slice('function nearestToAll(', '\n}\n')} return nearestToAll;`)();
  assert.deepEqual(fn([big, small], { x: 500, y: 400 }), { x: 560, y: 300 });
  assert.deepEqual(fn([small, big], { x: 500, y: 1900 }), { x: 500, y: 2000 });
  assert.equal(fn([], { x: 0, y: 0 }), null);
  assert.equal(fn([[]], { x: 0, y: 0 }), null);
  assert.match(src, /offscreenArrow\(nearestToAll\(pieces, \{ x: state\.w \/ 2, y: state\.h \/ 2 \}\)/);
});

test('the zoom framing counts the corners of the piece the light point is on', () => {
  const fc = slice('function framingContent(', '\n}\n');
  const state = {
    constraints: [{ type: 'cast', s: { x: 300, y: 200 }, o: { x: 400, y: 260 } }, { type: 'cast', s: { x: 500, y: 400 }, o: { x: 450, y: 300 } }],
    groups: [],
    reflections: [],
    shadowResult: { consistent: true, front: big, frontAll: [big, small], behind: [], behindAll: [] },
  };
  const fn = new Function('state', 'shadowLightPoint', `${fc}; return framingContent;`)(state, () => ({ x: 560, y: 300 }));
  const got = fn([300, 200, 600, 400]);
  for (const p of small) assert.ok(got.some((r) => r[0] === p.x && r[1] === p.y), `corner ${p.x},${p.y}`);
  assert.ok(!got.some((r) => r[1] >= 2000), 'not the far piece');
});
