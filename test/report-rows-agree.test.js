// Every finding row in the saved report says what its card says on screen:
// the same verdict, the same counts and the same state (not run, could not
// run, still running). The report may word a row for a reader who never saw
// the screen (src/plain.js print), but never says something else. Every item
// key the app builds (src/app.js) is covered here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHECKS, STATUS_WORD, fileKey } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { reportFindings, notChecked } from '../src/report.js';

const it = (check, key, status = 'info', data = undefined, text = `${check} ${key}`) => ({ check, key, status, data, text });

/** The card as cardsModel in src/app.js builds it, and the report's row for it. */
function both(id, items, ctx = {}) {
  const card = { id, ...CHECKS[id], ...plainCard(id, items, ctx), items };
  return { card, row: reportFindings([card])[0] };
}

// [name, check, items, ctx, screen summary, report summary]
const CASES = [
  // ---------- perspective ----------
  ['running', 'perspective', [], { running: true }, 'Checking…', 'Still running.'],
  ['failed', 'perspective', [], { failed: true }, "Couldn't run on this photo.", "Couldn't run on this photo."],
  ['strict-bad', 'perspective', [it('perspective', 'strict-bad', 'bad')], {}, "The groups marked On ground can't share one horizon.", "The groups marked On ground can't share one horizon."],
  ['region', 'perspective', [it('perspective', 'region', 'lead', { i: 0 })], {}, "One object's edges don't line up with the rest of the scene.", "One object's edges don't line up with the rest of the scene."],
  ['flag', 'perspective', [it('perspective', 'flag', 'lead', { err: 12 })], {}, "One group of lines doesn't point at the scene's horizon.", "One group of lines doesn't point at the scene's horizon."],
  ['strict-ok', 'perspective', [it('perspective', 'strict-ok', 'ok')], {}, 'The groups marked On ground share one horizon.', 'The groups marked On ground share one horizon.'],
  ['ok', 'perspective', [it('perspective', 'ok', 'ok')], {}, 'Straight edges agree on one horizon.', 'Straight edges agree on one horizon.'],
  ['nohz', 'perspective', [it('perspective', 'nohz')], {}, 'Not enough level lines to judge.', 'Not enough level lines to judge.'],
  ['none', 'perspective', [it('perspective', 'none')], {}, 'No straight edges to check.', 'No straight edges to check.'],
  ['strict-close', 'perspective', [it('perspective', 'nohz'), it('perspective', 'strict-close', 'info', { line: false })], {}, 'Not enough level lines to judge.', 'Not enough level lines to judge.'],
  ['lens', 'perspective', [it('perspective', 'ok', 'ok'), it('perspective', 'lens', 'info', { corrected: true, measured: true })], {}, 'Straight edges agree on one horizon.', 'Straight edges agree on one horizon.'],
  // ---------- grain ----------
  ['running', 'grain', [], { running: true }, 'Checking…', 'Still running.'],
  ['failed', 'grain', [], { failed: true }, "Couldn't run on this photo.", "Couldn't run on this photo."],
  ['three patches', 'grain', [it('grain', 'level-clean'), it('grain', 'patch', 'lead'), it('grain', 'patch', 'lead'), it('grain', 'patch', 'lead')], {}, '3 smooth areas have much less grain than similar areas.', '3 smooth areas have much less grain than similar areas.'],
  ['patch', 'grain', [it('grain', 'level-grainy'), it('grain', 'patch', 'lead')], {}, 'One smooth area has much less grain than similar areas.', 'One smooth area has much less grain than similar areas.'],
  ['level-clean', 'grain', [it('grain', 'level-clean', 'info', { shrunk: 50 })], {}, 'Very clean. Phones, editors and generators all do this.', 'Very clean. Phones, editors and generators all do this.'],
  ['level-fairly', 'grain', [it('grain', 'level-fairly')], {}, 'Fairly clean. Phones, editors and generators all do this.', 'Fairly clean. Phones, editors and generators all do this.'],
  ['level-grainy', 'grain', [it('grain', 'level-grainy', 'info', { squares: 4 })], {}, "Grain like a camera's. Generators and editors can add it too.", "Grain like a camera's. Generators and editors can add it too."],
  ['level-none small', 'grain', [it('grain', 'level-none', 'info', { why: 'small' })], {}, 'Too small to measure.', 'Too small to measure.'],
  ['level-none clipped', 'grain', [it('grain', 'level-none', 'info', { why: 'clipped' })], {}, 'Too dark or too bright to measure.', 'Too dark or too bright to measure.'],
  ['level-none colour', 'grain', [it('grain', 'level-none', 'info', { why: 'colour' })], {}, 'Colours too strong to measure.', 'Colours too strong to measure.'],
  ['level-none mixed', 'grain', [it('grain', 'level-none', 'info', { why: 'mixed' })], {}, 'Too dark, too bright or too strongly coloured to measure.', 'Too dark, too bright or too strongly coloured to measure.'],
  ['level-none texture', 'grain', [it('grain', 'level-none', 'info', { why: 'texture' })], {}, 'Too few smooth areas to measure.', 'Too few smooth areas to measure.'],
  // ---------- shadows ----------
  ['bad', 'shadows', [it('shadows', 'bad', 'bad')], { count: 4 }, "The shadows can't all come from one light.", "The shadows can't all come from one light."],
  ['ok', 'shadows', [it('shadows', 'ok', 'ok', { behind: false })], { count: 4 }, 'The marked shadows fit one light.', 'The marked shadows fit one light.'],
  ['one, one pair', 'shadows', [it('shadows', 'one', 'info', { more: 2 })], { count: 1 }, 'Mark 2 more to test.', 'Mark 2 more to test.'],
  ['one, only dead pairs', 'shadows', [it('shadows', 'one', 'info', { more: 3 })], { count: 0 }, 'Mark 3 more to test.', 'Mark 3 more to test.'],
  ['two', 'shadows', [it('shadows', 'two', 'info', { more: 1 })], { count: 2 }, 'Mark 1 more to test.', 'Mark 1 more to test.'],
  // ---------- lines ----------
  ['hz-bad and bad', 'lines', [it('lines', 'hz-bad', 'bad'), it('lines', 'bad', 'bad')], {}, "The groups marked On ground can't share one horizon, and some lines don't meet at one point.", "The groups marked On ground can't share one horizon, and some lines don't meet at one point."],
  ['hz-bad', 'lines', [it('lines', 'hz-bad', 'bad'), it('lines', 'ok', 'ok')], {}, "The groups marked On ground can't share one horizon.", "The groups marked On ground can't share one horizon."],
  ['bad', 'lines', [it('lines', 'bad', 'bad')], {}, "Some marked lines don't meet at one point.", "Some marked lines don't meet at one point."],
  ['ok', 'lines', [it('lines', 'ok', 'ok')], {}, 'Your lines agree.', 'The marked lines agree.'],
  ['hz-ok', 'lines', [it('lines', 'hz-ok', 'ok'), it('lines', 'need', 'info', { more: 1 })], {}, 'Your lines agree.', 'The marked lines agree.'],
  ['need together', 'lines', [it('lines', 'need', 'info', { together: true })], {}, 'Spread the lines in a group farther apart.', 'Spread the lines in a group farther apart.'],
  ['need', 'lines', [it('lines', 'need', 'info', { more: 1 })], {}, 'Mark at least three lines per group.', 'Mark at least three lines per group.'],
  ['hz-need', 'lines', [it('lines', 'ok', 'ok'), it('lines', 'hz-need', 'info', { close: true, line: false })], {}, 'Your lines agree.', 'The marked lines agree.'],
  // ---------- reflections ----------
  ['bad, opposite ways', 'reflections', [it('reflections', 'bad', 'bad', { reversed: 2, tie: true })], {}, 'The reflections run opposite ways.', 'The reflections run opposite ways.'],
  ['bad, one reversed', 'reflections', [it('reflections', 'bad', 'bad', { reversed: 1, tie: false })], {}, 'One reflection lies on the wrong side of its object.', 'One reflection lies on the wrong side of its object.'],
  ['bad, some reversed', 'reflections', [it('reflections', 'bad', 'bad', { reversed: 2, tie: false })], {}, 'Some reflections lie on the wrong side of their objects.', 'Some reflections lie on the wrong side of their objects.'],
  ['bad, one outlier', 'reflections', [it('reflections', 'bad', 'bad', { outliers: 1 })], {}, "One reflection doesn't match the others.", "One reflection doesn't match the others."],
  ['bad', 'reflections', [it('reflections', 'bad', 'bad', { outliers: 0 })], {}, "The reflections don't meet at one point.", "The reflections don't meet at one point."],
  ['ok', 'reflections', [it('reflections', 'ok', 'ok', { parallel: true })], {}, 'The marked reflections fit one flat surface.', 'The marked reflections fit one flat surface.'],
  ['need together', 'reflections', [it('reflections', 'need', 'info', { together: true })], {}, 'Spread the pairs farther apart.', 'Spread the pairs farther apart.'],
  ['need', 'reflections', [it('reflections', 'need', 'info', { more: 1 })], {}, 'Mark at least three pairs.', 'Mark at least three pairs.'],
  // ---------- file (keys come from the wording, see fileKey) ----------
  ['reading', 'file', [], { reading: true }, 'Reading the file…', 'Still being read.'],
  ['generator', 'file', [{ check: 'file', status: 'lead', text: 'Lead: the metadata names an image generator (Midjourney).' }], {}, 'The file says an image generator made it.', 'The file says an image generator made it.'],
  ['truncated', 'file', [{ check: 'file', status: 'lead', text: 'Lead: the file ends early.' }], {}, 'The file is cut off. Part of the picture is missing.', 'The file is cut off. Part of the picture is missing.'],
  ['thumb', 'file', [{ check: 'file', status: 'lead', text: 'Lead: the embedded EXIF thumbnail differs from the photo.' }], {}, "The built-in preview doesn't match the photo.", "The built-in preview doesn't match the photo."],
  ['svg', 'file', [{ check: 'file', status: 'info', text: 'File: an SVG drawing.' }], {}, 'A drawing, not a photo.', 'A drawing, not a photo.'],
  ['editor', 'file', [{ check: 'file', status: 'info', text: 'File: the metadata names an editor (Photoshop).' }], {}, 'The file names an editing app.', 'The file names an editing app.'],
  ['unread', 'file', [{ check: 'file', status: 'info', text: 'File: metadata in BMP files is not read.' }], {}, "This file type's metadata isn't read here.", "This file type's metadata isn't read here."],
  ['nometa', 'file', [{ check: 'file', status: 'info', text: 'File: JPEG with no camera metadata.' }], {}, 'No camera data. Common, and harmless on its own.', 'No camera data. Common, and harmless on its own.'],
  ['dates', 'file', [{ check: 'file', status: 'info', text: 'File: last saved 4 days before it was taken.' }], {}, "The file's dates are out of order.", "The file's dates are out of order."],
  ['resaved', 'file', [{ check: 'file', status: 'info', text: 'File: re-saved by other software.' }], {}, 'Saved again after it was taken. That is routine.', 'Saved again after it was taken. That is routine.'],
  ['resized', 'file', [{ check: 'file', status: 'info', text: 'File: EXIF says 4000 × 3000.' }], {}, 'Saved again after it was taken. That is routine.', 'Saved again after it was taken. That is routine.'],
  ['thumb-ok', 'file', [{ check: 'file', status: 'info', text: 'File: the thumbnail matches the photo.' }], {}, 'Nothing unusual in the file. Metadata is easy to fake.', 'Nothing unusual in the file. Metadata is easy to fake.'],
  ['c2pa', 'file', [{ check: 'file', status: 'info', text: 'File: has content credentials.' }], {}, 'Nothing unusual in the file. Metadata is easy to fake.', 'Nothing unusual in the file. Metadata is easy to fake.'],
  ['other', 'file', [{ check: 'file', status: 'info', text: 'File: Canon EOS R5.' }], {}, 'Nothing unusual in the file. Metadata is easy to fake.', 'Nothing unusual in the file. Metadata is easy to fake.'],
  // ---------- ai ----------
  ['off', 'ai', [it('ai', 'off')], {}, 'Not checked. Needs a one‑time 200 MB download.', 'Not run.'],
  ['wait', 'ai', [it('ai', 'wait')], {}, 'Waiting for the other checks…', 'Still running.'],
  ['running', 'ai', [it('ai', 'running')], { stage: '40%' }, 'Checking… 40%', 'Still running.'],
  ['error', 'ai', [it('ai', 'error')], { aiError: 'The download stopped.' }, "Couldn't run. Try again.", 'Could not run.'],
  ['unsupported', 'ai', [it('ai', 'unsupported')], {}, "This browser can't run the AI check.", "The browser used can't run it."],
  ['hit', 'ai', [it('ai', 'hit', 'lead')], {}, 'A trained model thinks this may be generated.', 'A trained model thinks this may be generated.'],
  ['clean', 'ai', [it('ai', 'clean')], {}, "The model found no signs. That isn't proof.", "The model found no signs. That isn't proof."],
];

