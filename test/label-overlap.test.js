// Labels on the photo keep clear of each other and of other points' marks:
// queued while a frame draws, then set down in order, each on the first free
// side of its point. The app.js pieces are lifted from its source and run
// against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a));
  assert.ok(b > a, `src/app.js contains ${to} after ${after}`);
  return src.slice(a, b + to.length);
}

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// A frame: tags, marks and arrows queued, then placed. Returns the plates
// drawn, by text.
function frame(bounds, build) {
  const labels = slice('let tagBounds = null;', '\n}\n', 'function placeLabels() {');
  const arrow = slice('function offscreenArrow(', '\n}\n');
  const plates = [];
  const ctx = {
    globalAlpha: 1,
    save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() {},
    measureText: (t) => ({ width: t.length * 7 }),
    roundRect: (x, y, w, h) => plates.push({ x, y, w, h }),
    fillText: (t) => { plates[plates.length - 1].t = t; },
  };
  const api = new Function('ctx', 'MONO', 'stageRect', 'visibleRect', 'toScreen', 'bounds', `
    ${labels}
    ${arrow}
    tagBounds = bounds;
    return {
      start() { tagQueue = []; },
      tag, markAt, blockAt, placeLabels,
      arrow: (t, s) => offscreenArrow(t, s, '#fff', tagQueue),
    };
  `)(ctx, '', () => ({ width: 375, height: 812 }), () => bounds, (p) => p, bounds);
  api.start();
  build(api);
  assert.equal(plates.length, 0, 'nothing drawn before the labels are placed');
  api.placeLabels();
  return Object.fromEntries(plates.map((p) => [p.t, p]));
}

const screen = { x: 0, y: 52, w: 319, h: 500 };

test('a tag whose usual place is taken moves to a free side of its point', () => {
  const out = frame(screen, ({ tag }) => {
    tag({ x: 150, y: 200 }, 'B2', '#fff');
    tag({ x: 156, y: 204 }, 'B3', '#fff');
  });
  // The first keeps its place: right of and above its point.
  assert.deepEqual({ ...out.B2, t: undefined }, { x: 159, y: 180, w: 22, h: 15, t: undefined });
  assert.ok(!overlap(out.B2, out.B3), 'B3 does not hide B2');
  // On a side of its own point, one of right, left, above, below.
  assert.ok([165, 156 - 9 - 22].includes(out.B3.x));
  assert.ok([184, 210].includes(out.B3.y));
});

test('tags keep clear of other points\' marks, not their own', () => {
  const out = frame(screen, ({ tag, markAt }) => {
    // R1's mid point with its own ends, and R2's end right where R1's plate goes.
    markAt({ x: 100, y: 300 }, 6);
    markAt({ x: 170, y: 185 }, 6);
    tag({ x: 140, y: 250 }, 'R1', '#fff');
    // A vanishing point's crosshair and its tag 4 px off it.
    markAt({ x: 250, y: 400 }, 11);
    tag({ x: 254, y: 402 }, 'D', '#fff');
  });
  const hit = (r, m) => Math.max(r.x - m.x, 0, m.x - r.x - r.w) ** 2 + Math.max(r.y - m.y, 0, m.y - r.y - r.h) ** 2 < m.r * m.r;
  assert.equal(out.R1.x, 140 + 9);
  assert.equal(out.R1.y, 250 - 20);
  assert.ok(!hit(out.R1, { x: 170, y: 185, r: 6 }));
  // Its own crosshair does not push D away from its usual place.
  assert.deepEqual([out.D.x, out.D.y], [263, 382]);

  const moved = frame(screen, ({ tag, markAt }) => {
    markAt({ x: 160, y: 240 }, 6);
    tag({ x: 140, y: 250 }, 'R1', '#fff');
  });
  assert.ok(!hit(moved.R1, { x: 160, y: 240, r: 6 }), 'moved off the other mark');
  assert.equal(moved.R1.x, 140 - 9 - 22);
});

test('with no free side a label keeps its usual place, and stays inside the bounds', () => {
  // A mark in the middle of each of the four places.
  const out = frame(screen, ({ tag, markAt }) => {
    for (const x of [120, 160]) for (const y of [217, 243]) markAt({ x, y }, 4);
    tag({ x: 140, y: 230 }, 'S1', '#fff');
  });
  assert.deepEqual([out.S1.x, out.S1.y], [149, 210]);
  // Near the top bar: flipped below its point, and with that place taken it
  // goes to the left, still below, not up under the bar.
  const top = frame(screen, ({ tag, markAt }) => {
    markAt({ x: 170, y: 74 }, 4);
    tag({ x: 150, y: 60 }, 'S2', '#fff');
  });
  assert.deepEqual([top.S2.x, top.S2.y], [150 - 9 - 22, 66]);
});

