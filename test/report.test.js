import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serialize, parseAnalysis, baseName, sha256, FORMAT, idRuns, wrapRich, figureChecks, reportFindings, SITE, chipIds, lines as wrapLines, breakWord, fitLines } from '../src/report.js';
import { CHECKS, STATUS_WORD, groupName, autoGroupName } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const sample = {
  name: 'street.jpg',
  w: 4000,
  h: 3000,
  hash: 'ab'.repeat(32),
  constraints: [{ s: { x: 10.123, y: 20 }, o: { x: 30, y: 40 }, deg: 3 }],
  groups: [{ name: 'A', flat: true, segments: [{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, deg: 1 }] }],
  reflections: [{ a: { x: 5, y: 6 }, b: { x: 7, y: 8 }, deg: 2 }],
};

test('an analysis survives a save and load round trip', () => {
  const json = JSON.parse(JSON.stringify(serialize(sample)));
  assert.equal(json.format, FORMAT);
  assert.equal(json.image.sha256, sample.hash);
  const p = parseAnalysis(json);
  assert.deepEqual(p.shadows, [{ s: { x: 10.12, y: 20 }, o: { x: 30, y: 40 }, deg: 3 }]);
  assert.deepEqual(p.groups, [{ name: 'A', flat: true, segments: [{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, deg: 1 }] }]);
  assert.deepEqual(p.reflections, [{ a: { x: 5, y: 6 }, b: { x: 7, y: 8 }, deg: 2 }]);
  assert.equal(p.image.width, 4000);
});

