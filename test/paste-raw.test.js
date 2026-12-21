// A copied file pasted into the page arrives with the type the browser gives
// its extension, which for camera RAW is often none, application/octet-stream
// or a vendor type. The paste handlers looked only for a clipboard item of an
// image/ type, so a single RAW file pasted did nothing at all, on the start
// page and on the compare page alike, where a drop of it opens and says
// "camera RAW files like this CR3". A pasted file that counts as a photo now
// opens, or is the other copy, as a dropped one does.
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

const RAW = { name: 'IMG_0001.CR3', type: 'application/octet-stream' };
const fileItem = (f) => ({ kind: 'file', type: f.type, getAsFile: () => f });
const textItem = { kind: 'string', type: 'text/plain', getAsFile: () => null };

function mainPaste() {
  const a = src.indexOf("window.addEventListener('paste', (e) => {\n  const item");
  const b = src.indexOf('\n});', a);
  assert.ok(a >= 0 && b > a, 'the main paste handler');
  const env = {
    loaded: [], loadSeq: 0, listeners: {}, asked: 0,
    state: { pendingCompare: null },
    mayReplace: () => { env.asked++; return true; },
    window: { addEventListener: (t, f) => { env.listeners[t] = f; } },
    loadFile: (f) => { env.loaded.push(f); env.loadSeq += 1; },
  };
  new Function('env', 'isPhoto', `with (env) { ${src.slice(a, b + 4)} }`)(env, isPhoto);
  return env;
}

function comparePaste() {
  const at = src.lastIndexOf("window.addEventListener('paste', (e) => {\n  if (ui.view !== 'compare'");
  assert.ok(at > 0, 'the compare page paste handler');
  const body = src.slice(src.indexOf('(e) => {', at), src.indexOf('}, true);', at) + 1);
  const env = { calls: [], ui: { view: 'compare' }, state: { img: {} }, $: () => ({ hidden: true }), isPhoto, loadCompareFile: (f) => env.calls.push(f) };
  env.h = new Function('env', `with (env) { return ${body}; }`)(env);
  return env;
}

test('a single RAW file pasted opens, whatever type it comes with', () => {
  for (const f of [RAW, { name: 'P1000001.rw2', type: '' }, { name: 'DSC_0001.nef', type: 'image/x-nikon-nef' }]) {
    const env = mainPaste();
    env.listeners.paste({ clipboardData: { items: [fileItem(f)], files: [f] } });
    assert.deepEqual(env.loaded, [f], f.name);
    assert.equal(env.state.pendingCompare, null, `${f.name}: nothing to compare`);
  }
});

test('pasted text, or a file that is no photo, is left alone', () => {
  const env = mainPaste();
  env.listeners.paste({ clipboardData: { items: [textItem], files: [] } });
  env.listeners.paste({ clipboardData: { items: [textItem] } });
  const pdf = { name: 'notes.pdf', type: 'application/pdf' };
  env.listeners.paste({ clipboardData: { items: [fileItem(pdf)], files: [pdf] } });
  assert.deepEqual(env.loaded, []);
  assert.equal(env.asked, 0, 'no marks are held for it');
});

test('a pasted picture still opens from its clipboard item', () => {
  const env = mainPaste();
  const png = { name: 'image.png', type: 'image/png' };
  env.listeners.paste({ clipboardData: { items: [fileItem(png)], files: [] } });
  assert.deepEqual(env.loaded, [png]);
});

test('on the compare page a single pasted RAW file is the other copy', () => {
  const env = comparePaste();
  let stopped = 0;
  env.h({ clipboardData: { items: [fileItem(RAW)], files: [RAW] }, preventDefault() {}, stopImmediatePropagation() { stopped++; } });
  assert.deepEqual(env.calls, [RAW]);
  assert.equal(stopped, 1, 'the usual handler does not open it as a new photo');
  env.h({ clipboardData: { items: [textItem], files: [] }, preventDefault() {}, stopImmediatePropagation() { stopped++; } });
  assert.equal(env.calls.length, 1, 'pasted text is not a copy');
  assert.equal(stopped, 1);
});
