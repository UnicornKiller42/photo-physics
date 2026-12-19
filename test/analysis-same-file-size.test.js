// An analysis whose fingerprint matches but whose size does not, such as one
// saved where a browser drew an EXIF-rotated photo the other way up, keeps its
// marks where they were saved, so it must not just say the file matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serialize, parseAnalysis } from '../src/report.js';
import { createHistory, snapshotMarks, sameMarks } from '../src/history.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const slice = (from, to) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, from);
  return src.slice(a, src.indexOf(to, a) + to.length);
};
const lift = (code, names, env) => new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(new Proxy(env, {
  has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
  get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
  set: (t, k, v) => { t[k] = v; return true; },
}));

async function load(w, h) {
  const hints = [];
  const H = 'a'.repeat(64);
  const env = {
    loadSeq: 1, settledSeq: 1,
    state: { img: {}, fileRun: 1, anaRun: 0, hashPromise: Promise.resolve(H), w, h, mode: 'view', constraints: [], groups: [], reflections: [], activeGroup: 0 },
    reportMod: { parseAnalysis }, perspMod: { LINE_DEG: 1 }, REFL_DEG: 2,
    setHint: (t) => hints.push(t), marksKey: () => '',
    marksHistory: createHistory(), snapshotMarks, sameMarks,
    clipText: (s) => s, cleanText: (s) => s, isolate: (s) => s, joinList: (l) => l.join(', '),
  };
  const api = lift([
    slice('const GROUP_COLORS = ', ';\n'),
    'const takeMarks = () => snapshotMarks(state);',
    slice('function applyMarks(preset) {', '\n}\n'),
    slice('function commit(before, label) {', '\n}\n'),
    slice('function scalePreset(preset, sx, sy) {', '\n}\n'),
    slice('async function loadAnalysisFile(file) {', '\n}\n'),
  ].join('\n'), 'loadAnalysisFile', env);
  const data = serialize({ name: 'x.jpg', w: 4000, h: 3000, hash: H, constraints: [{ s: { x: 3900, y: 100 }, o: { x: 3800, y: 50 }, deg: 3 }], groups: [], reflections: [] });
  await api.loadAnalysisFile({ size: 100, text: async () => JSON.stringify(data) });
  return hints;
}

test('the same file at the size it was saved at matches', async () => {
  assert.deepEqual(await load(4000, 3000), ['Analysis loaded. The file matches.']);
});

test('the same file at another size says to check the marks', async () => {
  const [hint] = await load(3000, 4000);
  assert.doesNotMatch(hint, /The file matches\.$/);
  assert.match(hint, /the analysis was saved with the photo at another size \(it may be turned\)\. Check that the marks line up\.$/);
});
