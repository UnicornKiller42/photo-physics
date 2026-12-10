// A studio or product shot on an even seamless backdrop has flat margins of
// one level on both sides. They are part of the picture, not padding bars:
// trimming them must not turn a matching thumbnail into a "different shape"
// lead. Real padding bars still go (see jpeg-truncation-thumb-bars.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareThumb, trimBars, fileFindings } from '../src/metadata.js';

/** A backdrop of `level` with a textured subject over the same fraction of the frame. */
function shot(w, h, level) {
  const g = new Float32Array(w * h).fill(level);
  const x0 = Math.round(w * 30 / 160);
  const x1 = Math.round(w * 130 / 160);
  const y0 = Math.round(h * 20 / 120);
  const y1 = Math.round(h * 100 / 120);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const u = (x - x0) / (x1 - x0);
      const v = (y - y0) / (y1 - y0);
      g[y * w + x] = 110 + 50 * Math.sin(u * 9) * Math.cos(v * 6) + (u > 0.4 && v > 0.5 ? 40 : 0);
    }
  }
  return { gray: g, w, h };
}

const meta = { format: 'jpeg', exif: null, text: [], generators: [], editors: [], xmp: null, c2pa: null };

for (const level of [255, 0]) {
  test(`even ${level ? 'white' : 'black'} backdrop margins are kept: no shape lead`, () => {
    const thumb = shot(160, 120, level);
    const main = shot(400, 300, level);
    // trimBars alone still sees the margins as a matching pair of bars.
    assert.deepEqual(trimBars(thumb.gray, 160, 120), { x: 30, y: 20, w: 100, h: 80 });
    const r = compareThumb(thumb, main);
    assert.equal(r.bars, false);
    assert.deepEqual(r.rect, { x: 0, y: 0, w: 160, h: 120 });
    assert.ok(r.aspectDiff < 1e-9, `aspectDiff ${r.aspectDiff}`);
    assert.equal(r.differs, null);
    assert.ok(r.score < 0.2, `score ${r.score}`);
    const items = fileFindings(meta, { w: 400, h: 300, thumb: r });
    assert.ok(!items.some((x) => x.status === 'lead'), JSON.stringify(items));
  });
}

test('a real crop of a backdrop shot is still a shape lead', () => {
  const r = compareThumb(shot(160, 120, 255), shot(300, 300, 255));
  assert.equal(r.differs, 'aspect');
});
