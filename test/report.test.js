import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serialize, parseAnalysis, baseName, sha256, FORMAT, idRuns, wrapRich } from '../src/report.js';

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
  assert.deepEqual(p.groups, [{ flat: true, segments: [{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, deg: 1 }] }]);
  assert.deepEqual(p.reflections, [{ a: { x: 5, y: 6 }, b: { x: 7, y: 8 }, deg: 2 }]);
  assert.equal(p.image.width, 4000);
});

test('foreign or broken files are refused with a readable message', () => {
  assert.throws(() => parseAnalysis(null), /not a Photo Physics analysis/);
  assert.throws(() => parseAnalysis({ format: 'something/2' }), /Unsupported analysis format/);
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
  assert.equal(baseName('../../etc/passwd'), '..-..-etc-passwd');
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