test('foreign or broken files are refused with a readable message', () => {
  assert.throws(() => parseAnalysis(null), /not a Photo Physics analysis/);
  assert.throws(() => parseAnalysis({ format: 'something/2' }), /Unsupported analysis format/);
  // The format string comes from the file and is shown on screen: no bidi or
  // control characters, and an emoji cut at the limit stays whole.
  // Cleaned first, so the 40 count what shows: one emoji more than fits.
  const format = `\u202Eevil\u0007${'x'.repeat(31)}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}`;
  let message = '';
  try { parseAnalysis({ format }); } catch (err) { message = err.message; }
  assert.match(message, /^Unsupported analysis format: /);
  assert.doesNotMatch(message, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
  assert.doesNotMatch(message, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
  assert.ok(message.endsWith('\u{1F600}…'));
  assert.throws(
    () => parseAnalysis({ format: FORMAT, shadows: [{ shadow: { x: 'a', y: 1 }, object: { x: 1, y: 1 } }] }),
    /invalid point/,
  );
});

test('missing sections and silly tolerances fall back to defaults', () => {
  const p = parseAnalysis({ format: FORMAT, shadows: [{ shadow: { x: 1, y: 1 }, object: { x: 2, y: 2 }, tolerance: 999 }] });
  assert.equal(p.shadows[0].deg, 3);
  assert.deepEqual(p.groups, []);
  assert.deepEqual(p.reflections, []);
});

test('file names are made safe for downloads', () => {
  assert.equal(baseName('Holiday photo (1).JPEG'), 'Holiday-photo-1');
  assert.equal(baseName(''), 'image');
  assert.equal(baseName('../../etc/passwd'), 'etc-passwd'); // no leading dot: not a hidden file
});

test('sha256 matches a known digest', async () => {
  const h = await sha256(new TextEncoder().encode('abc').buffer);
  assert.equal(h, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('attached shadows survive a save and load round trip', () => {
  const withAttached = { ...sample, constraints: [...sample.constraints, { type: 'attached', p: { x: 1, y: 2 }, n: { x: 3, y: 4 }, deg: 5 }] };
  const p = parseAnalysis(JSON.parse(JSON.stringify(serialize(withAttached))));
  assert.deepEqual(p.shadows[1], { type: 'attached', p: { x: 1, y: 2 }, n: { x: 3, y: 4 }, deg: 5 });
  assert.equal(p.shadows[0].type, undefined);
});

// ---------- findings text ----------

const chips = (runs) => runs.filter((r) => r.id).map((r) => r.text);

test('only IDs of the current analysis become chips', () => {
  const ids = new Set(['S1', 'S3', 'C1', 'P1', 'R2']);
  const text = 'Shadows S1 and S3 disagree; C1 is off, see area P1 and R2. Camera: Canon EOS R3, Photoshop CS5.1, S4.';
  const runs = idRuns(text, ids);
  assert.deepEqual(chips(runs), ['S1', 'S3', 'C1', 'P1', 'R2']);
  assert.equal(runs.map((r) => r.text).join(''), text);
});

test('automatic groups V1, V2 are chips next to a user group D and its lines', () => {
  const user = [0, 1, 2, 3].map(groupName);
  assert.deepEqual(user, ['A', 'B', 'C', 'D']);
  const ids = new Set([...user, 'D1', 'D2', autoGroupName(0), autoGroupName(1)]);
  const text = 'Groups V1 and V2 disagree; your line D1 in group D is off, D2 fits.';
  assert.deepEqual(chips(idRuns(text, ids)), ['V1', 'V2', 'D1', 'D2']);
});

test('old saved files with group names (D, G, S) load, and names come from the app', () => {
  const old = JSON.parse(JSON.stringify(serialize({ ...sample, groups: ['A', 'D', 'G', 'S'].map((name) => ({ name, flat: name === 'D', segments: sample.groups[0].segments })) })));
  const p = parseAnalysis(old);
  assert.equal(p.groups.length, 4);
  assert.ok(p.groups.every((g) => !('name' in g)));
  assert.deepEqual(p.groups.map((g) => g.flat), [false, true, false, false]);
  // Reloaded in order, they become A, B, C, D: no reserved letter, no clash with V1.
  assert.deepEqual(p.groups.map((_, i) => groupName(i)), ['A', 'B', 'C', 'D']);
});

test('without IDs nothing is a chip and text stays as written', () => {
  const text = 'Lead: "Canon EOS R3" and "CS5.1" written by the camera.';
  assert.deepEqual(idRuns(text), [{ text, id: false }]);
  assert.deepEqual(idRuns(text, []), [{ text, id: false }]);
  assert.doesNotMatch(text, /\u2060/);
});

test('wrapped report lines keep chips whole and draw metadata as plain words', () => {
  const g = { font: '', measureText: (t) => ({ width: t.length * 8 }) };
  const text = 'Shadows S1 and S2 cannot come from one light. Camera EOS R3 with CS5.1 software.';
  const lines = wrapRich(g, text, 200, ['S1', 'S2']);
  const tokens = lines.flat();
  assert.deepEqual(tokens.filter((t) => t.id).map((t) => t.text), ['S1', 'S2']);
  assert.ok(tokens.some((t) => !t.id && t.text === 'R3'));
  assert.ok(lines.length > 1);
  for (const line of lines) {
    const words = line.slice(0, line.findLastIndex((t) => !/^\s+$/.test(t.text)) + 1);
    const w = words.reduce((s, t) => s + (t.id ? t.text.length * 8 + 10 : t.text.length * 8), 0);
    assert.ok(w <= 200 || line.length === 1);
  }
});

// ---------- the PNG report ----------

const cardOf = (id, items, ctx) => ({ id, ...CHECKS[id], ...plainCard(id, items, ctx), items });

test('the report photo shows your marks, and automatic checks only when they found something', () => {
  const cards = [
    cardOf('shadows', [{ check: 'shadows', key: 'ok', status: 'ok', text: 'Shadows: all 4 agree.' }], { count: 4 }),
    cardOf('perspective', [{ check: 'perspective', key: 'ok', status: 'ok', text: 'Perspective: fine.' }]),
    cardOf('grain', [{ check: 'grain', key: 'patch', status: 'lead', box: [1, 2, 3, 4], text: 'Lead: one smooth area.' }]),
    cardOf('file', [{ check: 'file', status: 'lead', text: 'Lead: the embedded EXIF thumbnail differs.' }]),
  ];
  assert.deepEqual([...figureChecks(cards)].sort(), ['grain', 'shadows']);
  assert.deepEqual([...figureChecks([])], []);
});

test('an area lead outlines the area without drawing every detected line', () => {
  const region = cardOf('perspective', [
    { check: 'perspective', key: 'ok', status: 'ok', text: 'ok' },
    { check: 'perspective', key: 'region', status: 'lead', box: [0, 0, 1, 1], text: 'Lead: in area P1.' },
  ]);
  assert.deepEqual([...figureChecks([region])], ['regions']);
  const flag = cardOf('perspective', [{ check: 'perspective', key: 'flag', status: 'lead', data: { err: 9 }, text: 'Lead: lines in D2.' }]);
  assert.deepEqual([...figureChecks([flag])], ['perspective']);
});

test('report findings use the plain copy, worst first, with the technical wording beneath', () => {
  const cards = [
    cardOf('grain', [{ check: 'grain', key: 'level-grainy', status: 'info', text: 'Grain: ordinary.' }]),
    cardOf('lines', [
      { check: 'lines', key: 'ok', status: 'ok', text: 'Lines A: all 3 meet.' },
      { check: 'lines', key: 'hz-bad', status: 'bad', text: 'Horizon: groups A and B cannot both lie flat.' },
    ]),
  ];
  const f = reportFindings(cards);
  assert.deepEqual(f.map((x) => x.id), ['lines', 'grain']);
  // The report's own title for the card: its reader did not draw the lines.
  assert.equal(f[0].title, CHECKS.lines.printTitle);
  assert.equal(f[0].word, STATUS_WORD.bad);
  assert.equal(f[0].summary, plainCard('lines', cards[1].items).summary);
  assert.deepEqual(f[0].detail, ['Horizon: groups A and B cannot both lie flat.', 'Lines A: all 3 meet.']);
  assert.equal(f[1].glyph, 'grain');
});

test('the report footer links the published site', () => {
  assert.equal(SITE, 'https://unicornkiller42.github.io/photo-physics/');
});

// A canvas stand-in: every character is 8 px wide.
const mono = () => ({ font: '', measureText: (t) => ({ width: [...t].length * 8 }) });

test('camera names and software never become chips, only the analysis IDs do', () => {
  const ids = new Set(['V1', 'V2', 'P1', 'S1', 'S3']);
  const text = 'Lead: EXIF Software names an editor, “Adobe Photoshop V2 EOS R3 ILCE-7RM5 P1 S3”.';
  assert.equal(idRuns(text, chipIds('file', ids)).filter((r) => r.id).length, 0);
  // Other checks keep their chips; R3 and 7RM5 are not IDs of the analysis.
  assert.deepEqual(idRuns(text, chipIds('shadows', ids)).filter((r) => r.id).map((r) => r.text), ['V2', 'P1', 'S3']);
  assert.equal(idRuns('Camera EOS R3, ILCE-7RM5', ids).filter((r) => r.id).length, 0);
});

test('a word longer than the line is cut so it cannot leave the page', () => {
  const g = mono();
  const name = `IMG_${'x'.repeat(200)}_final.jpg`;
  const out = wrapLines(g, `Saved ${name} today`, 200, '30px sans');
  assert.ok(out.length > 5);
  for (const l of out) assert.ok(g.measureText(l).width <= 200, l);
  assert.equal(out.join('').replace(/\s/g, ''), `Saved${name}today`);
  // Ordinary text still wraps between words.
  assert.deepEqual(wrapLines(g, 'aaa bbb ccc', 56, '30px sans'), ['aaa bbb', 'ccc']);
});

test('cutting a long word keeps emoji whole', () => {
  const g = mono();
  const family = '👨‍👩‍👧‍👦';
  const parts = breakWord(g, `${family}${'z'.repeat(30)}${family}`, 80);
  assert.ok(parts.every((p) => !/[\ud800-\udbff]$/.test(p) && !/^[\udc00-\udfff]/.test(p)));
  assert.ok(parts.join('').includes(family));
});

test('rich detail lines cut long metadata words to the line width', () => {
  const g = mono();
  const text = `Lead: EXIF Software names an editor, “Photoshop_${'ABCDEFGHIJ'.repeat(12)}”.`;
  const out = wrapRich(g, text, 200, new Set());
  for (const line of out) {
    const w = line.reduce((s, t) => s + t.text.length * 8, 0);
    assert.ok(w <= 200 + 8, `line of ${w}px`);
  }
});

test('a long file name in the footer keeps two lines and its end', () => {
  const g = mono();
  const name = `IMG_20241231_${'x'.repeat(300)}_v12.jpg`;
  const fit = fitLines(g, name, 400, '30px sans', 2);
  assert.ok(wrapLines(g, fit, 400, '30px sans').length <= 2);
  assert.ok(fit.startsWith('IMG_20241231_'));
  assert.ok(fit.endsWith('xxxx_v12.jpg'));
  assert.ok(fit.includes('…'));
  assert.equal(fitLines(g, 'street.jpg', 400, '30px sans', 2), 'street.jpg');
});

test('a file with no format says it is not an analysis', () => {
  assert.throws(() => parseAnalysis({ shadows: [null] }), /not a Photo Physics analysis/);
});
