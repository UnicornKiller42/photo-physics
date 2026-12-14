// Wording of the Your lines card, the caveats under bad findings, and the
// "On ground" wording shared by the cards and the marking help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { badCaveat, CHECKS } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const text = (c) => [c.summary, ...c.body].join(' ');

test('a horizon failure and a group failure are both said on the lines card', () => {
  const c = plainCard('lines', [
    { key: 'hz-bad', status: 'bad', box: { x: 0, y: 0, w: 1, h: 1 } },
    { key: 'bad', status: 'bad' },
  ]);
  assert.equal(c.status, 'bad');
  assert.match(c.summary, /share one horizon/);
  assert.match(c.summary, /don't meet at one point/);
  assert.match(text(c), /don’t meet at one point/);
  // Only the horizon: no claim about a group's own lines.
  const hzOnly = plainCard('lines', [{ key: 'hz-bad', status: 'bad', box: { x: 0, y: 0, w: 1, h: 1 } }]);
  assert.doesNotMatch(text(hzOnly), /meet at one point|drawn in red/);
});

test('the horizon failure points at a group only when one was identified', () => {
  const odd = plainCard('lines', [{ key: 'hz-bad', status: 'bad', box: { x: 0, y: 0, w: 1, h: 1 } }]);
  assert.match(text(odd), /likeliest odd one out/);
  const none = plainCard('lines', [{ key: 'hz-bad', status: 'bad', box: null }]);
  assert.doesNotMatch(text(none), /\bIts\b|\bits\b|odd one out/);
  assert.match(text(none), /which group is off/);
  for (const c of [odd, none]) assert.doesNotMatch(text(c), /Its lines are drawn in red/);
});

test('the caveat under a bad finding names causes for that check', () => {
  assert.match(badCaveat('shadows'), /wrong pairing/);
  assert.match(badCaveat('shadows'), /second light/);
  assert.match(badCaveat('reflections'), /mismatched pair/);
  assert.match(badCaveat('reflections'), /curved or rippled surface/);
  assert.doesNotMatch(badCaveat('reflections'), /second light|wrong pairing/);
  assert.match(badCaveat('lines'), /On ground/);
  assert.match(badCaveat('lines'), /curved edge/);
  assert.doesNotMatch(badCaveat('lines'), /second light|pairing/);
  assert.equal(badCaveat('grain'), 'Check each mark before concluding anything.');
  for (const id of ['shadows', 'reflections', 'lines', 'perspective', 'grain']) {
    assert.match(badCaveat(id), /^Check each mark before concluding anything[:.]/);
    assert.doesNotMatch(badCaveat(id), /!/);
  }
});

test('the cards and the marking help say On ground, not lie flat or lie level', () => {
  // The checkbox the user ticks.
  assert.match(html, /On ground/);
  const cards = [
    plainCard('lines', [{ key: 'hz-bad', status: 'bad' }, { key: 'bad', status: 'bad' }]),
    plainCard('lines', [{ key: 'ok', status: 'ok' }]),
    plainCard('lines', [{ key: 'hz-ok', status: 'ok' }, { key: 'need', status: 'info' }]),
    plainCard('perspective', [{ key: 'strict-bad', status: 'bad' }]),
    plainCard('perspective', [{ key: 'strict-ok', status: 'ok' }]),
  ];
  const words = [...cards.map(text), CHECKS.lines.how, badCaveat('lines'), badCaveat('perspective')].join(' ');
  const help = html.slice(html.indexOf('id="linesHelp"'), html.indexOf('id="reflectHelp"'));
  for (const t of [words, help]) {
    assert.doesNotMatch(t, /lie flat|lying flat|lie level|lies flat|flat groups|marked as level/);
  }
  assert.match(words, /marked On ground/);
});

test('the marking help says how to remove a mark', () => {
  const help = html.slice(html.indexOf('<summary><span>How to mark'), html.indexOf('</details>', html.indexOf('How to mark')));
  assert.match(help, /To remove a mark, select it and press Delete or tap the bin beside Undo\./);
  assert.match(help, /a selected line gets a Remove button in its group's row\. Undo brings it back\./);
});

test('the marking help names the bin, and lines no longer get a row × of their own', () => {
  // Lines have no rows, so "use × in its row" left line marks without a way
  // to remove them on a touch screen; the bin is the phone's Delete key.
  const help = html.slice(html.indexOf('<summary><span>How to mark'), html.indexOf('</details>', html.indexOf('How to mark')));
  assert.doesNotMatch(help, /or use × in its row/);
  assert.match(html, /id="delSel"[^>]*aria-label="Remove selected mark"[^>]*><i data-glyph="trash">/);
  assert.match(html, /id="undo"[\s\S]{0,400}id="delSel"/, 'the bin sits beside Undo');
});
