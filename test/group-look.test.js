// Seven or more line groups stay apart: the six colours come round again
// dotted, a removed group's look is reused first, and the list swatch shows
// the dots. The app.js pieces are lifted from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groupName } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a));
  assert.ok(b > a, `src/app.js contains ${to} after ${after}`);
  return src.slice(a, b + to.length);
}

const palette = slice('const GROUP_COLORS = ', ';\n');
function groups() {
  const state = { groups: [], activeGroup: 0 };
  const api = new Function('state', 'groupName', `${palette}
    ${slice('function addGroup() {', '\n}\n')}
    ${slice('function groupLook(groups) {', '\n}\n')}
    return { addGroup, GROUP_COLORS };`)(state, groupName);
  return { state, ...api };
}
const look = (g) => `${g.color}${g.dots ? ' dotted' : ''}`;

test('twelve groups all look different: six colours solid, then the same six dotted', () => {
  const { state, addGroup, GROUP_COLORS } = groups();
  for (let i = 0; i < 12; i++) addGroup();
  assert.equal(new Set(state.groups.map(look)).size, 12);
  assert.ok(state.groups.slice(0, 6).every((g) => !g.dots));
  assert.ok(state.groups.slice(6).every((g) => g.dots));
  assert.equal(state.groups[6].color, GROUP_COLORS[0], 'the seventh reuses the first colour');
  assert.equal(state.activeGroup, 11);
});

test('a removed group frees its look for the next one', () => {
  const { state, addGroup } = groups();
  for (let i = 0; i < 6; i++) addGroup();
  const b = look(state.groups[1]);
  state.groups.splice(1, 1);
  addGroup();
  assert.equal(look(state.groups.at(-1)), b);
  assert.equal(new Set(state.groups.map(look)).size, 6);
});

test('past twelve the looks repeat rather than fail', () => {
  const { state, addGroup } = groups();
  for (let i = 0; i < 14; i++) addGroup();
  assert.ok(state.groups.every((g) => g.color));
});

test('dotted groups draw dotted, and clear the dash after', () => {
  const body = slice('function drawLines() {', '\n}\n');
  const segs = body.slice(body.indexOf('g.segments.forEach((sg, i) =>'));
  const dash = segs.indexOf('if (g.dots) { ctx.setLineDash(GROUP_DOTS); ctx.lineCap = \'round\'; }');
  const stroke = segs.indexOf('ctx.stroke();', dash);
  const undash = segs.indexOf('if (g.dots) { ctx.setLineDash([]); ctx.lineCap = \'butt\'; }', stroke);
  assert.ok(dash > 0 && stroke > dash && undash > stroke);
  // Unlike the detected groups' dashes.
  assert.match(src, /const GROUP_DOTS = \[0, \d+\];/);
});

test('the group list swatch shows the dots', () => {
  const body = slice('function renderGroupList() {', '\n}\n');
  assert.match(body, /groupRow\(g, g\.dots \? 'gswatch dots' : 'gswatch',/);
  assert.match(slice('function groupRow(', '\n}\n'), /sw\.className = swatch;/);
  assert.match(css, /\.gswatch\.dots \{ background: radial-gradient\(circle, var\(--g\)[^}]*\}/);
  // The detected groups' outline swatch is untouched.
  assert.match(css, /#autoGroups \.gswatch \{ background: none; box-shadow: inset 0 0 0 2px var\(--g\); \}/);
});
