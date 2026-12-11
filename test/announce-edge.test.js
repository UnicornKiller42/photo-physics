// Edge cases of what the live region says: several actions in one moment
// keep their order, and a tick note held for a drop is not left for a
// release that never comes.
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

function clock() {
  const c = { now: 0, timers: [] };
  c.setTimeout = (f, ms = 0) => { const t = { at: c.now + ms, f }; c.timers.push(t); return t; };
  c.clearTimeout = (t) => { const i = c.timers.indexOf(t); if (i >= 0) c.timers.splice(i, 1); };
  c.advance = (ms) => {
    const end = c.now + ms;
    for (;;) {
      c.timers.sort((a, b) => a.at - b.at);
      const t = c.timers[0];
      if (!t || t.at > end) break;
      c.timers.shift();
      c.now = t.at;
      t.f();
    }
    c.now = end;
  };
  return c;
}

function announceKit() {
  const c = clock();
  const heard = [];
  const region = { set textContent(v) { if (v) heard.push(v); }, get textContent() { return ''; } };
  const api = new Function('setTimeout', 'clearTimeout', '$',
    `${slice('let sayQueue = [];', '\n}\n')}\nreturn { announce };`)(c.setTimeout, c.clearTimeout, () => region);
  return { c, heard, announce: api.announce };
}

test('actions said in one moment keep their order, each ahead of the results', () => {
  const k = announceKit();
  // Delete held down: S3 goes, then S2, each with the hint its analysis gave.
  k.announce('Result after S3.');
  k.announce('S3 removed.', true);
  k.announce('Result after S2.');
  k.announce('S2 removed.', true);
  k.c.advance(200);
  assert.deepEqual(k.heard, ['S3 removed. S2 removed. Result after S3. Result after S2.']);
  // The next moment starts afresh.
  k.announce('Result.');
  k.announce('Undone: S2 removed.', true);
  k.c.advance(200);
  assert.deepEqual(k.heard.at(-1), 'Undone: S2 removed. Result.');
});

test('a drag a context menu ends, with no release after it, still says a held tick note', () => {
  // The window hears the menu before the photo's handler drops the drag.
  const line = "window.addEventListener('contextmenu', () => setTimeout(sayHeldTick), true);";
  assert.ok(src.includes(line));
  assert.match(slice("canvas.addEventListener('contextmenu', (e) => {", '\n});\n'), /if \(drag\?\.mouse\) abandonGesture\(\);/);
  const c = clock();
  const hints = [];
  const listeners = [];
  const env = {
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, setHint: (t) => hints.push(t),
    window: { addEventListener: (type, f, capture) => listeners.push({ type, f, capture }) },
  };
  const api = new Function('env', `with (env) { let drag = { kind: 'point', mouse: true, moved: true };
    ${slice("let heldTick = '';", '\n}\n')}
    ${line}
    return { hold: (t) => { heldTick = t; }, sayHeldTick, drop: () => { drag = null; } }; }`)(env);
  api.hold('The On ground tick on V2 is not ticked.');
  assert.deepEqual(listeners.map((l) => [l.type, l.capture]), [['contextmenu', true]]);
  listeners[0].f();
  api.drop(); // abandonGesture, in the photo's own handler
  c.advance(10);
  assert.deepEqual(hints, ['The On ground tick on V2 is not ticked.']);
  // Said once: a later release has nothing left to say.
  api.sayHeldTick();
  assert.equal(hints.length, 1);
});
