// iOS Safari hands out no 2D context once the page's canvas memory is used up,
// which a very large photo can reach. Comparing the EXIF thumbnail then used to
// throw inside an async function: the rejection went unhandled, the decoded
// thumbnail bitmap was never closed, the busy mark stayed set so no retry could
// run, and the File card simply had no thumbnail finding. The checkThumb,
// orientedCanvas and grayOf pieces are lifted from src/app.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileFindings } from '../src/metadata.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const piece = (start) => {
  const a = src.indexOf(start);
  assert.ok(a >= 0, `src/app.js contains ${start}`);
  return src.slice(a, src.indexOf('\n}\n', a) + 3);
};
const code = ['function orientedCanvas(', 'function grayOf(', 'async function checkThumb('].map(piece).join('\n');

// failAt: which getContext call (1st, 2nd, ...) returns null; 0 for none.
function kit(failAt) {
  const run = new Function(`
    const closed = [], made = [], released = [];
    let calls = 0, analyzed = 0;
    const state = { fileRun: 1, imgRun: 1, img: {}, w: 6000, h: 4000, fileThumb: null, thumbBusy: 0, thumbFailed: 0,
      file: { exif: { orientation: 1, thumb: { bytes: new Uint8Array(4) } } } };
    const Blob = class {};
    const createImageBitmap = async () => ({ width: 160, height: 120, close() { closed.push(this); } });
    const ctx = { setTransform() {}, drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
    const document = { createElement: () => {
      const cv = { getContext: () => (++calls === ${failAt} ? null : ctx) };
      made.push(cv);
      return cv;
    } };
    const releaseCanvas = (cv) => { if (cv) { released.push(cv); cv.width = 0; cv.height = 0; } };
    const metaMod = { shownOrientation: (i) => i.exif.orientation, compareThumb: () => ({ score: 0.1 }) };
    const analyze = () => { analyzed++; };
    ${code}
    return { checkThumb, state, closed, made, released, analyzed: () => analyzed };
  `);
  return run();
}

for (const [n, what] of [[1, 'the thumbnail canvas'], [2, 'the main-image canvas'], [3, 'reading the thumbnail pixels']]) {
  test(`no 2D context for ${what}: no rejection, bitmap closed, canvases freed, busy mark cleared`, async () => {
    const k = kit(n);
    await k.checkThumb(1); // rejects before the fix
    assert.equal(k.closed.length, 1, 'the decoded bitmap is closed');
    assert.equal(k.state.thumbBusy, 0, 'a retry is not blocked');
    assert.equal(k.state.fileThumb, null);
    assert.equal(k.state.thumbFailed, 1, 'the failure is kept for the File card');
    for (const cv of k.made) assert.ok(k.released.includes(cv), 'every canvas made is freed');
    assert.equal(k.analyzed(), 1, 'the findings are redrawn');
  });
}

test('a retry after the failure can still compare', async () => {
  const k = kit(1);
  await k.checkThumb(1);
  await k.checkThumb(1);
  assert.ok(k.state.fileThumb, 'compared on the second try');
  assert.equal(k.state.thumbFailed, 0);
  assert.equal(k.state.thumbBusy, 0);
  assert.equal(k.closed.length, 2);
});

test('the File card says the thumbnail couldn’t be compared', () => {
  const info = { exif: { thumb: { width: 160, height: 120 } }, generators: [], editors: [], text: [], xmp: null, c2pa: null };
  const said = fileFindings(info, { w: 6000, h: 4000, thumb: null, thumbFailed: true }).map((x) => x.text);
  assert.ok(said.some((t) => /EXIF thumbnail couldn’t be compared/.test(t)), said.join('\n'));
  const quiet = fileFindings(info, { w: 6000, h: 4000, thumb: null }).map((x) => x.text);
  assert.ok(!quiet.some((t) => /couldn’t be compared/.test(t)), 'nothing said while it is still being compared');
});
