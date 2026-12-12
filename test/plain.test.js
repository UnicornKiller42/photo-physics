import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overall, splitName, groupName, autoGroupName, RESERVED_LETTERS, cleanText, clipText, isolate, AI_ERRORS, MODULE_ERROR } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { AI_NOTES } from '../src/detector.js';

test('overall counts disagreeing checks, not findings', () => {
  const items = [
    ...Array.from({ length: 30 }, () => ({ check: 'lines', status: 'bad' })),
    { check: 'shadows', status: 'bad' },
    { check: 'file', status: 'lead' },
  ];
  assert.equal(overall(items).title, "2 things don't add up");
  assert.equal(overall([{ check: 'grain', status: 'lead' }, { check: 'grain', status: 'lead' }]).title, 'One thing worth a closer look');
});

test('reflections only blame one when there is exactly one odd one out', () => {
  const one = plainCard('reflections', [{ key: 'bad', status: 'bad', data: { outliers: 1 } }]);
  assert.equal(one.summary, "One reflection doesn't match the others.");
  const many = plainCard('reflections', [{ key: 'bad', status: 'bad', data: { outliers: 0 } }]);
  assert.equal(many.summary, "The reflections don't meet at one point.");
});

test('file names are cut in the middle, keeping the end and extension', () => {
  const name = 'IMG_20261209_183512_HDR_Portrait_Familienfeier_final_FINAL_v12.jpg';
  const [head, tail] = splitName(name);
  assert.equal(head + tail, name);
  assert.equal(tail, '_FINAL_v12.jpg');
  assert.deepEqual(splitName('cat.jpg'), ['cat.jpg', '']);
});

test('splitName never splits an emoji', () => {
  const name = 'Sonnenuntergang_am_Meer_mit_der_Familie_🧑‍🎨🌅.png';
  const [head, tail] = splitName(name);
  assert.equal(head + tail, name);
  assert.ok(!/[\uD800-\uDBFF]$/.test(head), 'head ends in a lone surrogate');
  assert.ok(!/^[\uDC00-\uDFFF‍]/.test(tail), 'tail starts mid-emoji');
});

test('group names run A..Z without the reserved letters, then AA, AB, and never end in a digit', () => {
  assert.equal(groupName(0), 'A');
  assert.equal(groupName(3), 'D');
  assert.equal(groupName(6), 'H'); // G is the grain areas' letter
  assert.equal(groupName(20), 'Z');
  assert.equal(groupName(21), 'AA');
  assert.equal(groupName(22), 'AB');
  assert.equal(groupName(47), 'BA');
  assert.equal(new Set(Array.from({ length: 100 }, (_, i) => groupName(i))).size, 100);
  for (let i = 0; i < 1000; i++) assert.match(groupName(i), /^[A-Z]+$/);
});

test('user groups never take a letter the app uses for its own items', () => {
  for (let i = 0; i < 1000; i++) assert.ok(![...RESERVED_LETTERS].includes(groupName(i)), groupName(i));
  for (const c of 'GPRSV') assert.ok(RESERVED_LETTERS.includes(c));
});

test('automatic group IDs can never clash with user groups or their lines', () => {
  // Every ID a user can make with up to 700 groups of 99 lines each.
  const user = new Set();
  for (let i = 0; i < 700; i++) {
    const g = groupName(i);
    user.add(g);
    for (let k = 1; k < 100; k++) user.add(`${g}${k}`);
  }
  for (let i = 0; i < 99; i++) {
    const id = autoGroupName(i);
    assert.equal(id, `V${i + 1}`);
    assert.ok(!user.has(id), `${id} clashes with a user ID`);
  }
  // The same holds for shadows S1, reflections R1, perspective areas P1 and grain areas G1.
  for (const p of 'SRPG') for (let k = 1; k < 100; k++) assert.ok(!user.has(`${p}${k}`), `${p}${k}`);
});

test('text from a file loses control and bidi characters', () => {
  // A right-to-left override would turn the rest of the app's sentence around.
  assert.equal(cleanText('photo\u202Egpj.exe'), 'photogpj.exe');
  assert.equal(cleanText('\u2066a\u2069 \u202Ab\u202C \u200Fc'), 'a b c');
  assert.equal(cleanText('bell\u0007esc\u001b[31m nul\u0000end'), 'bell esc [31m nul end');
  assert.equal(cleanText('C1\u0085\u009b'), 'C1  ');
  assert.equal(cleanText('line\nbreak\ttab'), 'line\nbreak\ttab');
  assert.equal(cleanText('lone \ud83d high'), 'lone \ufffd high');
  assert.equal(cleanText('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>');
  assert.equal(cleanText('東京 مرحبا 👨‍👩‍👧‍👦'), '東京 مرحبا 👨‍👩‍👧‍👦');
  assert.equal(cleanText(null), '');
});

test('clipping never splits an emoji', () => {
  const family = '👨‍👩‍👧‍👦';
  assert.equal(clipText('short', 10), 'short');
  const c = clipText(`ab${family}${family}cd`, 4);
  assert.equal(c, `ab${family}…`);
  assert.equal(clipText('x'.repeat(500), 400).length, 400);
  assert.ok(clipText('x'.repeat(500), 400).endsWith('…'));
});

test('right-to-left file text is isolated when quoted, other text is not', () => {
  assert.equal(isolate('Canon EOS R3'), 'Canon EOS R3');
  assert.equal(isolate('東京'), '東京');
  assert.equal(isolate('שלום Photoshop'), '\u2068שלום Photoshop\u2069');
  assert.equal(isolate('مرحبا'), '\u2068مرحبا\u2069');
});

test('the AI card names why the check stopped, and says when the model could not be kept', () => {
  const err = plainCard('ai', [{ check: 'ai', key: 'error', status: 'info' }], { aiError: AI_ERRORS.network });
  assert.deepEqual(err.body, [AI_ERRORS.network]);
  assert.deepEqual(plainCard('ai', [{ check: 'ai', key: 'error', status: 'info' }]).body, ['The check could not run in this browser.']);
  const done = plainCard('ai', [{ check: 'ai', key: 'clean', status: 'info' }], { aiNote: AI_NOTES.quota });
  assert.equal(done.body.at(-1), AI_NOTES.quota);
  // Short, plain sentences: no codes, no HTTP, no stack traces.
  for (const m of [...Object.values(AI_ERRORS), ...Object.values(AI_NOTES)]) {
    assert.ok(m.length < 130 && /[.]$/.test(m) && !/HTTP|wasm|undefined|Error/.test(m), m);
  }
});

test('a part that failed to load asks for a reload, not another try', () => {
  // Safari keeps a failed module until the page reloads.
  assert.match(MODULE_ERROR, /reload the page/);
  assert.doesNotMatch(MODULE_ERROR, /try again/i);
});
