// Removing one hand-marked line by touch, and telling the user's own line
// groups from the detected ones. The app.js pieces are lifted from its source
// and run against stand-ins for the DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Free names not in env become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const seg = (x) => ({ a: { x, y: 0 }, b: { x, y: 10 } });

// A group row as renderGroupList builds it: its group button, its count and
// the hidden Remove button for the selected line.
function row(env) {
  const label = { textContent: '' };
  const pick = { className: 'gpick', focus: () => { env.focused = pick; } };
  const rm = { hidden: true, lastChild: label, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
  const txt = { textContent: '' };
  const classes = new Set();
  return {
    pick, rm, label,
    classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) },
    querySelector: (sel) => ({ '.del-line': rm, '.gpick': pick, '.gtxt': txt })[sel] || null,
  };
}

function kit() {
  const state = {
    constraints: [],
    reflections: [],
    groups: [
      { name: 'A', segments: [seg(1), seg(2), seg(3)] },
      { name: 'B', segments: [seg(4)] },
    ],
    groupResults: [],
    activeGroup: 0,
    selected: null,
  };
  const env = { state, drag: null, commits: [], said: [], focused: null, analyses: 0 };
  const rows = state.groups.map(() => row(env));
  Object.assign(env, {
    $: (id) => ({ groups: { children: rows }, reflList: { children: [] }, list: { children: [] } })[id],
    takeMarks: () => JSON.stringify(state.groups),
    commit: (before, label) => { env.commits.push(label); return 1; },
    analyze: () => { env.analyses++; },
    announce: (t) => env.said.push(t),
    label: (i) => `S${i + 1}`,
  });
  const code = [
    slice('function markId(sel) {', '\n}\n'),
    slice('function markLists() {', '\n}\n'),
    slice('function removeLine(gi) {', '\n}\n'),
    slice('function removeSelected(sel = state.selected) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'markLists, removeLine, removeSelected', env);
  return { state, env, rows, api };
}

test('a selected line shows "Remove A3" in its own group row only', () => {
  const { state, rows, api } = kit();
  api.markLists();
  assert.ok(rows.every((r) => r.rm.hidden), 'hidden with nothing selected');
  state.selected = { kind: 'line', g: 0, i: 2 };
  api.markLists();
  assert.equal(rows[0].rm.hidden, false);
  assert.equal(rows[0].rm.attrs['aria-label'], 'Remove A3');
  assert.equal(rows[0].label.textContent, 'Remove A3');
  assert.equal(rows[1].rm.hidden, true);
  state.selected = { kind: 'line', g: 1, i: 0 };
  api.markLists();
  assert.equal(rows[0].rm.hidden, true);
  assert.equal(rows[1].rm.attrs['aria-label'], 'Remove B1');
  // A shadow, a detected group or a line that is gone shows none.
  for (const sel of [{ kind: 'shadow', i: 0 }, { kind: 'auto', g: 0 }, { kind: 'line', g: 0, i: 9 }]) {
    state.selected = sel;
    api.markLists();
    assert.ok(rows.every((r) => r.rm.hidden), JSON.stringify(sel));
  }
});

test('the Remove button takes the Delete path: one undo step, announced, focus on the group', () => {
  const { state, env, rows, api } = kit();
  state.selected = { kind: 'line', g: 0, i: 2 };
  api.removeLine(0);
  assert.deepEqual(state.groups[0].segments.map((s) => s.a.x), [1, 2]);
  assert.deepEqual(env.commits, ['A3 removed']);
  assert.equal(env.analyses, 1);
  assert.equal(state.selected, null);
  assert.deepEqual(env.said, ['A3 removed.']);
  assert.equal(env.focused, rows[0].pick);
});

test('the Remove button does nothing for another group, or in the middle of a point drag', () => {
  const { state, env, api } = kit();
  state.selected = { kind: 'line', g: 1, i: 0 };
  api.removeLine(0);
  env.drag = { kind: 'point' };
  state.selected = { kind: 'line', g: 0, i: 0 };
  api.removeLine(0);
  assert.equal(state.groups[0].segments.length, 3);
  assert.equal(state.groups[1].segments.length, 1);
  assert.deepEqual(env.commits, []);
  assert.deepEqual(env.said, []);
  assert.equal(env.focused, null);
});

test('each group row gets the hidden Remove button, a finger-size target on touch', () => {
  const body = slice('function renderGroupList() {', '\n}\n');
  assert.match(body, /rm\.className = 'del-line';/);
  assert.match(body, /rm\.hidden = true;/);
  assert.match(body, /rm\.addEventListener\('click', \(\) => removeLine\(gi\)\);/);
  assert.match(body, /li\.append\(pick, flat, del, rm\);/);
  const coarse = css.slice(css.indexOf('/* 44 px targets for fingers. */'));
  assert.match(coarse.slice(0, coarse.indexOf('\n}\n')), /\.del-line \{ min-height: 44px; \}/);
  assert.match(css, /\.rows li\.group \.del-line \{ grid-column: 1 \/ -1;/);
});

test('detected groups take colours from the end of the palette, unlike A, B and C', () => {
  const palette = JSON.parse(src.match(/const GROUP_COLORS = (\[[^\]]+\]);/)[1].replace(/'/g, '"'));
  const expr = src.match(/color: g\.vertical \? AUTO_VERTICAL : (GROUP_COLORS\[[^\n]+\]),\n/)[1];
  const pick = new Function('GROUP_COLORS', `let c = 0; return () => ${expr};`)(palette);
  const detected = [pick(), pick(), pick()];
  const own = palette.slice(0, 3);
  for (const col of detected) assert.ok(!own.includes(col), `${col} is not one of A, B, C`);
  assert.equal(new Set(detected).size, 3);
});

test('detected lines are drawn dashed, and their list swatch is an outline', () => {
  const body = slice('function drawAuto() {', '\n}\n');
  const groups = body.slice(body.indexOf('a.groups.forEach'));
  const dash = groups.indexOf('ctx.setLineDash([6, 4]);');
  const stroke = groups.indexOf('ctx.stroke();', dash);
  const undash = groups.indexOf('ctx.setLineDash([]);', stroke);
  assert.ok(dash > 0 && stroke > dash && undash > stroke, 'dash set around the segment stroke, then cleared');
  assert.match(css, /#autoGroups \.gswatch \{ background: none; box-shadow: inset 0 0 0 2px var\(--g\); \}/);
});
