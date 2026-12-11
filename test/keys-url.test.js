// src/app.js runs against the page, so these pieces are lifted from its source
// and run against stand-ins for the DOM and the History API.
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

test('Delete and Backspace reach the mark handler from a slider, never from a text field', () => {
  const handler = slice("window.addEventListener('keydown'", '  if (keysDialog.open) return;');
  const typingDecl = handler.match(/const typing = [^;]+;/)[0];
  const sliderDecl = handler.match(/const sliderDelete = [^;]+;/)[0];
  assert.match(handler, /if \(typing && !sliderDelete\) return;/);
  class HTMLInputElement { constructor(type) { this.type = type; } }
  class HTMLTextAreaElement {}
  class HTMLSelectElement {}
  const blocked = new Function('e', 't', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement',
    `${typingDecl} ${sliderDecl} return typing && !sliderDelete;`);
  const run = (key, t) => blocked({ key }, t, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement);
  for (const key of ['Delete', 'Backspace']) {
    assert.equal(run(key, new HTMLInputElement('range')), false, `${key} on a slider removes the mark`);
    assert.equal(run(key, new HTMLInputElement('text')), true, `${key} on a text field stays with it`);
    assert.equal(run(key, new HTMLInputElement('number')), true);
    assert.equal(run(key, new HTMLTextAreaElement()), true);
    assert.equal(run(key, new HTMLSelectElement()), true);
    assert.equal(run(key, { isContentEditable: true }), true);
  }
  // Other keys on a slider still belong to it.
  assert.equal(run('s', new HTMLInputElement('range')), true);
  assert.equal(run('ArrowLeft', new HTMLInputElement('range')), true);
});

test('the slider path removes marks through removeSelected, with its guard, so it is one undo step', () => {
  const branch = slice("(e.key === 'Delete' || e.key === 'Backspace') && ui.mark", 'announce(`${id} removed.`, true);');
  assert.match(branch, /removeSelected\(delSel\);/);
  const remove = slice('function removeSelected(', "commit(before, `${id} removed`);");
  assert.ok(remove.includes("if (!sel || sel.kind === 'auto' || !Number.isInteger(sel.i)) return;"));
});

function urlHelpers() {
  const code = slice('let dropExamples = false;', 'function forgetExamplesParam() {\n  dropExamples = true;\n  settleUrl();\n}');
  const env = { pushed: false, popSkip: 0, href: 'https://example.test/app/?examples', calls: [] };
  const location = { get href() { return env.href; } };
  const history = {
    state: null,
    replaceState(s, _t, url) { env.calls.push(url); env.href = new URL(url, env.href).href; },
  };
  const make = new Function('env', 'location', 'history',
    `let pushed, popSkip; const sync = () => { pushed = env.pushed; popSkip = env.popSkip; };
     ${code}
     return { forget() { sync(); forgetExamplesParam(); }, settle() { sync(); settleUrl(); } };`);
  return { env, api: make(env, location, history) };
}

test('opening a photo drops ?examples and keeps the other parameters', () => {
  const { env, api } = urlHelpers();
  api.forget();
  assert.deepEqual(env.calls, ['/app/']);
  const b = urlHelpers();
  b.env.href = 'https://example.test/app/?examples&mode=lines#x';
  b.api.forget();
  assert.deepEqual(b.env.calls, ['/app/?mode=lines#x']);
});

test('the address is left alone without ?examples', () => {
  const { env, api } = urlHelpers();
  env.href = 'https://example.test/app/?demo';
  api.forget();
  assert.deepEqual(env.calls, []);
});

test('while our own history entry is on top, the change waits for popstate', () => {
  const { env, api } = urlHelpers();
  env.popSkip = 1;
  api.forget();
  assert.deepEqual(env.calls, [], 'a back() is still on its way');
  env.popSkip = 0;
  api.settle();
  assert.deepEqual(env.calls, ['/app/']);
  api.settle();
  assert.equal(env.calls.length, 1, 'done once');
  const b = urlHelpers();
  b.env.pushed = true;
  b.api.forget();
  assert.deepEqual(b.env.calls, []);
  b.env.pushed = false;
  b.api.settle();
  assert.deepEqual(b.env.calls, ['/app/']);
});

test('popstate settles the address, and a photo load asks for it', () => {
  const pop = slice("window.addEventListener('popstate'", '\n});');
  assert.match(src, /function loadImage\([\s\S]*?forgetExamplesParam\(\);/);
  assert.ok(slice('function loadImage(', 'forgetExamplesParam();').length < 4000);
});