const digits = (s) => (String(s).match(/\d+/g) || []).sort();

for (const [name, id, items, ctx, screen, report] of CASES) {
  test(`${id} ${name}: the report row says what the card says`, () => {
    const { card, row } = both(id, items, ctx);
    assert.equal(card.summary, screen);
    assert.equal(row.summary, report);
    // Same verdict: the same status and status word.
    assert.equal(row.status, card.status);
    assert.equal(row.word, STATUS_WORD[card.status] || '');
    // Same counts.
    assert.deepEqual(digits(row.summary).filter((d) => !digits(card.summary).includes(d)), []);
    // (The AI card's progress and download size are not counts of findings.)
    if (id !== 'ai') assert.deepEqual(digits(card.summary), digits(row.summary));
    // A picture never finishes "…", has no buttons, and is read in another browser by someone who made no marks.
    assert.doesNotMatch(row.summary, /…|Try again|Check now|200 MB|download|\bThis browser\b|\bYour\b/);
  });
}

test('the AI row names its state as the not-checked line does', () => {
  const said = { 'Not run.': 'not run', 'Still running.': 'still running', 'Could not run.': 'could not run', "The browser used can't run it.": "the browser used can't run it" };
  for (const key of ['off', 'wait', 'running', 'error', 'unsupported', 'hit', 'clean']) {
    const { card, row } = both('ai', [it('ai', key, key === 'hit' ? 'lead' : 'info')]);
    const line = notChecked([card]);
    if (key === 'hit' || key === 'clean') {
      assert.doesNotMatch(line, /AI check/, key);
      assert.equal(said[row.summary], undefined, key);
    } else {
      assert.match(line, new RegExp(`AI check \\(${said[row.summary]}\\)\\.$`), key);
    }
  }
});

