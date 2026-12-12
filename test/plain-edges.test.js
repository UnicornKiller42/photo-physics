import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overall } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

test('fairly clean grain is not called very clean', () => {
  const fairly = plainCard('grain', [{ check: 'grain', key: 'level-fairly', status: 'info' }]);
  assert.doesNotMatch(fairly.summary, /very clean/i);
  assert.match(fairly.summary, /^Fairly clean\./);
  assert.doesNotMatch(fairly.body.join(' '), /almost no/);
  const clean = plainCard('grain', [{ check: 'grain', key: 'level-clean', status: 'info' }]);
  assert.match(clean.summary, /^Very clean\./);
});

test('a perspective lead never reads "0°" or "NaN°" when the angle is missing', () => {
  for (const data of [undefined, {}, { err: NaN }, { err: null }]) {
    const c = plainCard('perspective', [{ check: 'perspective', key: 'flag', status: 'lead', data }]);
    const text = c.body.join(' ');
    assert.doesNotMatch(text, /NaN|undefined|\b0°/, JSON.stringify(data));
    assert.match(text, /One group points away from it\./);
  }
  const c = plainCard('perspective', [{ check: 'perspective', key: 'flag', status: 'lead', data: { err: 7.6 } }]);
  assert.match(c.body[0], /about 8° away/);
});

test('a perspective lead with a negative angle reads as a size', () => {
  const c = plainCard('perspective', [{ check: 'perspective', key: 'flag', status: 'lead', data: { err: -9.2 } }]);
  assert.match(c.body[0], /about 9° away/);
});

test('consistent shadows never claim "All 0" when the count is not known', () => {
  const ok = [{ check: 'shadows', key: 'ok', status: 'ok' }];
  assert.doesNotMatch(plainCard('shadows', ok).body[0], /All 0|undefined|NaN/);
  assert.match(plainCard('shadows', ok).body[0], /^All the marked shadows can come from one light\./);
  assert.match(plainCard('shadows', ok, { count: 3 }).body[0], /^All 3 marked shadows/);
});

test('need-more shadow text counts down to one', () => {
  assert.equal(plainCard('shadows', [{ key: 'two', status: 'info' }], { count: 2 }).summary, 'Mark 1 more to test.');
  assert.equal(plainCard('shadows', [{ key: 'one', status: 'info' }], { count: 1 }).summary, 'Mark 2 more to test.');
});

test('the lines card does not say "each group" while a group still needs lines', () => {
  const mixed = plainCard('lines', [{ key: 'ok', status: 'ok' }, { key: 'need', status: 'info' }]);
  assert.doesNotMatch(mixed.body.join(' '), /Each group meets/);
  assert.match(mixed.body.join(' '), /still needs more lines/);
  const hzOnly = plainCard('lines', [{ key: 'hz-ok', status: 'ok' }, { key: 'need', status: 'info' }]);
  assert.doesNotMatch(hzOnly.body.join(' '), /meet at one point|Each group meets/);
  assert.match(hzOnly.body.join(' '), /share one horizon/);
  const done = plainCard('lines', [{ key: 'ok', status: 'ok' }]);
  assert.match(done.body[0], /^Each group meets at one point/);
});

test('waiting only on a third flat group says so, not "three marks"', () => {
  const o = overall([{ check: 'lines', key: 'hz-need', status: 'info' }], { manual: true });
  assert.equal(o.title, 'Not enough marks yet');
  assert.equal(o.sub, 'Mark a third group On ground to test the horizon.');
  const mixed = overall([
    { check: 'lines', key: 'need', status: 'info' },
    { check: 'lines', key: 'hz-need', status: 'info' },
  ], { manual: true });
  assert.match(mixed.sub, /at least three marks/);
});
