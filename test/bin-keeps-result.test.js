// The bin above the photo removes the selected mark the same way the Delete
// key does. Its removal re-runs the analysis, which puts the new result in the
// hint (say "All 3 shadows fit one light" once the odd one is gone). The bin
// used to clear the hint straight after, so the pill fell back to the plain
// instruction while the Delete key and the row's × kept the result.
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

function runBin({ removed }) {
  const code = slice("$('delSel').addEventListener('click', (e) => {", '\n});\n');
  let click = null;
  const bin = { addEventListener: (t, f) => { click = f; } };
  const undo = { focused: false, focus() { this.focused = true; } };
  const hints = [];
  const heard = [];
  const $ = (id) => ({ delSel: bin, undo }[id]);
  const removeSelected = () => {
    if (!removed) return undefined;
    // What analyze() does through sayMarkChange after the removal.
    hints.push('All 3 shadows fit one light. Add more, or click Done.');
    return 'S4 removed.';
  };
  const setHint = (t) => hints.push(t);
  const announce = (t) => heard.push(t);
  const document = { activeElement: bin };
  new Function('$', 'endSlide', 'removeSelected', 'setHint', 'announce', 'document', code)(
    $, null, removeSelected, setHint, announce, document);
  click({ currentTarget: bin });
  return { hints, heard, undo };
}

test('the bin keeps the result the removal put in the hint', () => {
  const { hints, heard, undo } = runBin({ removed: true });
  assert.equal(hints.at(-1), 'All 3 shadows fit one light. Add more, or click Done.');
  assert.deepEqual(heard, ['S4 removed.']);
  assert.equal(undo.focused, true, 'focus moves to Undo as the bin hides');
});

test('the bin with nothing to remove changes nothing', () => {
  const { hints, heard, undo } = runBin({ removed: false });
  assert.deepEqual(hints, []);
  assert.deepEqual(heard, []);
  assert.equal(undo.focused, false);
});
