// The + and - keys, and the zoom buttons pressed from the keyboard, zoom
// around the middle of what can be seen, as a click on the buttons does: not
// around the stage's middle, which on a narrow window lies at the top of the
// findings panel and under the top bar, so each press slid the part of the
// photo being looked at away from the middle.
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

function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

// A 700 x 900 window: a 56 px top bar over the stage, the findings panel at
// half height over its lower part. What can be seen is y 56 to 450.
const VISIBLE = { x: 0, y: 56, w: 700, h: 394 };
const STAGE = { width: 700, height: 900 };

function kit() {
  const view = { scale: 0.5, tx: 50, ty: 80 };
  const env = {
    state: { img: {}, view },
    visibleRect: () => ({ ...VISIBLE }),
    stageRect: () => ({ ...STAGE }),
    fitTarget: () => ({ scale: 0.5 }),
  };
  const code = slice('function zoomFloor() {', '\n}\n') + slice('function zoomAt(sx, sy, f) {', '\n}\n') +
    slice('function zoomKey(f) {', '\n}\n');
  return { view, z: lift(code, 'zoomKey', env) };
}

const photoAt = (v, sx, sy) => ({ x: (sx - v.tx) / v.scale, y: (sy - v.ty) / v.scale });

test('a keyboard zoom keeps the photo point in the visible middle where it was', () => {
  const { view, z } = kit();
  const cx = VISIBLE.x + VISIBLE.w / 2;
  const cy = VISIBLE.y + VISIBLE.h / 2;
  const before = photoAt(view, cx, cy);
  for (const f of [1.25, 1.25, 0.8]) {
    z.zoomKey(f);
    const now = photoAt(view, cx, cy);
    assert.ok(Math.abs(now.x - before.x) < 1e-9 && Math.abs(now.y - before.y) < 1e-9, `×${f}: ${JSON.stringify(now)}`);
  }
  assert.equal(view.scale, 0.625);
});

test('the + and - keys and the zoom buttons from the keyboard zoom that way', () => {
  const keys = slice("window.addEventListener('keydown'", '\n});\n');
  const plus = keys.slice(keys.indexOf("e.key === '+'"), keys.indexOf("e.key === '0'"));
  assert.match(plus, /zoomKey\(1\.25\)/);
  assert.match(plus, /zoomKey\(0\.8\)/);
  for (const [id, f] of [['zin', '1.25'], ['zout', '0.8']]) {
    const line = slice(`$('${id}').addEventListener('click'`, '\n');
    const calls = [];
    const env = { zoomStep: (k) => calls.push(['step', k]), zoomKey: (k) => calls.push(['key', k]) };
    let click;
    env.$ = () => ({ addEventListener: (type, fn) => { click = fn; } });
    lift(line, 'x: 0', env);
    click({ detail: 0 });
    click({ detail: 1 });
    assert.deepEqual(calls, [['key', +f], ['step', +f]], id);
  }
  // Nothing zooms around the stage's own middle any more.
  assert.doesNotMatch(src, /zoomAt\(r\.width \/ 2, r\.height \/ 2/);
});
