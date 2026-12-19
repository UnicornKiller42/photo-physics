// Compare used to call copies the same when their GPS positions differed
// (both read "present"), when only their PNG tIME differed (no row), and
// called them different when they named the same generators in another order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaDiff } from '../src/compare.js';

test('copies placed apart differ on GPS; the same position matches', () => {
  const i = (lat, lon) => ({ format: 'jpeg', exif: { gps: { lat, lon } } });
  assert.deepEqual(metaDiff(i(52.5163, 13.3777), i(48.8584, 2.2945)).rows, [['GPS', '52.5163° N, 13.3777° E', '48.8584° N, 2.2945° E']]);
  assert.deepEqual(metaDiff(i(52.5163, 13.3777), i(52.51630001, 13.37769999)).rows, []);
  assert.deepEqual(metaDiff({ format: 'jpeg', exif: { gps: { blank: true } } }, i(1, 2)).rows[0].slice(1), ['zeros only, no position', '1.0000° N, 2.0000° E']);
});

test('PNG copies saved at other times differ', () => {
  const i = (time) => ({ format: 'png', time });
  assert.deepEqual(metaDiff(i('2024:06:05 10:00:00'), i('2024:06:05 10:00:45')).rows, [['PNG modified', '5 Jun 2024, 10:00 UTC', '5 Jun 2024, 10:00:45 UTC']]);
  assert.equal(metaDiff(i('2024:06:05 10:00:00'), i('2024:06:05 10:00:00')).rows.length, 0);
});

test('the same generators named in another order match', () => {
  const i = (...n) => ({ format: 'png', generators: n.map((name) => ({ name })) });
  assert.deepEqual(metaDiff(i('Midjourney', 'DALL-E'), i('DALL-E', 'Midjourney')).rows, []);
});

test('a position that rounds to zero is not given a side', async () => {
  const { gpsText } = await import('../src/metadata.js');
  assert.equal(gpsText({ lat: -0.00001, lon: -0.00004 }), '0.0000° N, 0.0000° E');
  const i = (lat) => ({ format: 'jpeg', exif: { gps: { lat, lon: 13.3777 } } });
  assert.deepEqual(metaDiff(i(-0.00001), i(0.00001)).rows, []);
});
