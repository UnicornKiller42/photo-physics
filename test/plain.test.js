import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overall, plainCard, splitName, groupName, autoGroupName, RESERVED_LETTERS } from '../src/plain.js';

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
