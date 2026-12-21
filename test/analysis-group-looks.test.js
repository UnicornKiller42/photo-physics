// A hand-edited analysis may give some line groups their colour and leave it
// out for others. A group without one must not take a look another group of
// the file already has, or two groups draw the same and cannot be told apart.
// The app.js pieces are lifted from its source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groupName } from '../src/plain.js';
import { parseAnalysis, FORMAT } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  return src.slice(a, src.indexOf(to, a) + to.length);
}

function open(lineGroups) {
  const state = { groups: [], activeGroup: 0 };
  const api = new Function('state', 'groupName', 'perspMod', 'REFL_DEG', `${slice('const GROUP_COLORS = ', ';\n')}
    ${slice('function addGroup() {', '\n}\n')}
    ${slice('function groupLook(groups) {', '\n}\n')}
    ${slice('function applyMarks(preset) {', '\n}\n')}
    return applyMarks;`)(state, groupName, { LINE_DEG: 1 }, 2);
  api(parseAnalysis({ format: FORMAT, lineGroups }));
  return state;
}
const C = new Function(`${slice('const GROUP_COLORS = ', ';\n')} return GROUP_COLORS;`)();
const look = (g) => `${g.color}${g.dots ? ' dotted' : ''}`;
const line = { a: { x: 0, y: 0 }, b: { x: 9, y: 9 } };

test('a group with no colour does not take the colour a later group gives', () => {
  const state = open([{ name: 'A', lines: [line] }, { name: 'B', color: C[0], lines: [line] }]);
  assert.equal(state.groups[1].color, C[0], 'the given colour is kept');
  assert.equal(new Set(state.groups.map(look)).size, 2);
});

test('groups with no colour take free looks around the ones the file gives', () => {
  const state = open([{ lines: [line] }, { color: C[1], lines: [line] }, { lines: [line] }, { color: C[0], lines: [line] }, { color: C[2], dots: true, lines: [line] }]);
  assert.equal(new Set(state.groups.map(look)).size, 5);
  assert.deepEqual([1, 3, 4].map((i) => look(state.groups[i])), [C[1], C[0], `${C[2]} dotted`]);
});

test('a file that gives every look keeps them as they are', () => {
  const state = open([{ color: C[2], lines: [line] }, { color: C[2], lines: [line] }]);
  assert.deepEqual(state.groups.map(look), [C[2], C[2]]);
});
