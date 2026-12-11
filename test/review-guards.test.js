// Guards found by review: a report built across a photo change, and a compare
// whose canvases fail, must not mix photos or hang on "Comparing…".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const body = (head) => {
  const a = src.indexOf(head);
  assert.ok(a >= 0, head);
  return src.slice(a, src.indexOf('\n}\n', a));
};

test('the report gives up when another photo opened while its hash was awaited', () => {
  const b = body('async function buildReport() {');
  const run = b.indexOf('const run = state.fileRun;');
  const wait = b.indexOf('await state.hashPromise');
  const guard = b.indexOf('if (run !== state.fileRun || img !== state.img || state.auto?.running) return null;');
  assert.ok(run >= 0 && run < wait && wait < guard, 'fileRun taken before the await and checked after it');
  assert.ok(guard < b.indexOf('cardsModel()'), 'checked before the findings are read');
});

test('a compare whose canvases throw fails with a message and frees what it made', () => {
  const b = body('async function loadCompareFile(');
  assert.match(b, /try \{\n\s+made\.view = orientedCanvas\(/);
  assert.match(b, /finally \{\n\s+URL\.revokeObjectURL\(url\);/);
  assert.match(b, /try \{\n\s+made\.thumbA = orientedCanvas[\s\S]*?steps = mod\.compareCopies\([\s\S]*?\} catch \{\n\s+failed\(\);\n\s+return;/);
  assert.match(b, /const failed = \(\) => \{\n\s+dropCompare\(made\);\n\s+if \(!stale\(\)\) failCompare\(/);
});
