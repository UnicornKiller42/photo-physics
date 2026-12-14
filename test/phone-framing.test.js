// Phone-size fixes in src/app.js and src/plain.js: framing that keeps clear of
// the button column, a shadows finding that includes the light area, list rows
// that select only when the mouse really moves, notes that notice changed
// marks, the way back to the start page, and copy that says where to look.
// The app.js pieces are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overall } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

test('on phones the framing leaves out the zoom and undo column, but not the row layout', () => {
  const code = slice('function buttonColumn(r) {', '\n}\n');
  const run = (rects) => new Function('stage', `${code}; return buttonColumn;`)({
    querySelectorAll: () => rects.map((b) => ({ getBoundingClientRect: () => b })),
  });
  const r = { right: 375 };
  // The zoom column and the undo column below it: x 319 to 363.
  assert.equal(run([{ left: 319, width: 44, height: 132 }, { left: 319, width: 44, height: 88 }])(r), 56);
  // Undo hidden (display: none measures as zero).
  assert.equal(run([{ left: 319, width: 44, height: 132 }, { left: 0, width: 0, height: 0 }])(r), 56);
  // Very short screens lay the buttons out in a row above the photo.
  assert.equal(run([{ left: 240, width: 132, height: 44 }])(r), 0);
  // visibleRect takes it off the width by default only while the sheet is
  // on; framing a finding asks for the width without it (see zoom-framing).
  const vr = slice('function visibleRect(', '\n}\n');
  assert.match(vr, /function visibleRect\(buttons = !!sheet\?\.enabled\)/);
  assert.match(vr, /Math\.max\(right, buttons \? buttonColumn\(r\) : 0\)/);
});

test('zoom boxes may reach past the photo, the dimmed area never does', () => {
  const code = slice('function padBox(', '\n}\n');
  const padBox = new Function('state', `${code}; return padBox;`)({ w: 1000, h: 800 });
  assert.deepEqual(padBox([100, 100, 200, 200]), [76, 76, 224, 224]);
  assert.deepEqual(padBox([0, 0, 1000, 800]), [0, 0, 1000, 800]);
  // A light area below the photo: kept when zooming, cut when dimming.
  assert.ok(padBox([100, 100, 200, 1100], false)[3] > 1100, 'zooming keeps the part below the photo');
  assert.equal(padBox([100, 100, 200, 1100])[3], 800);
  // The padding itself still stops at the photo's edge.
  assert.deepEqual(padBox([10, 10, 990, 790], false), [0, 0, 1000, 800]);
  assert.match(slice('function zoomToBox(', '\n}\n'), /padBox\(box, false\)/);
  assert.match(slice('function dimOutside(', '\n}\n'), /padBox\(box\)/);
});

test('the shadows finding frames the light area too, unless it lies far off the photo', () => {
  const code = slice('function shadowLightPoint(', '\n}\n') + slice('function shadowLightBox(sr) {', '\n}\n') + slice('function nearestTo(', '\n}\n');
  let box = [300, 200, 500, 400];
  const fn = new Function('state', 'shadowBox', `${code}; return shadowLightBox;`)({ w: 1000, h: 800 }, () => box);
  const square = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  // The light area starts just below the photo, where the phone's sheet sits.
  assert.deepEqual(fn({ front: square(350, 900, 450, 50000), behind: [] }), [300, 200, 500, 900]);
  // A light behind the camera uses that area.
  assert.deepEqual(fn({ front: [], behind: square(600, 100, 700, 150) }), [300, 150, 600, 400]);
  // Far away: the shadows alone, and the arrow points to the light.
  assert.deepEqual(fn({ front: square(350, 5000, 450, 6000), behind: [] }), box);
  box = null;
  assert.equal(fn({ front: square(0, 0, 1, 1), behind: [] }), null);
  assert.match(src, /key: n >= 3 \? 'ok' : 'two'[^\n]*box: shadowLightBox\(sr\)/);
});

test('the off-screen arrow treats the part under the sheet as off screen', () => {
  const code = slice('function offscreenArrow(', '\n}\n');
  assert.match(code, /const vr = visibleRect\(\);/);
  assert.match(code, /t\.y >= vr\.y && t\.y <= vr\.y \+ vr\.h/);
});

