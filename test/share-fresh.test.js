// A report built for a share the browser refused (iOS wants a fresh tap) is
// kept for the next Share tap. It goes out only while it still shows what the
// screen does: after a mark, a slider, the photo, the automatic pass or the AI
// result changed, the next tap builds it again. With nothing changed, the
// second tap shares the kept copy at once. The app.js pieces are lifted from
// its source and run against stand-ins, as in test/save-flow.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportFindings } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Names the code uses but the stand-in leaves out become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const card = (status, text) => ({ id: 'shadows', status, summary: text, items: [{ key: 'light', status, text }] });

function kit() {
  const env = {
    state: {
      img: { name: 'A' },
      fileRun: 1,
      name: 'a.jpg',
      w: 800,
      h: 600,
      auto: { groups: [{ name: 'D1', flat: false, vertical: false, vph: { x: 1, y: 2 } }] },
      autoPending: null,
      constraints: [{ s: { x: 1, y: 2 }, o: { x: 3, y: 4 }, deg: 5 }],
      reflections: [],
      groups: [{ name: 'A', color: '#f00', flat: false, segments: [] }],
    },
    summaryHold: null, // as app.js: set while a just-opened analysis is applied
    ai: { status: 'idle', score: null },
    cards: [card('ok', 'The shadows agree.')],
    summary: { status: 'ok', title: 'Nothing found', sub: '', print: '' },
    reportMod: { reportFindings },
    hints: [],
    shared: [],
    built: 0,
    refuse: 0, // shares to refuse with NotAllowedError
    cardsModel: () => ({ items: [], cards: env.cards }),
    summaryOf: () => env.summary,
    setHint: (t) => env.hints.push(t),
    File: class { constructor(parts, name) { this.blob = parts[0]; this.name = name; } },
    navigator: {
      canShare: () => true,
      share: async (data) => {
        if (env.refuse > 0) { env.refuse--; const e = new Error('gesture'); e.name = 'NotAllowedError'; throw e; }
        env.shared.push(data.files[0].blob);
      },
    },
  };
  const code = [
    slice('const checking = () => ', '\n'),
    slice('function marksKey() {', '\n}\n'),
    slice('/** What a built report shows', '\nasync function buildReport() {').replace(/\nasync function buildReport\(\) \{$/, ''),
    slice('// A report built for a share the browser', '\nasync function shareReport() {').replace(/\nasync function shareReport\(\) \{$/, ''),
    slice('async function shareReport() {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'shareReport, reportKey, sameReport', env);
  // As buildReport: the key is taken from what the report is drawn from.
  env.buildReport = async () => {
    env.built++;
    const { items, cards } = env.cardsModel();
    return { img: env.state.img, blob: `png${env.built}`, filename: 'a.png', at: Date.now(), key: api.reportKey(cards, env.summaryOf(items)) };
  };
  return { env, api };
}

// The first tap builds and is refused; the second shares.
async function refusedThenTap(k, change = () => {}) {
  k.env.refuse = 1;
  await k.api.shareReport();
  assert.deepEqual(k.env.hints, ['The report is ready. Choose Share again to send it.']);
  assert.equal(k.env.built, 1);
  change(k.env);
  await k.api.shareReport();
}

test('with nothing changed, the second tap shares the kept report without building it again', async () => {
  const k = kit();
  await refusedThenTap(k);
  assert.equal(k.env.built, 1);
  assert.deepEqual(k.env.shared, ['png1']);
});

test('the kept report is used once: a third tap builds again', async () => {
  const k = kit();
  await refusedThenTap(k);
  await k.api.shareReport();
  assert.equal(k.env.built, 2);
  assert.deepEqual(k.env.shared, ['png1', 'png2']);
});

const changes = {
  'a mark moved': (e) => { e.state.constraints = [{ s: { x: 9, y: 2 }, o: { x: 3, y: 4 }, deg: 5 }]; },
  'a mark added': (e) => { e.state.reflections = [{ a: { x: 1, y: 1 }, b: { x: 2, y: 2 }, deg: 2 }]; },
  'a tolerance slider moved': (e) => { e.state.constraints = [{ ...e.state.constraints[0], deg: 9 }]; },
  'a group renamed': (e) => { e.state.groups = [{ ...e.state.groups[0], name: 'B' }]; },
  'an On ground tick': (e) => { e.state.auto.groups[0].flat = true; },
  'the automatic pass ran again': (e) => { e.state.auto = { groups: [] }; },
  'the AI result came in': (e) => { e.ai.status = 'done'; e.ai.score = 0.8; },
  'the verdict changed': (e) => { e.cards = [card('bad', 'The shadows disagree.')]; e.summary = { ...e.summary, status: 'bad', title: 'Signs of editing' }; },
  'another photo opened': (e) => { e.state.img = { name: 'B' }; e.state.fileRun = 2; e.state.name = 'b.jpg'; },
  'the same image under a new file run': (e) => { e.state.fileRun = 2; },
};

for (const [what, change] of Object.entries(changes)) {
  test(`after ${what}, the second tap builds the report again`, async () => {
    const k = kit();
    await refusedThenTap(k, change);
    assert.equal(k.env.built, 2);
    assert.deepEqual(k.env.shared, ['png2']);
  });
}

test('a report kept for photo A is never shared once photo B is open', async () => {
  const k = kit();
  await refusedThenTap(k, (e) => { e.state.img = { name: 'B' }; e.state.fileRun = 2; });
  assert.deepEqual(k.env.shared, ['png2']);
  // B's report was built for B.
  assert.equal(k.api.sameReport(k.api.reportKey(k.env.cards, k.env.summary)), true);
});

test('while the checks run, Share refuses and the kept report is not shared after them if they changed anything', async () => {
  const k = kit();
  k.env.refuse = 1;
  await k.api.shareReport();
  k.env.state.auto = { running: true };
  await k.api.shareReport();
  assert.equal(k.env.hints.at(-1), 'Wait for the checks to finish, then share the report.');
  assert.deepEqual(k.env.shared, []);
  assert.equal(k.env.built, 1);
  // A kept report never matches a running pass.
  assert.equal(k.api.sameReport(k.api.reportKey(k.env.cards, k.env.summary)), false);
  // The pass ends with a new result: the report is built again.
  k.env.state.auto = { groups: [] };
  await k.api.shareReport();
  assert.equal(k.env.built, 2);
  assert.deepEqual(k.env.shared, ['png2']);
});

test('a change undone before the second tap still shares the kept copy', async () => {
  const k = kit();
  const before = k.env.state.constraints;
  k.env.refuse = 1;
  await k.api.shareReport();
  k.env.state.constraints = [{ ...before[0], deg: 9 }];
  k.env.state.constraints = before.map((c) => ({ ...c }));
  await k.api.shareReport();
  assert.equal(k.env.built, 1);
  assert.deepEqual(k.env.shared, ['png1']);
});

test('buildReport keys the report from the cards and summary it draws', () => {
  const body = slice('async function buildReport() {', '\n}\n');
  assert.match(body, /const summary = summaryOf\(items\);\n {2}const key = reportKey\(cards, summary\);/);
  assert.match(body, /at: Date\.now\(\), key \};/);
  const share = slice('async function shareReport() {', '\n}\n');
  assert.match(share, /&& sameReport\(readyShare\.key\) \? readyShare : null;/);
});
