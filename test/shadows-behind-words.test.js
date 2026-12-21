// When the light is behind the camera, the shadow wedges flip and the green
// area marks the point the shadows point towards, which lies opposite the
// light (Kee, O'Brien & Farid). Nothing the user reads may call that area,
// or the arrow to it, "the light".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shadowArrowText } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { reportFindings, parseAnalysis } from '../src/report.js';
import { analyzeShadows } from '../src/solver.js';
import { EXAMPLES } from '../src/examples.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const app = read('src/app.js');
const callsLight = /light (is|can be) (this way|here)|where the light can be|arrow points to (it|the light)\b(?!, and the light is the other way)/;

test('the arrow tag names the light only when it is in front', () => {
  assert.equal(shadowArrowText(false), 'light is this way');
  const behind = shadowArrowText(true);
  assert.match(behind, /shadows point this way/);
  assert.match(behind, /behind camera/);
  assert.doesNotMatch(behind, /light is this way/);
  // A canvas tag: short enough for a phone.
  assert.ok(behind.length <= 48, behind);
});

test('the arrow tag names both sides when the light fits either', () => {
  const either = shadowArrowText(false, true);
  assert.equal(either, 'light is this way, or behind camera');
  assert.ok(either.length <= 48, either);
  // Behind only still wins: there the area is not the light.
  assert.equal(shadowArrowText(true, true), shadowArrowText(true));
});

test('the canvas arrow takes its words from shadowArrowText, by front, behind or either', () => {
  assert.doesNotMatch(app, /offscreenArrow\([^;]*'light is this way'/);
  assert.match(app, /offscreenArrow\([^;]*shadowArrowText\(!res\.front\.length, res\.front\.length && res\.behind\.length\)/);
});

test('the front card is unchanged', () => {
  const p = plainCard('shadows', [{ key: 'ok', status: 'ok', data: { behind: false } }], { count: 4 });
  assert.equal(p.summary, 'The marked shadows fit one light.');
  assert.deepEqual(p.body, ['All 4 marked shadows can come from one light. The green area shows where the light can be; when it is off screen, an arrow points to it.']);
  // Items without data (older callers) read the same.
  assert.deepEqual(plainCard('shadows', [{ key: 'ok', status: 'ok' }], { count: 4 }).body, p.body);
});

test('the behind card says the light is behind the photographer, opposite the green area', () => {
  const p = plainCard('shadows', [{ key: 'ok', status: 'ok', data: { behind: true } }], { count: 4 });
  assert.equal(p.summary, 'The marked shadows fit one light.');
  const body = p.body.join(' ');
  assert.match(body, /behind the photographer/);
  assert.match(body, /opposite the light/);
  assert.match(body, /the light is the other way/);
  assert.doesNotMatch(body, /where the light can be/);
});

test('the finding text and report say what the green area is behind the camera', () => {
  // verdictItems words both cases and passes front or behind on to the card.
  assert.match(app, /data: n >= 3 \? \{ behind, either \} : \{ behind, more: 1 \}/);
  const m = app.match(/`(Shadows: \$\{all\} can come from one light source behind the camera\.[^`]*)`/);
  assert.ok(m, 'behind wording in verdictItems');
  assert.match(m[1], /opposite the light/);
  assert.doesNotMatch(m[1], callsLight);
  assert.match(app, /`Shadows: \$\{all\} can come from one light source in front of \$\{either \? 'or behind ' : ''\}the camera\./);

  // The report lists the item's text as the finding's detail.
  const text = m[1].replace('${all}', 'all 4');
  const card = { id: 'shadows', status: 'ok', ...plainCard('shadows', [{ key: 'ok', status: 'ok', data: { behind: true } }], { count: 4 }), items: [{ check: 'shadows', key: 'ok', status: 'ok', text, data: { behind: true } }] };
  const [row] = reportFindings([card]);
  assert.equal(row.summary, 'The marked shadows fit one light.');
  assert.deepEqual(row.detail, [text]);
});

test('the bollards example is a behind case, and its notes say so truthfully', () => {
  const a = parseAnalysis(JSON.parse(read('examples/bollards.json')));
  const r = analyzeShadows(a.shadows, { x: 960, y: 639 });
  assert.ok(r.consistent);
  assert.equal(r.front.length, 0);
  assert.ok(r.behind.length >= 3);
  const note = EXAMPLES.find((c) => c.id === 'bollards').note.text;
  assert.match(note, /behind the photographer/);
  assert.doesNotMatch(note, /light\. It lies below the frame/);
  assert.match(note, /green area just below the frame is not the sun/);
  // The other bollards cases find no single light, so they name no area.
  for (const id of ['bollards-doctored', 'bollards-pairing']) {
    const b = parseAnalysis(JSON.parse(read(`examples/${id}.json`)));
    assert.equal(analyzeShadows(b.shadows, { x: 960, y: 639 }).consistent, false, id);
  }
});
