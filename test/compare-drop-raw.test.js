// A camera RAW file handed over as application/octet-stream or a vendor type
// is opened by loadFile and loadCompareFile (patch 24), so it must count as a
// photo where drops and pastes are sorted too: on the compare page a dropped
// RAW is the other copy, and never replaces the photo on screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RAW_EXT } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const line = (from) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  return src.slice(a, src.indexOf(';\n', a) + 1);
};
const isPhoto = new Function('RAW_EXT', `${line('const IMAGE_EXT =')}\n${line('const isPhoto =')}\nreturn isPhoto;`)(RAW_EXT);

test('a RAW file of any type counts as a photo for drops and pastes', () => {
  for (const [name, type] of [['IMG_0001.CR3', 'application/octet-stream'], ['DSC_0001.nef', 'image/x-nikon-nef'],
    ['P1000001.rw2', ''], ['DSCF0001.RAF', 'application/octet-stream'], ['a.jpg', 'image/jpeg']]) {
    assert.ok(isPhoto({ name, type }), name);
  }
  for (const [name, type] of [['notes.pdf', 'application/pdf'], ['analysis.json', 'application/json'], ['IMG.cr3.txt', 'text/plain']]) {
    assert.ok(!isPhoto({ name, type }), name);
  }
});

test('on the compare page a dropped RAW file is the other copy', () => {
  const at = src.lastIndexOf("window.addEventListener('drop', (e) => {\n  if (ui.view !== 'compare'");
  assert.ok(at > 0);
  const body = src.slice(src.indexOf('(e) => {', at), src.indexOf('}, true);', at) + 1);
  const calls = [];
  const env = { ui: { view: 'compare' }, state: { img: {} }, $: () => ({ hidden: true }), isPhoto, endDrag() {}, loadCompareFile: (f) => calls.push(f) };
  const h = new Function('env', `with (env) { return ${body}; }`)(env);
  const f = { name: 'IMG_0001.CR3', type: 'application/octet-stream' };
  let stopped = 0;
  h({ dataTransfer: { files: [f] }, preventDefault() {}, stopImmediatePropagation() { stopped++; } });
  assert.deepEqual(calls, [f]);
  assert.equal(stopped, 1, 'the usual handler does not open it as a new photo');
});