test('the report keeps each finding\'s own line under the row', () => {
  const items = [it('ai', 'error', 'info', undefined, 'AI generation: the check could not run. The download stopped.')];
  const { row } = both('ai', items, { aiError: 'The download stopped.' });
  assert.deepEqual(row.detail, ['AI generation: the check could not run. The download stopped.']);
});

test('every item key the app builds is covered here', () => {
  const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const built = new Set();
  for (const m of src.matchAll(/check: '(\w+)', key: ([^,]+),/g)) {
    for (const k of m[2].matchAll(/(?<!=== )'([\w-]+)'/g)) built.add(`${m[1]}:${k[1]}`);
  }
  assert.ok(built.size >= 30, `found ${built.size} keys in src/app.js`);
  const covered = new Set();
  for (const [, id, items] of CASES) for (const x of items) if (x.key) covered.add(`${id}:${x.key}`);
  assert.deepEqual([...built].filter((k) => !covered.has(k)).sort(), []);
  // File findings carry no key: theirs comes from the wording.
  const fileKeys = new Set(CASES.filter((c) => c[1] === 'file').flatMap((c) => c[2].map((x) => fileKey(x.text))));
  for (const k of ['generator', 'editor', 'thumb', 'thumb-ok', 'nometa', 'unread', 'c2pa', 'resaved', 'resized', 'truncated', 'svg', 'other']) {
    assert.ok(fileKeys.has(k), `file key ${k} is covered`);
  }
});
