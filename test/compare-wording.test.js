// The words for Compare with another copy (compareCard and friends in
// src/plain.js): every result reads as the plan words it, none calls a copy
// the original or says anything proves something, and the one that looks
// earlier is a hint with a lead of two points, never a verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareCard, earlierText, compareAreaText, COMPARE_ROW, COMPARE_CAVEAT, COMPARE_LIMITS } from '../src/plain.js';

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
  assert.equal(c('none').sub, 'These two pictures don’t line up. They may show the same place from another angle, or a different photo altogether. This check only compares copies of one photo.');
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
