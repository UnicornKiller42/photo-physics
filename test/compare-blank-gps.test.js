// Which copy looks earlier counts the camera fields each file keeps. A GPS
// block of zeros only (no fix, or Android's wipe of a picked photo) or one
// with no position that reads is no camera data, as the GPS row says, so it
// must not win a copy the "keeps more camera data" point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { earlierCopy } from '../src/compare.js';

const info = (gps) => ({ format: 'jpeg', exif: { make: 'Google', model: 'Pixel 8', gps }, editors: [] });

test('a blank or unreadable GPS block keeps no camera data', () => {
  const none = info(null);
  for (const gps of [{ lat: null, lon: null, alt: null, time: null, blank: true }, { lat: null, lon: null, alt: null, time: null }]) {
    const e = earlierCopy(info(gps), none);
    assert.deepEqual(e.points, { this: 0, other: 0 }, JSON.stringify(gps));
  }
});

test('a GPS position still counts', () => {
  const e = earlierCopy(info({ lat: 52.5, lon: 13.4, alt: null, time: null }), info(null));
  assert.deepEqual(e.points, { this: 1, other: 0 });
});
