// The inline diagrams on how-it-works.html stay legible on a 375 px phone:
// labels draw at least 12 px tall, and stacked labels do not touch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const html = read('how-it-works.html');
const css = read('doc.css');

// Under 561 px: .doc pads 16 px a side and the figure 12 px a side.
const PHONE = 375, SVG_PX = PHONE - 2 * 16 - 2 * 12;
const phone = css.slice(css.indexOf('@media (max-width: 560px) {'));
const unit = Number(/\.doc svg \.t \{ font-size: (\d+)px; \}/.exec(phone)[1]);
const svgs = [...html.matchAll(/<svg viewBox="0 0 (\d+) (\d+)"[^>]*role="img"[\s\S]*?<\/svg>/g)];

test('how-it-works has its diagram', () => assert.ok(svgs.length >= 1));

for (const [svg, w, h] of svgs) {
  const scale = SVG_PX / Number(w);
  test(`diagram ${w}x${h}: labels are at least 12 px on a ${PHONE} px phone`, () => {
    assert.ok(unit * scale >= 12, `${unit} units x ${scale.toFixed(3)} = ${(unit * scale).toFixed(1)} px`);
  });
  test(`diagram ${w}x${h}: labels fit and stacked labels leave a gap`, () => {
    // Ascender about 0.75 em above the baseline, descender 0.25 em below.
    const ys = [...svg.matchAll(/<text x="\d+" y="(\d+)" class="t"/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
    for (const y of ys) assert.ok(y - 0.75 * unit >= 0 && y + 0.25 * unit <= Number(h), `label at y=${y} fits in 0..${h}`);
    for (let i = 1; i < ys.length; i++) {
      if (ys[i] - ys[i - 1] > 3 * unit) continue; // far apart, not stacked
      const gap = (ys[i] - 0.75 * unit) - (ys[i - 1] + 0.25 * unit);
      assert.ok(gap * scale >= 4, `labels at y=${ys[i - 1]} and y=${ys[i]} are ${(gap * scale).toFixed(1)} px apart`);
    }
  });
}
