// The words for Compare with another copy (compareCard and friends at the
// end of src/compare.js, COMPARE_ROW and COMPARE_LIMITS in src/plain.js): every result reads as the plan words it, none calls a copy
// the original or says anything proves something, and the one that looks
// earlier is a hint with a lead of two points, never a verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareCard, earlierText, compareAreaText, compareMetaMore, compareCanvasText, COMPARE_CAVEAT } from '../src/compare.js';
import { COMPARE_ROW, COMPARE_LIMITS } from '../src/plain.js';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

const base = {
  kind: 'same', mirror: false, frame: { x: 0, y: 0, w: 1, h: 1 }, areas: [], global: false,
  sizeA: { w: 4032, h: 3024 }, sizeB: { w: 4032, h: 3024 }, meta: { rows: [], same: 0, unread: null },
  earlier: { which: null, reasons: [], points: { this: 0, other: 0 } },
};
const area = (x0, y0, x1, y1, share = 0.02) => ({ x0, y0, x1, y1, share, blocks: 4 });

const CASES = {
  same: base,
  scaled: { ...base, kind: 'scaled', sizeB: { w: 1080, h: 810 } },
  mirror: { ...base, kind: 'mirror', mirror: true },
  cropOther: { ...base, kind: 'crop', frame: { x: 0.3, y: 0, w: 0.7, h: 1 } },
  cropThis: { ...base, kind: 'crop', frame: { x: -0.43, y: 0, w: 1.43, h: 1 } },
  areas: { ...base, areas: [area(0.1, 0.1, 0.2, 0.2), area(0.6, 0.6, 0.7, 0.7)] },
  one: { ...base, kind: 'scaled', sizeB: { w: 1080, h: 810 }, areas: [area(0.4, 0.4, 0.5, 0.5)] },
  many: { ...base, areas: Array.from({ length: 5 }, (_, i) => area(i / 5, 0, i / 5 + 0.1, 0.1)) },
  global: { ...base, global: true },
  none: { ...base, kind: 'none', frame: null },
  unsure: { ...base, kind: 'unsure' },
  // A copy is small with under 16 pixels on its short side (MIN_SIDE).
  small: { ...base, kind: 'small', small: 'both', frame: null, sizeA: { w: 12, h: 9 }, sizeB: { w: 12, h: 9 } },
  smallOther: { ...base, kind: 'small', small: 'other', frame: null, sizeB: { w: 12, h: 9 } },
  flat: { ...base, kind: 'unsure', flat: 'both', frame: null },
  flatThis: { ...base, kind: 'unsure', flat: 'this', frame: null },
  earlierOther: { ...base, kind: 'scaled', sizeB: { w: 1080, h: 810 }, earlier: { which: 'other', reasons: ['larger', 'camera', 'quality'] } },
};

const allText = (c) => [c.title, c.sub, ...c.notes, c.earlier, c.caveat].join(' ');

test('every result is worded as planned', () => {
  const c = (k) => compareCard(CASES[k]);
  assert.equal(c('same').status, 'ok');
  assert.equal(c('same').title, 'No edits found between the copies.');
  assert.equal(c('same').sub, 'Both copies show the same picture. Apart from size and compression, nothing differs that this check can see.');

  assert.equal(c('areas').status, 'lead');
  assert.equal(c('areas').title, '2 areas differ.');
  assert.equal(c('areas').sub, 'The copies show the same picture, but 2 areas differ by more than re-saving explains, outlined as C1 and C2. Something may have been added, removed or retouched in one of them.');
  assert.equal(c('one').title, '1 area differs.');
  assert.match(c('one').sub, /one area differs by more than re-saving explains, outlined as C1\./);
  assert.deepEqual(c('one').notes, ['The same picture at a different size (4032 × 3024 versus 1080 × 810).']);
  assert.match(c('many').sub, /outlined as C1 to C5\./);

  assert.equal(c('cropThis').status, 'info');
  assert.equal(c('cropThis').title, 'A different crop.');
  assert.equal(c('cropThis').sub, 'The other copy shows the same scene, cut differently: this photo shows about 70% of it, without the left side. A crop can remove context that changes what a photo seems to show.');
  assert.match(c('cropOther').sub, /it shows about 70% of this photo, without the left side\./);

  assert.equal(c('scaled').title, 'The same picture at a different size (4032 × 3024 versus 1080 × 810).');
  assert.equal(c('mirror').title, 'The other copy is the same picture, mirrored.');
  assert.equal(c('none').title, 'Probably not the same photo.');
  assert.equal(c('none').sub, 'These two pictures don’t line up, even turned. They may show the same place from another angle, or a different photo altogether. A very tight crop, or a crop that is also turned or mirrored, may not line up either. This check only compares copies of one photo.');
  assert.equal(c('unsure').title, 'These copies couldn’t be lined up.');
  assert.equal(c('global').title, 'Too much differs to point at areas.');
  assert.match(c('global').sub, /as after a filter, a colour change or heavy compression\./);
  for (const k of ['none', 'unsure', 'global', 'scaled', 'mirror', 'cropThis']) assert.equal(c(k).status, 'info', k);
});

test('no result calls a copy the original or says anything proves something', () => {
  for (const [k, r] of Object.entries(CASES)) {
    const t = allText(compareCard(r));
    assert.doesNotMatch(t, /\boriginal\b/i, k);
    assert.doesNotMatch(t, /\bprove[sdn]?\b|\bproving\b/i, k);
    assert.doesNotMatch(t, /\b(fake|forged|forgery|manipulated|authentic|genuine)\b/i, k);
  }
  for (const t of [COMPARE_CAVEAT, ...COMPARE_LIMITS]) assert.doesNotMatch(t, /\boriginal\b|\bprove/i);
});

