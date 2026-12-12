// Review of the view maths: a resize while a finding is framed, and a change
// of pixel ratio that leaves the stage the same size. The pieces are lifted
// from src/app.js and run against stand-ins, as in desktop-open.test.js.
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

// Free names are looked up in `env`; anything else is a no-op function.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const keep = slice('function keepInView(', '\n}\n');

test('a resize (an iPad turned) frames the open finding again instead of leaving it at the old offsets', () => {
  // Framed in an 820 x 1100 portrait stage, the finding sat at y 900..1000;
  // turned to 1180 x 770 the old offsets leave it below the bottom edge.
  const box = { x0: 600, y0: 900, x1: 700, y1: 1000 };
  const view = { scale: 1, tx: 0, ty: 0 };
  const framed = [];
  const env = {
    state: { img: {}, w: 1000, h: 1200, view },
    autoFit: false,
    framedBox: box,
    reframeBox: () => box,
    zoomToBox: (b, animate) => framed.push([b, animate]),
    canvas: {}, ctx: { setTransform() {} },
    window: { devicePixelRatio: 2 },
    stageRect: () => ({ width: 1180, height: 770 }),
    visibleRect: () => ({ x: 0, y: 0, w: 1180, h: 770 }),
    draw() {},
  };
  lift(slice('function resize() {', '\n}\n') + keep, 'resize', env).resize();
  assert.deepEqual(framed, [[box, false]], 'framed again, at once, as the fit is');
});

test('a view the user moved is still only kept in reach on a resize', () => {
  const view = { scale: 1, tx: 1150, ty: 700 };
  const framed = [];
  const env = {
    state: { img: {}, w: 1000, h: 600, view },
    autoFit: false,
    framedBox: null,
    reframeBox: () => ({ x0: 0, y0: 0, x1: 1, y1: 1 }),
    zoomToBox: (b) => framed.push(b),
    canvas: {}, ctx: { setTransform() {} },
    window: { devicePixelRatio: 1 },
    stageRect: () => ({ width: 800, height: 600 }),
    visibleRect: () => ({ x: 0, y: 0, w: 800, h: 600 }),
    draw() {},
  };
  lift(slice('function resize() {', '\n}\n') + keep, 'resize', env).resize();
  assert.deepEqual(framed, []);
  assert.deepEqual(view, { scale: 1, tx: 720, ty: 520 });
});

test('moving the window to a screen with another pixel ratio resizes the canvas', () => {
  // A 1x monitor to a 2x laptop screen: the stage keeps its CSS size, so the
  // stage observer is silent; the canvas must still get twice the pixels.
  const queries = [];
  const env = {
    window: {
      devicePixelRatio: 1,
      matchMedia: (q) => {
        const mq = { q, on: null, addEventListener: (t, f, o) => { assert.equal(t, 'change'); assert.equal(o?.once, true); mq.on = f; } };
        queries.push(mq);
        return mq;
      },
    },
    resizes: 0,
    resize: () => { env.resizes += 1; },
  };
  const { watchDpr } = lift(slice('function watchDpr() {', '\n}\n'), 'watchDpr', env);
  watchDpr();
  assert.equal(queries.at(-1).q, '(resolution: 1dppx)');
  env.window.devicePixelRatio = 2;
  queries.at(-1).on();
  assert.equal(env.resizes, 1);
  assert.equal(queries.at(-1).q, '(resolution: 2dppx)', 'watched again for the new ratio');
  // A browser zoomed to 125% has a ratio of 1.25 and is watched as such.
  env.window.devicePixelRatio = 1.25;
  queries.at(-1).on();
  assert.equal(env.resizes, 2);
  assert.equal(queries.at(-1).q, '(resolution: 1.25dppx)');
});

test('the pixel ratio watch is started', () => {
  assert.match(src, /\nwatchDpr\(\);\n/);
});