test('an off-screen arrow label keeps clear of tags and crosshairs', () => {
  // As on a phone in the drawn sample: the arrow to C at the right edge, and
  // D's crosshair and tag where C's label would go.
  const usual = frame(screen, ({ arrow }) => arrow({ x: 900, y: 300 }, 'vanishing point C'))['vanishing point C'];
  const out = frame(screen, ({ arrow, tag, markAt }) => {
    arrow({ x: 900, y: 300 }, 'vanishing point C');
    const q = { x: usual.x + 40, y: usual.y + 8 };
    markAt(q, 11);
    tag({ x: q.x + 4, y: q.y + 2 }, 'D', '#fff');
  });
  const c = out['vanishing point C'];
  assert.ok(overlap(usual, { x: usual.x + 29, y: usual.y - 3, w: 22, h: 22 }), 'the usual place covers the crosshair');
  assert.ok(!overlap(c, out.D), 'not over the D tag');
  const q = { x: usual.x + 40, y: usual.y + 8 };
  assert.ok(!overlap(c, { x: q.x - 11, y: q.y - 11, w: 22, h: 22 }), 'not over the crosshair');
  // Still within the visible part of the stage.
  assert.ok(c.y >= screen.y && c.y + c.h <= screen.y + screen.h);
  assert.ok(c.x >= 0 && c.x + c.w <= 375);
});

test('without a queue (report figures) labels draw at once, as before', () => {
  const labels = slice('let tagBounds = null;', '\n}\n');
  const drawn = [];
  const ctx = { globalAlpha: 1, measureText: (t) => ({ width: t.length * 7 }), beginPath() {}, roundRect: (x, y) => drawn.push([x, y]), fill() {}, fillText() {} };
  const tag = new Function('ctx', 'MONO', `${labels}; return tag;`)(ctx, '');
  tag({ x: 100, y: 100 }, 'A1', '#fff');
  tag({ x: 100, y: 100 }, 'A2', '#fff');
  assert.deepEqual(drawn, [[109, 80], [109, 80]]);
});

test('every frame queues its labels and sets them down before the loupe', () => {
  const draw = slice('function draw() {', '\n}\n');
  assert.match(draw, /tagQueue = \[\];/);
  assert.ok(draw.indexOf('tagQueue = []') < draw.indexOf('drawShadows()'));
  assert.ok(draw.indexOf('placeLabels()') < draw.indexOf('drawPending()'));
  assert.ok(draw.indexOf('placeLabels()') < draw.indexOf('drawKeyCursor()'));
  assert.ok(draw.indexOf('markAt(toScreen(state.pending)') < draw.indexOf('placeLabels()'));
  assert.ok(draw.indexOf('placeLabels()') < draw.indexOf('drawLoupe()'));
  assert.match(slice('function handle(', '\n}\n'), /markAt\(p, r \+ 1\);/);
  // Shadows, the active drawn group and the picked detected group.
  assert.equal(src.match(/offscreenArrow\([^\n]*, tagQueue\);/g).length, 3);
});

test('tags and arrow labels keep clear of the horizon text', () => {
  // The arrow to C at the right edge, with the horizon text where its label
  // would usually go.
  const usual = frame(screen, ({ arrow }) => arrow({ x: 900, y: 300 }, 'vanishing point C'))['vanishing point C'];
  const block = { x: usual.x - 10, y: usual.y, w: usual.w + 20, h: 16 };
  const out = frame(screen, ({ arrow, tag, blockAt }) => {
    blockAt(block.x, block.y, block.w, block.h);
    arrow({ x: 900, y: 300 }, 'vanishing point C');
    tag({ x: block.x + 20, y: block.y + 30 }, 'D', '#fff');
  });
  assert.ok(!overlap(out['vanishing point C'], block), 'arrow label off the horizon text');
  assert.ok(!overlap(out.D, block), 'tag off the horizon text');
  const lines = slice('function drawLines() {', '\n}\n');
  assert.match(lines, /ctx\.fillText\(text, lx, ly - 6\);\s*(\/\/[^\n]*\n\s*)*if \(ctx\.globalAlpha >= 1\) blockAt\(/);
});

test('a frame that throws does not leave the label queue open', () => {
  const draw = slice('function draw() {', '\n}\n');
  const body = draw.slice(draw.indexOf('tagQueue = [];'));
  assert.match(body, /^tagQueue = \[\];\s*try \{/);
  assert.match(body, /\} finally \{[^}]*tagQueue = null;/);
  const fig = slice('function renderFigure(show) {', '\n}\n');
  assert.ok(fig.indexOf('tagQueue = []') < fig.indexOf('drawAuto()'));
  assert.ok(fig.indexOf('placeLabels()') > fig.indexOf('drawReflections()'));
  assert.match(fig, /\} finally \{\s*tagQueue = null;/);
});