test('the earlier copy is a hint, named only with reasons', () => {
  assert.equal(earlierText(CASES.earlierOther.earlier),
    'The other copy looks like the earlier one: it is larger, keeps more camera data and was saved at higher quality. That is a hint, not proof: metadata can be copied, and a copy can be enlarged.');
  assert.match(earlierText({ which: 'this', reasons: ['more', 'noEditor'] }), /^This photo looks like the earlier one: it shows more of the scene and names no editing software\. That is a hint, not proof/);
  assert.equal(earlierText({ which: null, reasons: [] }), 'Neither copy stands out as the earlier one.');
  assert.equal(earlierText(null), 'Neither copy stands out as the earlier one.');
});

test('area rows say where the area is and how much it covers', () => {
  assert.deepEqual(compareAreaText(area(0.05, 0.05, 0.15, 0.15, 0.012)), { name: 'Top left', sub: 'About 1% of the picture' });
  assert.deepEqual(compareAreaText(area(0.45, 0.45, 0.55, 0.55, 0.04)), { name: 'Centre', sub: 'About 4% of the picture' });
  assert.deepEqual(compareAreaText(area(0.45, 0.8, 0.55, 0.9, 0.004)), { name: 'Bottom', sub: 'Under 1% of the picture' });
  assert.equal(compareAreaText(area(0.8, 0.4, 0.9, 0.5)).name, 'Middle right');
});

test('the caveat names what the check cannot see', () => {
  assert.match(COMPARE_CAVEAT, /about 3% of the width/);
  assert.match(COMPARE_CAVEAT, /both copies/);
  assert.match(COMPARE_CAVEAT, /not proof/);
});

test('the home row starts with the words src/plain.js puts back', () => {
  assert.ok(index.includes(`<span class="row-title" id="cmpRowTitle">Compare with another copy</span><span class="row-sub" id="cmpRowSub">${COMPARE_ROW}</span>`));
});

test('pictures too small or too plain say so, not that the copies match or differ', () => {
  const c = (k) => compareCard(CASES[k]);
  assert.equal(c('small').title, 'Too small to compare.');
  assert.equal(c('small').sub, 'Both copies have too few pixels to line the copies up or see what differs. A larger copy may work.');
  assert.match(c('smallOther').sub, /^The other copy has too few pixels/);
  assert.equal(c('flat').title, 'Too plain to compare.');
  assert.equal(c('flat').sub, 'Both copies are almost one flat colour, with nothing to line the copies up by. This check can’t say whether they show the same picture.');
  assert.match(c('flatThis').sub, /^This photo is almost one flat colour/);
  for (const k of ['small', 'smallOther', 'flat', 'flatThis']) {
    assert.equal(c(k).status, 'info', k);
    assert.doesNotMatch(allText(c(k)), /No edits found|Probably not the same/, k);
  }
});

test('the fields that match are counted in plain English', () => {
  const m = (rows, same, unread = null) => compareMetaMore({ rows: Array.from({ length: rows }, () => ['Software', 'a', 'b']), same, unread });
  assert.equal(m(0, 1), '1 field matches.');
  assert.equal(m(0, 4), 'All 4 fields match.');
  assert.equal(m(0, 0), 'Neither file states anything to compare.');
  assert.equal(m(2, 1), '1 other field matches.');
  assert.equal(m(2, 3), '3 other fields match.');
  assert.equal(m(2, 0), '');
  assert.equal(m(0, 1, 'this'), 'This photo’s file couldn’t be read, so only the pixel sizes are compared.');
  assert.equal(m(0, 1, 'other'), 'The other copy’s file couldn’t be read, so only the pixel sizes are compared.');
  for (let n = 0; n < 6; n++) assert.doesNotMatch(m(0, n), /All 1 /);
});

test('the photo on the compare page is described by the comparison', () => {
  const done = (r, more = {}) => ({ busy: false, show: 'diff', result: { ...base, ...r }, ...more });
  assert.equal(compareCanvasText(done({ areas: [area(0.1, 0.1, 0.2, 0.2), area(0.3, 0.3, 0.4, 0.4), area(0.5, 0.5, 0.6, 0.6)] })),
    ', outlining C1, C2 and C3, the areas that differ from the other copy. They are listed under Areas that differ.');
  assert.match(compareCanvasText(done({ areas: Array.from({ length: 5 }, () => area(0, 0, 0.1, 0.1)) })), /^, outlining C1 to C5, the areas that differ/);
  assert.match(compareCanvasText(done({ areas: [area(0.1, 0.1, 0.2, 0.2)] })), /^, outlining C1, the area that differs from the other copy\. It is listed/);
  assert.equal(compareCanvasText(done({}, { show: 'other' })), ', showing the other copy in its place, lined up on it.');
  assert.match(compareCanvasText(done({})), /No area that differs from the other copy is outlined\.$/);
  assert.match(compareCanvasText(done({ kind: 'crop', frame: { x: 0.3, y: 0, w: 0.7, h: 1 } })), /dashed frame/);
  assert.equal(compareCanvasText(done({ kind: 'none' })), '. Nothing from the comparison is drawn on it.');
  assert.equal(compareCanvasText({ busy: true, result: null }), ', while it is compared with the other copy.');
  for (const t of [compareCanvasText(done({})), compareCanvasText({ busy: true })]) assert.doesNotMatch(t, /\bmarks?\b/);
});