test('list rows select on a real mouse move, not when they slide under a still mouse', () => {
  const code = slice('let mouseAt = null;', 'function renderShadowList() {').replace('function renderShadowList() {', '');
  const listeners = {};
  const win = { addEventListener: (t, f) => { listeners[t] = f; } };
  const state = { selected: null };
  const picks = [];
  const hoverSelects = new Function('window', 'state', 'select', `${code}; return hoverSelects;`)(
    win, state, (s) => { state.selected = s; picks.push(s); });
  const rowL = {};
  hoverSelects({ addEventListener: (t, f) => { rowL[t] = f; } }, { kind: 'shadow', i: 2 });
  assert.ok(!rowL.mouseenter, 'no mouseenter');
  // Each event reaches the row, then bubbles to the window.
  const move = (e) => { rowL.pointermove(e); listeners.pointermove(e); };
  move({ pointerType: 'touch', screenX: 5, screenY: 5 });
  assert.equal(picks.length, 0, 'touch never selects by hover');
  move({ pointerType: 'mouse', screenX: 10, screenY: 10 });
  assert.equal(picks.length, 1);
  state.selected = null;
  // The sheet moves the row under the still mouse: same spot on screen.
  move({ pointerType: 'mouse', screenX: 10, screenY: 10 });
  assert.equal(picks.length, 1, 'a still mouse does not select');
  move({ pointerType: 'mouse', screenX: 11, screenY: 10 });
  assert.equal(picks.length, 2);
  move({ pointerType: 'mouse', screenX: 12, screenY: 10 });
  assert.equal(picks.length, 2, 'already selected: no redraw');
  assert.doesNotMatch(src, /addEventListener\('mouseenter'/);
});

test('marks count as changed by points, tolerances and ticks, not by empty groups', () => {
  const code = slice('function marksKey() {', '\n}\n') + slice('const marksChanged = ', ';\n');
  const state = { img: {}, constraints: [{ s: { x: 1, y: 2 }, o: { x: 3, y: 4 }, deg: 2 }], reflections: [], groups: [] };
  const api = new Function('state', `${code}; return { marksKey, marksChanged };`)(state);
  state.baseMarks = api.marksKey();
  assert.equal(api.marksChanged(), false);
  state.groups.push({ name: 'A', color: '#fff', flat: false, segments: [] });
  state.activeGroup = 0;
  assert.equal(api.marksChanged(), false, 'an empty group is not a mark');
  state.constraints[0].deg = 4;
  assert.equal(api.marksChanged(), true, 'a tolerance can flip the verdict');
  state.constraints[0].deg = 2;
  state.groups[0].segments.push({ a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, deg: 1 });
  assert.equal(api.marksChanged(), true);
  state.img = null;
  assert.equal(api.marksChanged(), false);
  // Set wherever marks are opened: a photo or example, and an analysis file
  // (there after its saved ticks on detected groups have gone on).
  assert.equal(src.match(/applyMarks\(preset\);\n\s*state\.baseMarks = marksKey\(\);/g).length, 1);
  assert.match(src, /applyMarks\(preset\);\n(?:\s*\/\/[^\n]*\n)*\s*const tickNote = [^\n]*applyAutoTicks\(\)[^\n]*\n\s*state\.baseMarks = marksKey\(\);/);
});

test('the notes say so once the marks differ from the ones they describe', () => {
  const code = slice('function renderTourStale() {', '\n}\n');
  const made = [];
  const text = {
    parentNode: { querySelector: () => made.find((p) => !p.removed) || null },
    after: (p) => made.push(p),
  };
  const document = {
    createElement: () => ({ style: {}, kids: [], append(c) { this.kids.push(c); }, remove() { this.removed = true; } }),
  };
  const env = { tourStep: 0, changed: false };
  const run = new Function('$', 'document', 'env', 'STALE_NOTE', `
    const state = { img: {}, notesMarks: 'notes', baseMarks: 'notes' };
    const marksKey = () => (env.changed ? 'edited' : 'notes');
    let tourStep; ${code}
    return () => { tourStep = env.tourStep; renderTourStale(); };`)(() => text, document, env, 'note');
  run();
  assert.equal(made.length, 0);
  env.changed = true;
  run();
  run();
  assert.equal(made.length, 1, 'added once');
  assert.equal(made[0].kids[0].textContent, 'note');
  env.changed = false;
  run();
  assert.ok(made[0].removed, 'undoing back to the notes’ marks removes it');
  env.changed = true;
  env.tourStep = -1;
  run();
  assert.equal(made.filter((p) => !p.removed).length, 0, 'closed notes add nothing');
  assert.match(slice('function analyze() {', '\n}\n'), /renderTourStale\(\);/);
  // Compared with the marks the notes came with, not baseMarks, which an
  // analysis file or a save moves.
  assert.match(code, /marksKey\(\) !== state\.notesMarks/);
  assert.doesNotMatch(code, /marksChanged\(\)|state\.baseMarks/);
  assert.match(slice('function reanalyze() {', '\n}\n'), /renderTourStale\(\);/);
});

test('the wordmark goes back to the start, and holds changed marks for a second tap', () => {
  const code = slice("homeLink.addEventListener('click'", '\n});');
  const env = { img: {}, changed: false, hints: [], hidden: 0, now: 1000 };
  new Function('env', `
    const homeLink = { addEventListener: (_, f) => { env.click = f; } };
    const state = { get img() { return env.img; } };
    const marksChanged = () => env.changed;
    const setHint = (t) => env.hints.push(t);
    const hideGallery = () => env.hidden++;
    const Date = { now: () => env.now };
    let leaveUntil = 0;
    ${code}`)(env);
  const click = (extra = {}) => {
    const e = { button: 0, prevented: false, preventDefault() { this.prevented = true; }, ...extra };
    env.click(e);
    return e.prevented;
  };
  assert.equal(click(), false, 'unchanged marks: the link just loads the start page');
  env.changed = true;
  assert.equal(click(), true, 'changed marks: the first tap stays');
  assert.match(env.hints[0], /Save analysis/);
  env.now += 2000;
  assert.equal(click(), false, 'the second tap leaves');
  env.now += 10000;
  assert.equal(click(), true, 'much later, it asks again');
  assert.equal(click({ metaKey: true }), false, 'a new tab is left alone');
  env.img = null;
  assert.equal(click(), true, 'at the start already: nothing to load');
  assert.equal(env.hidden, 1, 'but the Examples page closes');
  assert.match(src, /className: 'wordmark', href: '\.\/'/);
});

test('a finding that does not add up says where its marks are', () => {
  const o = overall([{ check: 'shadows', status: 'bad' }, { check: 'file', status: 'info' }]);
  assert.match(o.sub, /Open Shadows below to see which marks disagree\./);
  assert.doesNotMatch(o.sub, /check them first/);
  assert.doesNotMatch(o.print, /Open/);
  const two = overall([{ check: 'reflections', status: 'bad' }, { check: 'lines', status: 'bad' }]);
  // Two or more: the findings name them, so the answer read out stays short.
  assert.match(two.sub, /Open the findings below to see which marks disagree\.$/);
  assert.doesNotMatch(two.sub, /Your lines|Reflections/);
});

test('the findings never claim the user marked what an example brought', () => {
  const cards = [
    plainCard('shadows', [{ key: 'ok', status: 'ok' }], { count: 4 }),
    plainCard('shadows', [{ key: 'bad', status: 'bad' }], { count: 4 }),
    plainCard('lines', [{ key: 'hz-bad', status: 'bad' }]),
    plainCard('lines', [{ key: 'bad', status: 'bad' }]),
    plainCard('lines', [{ key: 'ok', status: 'ok' }]),
    plainCard('reflections', [{ key: 'ok', status: 'ok' }]),
    plainCard('perspective', [{ key: 'strict-bad', status: 'bad' }]),
    plainCard('perspective', [{ key: 'strict-ok', status: 'ok' }]),
  ];
  assert.match(cards[0].body[0], /^All 4 marked shadows can come from one light\./);
  for (const c of cards) assert.doesNotMatch([c.summary, ...c.body].join(' '), /you marked|you put/);
});

test('notes marks are set only where notes are attached, and saving clears the changed-marks hold', () => {
  // loadImage sets both; loading an analysis file moves only baseMarks.
  assert.match(slice('function loadImage(', '\n}\n'), /state\.baseMarks = marksKey\(\);\n\s*state\.notesMarks = state\.baseMarks;/);
  assert.equal(src.match(/state\.notesMarks =/g).length, 1);
  const load = slice('async function loadAnalysisFile(', '\n}\n');
  assert.match(load, /state\.baseMarks = marksKey\(\);/);
  assert.doesNotMatch(load, /notesMarks/);
  // A save makes the current marks the ones that are safe to leave.
  const save = slice('async function exportAnalysis(', '\n}\n');
  assert.match(save, /download\([^\n]*\);\n(?:\s*\/\/[^\n]*\n)*\s*state\.baseMarks = marksKey\(\);/);
  assert.doesNotMatch(save, /notesMarks/);
});

test('the update pill holds changed marks for a second tap, like the wordmark', () => {
  const code = slice("window.addEventListener('pwa-reload'", '\n});');
  const env = { changed: false, hints: [], now: 1000 };
  new Function('env', `
    const window = { addEventListener: (t, f) => { env.type = t; env.listen = f; } };
    const marksChanged = () => env.changed;
    const setHint = (t) => env.hints.push(t);
    const keepMarks = () => {};
    const Date = { now: () => env.now };
    let reloadUntil = 0;
    ${code}`)(env);
  const tap = () => {
    const e = { prevented: false, preventDefault() { this.prevented = true; } };
    env.listen(e);
    return e.prevented;
  };
  assert.equal(tap(), false, 'unchanged marks: it reloads');
  env.changed = true;
  assert.equal(tap(), true, 'changed marks: the first tap is held');
  assert.equal(env.hints[0], 'Reloading drops the marks you changed. Save analysis keeps them. Press Updated again to reload.');
  env.now += 2000;
  assert.equal(tap(), false, 'the second tap reloads');
  env.now += 10000;
  assert.equal(tap(), true, 'much later, it asks again');
  // Its own timer: a tap on the wordmark does not wave the reload through.
  assert.match(src, /let reloadUntil = 0;/);
  // The pill asks before it wakes the new version.
  const pwa = readFileSync(new URL('../src/pwa.js', import.meta.url), 'utf8');
  assert.match(pwa, /if \(!window\.dispatchEvent\(new CustomEvent\('pwa-reload', \{ cancelable: true \}\)\)\) return;\n\s*reloading = true;/);
});

test('the sheet no longer measures the update pill on every frame', () => {
  assert.doesNotMatch(src, /sheet-over-pill|onMove:/);
});
