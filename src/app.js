import { toGray, snapToEdge, snapRadius, snapCell } from './snap.js';
import { fitCanvas, snapWindow, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE, fitMargin, buttonEdges, fitPhoto } from './canvas.js';
import { EXAMPLES, imageUrl, thumbUrl, analysisUrl } from './examples.js';
import { BLOCK, sigmaText, paletteGrain } from './grain.js';
import { aiSupport, ACCURACY as AI_ACCURACY } from './support.js';
import { glyph, hydrateGlyphs } from './glyphs.js';
import { CHECKS, ORDER, RANK as CHECK_RANK, overall, nextStep, STATUS_WORD, badCaveat, splitName, groupName, autoGroupName, AI_UNSUPPORTED, AI_ERRORS, MODULE_ERROR, cleanText, clipText, isolate, openError, RAW_EXT,
  cursorStep, CURSOR_KEYS, cursorStart, moveCursor, panToShow, keyPointText, shadowArrowText, clearedText, COMPARE_ROW, COMPARE_LIMITS,
  AI_ABOUT, AI_LIMITS, ofN, aiTestLine, aiMissLine } from './plain.js';
import { spring, reducedMotion } from './spring.js';
import { createSheet } from './sheet.js';
import { createHistory, snapshotMarks, sameMarks } from './history.js';
import { APP_VERSION } from './version.js';

// ---------- modules loaded on demand ----------
// Each import starts once; a failed one is forgotten. Safari keeps a failed
// module, so MODULE_ERROR asks for a reload.
function once(load) {
  let p = null;
  return () => {
    if (!p) p = load().catch((err) => { p = null; throw err; });
    return p;
  };
}
const loadAuto = once(() => import('./auto.js'));
const loadReport = once(() => import('./report.js'));
const loadMetadata = once(() => import('./metadata.js'));
const loadDemo = once(() => import('./demo.js'));
const loadDetector = once(() => import('./detector.js'));
const loadLens = once(() => import('./lens.js'));
// Also used directly to redo the automatic horizon when a detected group goes.
const loadVanish = once(() => import('./vanish.js'));
const loadSolver = once(() => import('./solver.js'));
const loadPerspective = once(() => import('./perspective.js'));
const loadCards = once(() => import('./cards.js'));
const loadCompare = once(() => import('./compare.js'));
// Marks kept in this browser, the crash notice and shared photos.
const loadKeep = once(() => import('./keep.js'));
let keepMod = null;
let touched = false; // the user changed the marks of the photo on screen
const keepMarks = () => keepMod?.saveKept(state, reportMod?.serialize, touched);
// '~' marks a note made or left while the tab was hidden: a discard, no crash.
const opening = (v) => { try { if (v) sessionStorage.setItem('pp-opening', (document.hidden ? '~' : '') + v); else sessionStorage.removeItem('pp-opening'); } catch {} };
// Set once the photo modules are in; every photo waits for them.
let autoMod = null;
let reportMod = null;
let metaMod = null;
let lensMod = null;
let vanishMod = null;
let solverMod = null;
let perspMod = null;
let cardsMod = null;
const loadPhotoModules = once(() => Promise.all([loadAuto(), loadReport(), loadMetadata(), loadLens(), loadVanish(), loadSolver(), loadPerspective(), loadCards()]).then(([a, r, m, l, v, s, p, c]) => {
  autoMod = a;
  reportMod = r;
  metaMod = m;
  lensMod = l;
  vanishMod = v;
  solverMod = s;
  perspMod = p;
  cardsMod = c;
}));
// E.g. while the file picker is open.
const warmPhotoModules = () => { loadPhotoModules().catch(() => {}); };

// iOS Safari counts canvas memory against a limit: a canvas done with is shrunk to nothing.
function releaseCanvas(cv) {
  if (cv) { cv.width = 0; cv.height = 0; }
}

hydrateGlyphs();

const $ = (id) => document.getElementById(id);

// One polite live region. Messages close together are read as one; `first`
// puts an action ahead of its result.
let sayQueue = [];
let sayLead = 0; // where the next `first` message goes
let sayTimer = 0;
let sayTask = false;
function announce(text, first = false) {
  if (!text) return;
  if (!sayTask) { sayTask = true; sayLead = sayQueue.length; queueMicrotask(() => { sayTask = false; }); }
  if (first) sayQueue.splice(sayLead++, 0, text);
  else sayQueue.push(text);
  clearTimeout(sayTimer);
  $('announce').textContent = '';
  sayTimer = setTimeout(() => {
    $('announce').textContent = sayQueue.join(' ');
    sayQueue = [];
    sayLead = 0;
  }, 150);
}
const canvas = $('canvas');
// Keyboard cursor, in photo pixels: where Enter or Space puts the next point.
let keyCursor = null;
let keyCursorShown = false;
let ctx = canvas.getContext('2d');
const stage = $('stage');

// Overlay colours carry meaning; see the design brief.
const COLORS = {
  wedge: 'rgba(82, 199, 255, 0.07)',
  axis: '#52c7ff',
  pt: '#52c7ff',
  bad: '#ff5b4f',
  badWedge: 'rgba(255, 91, 79, 0.11)',
  region: 'rgba(63, 214, 143, 0.14)',
  regionEdge: '#3fd68f',
  sel: '#ffffff',
  horizon: '#f2c14e',
  ink: '#0d0e10',
};
const GROUP_COLORS = ['#b48cff', '#4fd1c5', '#f0a35e', '#e57aa8', '#a3cf6a', '#7cb4ff'];
// Past six groups the colours repeat, dotted (round caps on a zero-length
// dash). Detected groups are dashed.
const GROUP_DOTS = [0, 5];
const MONO = '500 11px ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

const state = {
  img: null,
  preview: null, // reduced copies of a large photo, smallest first
  src: '', // URL of the opened file, for the AI signal
  name: '',
  hash: null, // SHA-256 of the opened file
  hashPromise: null,
  hashDone: false, // hashPromise has settled, with a fingerprint or null
  w: 0,
  h: 0,
  mode: 'shadow', // 'lines' | 'grain' | 'shadow' | 'reflect'
  shadowKind: 'cast', // 'cast' | 'attached'
  constraints: [], // shadow matches: {s, o, deg}
  groups: [], // {name, color, flat, segments: [{a, b, deg}]}
  reflections: [], // {a: object point, b: its reflection, deg}
  baseMarks: '', // marksKey() as opened or last saved
  notesMarks: '', // marksKey() the photo or example came with: what its notes describe
  activeGroup: 0,
  pending: null, // first click of a new shadow match or line
  selected: null, // {kind:'shadow', i} | {kind:'line', g, i}
  hover: null,
  mouse: null,
  view: { scale: 1, tx: 0, ty: 0 },
  shadowResult: null,
  groupResults: [],
  horizonResult: null,
  reflResult: null,
  auto: null, // automatic pass: {running} or {groups, horizon, grain, segCount}
  autoRun: 0,
  autoPending: null, // On ground ticks from an opened analysis, waiting for the detection: [{name, vph}]
  autoStrict: null, // horizon test over detected groups the user marked as on the ground
  file: null, // what the file's own bytes say (src/metadata.js)
  fileThumb: null, // EXIF thumbnail compared with the image
  fileRun: 0,
  fileFailed: 0, // the fileRun whose file info could not be read
  imgRun: 0, // fileRun of the image now shown
  thumbBusy: 0,
  thumbFailed: 0, // the fileRun whose EXIF thumbnail could not be drawn to compare
  anaRun: 0, // the newest analysis file picked
  pendingAnalysis: null, // an analysis File that waits for the next photo to open
  pendingCompare: null, // { file, seq }: the second of two photos dropped together
  loadingOwn: false, // the photo on its way is the user's own, not an example
  cmp: null, // another copy compared with the photo (see loadCompareFile)
  cmpRun: 0, // the newest comparison asked for; older runs are stale
  fileInfo: null, // a promise of this photo's file info while it is read
};

// AI signal state; flagged: score >= threshold (from the weights file).
const ai = { running: false, img: null, status: 'idle', score: null, threshold: null, flagged: false, error: '', cached: false, stage: '', note: '', ask: 0 };
// Old browsers (iOS before 16.4) get "can't run here" instead of a 200 MB
// download that then fails.
const aiOk = aiSupport().ok;
const MB = (n) => Math.round(n / 1e6);
const aiSize = () => (ai.more === 0 ? 'nothing more to download' : ai.more ? `about ${ai.more} MB more` : 'about 200 MB once');
// Chromium says when data costs (Safari can't): the first download asks first.
const dataCost = (c = navigator.connection) => (c?.saveData ? 'with Data Saver on' : c?.type === 'cellular' ? 'on mobile data' : '');
const ACC = AI_ACCURACY;

const REFL_DEG = 2;
const REFL_COLOR = '#6fe3d8';

// ---------- coordinates ----------

const toScreen = (p) => ({ x: p.x * state.view.scale + state.view.tx, y: p.y * state.view.scale + state.view.ty });
const toImage = (x, y) => ({ x: (x - state.view.tx) / state.view.scale, y: (y - state.view.ty) / state.view.scale });
// While rendering a report, drawing targets an offscreen canvas of this size.
let rectOverride = null;
const stageRect = () => rectOverride || stage.getBoundingClientRect();

// True while the view is the automatic fit; zooming or panning ends it.
let autoFit = true;
// The box the view is framed on (see zoomToBox) until the user pans or
// zooms. A sheet moved to another detent frames it again.
let framedBox = null;
function viewMoved() {
  autoFit = false;
  framedBox = null;
}
// What a sheet move frames again: an open finding's box as the marks stand
// now (none means the fit), else the box last framed.
function reframeBox() {
  const f = ui.view === 'detail' && ui.focus && !ui.focus.tour ? ui.focus : null;
  const c = f && ui.cards.find((x) => x.id === f.check);
  return c ? c.box : framedBox;
}

// Safe-area insets, read from a hidden probe style.css sizes with --sai-*.
const safeProbe = Object.assign(document.createElement('div'), { className: 'safe-probe' });
document.body.append(safeProbe);
const safeBottom = () => safeProbe.offsetHeight;
function safeSides() {
  const cs = getComputedStyle(safeProbe);
  return { left: parseFloat(cs.paddingLeft) || 0, right: parseFloat(cs.paddingRight) || 0 };
}

/** The part of the stage not covered by the bars, the sheet or the notch.
 * `buttons` also leaves out the zoom column (by default only on phones). */
function visibleRect(buttons = !!sheet?.enabled) {
  const r = stageRect();
  if (rectOverride) return { x: 0, y: 0, w: r.width, h: r.height };
  const top = Math.max($('topbar').offsetHeight, sheet?.enabled ? hintReach(r) : 0);
  // Unsafe screen edges: only the automatic framing avoids them.
  const sides = safeSides();
  const left = Math.max(0, sides.left - r.left);
  // Not innerWidth/innerHeight: on WebKit those shrink while pinch-zoomed.
  const root = document.documentElement;
  const right = Math.max(0, r.right - (root.clientWidth - sides.right));
  const under = Math.max(0, r.bottom - (root.clientHeight - safeBottom()));
  // The space the sheet leaves once settled, at most half the screen.
  const bottom = Math.max(under, sheet?.enabled ? sheet.visibleOf(sheet.detent === 'full' ? 'half' : sheet.detent) : 0);
  const w = Math.max(80, r.width - left - Math.max(right, buttons ? buttonColumn(r) : 0));
  return { x: left, y: top, w, h: Math.max(80, r.height - top - bottom) };
}

// How far the zoom column reaches in from the right (a row, on very short
// screens, doesn't count).
function buttonColumn(r) {
  let reach = 0;
  for (const el of stage.querySelectorAll('.zoom')) {
    const b = el.getBoundingClientRect();
    if (!b.width || b.width > b.height) continue;
    reach = Math.max(reach, r.right - b.left);
  }
  return reach;
}

// How far the marking hint pill reaches into the stage; framing starts below it.
function hintReach(r) {
  const h = $('hint');
  if (!ui.mark || h.hidden) return 0;
  const b = h.getBoundingClientRect();
  return b.height ? b.bottom - r.top + 4 : 0;
}

function fitTarget() {
  const r = stageRect();
  const vr = visibleRect(false);
  // Keep the photo out from under the zoom buttons (column or row).
  const reserve = !rectOverride && (!!sheet?.enabled || r.width < 600);
  const edges = reserve ? buttonEdges(r, [...stage.querySelectorAll('.zoom')].map((el) => el.getBoundingClientRect())) : null;
  // Margin from the whole stage, so the notch doesn't trigger the phone margin.
  return fitPhoto(state.w, state.h, vr, fitMargin(r.width), edges);
}

function fit() {
  if (!state.img) return;
  stopViewAnim();
  Object.assign(state.view, fitTarget());
  autoFit = true;
  framedBox = null;
  draw();
}

let viewAnim = null;
// Where the + and − buttons are heading, so quick taps add up.
let zoomGoal = null;
function stopViewAnim() {
  zoomGoal = null;
  if (viewAnim) { viewAnim.stop(); viewAnim = null; }
}

function animateViewTo(t, animate = true, { response = 0.55 } = {}) {
  // A new target keeps the speed the view already has.
  const vel = viewAnim ? viewAnim.velocity() : null;
  stopViewAnim();
  if (!animate || reducedMotion.matches) {
    Object.assign(state.view, t);
    draw();
    // Reduced motion: a short fade instead of a zoom.
    if (animate) {
      for (const a of canvas.getAnimations()) a.cancel();
      canvas.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    }
    return;
  }
  const vr = visibleRect();
  const cx = vr.x + vr.w / 2;
  const cy = vr.y + vr.h / 2;
  const v = state.view;
  // Spring the centre's image point and log(scale), so the zoom feels even.
  const from = [(cx - v.tx) / v.scale, (cy - v.ty) / v.scale, Math.log(v.scale)];
  const to = [(cx - t.tx) / t.scale, (cy - t.ty) / t.scale, Math.log(t.scale)];
  const px = 0.3 / t.scale;
  viewAnim = spring(from, to, ([x, y, l]) => {
    const s = Math.exp(l);
    v.scale = s;
    v.tx = cx - x * s;
    v.ty = cy - y * s;
    draw();
  }, { response, damping: 1, velocity: vel || undefined, precision: [px, px, 0.0005], onDone: () => { viewAnim = null; zoomGoal = null; } });
}

function fitView(animate = true) {
  if (!state.img) return;
  autoFit = true;
  framedBox = null;
  animateViewTo(fitTarget(), animate);
}

// Zooming out stops at half the fit; a view already past it is not clamped.
function zoomFloor() {
  const t = state.img && fitTarget();
  return t ? t.scale / 2 : 0.02;
}

function zoomAt(sx, sy, f) {
  // No factor (two fingers on one spot): leave the view.
  if (!Number.isFinite(f) || f <= 0) return;
  stopViewAnim();
  const v = state.view;
  const ns = Math.min(Math.max(40, v.scale), Math.max(Math.min(0.02, v.scale), Math.min(zoomFloor() || 0, v.scale), v.scale * f));
  const k = ns / v.scale;
  v.tx = sx - (sx - v.tx) * k;
  v.ty = sy - (sy - v.ty) * k;
  v.scale = ns;
  viewMoved();
  draw();
}

// The + and − buttons: zoomAt around the visible middle, sprung, from where a
// running zoom is heading so rapid taps compound.
function zoomStep(f) {
  const vr = visibleRect();
  const cx = vr.x + vr.w / 2;
  const cy = vr.y + vr.h / 2;
  const v = zoomGoal || state.view;
  const ns = Math.min(Math.max(40, v.scale), Math.max(Math.min(0.02, v.scale), Math.min(zoomFloor() || 0, v.scale), v.scale * f));
  const k = ns / v.scale;
  const goal = { scale: ns, tx: cx - (cx - v.tx) * k, ty: cy - (cy - v.ty) * k };
  viewMoved();
  animateViewTo(goal, true, { response: 0.3 });
  if (viewAnim) zoomGoal = goal;
}
// From the keyboard: around the same middle, not the stage's (under the sheet
// or the top bar), and at once.
function zoomKey(f) {
  const vr = visibleRect();
  zoomAt(vr.x + vr.w / 2, vr.y + vr.h / 2, f);
}

// ---------- analysis ----------

// Agreement between marks this short is no pass (widen in src/snap.js).
const tooShort = (longer) => `they are too short for a real test: a point a pixel or two off on the screen turns a short mark so far that a mismatch could pass too. ${longer}, or zoom in and place the points again.`;
// What a pass says of the marks too short to test (short in widen).
const shortNote = (short, name) => ` ${joinList(short.map(name))} ${short.length > 1 ? 'are too short to test, so this says nothing about them. Mark them' : 'is too short to test, so this says nothing about it. Mark it'} again zoomed in.`;
const REFL_SIDE = 'in one flat surface every reflection lies beyond its object, on the same side.';
// A pair the meeting point lies between (see beyond in perspective.js).
const REFL_BETWEEN = 'in one flat surface that point lies beyond every reflection or behind every object, never in between.';
const betweenOf = (bw) => (bw.length === 1 ? `between R${bw[0] + 1}\u2019s object and its reflection`
  : `between the objects and reflections of ${joinList(bw.map((i) => `R${i + 1}`))}`);

/** Reflection pairs that head the other way (rev) among the `directed` ones.
 * When they are half of those, neither half is called wrong. */
function wrongSide(rev, directed) {
  const ids = rev.map((i) => `R${i + 1}`);
  if (2 * rev.length >= directed) {
    return rev.length === 1 ? `${ids[0]} runs the opposite way to the other pair` : `${joinList(ids)} run the opposite way to the other pairs`;
  }
  if (rev.length === 1) return `${ids[0]}\u2019s reflection lies on the wrong side of its object`;
  return `${joinList(ids)} have their reflections on the wrong side of their objects`;
}

// One group of lines or reflection pairs, analysed; `dead` lists marks with
// coincident points. Cached: a drag changes one group and a fit takes ~25 ms.
function fitGroup(segs) {
  let key = `${state.w},${state.h},${segs === state.reflections}`;
  for (const sg of segs) key += `;${sg.a.x},${sg.a.y},${sg.a.px},${sg.b.x},${sg.b.y},${sg.b.px},${sg.deg}`;
  const cache = fitGroup.cache || (fitGroup.cache = new Map());
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const r = perspMod.analyzeGroup(segs, state.w, state.h, { oriented: segs === state.reflections, size: Math.max(state.w, state.h) });
  r.dead = segs.map((sg, i) => (Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) > 1e-9 ? -1 : i)).filter((i) => i >= 0);
  cache.set(key, r);
  if (cache.size > 256) cache.delete(cache.keys().next().value);
  return r;
}

// Past this many shadows a drag leaves the conflict search for the release.
const QUICK_SHADOWS = 100;
let quickRun = false;
// A tolerance slider held between its first move and its release.
let sliding = false;
let fullShadowKey = ''; // shadow marks of the last full run (many marks only)

// Any release ends a slide, and says a tick note held for the drop.
for (const type of ['pointerup', 'pointercancel', 'blur']) {
  window.addEventListener(type, () => {
    sliding = false;
    setTimeout(() => { settleQuick(); sayHeldTick(); });
  }, true);
}
// iOS can cancel a slider's pointer before its input events: a second with
// no input ends the slide.
const SLIDE_IDLE_MS = 1000;
let slideIdle = 0;
function armSlideIdle() {
  clearTimeout(slideIdle);
  slideIdle = setTimeout(endIdleSlide, SLIDE_IDLE_MS);
}
function endIdleSlide() {
  slideIdle = 0;
  if (!sliding) return;
  sliding = false;
  settleQuick();
  sayHeldTick();
}
function dropSlideIdle() {
  if (sliding) return;
  clearTimeout(slideIdle);
  slideIdle = 0;
}
// After the slider's own handlers, which set and clear sliding.
window.addEventListener('input', (e) => { if (sliding && e.target?.type === 'range') armSlideIdle(); });
window.addEventListener('change', dropSlideIdle);
window.addEventListener('pointermove', (e) => { if (slideIdle && e.buttons) armSlideIdle(); }, { capture: true, passive: true });
for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, dropSlideIdle, true);
// A context menu that ends a mouse drag (see abandonGesture) swallows the release.
window.addEventListener('contextmenu', () => setTimeout(sayHeldTick), true);

// A quick result must not outlive the move (a slider let go where it began
// sends no change), so any release or blur settles it with a full run.
function settleQuick() {
  if (drag || !state.shadowResult?.quick) return;
  dropSlideFrame();
  reanalyze();
}

function quickShadows(sr, prev) {
  if (sr.consistent) return sr;
  const n = state.constraints.length;
  const live = (i) => i < n && !sr.dead.includes(i);
  const kept = prev && !prev.consistent && prev.conflict?.length && prev.conflict.every(live);
  return { ...sr, quick: true, conflict: kept ? prev.conflict : state.constraints.map((_, i) => i).filter(live) };
}

function compute() {
  const center = { x: state.w / 2, y: state.h / 2 };
  const size = Math.max(state.w, state.h);
  const prev = state.shadowResult;
  const quick = quickRun === true && state.constraints.length > QUICK_SHADOWS;
  // Shadows untouched since the last full run keep its result.
  const key = state.constraints.length > QUICK_SHADOWS ? JSON.stringify(state.constraints) : '';
  state.shadowResult = !state.constraints.length ? null
    : quick && prev && !prev.quick && key === fullShadowKey ? prev
      : quick ? quickShadows(solverMod.analyzeShadows(state.constraints, center, { quick, size }), prev)
        : solverMod.analyzeShadows(state.constraints, center, { size });
  if (!quick) fullShadowKey = key;
  // One odd shadow out: would it fit swapped? (One quick run.)
  const odd = state.shadowResult;
  if (!quick && odd && !odd.consistent && odd.outliers?.length === 1) {
    const j = odd.outliers[0];
    try { if (state.constraints[j].o && solverMod.analyzeShadows(state.constraints.map((k, i) => (i === j ? { ...k, s: k.o, o: k.s } : k)), center, { quick: true, size }).consistent) odd.swapFits = true; } catch {}
  }
  state.reflResult = state.reflections.length ? fitGroup(state.reflections) : null;
  state.groupResults = state.groups.map((g) => (g.segments.length ? fitGroup(g.segments) : null));
  // A bad group's point counts only when refit by the lines that agree.
  const vphOf = (r) => (r?.vph && (r.status !== 'bad' || r.refit) ? r.vph : null);
  const flat = state.groups
    .map((g, i) => ({ g, i, r: state.groupResults[i] }))
    .filter((x) => x.g.flat && vphOf(x.r));
  state.horizonResult = null;
  if (flat.length >= 2) {
    const vphs = flat.map((x) => x.r.vph);
    const hr = perspMod.analyzeHorizon(vphs, state.w, state.h);
    // Draw the horizon without the odd one out, when only one group is.
    hr.drawLine = hr.line;
    if (hr.outliers.length === 1) {
      hr.drawLine = perspMod.analyzeHorizon(vphs.filter((_, j) => j !== hr.outliers[0]), state.w, state.h).line;
    }
    // On ground groups with no vanishing point yet, so the card doesn't ask for them.
    const waiting = state.groups.map((g, i) => (g.flat && !vphOf(state.groupResults[i]) ? i : -1)).filter((i) => i >= 0);
    state.horizonResult = { ...hr, groups: flat.map((x) => x.i), waiting };
  }
  state.autoStrict = null;
  const ag = state.auto?.groups || [];
  const aflat = ag.map((g, i) => ({ g, i })).filter((x) => x.g.flat);
  if (aflat.length >= 2) {
    state.autoStrict = { ...perspMod.analyzeHorizon(aflat.map((x) => x.g.vph), state.w, state.h), groups: aflat.map((x) => x.i) };
  }
}

// ---------- automatic pass ----------

const AUTO_VERTICAL = '#8c8f95';

// A tick note that comes mid point drag waits for the drop.
let heldTick = '';
function sayHeldTick() {
  if (!heldTick || drag?.kind === 'point') return;
  setHint(heldTick);
  heldTick = '';
}

// A file of at most 256 colours (GIF, palette PNG) has no grain to measure:
// its grain result becomes level 'none', why 'palette'. Run when either the
// automatic checks or the file's details arrive, whichever comes last.
function paletteCheck() {
  if (state.file?.palette && state.auto?.grain) state.auto.grain = paletteGrain(state.auto.grain);
}

function startAuto() {
  const run = ++state.autoRun;
  // Detect again says its result even when it reads as before.
  summarySaid = '';
  heldTick = '';
  // Current On ground ticks wait for the new run and go back on matching groups.
  if (!state.autoPending && state.auto?.groups) {
    state.autoPending = state.auto.groups.filter((g) => g.flat && !g.vertical && g.vph)
      .map((g) => ({ name: g.name, vph: Array.from(g.vph), kept: true }));
  }
  state.auto = { running: true };
  if (state.selected?.kind === 'auto') state.selected = null;
  ui.progress = 0;
  document.body.classList.add('analysing');
  renderVerdict();
  renderLists();
  draw();
  autoMod.runAuto(state.img, state.w, state.h, (step) => {
    if (run !== state.autoRun) return;
    ui.progress = /grain/i.test(step) ? 3 : /lens|group/i.test(step) ? 1 : 0;
    renderSummary([]);
  }, () => run !== state.autoRun)
    .then((res) => {
      if (run !== state.autoRun) return;
      // Waiting ticks are part of what was opened: unchanged marks stay unchanged.
      const same = marksKey() === state.baseMarks;
      const waiting = state.autoPending && JSON.stringify(state.autoPending.map((t) => t.name));
      let c = 0;
      res.groups = res.groups.map((g, i) => ({
        ...g,
        name: autoGroupName(i),
        // From the palette's end, away from the user's first groups.
        color: g.vertical ? AUTO_VERTICAL : GROUP_COLORS[GROUP_COLORS.length - 1 - (c++ % GROUP_COLORS.length)],
        flat: false,
        flagged: res.horizon.flagged.includes(i),
      }));
      state.auto = res;
      paletteCheck();
      const tickNote = applyAutoTicks();
      if (same) state.baseMarks = marksKey();
      else if (waiting) {
        // Marks changed meanwhile: the baseline takes the ticks as they went on.
        try {
          const base = JSON.parse(state.baseMarks);
          if (JSON.stringify(base[3]) === waiting) {
            base[3] = JSON.parse(marksKey())[3];
            state.baseMarks = JSON.stringify(base);
          }
        } catch { /* no baseline yet */ }
      }
      if (tickNote && drag?.kind === 'point') heldTick = tickNote;
      else if (tickNote) setHint(tickNote);
      ui.progress = 4;
    })
    .catch(() => {
      if (run !== state.autoRun) return;
      state.auto = { failed: true };
      setHint('The automatic analysis could not run on this photo.');
    })
    .finally(() => {
      if (run !== state.autoRun) return;
      // A photo of the user's own still opening holds the note: its size.
      if (settledSeq === loadSeq || !state.loadingOwn) opening();
      document.body.classList.remove('analysing');
      const back = listFocus();
      // Mid point drag stay quiet, so the drop says the whole change.
      if (drag?.kind === 'point' && drag.moved) {
        const seen = markSeen;
        markQuiet = true;
        try { analyze(); } finally { markQuiet = false; markSeen = seen; }
      } else analyze();
      back();
      maybeAutoAi();
    });
}

// The automatic leads name the view that outlines their area on screen. The
// report has no views, so its copy (`print`) names the label on its photo.
const REGION_WHY = 'Often its edges are not really straight or level, the lens bends them, or the surface curves or slopes, like a box lying on a slope. Less often, an object there comes from another photo or another camera angle.';
const PATCH_WHY = 'has far less fine variation (grain) than other smooth areas of the same brightness. JPEG compression can do that, since it flattens plain areas such as clear sky first, and so can portrait-mode background blur, denoising or smoothing by a phone or editor, or skin smoothing. The area may also have been retouched, pasted or generated.';

/** Reruns autoHorizon on the detected groups still shown (indices mapped
 * back to a.found). Regions stay as they were. */
function syncAutoHorizon() {
  const a = state.auto;
  if (!a?.found || !a.groups || !a.horizon) return;
  a.foundHorizon ||= a.horizon;
  const key = a.groups.map((g) => g.name).join('\n');
  if (a.horizonKey === key) return;
  a.horizonKey = key;
  if (a.groups.length === a.found.length) {
    a.horizon = a.foundHorizon;
  } else {
    const L = a.lens;
    const work = a.groups.map((g) => ({ ...g, segments: L?.corrected ? lensMod.undistortSegments(g.segments, L.k1, state.w, state.h) : g.segments }));
    const hz = vanishMod.autoHorizon(work, state.w, state.h, { regions: false });
    const ix = (i) => a.found.indexOf(a.groups[i]);
    a.horizon = { ...hz, flat: hz.flat.map(ix), flagged: hz.flagged.map(ix), excused: (hz.excused || []).map((x) => ({ ...x, group: ix(x.group) })), regions: a.foundHorizon.regions || [] };
  }
  a.found.forEach((g, i) => { g.flagged = a.horizon.flagged.includes(i); });
}

function autoItems() {
  const items = [];
  const a = state.auto;
  if (!a || a.running || a.failed) return items;
  const groups = a.groups;
  const level = groups.filter((g) => !g.vertical);
  if (a.linesFailed) {
    // The Perspective card says so.
  } else if (!groups.length) {
    items.push({ check: 'perspective', key: 'none', status: 'info', text: 'Perspective (automatic): no straight-line structure found. This check needs buildings, roads, furniture or other straight edges.' });
  } else {
    const strict = state.autoStrict;
    const names = (ix) => joinList(ix.map((i) => groups[i].name));
    const done = strict && strict.status !== 'need-more';
    if (done) {
      if (strict.status === 'ok') items.push({ check: 'perspective', key: 'strict-ok', status: 'ok', text: `Perspective: the detected groups marked On ground (${names(strict.groups)}) share one horizon.` });
      else {
        let t = `Perspective: the detected groups marked On ground (${names(strict.groups)}) cannot share one horizon.`;
        // Several groups that could each be left out name none of them.
        const one = strict.outliers.length === 1;
        if (one) t += ` Without ${groups[strict.groups[strict.outliers[0]]].name}, the others agree.`;
        else if (strict.outliers.length) t += ` Leaving out any one of ${names(strict.outliers.map((j) => strict.groups[j]).sort((p, q) => p - q))} lets the others agree, so the lines don\u2019t show which one is off.`;
        items.push({ check: 'perspective', key: 'strict-bad', status: 'bad', text: t, box: groupBox(groups[strict.groups[one ? strict.outliers[0] : 0]]) });
      }
    }
    // A strict pass leaves a lead about another group.
    if (!done || strict.status === 'ok') {
      // Indices refer to a.found; a group removed since (×) is not named.
      const hz = a.horizon;
      const found = a.found || groups;
      const shown = (i) => found[i] && groups.includes(found[i]);
      const g = hz.flagged.length && shown(hz.flagged[0]) ? found[hz.flagged[0]] : null;
      if (done && (!g || strict.groups.includes(groups.indexOf(g)))) {
        // The strict result above says it.
      } else if (g) {
        const e = hz.errors[hz.flat.indexOf(hz.flagged[0])];
        // Only groups on that horizon share it: a small group far off it is
        // not judged, but is not named as agreeing either. 6° is the lead
        // threshold (minDeg in horizonSteps, src/vanish.js).
        const near = (i) => !(hz.errors[hz.flat.indexOf(i)] > 6);
        const listed = hz.flat.filter((i) => i !== hz.flagged[0] && shown(i));
        const others = listed.filter(near).length >= 2 ? listed.filter(near) : listed;
        items.push({
          check: 'perspective', key: 'flag', data: { err: e }, box: groupBox(g),
          status: 'lead',
          text: `Lead: lines in detected group ${g.name} point ${e.toFixed(1)}° off the horizon that ${joinList(others.map((i) => found[i].name))} share. That is normal for sloped surfaces (roofs, ramps, awnings) and leaning objects, but not for a box or building standing on level ground. ${done ? `${g.name} is not marked On ground, so the strict test leaves it out.` : 'Tick On ground for the groups on the ground to test this strictly.'}`,
        });
      } else if (hz.status === 'ok') {
        // A large group left out is named, with the reason.
        const ex = (hz.excused || []).filter((x) => shown(x.group)).sort((p, q) => (p.deg == null) - (q.deg == null) || (p.why === 'not-square') - (q.why === 'not-square') || q.deg - p.deg);
        const x = ex[0];
        const small = 'Small groups of a few edges are not judged; they can meet by chance.';
        let t = 'no large line group points far off the horizon the main directions share.';
        if (x) {
          const n = found[x.group].name;
          t = x.why === 'not-square' || x.why === 'no-horizon'
            ? `${n} could not be checked, because ${x.why === 'no-horizon' ? 'the other groups\' vanishing points are too close together to fix a horizon.' : 'the horizon the other groups give does not sit square to the upright edges.'}`
            : `lines in ${n} point ${x.deg.toFixed(1)}° off the horizon the main directions share, but that is not counted as a lead: ${x.why === 'same heading'
              ? 'they run the same way as another group, so one of the two may simply lie on a slope (a ramp, a roof), and the lines cannot tell which.'
              : x.why === 'others miss too'
                ? 'other large groups miss that horizon too, so the level structure is not reliable enough to single one out.'
                : 'the groups that set that horizon are too small to set it firmly.'}`;
          t += ex.length > 1 ? ` ${ex.length - 1} other large group${ex.length > 2 ? 's were' : ' was'} left out too.` : ' No other large group points far off it.';
        }
        items.push({ check: 'perspective', key: 'ok', status: 'ok', data: { excused: ex.length, why: x && x.why }, text: `Perspective (automatic): ${t} ${small}` });
      } else {
        const why = hz.reason === 'no-vertical'
          ? 'there is no upright structure (buildings, posts, frames), so the tool cannot tell which lines are level.'
          : hz.reason === 'weak-horizon' && hz.detail === 'not-square'
            ? 'no horizon the line groups suggest sits square to the upright edges, so some of those lines are probably not level (roofs, slopes, wires).'
          : hz.reason === 'weak-horizon'
            ? 'the vanishing points are too close together to fix a horizon.'
            : 'it needs three level directions.';
        // The card says the same reason (src/cards.js).
        const nowhy = hz.reason === 'no-vertical' ? 'no-vertical' : hz.reason === 'weak-horizon' && hz.detail === 'not-square' ? 'not-square' : null;
        items.push({ check: 'perspective', key: 'nohz', status: 'info', data: { why: nowhy }, text: `Perspective (automatic): found ${groups.length} line group${groups.length === 1 ? '' : 's'} from ${a.segCount} straight edges. No horizon test: ${why}` });
      }
      // The ticked groups point (nearly) the same way: too few directions.
      if (strict?.close) {
        items.push({
          check: 'perspective', key: 'strict-close', status: 'info', data: { line: !!strict.line },
          text: strict.line
            ? `Perspective: some of the detected groups marked On ground (${names(strict.groups)}) point nearly the same way, so they give only two directions. Tick On ground for a group that runs in a third direction to test them.`
            : `Perspective: the detected groups marked On ground (${names(strict.groups)}) point the same way, so they can\u2019t fix a horizon. Tick On ground for a group that runs in another direction.`,
        });
      }
    }
  }

  const lens = lensItem(a);
  if (lens) items.push(lens);

  (a.horizon?.regions || []).forEach((r, i) => {
    const off = Math.min(...r.errors).toFixed(0);
    // The other direction only has to come within the lead threshold (6°),
    // so it is "within N°", rounded up; a saved analysis without it, "near".
    const other = r.otherMiss == null ? 'near it' : `within ${Math.max(1, Math.ceil(r.otherMiss))}° of it`;
    const what = r.kind === 'face'
      ? `the top and bottom edges of an upright face meet ${off}° off the scene's horizon, while the object's other edges meet ${other}`
      : `edges run in two directions whose vanishing points both sit at least ${off}° off the scene's horizon`;
    items.push({
      check: 'perspective', key: 'region', data: { i, kind: r.kind }, box: [r.x0, r.y0, r.x1, r.y1],
      status: 'lead',
      text: `Lead: in area P${i + 1} (outlined in the Perspective view), ${what}. ${REGION_WHY}`,
      print: `Lead: in area P${i + 1} (outlined on the photo), ${what}. ${REGION_WHY}`,
    });
  });

  const gr = a.grain;
  if (!gr) return items; // the Grain card says the pass failed
  const sig = gr.median == null ? '' : sigmaText(gr.median);
  // The blue squares drawGrain paints (sigma below 1).
  const blue = () => gr.blocks.filter((b) => b.sigma < 1).length;
  if (gr.level === 'none') {
    // Clipped blocks aren't measured; when they are most of the grid the
    // larger kind is the reason, or both when neither is twice the other.
    // Transparent blocks (a cut-out's background) are not the photo.
    const all = gr.cols * gr.rows, skipped = all - gr.total - (gr.clear || 0);
    const colour = gr.colour || 0, tone = skipped - colour;
    const why = gr.why === 'palette' ? 'palette' : all < 8 ? 'small' : gr.why === 'flat' || gr.why === 'pattern' ? gr.why : skipped <= gr.total ? 'texture'
      : tone >= 2 * colour ? 'clipped' : colour >= 2 * tone ? 'colour' : 'mixed';
    const text = why === 'palette' ? 'Grain: this file holds at most 256 colours, as GIF files and palette PNGs do. Saving a photo that way replaces its grain with colour steps or dithering, so there is no grain to measure.'
      : why === 'small' ? 'Grain: the photo is too small to measure.'
      : why === 'clipped' ? 'Grain: most of the photo is too dark or too bright to measure, as no grain survives in black shadows or blown highlights.'
      : why === 'colour' ? 'Grain: most of the photo has colours too strong to measure, as no grain survives where a colour channel sits at 0 or 255.'
      : why === 'flat' ? 'Grain: the smooth areas are flat or smoothly shaded, as in a drawing or screenshot, so there is no grain to measure.'
      : why === 'pattern' ? 'Grain: the smooth areas hold a fine pixel pattern, such as dithering, so there is no grain to measure.'
      : why === 'mixed' ? 'Grain: most of the photo is too dark, too bright or too strongly coloured to measure, as no grain survives in black shadows, blown highlights or a colour channel at 0 or 255.'
      : 'Grain: too few smooth areas (sky, walls, plain surfaces) to measure.';
    items.push({ check: 'grain', key: 'level-none', status: 'info', data: { why, squares: blue() }, text });
  } else if (gr.level === 'grainy') {
    items.push({ check: 'grain', key: 'level-grainy', status: 'info', data: { squares: blue(), areas: gr.smooth }, text: `Grain: smooth areas show grain like a camera's (grain strength σ ${sig}).${gr.smooth ? ` ${gr.smooth > 1 ? `${gr.smooth} areas have` : 'One area has'} far less grain. A smooth subject such as sky or a wall can cause this too, so it is something to look at, not proof.` : ''}` });
  } else {
    // A reduced copy is never said as 100%: 16.1 MP rounds there (scale 0.996).
    const shrunk = gr.reduced ? Math.min(99, Math.round(gr.scale * 100)) : null;
    items.push({
      check: 'grain', key: gr.level === 'clean' ? 'level-clean' : 'level-fairly',
      status: 'info', data: { shrunk },
      text: `Grain: smooth areas are ${gr.level === 'clean' ? 'very clean' : 'fairly clean'} (grain strength σ ${sig}). AI-generated images often look like this, but so do photos that were denoised, resized or compressed. On its own, this proves nothing.`
        + (shrunk ? ` This large photo was measured at ${shrunk}% size, which smooths some grain away.` : ''),
    });
  }
  // Each odd area is a lead, largest first; none without measurable grain.
  const odd = gr.level === 'none' ? [] : gr.patches;
  const many = odd.length > 1;
  odd.forEach((p, i) => {
    const what = many ? `smooth area G${i + 1}` : 'one smooth area';
    items.push({
      check: 'grain', key: 'patch', box: grainBox(p),
      status: 'lead',
      text: `Lead: ${what} (${p.blocks} blocks, outlined in the Grain view) ${PATCH_WHY}`,
      print: `Lead: ${what} (${p.blocks} blocks, outlined${many ? '' : ' as G1'} on the photo) ${PATCH_WHY}`,
    });
  });
  return items;
}

// Lens distortion is a camera property, not editing, so it is always a note.
function lensItem(a) {
  const L = a.lens;
  if (!L || !a.groups.length) return null;
  const k = L.k1 == null ? '' : L.atBound ? `k1 beyond ${fmtK(L.k1)}` : `k1 ${fmtK(L.k1)} ± ${L.sigma.toFixed(3)}`;
  if (L.corrected) {
    const kind = L.k1 < 0 ? 'bow outwards (barrel distortion, typical of wide-angle lenses)' : 'bow inwards (pincushion distortion, typical of telephoto zooms)';
    const bow = Math.abs(L.bow * 100);
    return {
      check: 'perspective', key: 'lens', data: { corrected: true, measured: true },
      status: 'info',
      text: `Lens: ${L.lines} long straight edges ${kind}; lens bend ${k}. An edge across the top of the frame bends by about ${bow < 1 ? bow.toFixed(1) : Math.round(bow)}% of the photo height. The automatic perspective check straightens the edges before grouping them, using a simple one-parameter lens model centred on the photo, so its leads are less exact than in an undistorted photo. Your own lines are not corrected: prefer edges near the centre.`,
    };
  }
  if (L.measured) {
    return { check: 'perspective', key: 'lens', data: { measured: true }, status: 'info', text: `Lens: ${L.lines} long edges are straight within measurement (lens bend ${k}). No lens distortion large enough to affect the perspective check.` };
  }
  // Not measurable: only said when perspective raised a lead.
  const leads = (a.horizon?.flagged?.length || 0) + (a.horizon?.regions?.length || 0);
  if (!leads) return null;
  return {
    check: 'perspective', key: 'lens', data: { measured: false },
    status: 'info',
    text: L.atBound
      ? `Lens: the long edges bend more strongly than the simple lens model can measure (lens bend ${k}, the end of its range), so distortion was not measured or corrected. Bent edges near the frame can cause perspective leads.`
      : L.reason === 'inconsistent'
      ? 'Lens: the long edges disagree on how the lens bends them (some may be curved in the world, or the photo is cropped off-centre), so distortion was not measured or corrected. If this photo was taken with a wide-angle lens, bent edges near the frame can cause perspective leads.'
      : `Lens: too few long straight edges (${L.chains}) to measure lens distortion. If this photo was taken with a wide-angle lens, bent edges near the frame can cause perspective leads.`,
  };
}

// A bend that rounds to 0.000 has no side: never "−0.000".
function fmtK(k) {
  const t = Math.abs(k).toFixed(3);
  return (k < 0 && +t ? '−' : '+') + t;
}

// A stats list. A missing value shows "–", which screen readers skip or call
// "en dash": it is read as "not measured".
function statRows(el, rows) {
  for (const [k, v] of rows) {
    const dd = document.createElement('dd');
    if (v === '–') dd.innerHTML = '<span aria-hidden="true">–</span><span class="vh">not measured</span>';
    else dd.textContent = v;
    el.append(Object.assign(document.createElement('dt'), { textContent: k }), dd);
  }
}

function renderLensStats() {
  const el = $('lensStats');
  el.textContent = '';
  const a = state.auto;
  const L = a?.lens;
  if (!L) { el.textContent = a?.running ? 'Measuring…' : ''; return; }
  const rows = [
    ['Long edges used', `${L.lines} of ${L.chains}`],
    ['Lens bend (k1)', L.k1 == null ? '–' : L.atBound ? `beyond ${fmtK(L.k1)} (model limit)` : `${fmtK(L.k1)} ± ${L.sigma.toFixed(3)}`],
    ['Edge bow at top', L.measured ? `${(Math.abs(L.bow) * 100).toFixed(1)}% of height` : '–'],
    ['Result', L.corrected ? (L.k1 < 0 ? 'barrel, corrected' : 'pincushion, corrected') : L.measured ? 'straight' : L.atBound ? 'too strong to measure' : L.reason === 'inconsistent' ? 'edges disagree' : 'too few edges'],
  ];
  statRows(el, rows);
}

function analyze() {
  compute();
  // An edit while marking says what it changed (see sayMarkChange).
  const was = seeMarks();
  renderVerdict();
  renderLists();
  draw();
  renderTourStale();
  if (!markQuiet) sayMarkChange(was, markSeen);
}

// While dragging or sliding: no list rebuild (keeps focus).
function reanalyze() {
  compute();
  renderVerdict();
  markLists();
  draw();
  renderTourStale();
}

const label = (n) => `S${n + 1}`;
// A thumbnail canvas into figure `id`, in place of the one before.
function putCanvas(id, cv) {
  const fig = $(id);
  fig.querySelector('canvas')?.remove();
  cv.setAttribute('aria-hidden', 'true');
  fig.prepend(cv);
}
// At most `max` names; the rest are counted.
function joinList(a, max = 8) {
  if (a.length > max) return `${a.slice(0, max).join(', ')} and ${a.length - max} more`;
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

function verdictItems() {
  const items = autoItems(); // {status:'ok'|'bad'|'lead'|'info', text}
  if (state.file && !checking()) {
    items.push(...metaMod.fileFindings(state.file, { w: state.w, h: state.h, thumb: state.fileThumb, thumbFailed: state.thumbFailed === state.fileRun }).map((x) => ({ check: 'file', ...x })));
  }
  const aiIt = checking() ? null : aiItem();
  if (aiIt) items.push(aiIt);
  const sr = state.shadowResult;
  // Pairs with both points on one spot don't count.
  const dead = sr?.dead || [];
  const n = state.constraints.length - dead.length;
  const why = !dead.length ? ''
    : dead.length === 1 ? ` ${label(dead[0])} has both points on the same spot, so it doesn\u2019t count.`
      : ` ${joinList(dead.map(label))} have both points on the same spot, so they don\u2019t count.`;
  if (n === 0 && dead.length) {
    items.push({ check: 'shadows', key: 'one', status: 'info', data: { more: 3 }, text: `Shadows:${why} Mark at least three.` });
  } else if (n === 1) {
    items.push({ check: 'shadows', key: 'one', status: 'info', data: { more: 2 }, text: `Shadows: one pair cannot contradict itself.${why} Add at least two more.` });
  } else if (n >= 2 && sr.consistent) {
    // Behind the camera the green area is where the shadows point.
    const behind = !sr.front.length;
    // Both fit (near-parallel shadows): don't pick one.
    const either = !behind && sr.behind?.length > 0;
    const short = n > 2 && !sr.why && sr.short?.length ? shortNote(sr.short, label) : '';
    const all = n === 2 ? 'both' : short ? `the ${n - sr.short.length} long enough to test` : `all ${n}`;
    let t = behind
      ? `Shadows: ${all} can come from one light source behind the camera. The green area marks where the shadows point, opposite the light.`
      : `Shadows: ${all} can come from one light source in front of ${either ? 'or behind ' : ''}the camera.${either ? ' The green area shows where it can be if in front.' : ''}`;
    if (n === 2) t += `${why} Two seldom disagree, so add a third for a real test.`;
    // Pairs along one line count once (see sameLine in src/solver.js).
    const same = sr.why === 'same-line';
    // "Two" only when exactly two; with more, pairs may share two lines.
    if (same) t += `${why} ${n === 3 && sr.more === 1 ? 'Two' : 'Some'} of these pairs lie along the same line, so they count once. Mark ${sr.more !== 1 ? 'two more pairs away from that line' : n === 3 ? 'one more pair away from that line' : 'one more pair on a line of its own'} for a real test.`;
    const it = { check: 'shadows', key: n >= 3 ? 'ok' : 'two', status: n >= 3 ? 'ok' : 'info', text: t + short, data: n >= 3 ? { behind, either } : { behind, more: 1 }, box: shadowLightBox(sr) };
    if (short) it.data.short = short;
    if (same) Object.assign(it, { key: 'two', status: 'info', data: { behind, more: sr.more, same } });
    if (sr.why === 'weak') Object.assign(it, { key: 'two', status: 'info', data: { behind, weak: true }, text: `Shadows: ${all} can come from one light source, but ${tooShort('Mark longer shadows')}` });
    items.push(it);
  } else if (n >= 2) {
    let t = `Shadows ${joinList(sr.conflict.map(label))} cannot all come from one light source.`;
    if (sr.outliers.length === 1) t += ` Without ${label(sr.outliers[0])}, all the others agree, so it is the likeliest odd one out.`;
    else if (sr.outliers.length > 1 && sr.outliers.length < n) t += ` Removing any one of ${joinList(sr.outliers.map(label))} makes the others agree.`;
    items.push({ check: 'shadows', key: 'bad', status: 'bad', text: t, box: shadowBox(sr.conflict) });
  }

  state.groups.forEach((g, gi) => {
    const r = state.groupResults[gi];
    if (!r) return;
    const k = g.segments.length;
    const dead = r.dead || [];
    if (r.status === 'need-more' && r.together) {
      items.push({ check: 'lines', key: 'need', status: 'info', data: { together: true, group: g.name }, text: `Lines ${g.name}: the ${k - dead.length} lines lie too close to one line to show where they meet. Add edges farther apart.` });
    } else if (r.why === 'same-line') {
      // Without this, three drawn would ask to "add 0 more".
      items.push({ check: 'lines', key: 'need', status: 'info', data: { group: g.name, more: r.more, same: true }, text: `Lines ${g.name}: ${k - dead.length === 3 && r.more === 1 ? 'two' : 'some'} of these lines run along the same edge, so they count once. Draw ${r.more !== 1 ? 'two more along different edges' : k - dead.length === 3 ? 'one more along a different edge' : 'one more along an edge of its own'} for a real test.` });
    } else if (r.why === 'weak') {
      items.push({ check: 'lines', key: 'need', status: 'info', data: { group: g.name, weak: true }, text: `Lines ${g.name}: all ${k - dead.length} can meet at one point, but ${tooShort('Draw longer lines')}` });
    } else if (r.status === 'need-more') {
      const why = !dead.length ? ''
        : dead.length === 1 ? ` ${g.name}${dead[0] + 1} has both ends on the same spot, so it doesn\u2019t count.`
          : ` ${joinList(dead.map((i) => `${g.name}${i + 1}`))} have both ends on the same spot, so they don\u2019t count.`;
      items.push({ check: 'lines', key: 'need', status: 'info', data: { group: g.name, more: 3 - (k - dead.length) }, text: `Lines ${g.name}: ${k} drawn.${why} Add ${3 - (k - dead.length)} more for a real test; two lines always meet.` });
    } else if (r.status === 'ok') {
      const n = k - dead.length, short = r.short?.length ? shortNote(r.short, (i) => `${g.name}${i + 1}`) : '';
      items.push({ check: 'lines', key: 'ok', status: 'ok', box: groupBox(g), ...(short && { data: { short } }), text: `Lines ${g.name}: ${short ? `the ${n - r.short.length} long enough to test` : `all ${n}`} meet at one vanishing point.${short}` });
    } else if (r.why === 'between') {
      // The point lies inside some drawn lines (see inside in perspective.js).
      items.push({ check: 'lines', key: 'bad', status: 'bad', box: groupBox(g), data: { between: r.bad.length }, text: `Lines ${g.name} ${betweenLines(g, r, k - dead.length)}` });
    } else {
      // Rounded, a miss just over the tolerance would read as within it.
      const worst = r.bad.map((i) => {
        const e = r.errors[i].toFixed(1), t = (g.segments[i].deg || 1).toFixed(1);
        return `${g.name}${i + 1} (off by ${+e > +t ? e : `just over ${t}`}°)`;
      });
      let t = `Lines ${g.name} do not meet at one point: ${joinList(worst)}.`;
      // Name one odd line only when it is the only one, as the hint does.
      if (r.outliers.length === 1) t += ` The likeliest odd one out is ${g.name}${r.outliers[0] + 1}.`;
      else if (r.outliers.length > 1) t += ` Removing any one of ${joinList(r.outliers.map((i) => `${g.name}${i + 1}`))} makes the others meet.`;
      items.push({ check: 'lines', key: 'bad', status: 'bad', text: t, box: groupBox(g) });
    }
  });

  const rr = state.reflResult;
  if (rr) {
    const k = state.reflections.length;
    const dead = rr.dead || [];
    // As for lines: never "off by 2.0°" at ±2°.
    const offBy = (i) => {
      const e = rr.errors[i].toFixed(1), t = state.reflections[i].deg.toFixed(1);
      return `R${i + 1} (off by ${+e > +t ? e : `just over ${t}`}\u00b0)`;
    };
    const separately = (off) => (off.length ? ` Separately, ${joinList(off.map(offBy))} ${off.length === 1 ? 'misses' : 'miss'} the point the others meet at.` : '');
    if (rr.status === 'need-more' && rr.together) {
      items.push({ check: 'reflections', key: 'need', status: 'info', data: { together: true }, text: `Reflections: the ${k - dead.length} lines lie too close to one line to show where they meet. Add pairs farther apart.` });
    } else if (rr.why === 'same-line') {
      items.push({ check: 'reflections', key: 'need', status: 'info', data: { more: rr.more, same: true }, text: `Reflections: ${k - dead.length === 3 && rr.more === 1 ? 'two' : 'some'} of these pairs run along the same line, so they count once. Mark ${rr.more !== 1 ? 'two more pairs away from that line' : k - dead.length === 3 ? 'one more pair away from that line' : 'one more pair on a line of its own'} for a real test.` });
    } else if (rr.why === 'weak') {
      items.push({ check: 'reflections', key: 'need', status: 'info', data: { weak: true }, text: `Reflections: all ${k - dead.length} can meet at one point, but ${tooShort('Mark points farther from their reflections')}` });
    } else if (rr.status === 'need-more') {
      const why = !dead.length ? ''
        : dead.length === 1 ? ` R${dead[0] + 1} has both points on the same spot, so it doesn\u2019t count.`
          : ` ${joinList(dead.map((i) => `R${i + 1}`))} have both points on the same spot, so they don\u2019t count.`;
      items.push({ check: 'reflections', key: 'need', status: 'info', data: { more: 3 - (k - dead.length) }, text: `Reflections: ${k} drawn.${why} Add ${3 - (k - dead.length)} more for a real test; two lines always meet.` });
    } else if (rr.status === 'ok') {
      // Still water seen level puts the meeting point infinitely far away.
      const parallel = !!rr.vp?.infinite;
      const meet = parallel ? 'run parallel, so they meet at one point infinitely far away' : 'meet at one point';
      const n = k - dead.length, short = rr.short?.length ? shortNote(rr.short, (i) => `R${i + 1}`) : '';
      items.push({ check: 'reflections', key: 'ok', status: 'ok', box: segBox(state.reflections), data: { parallel, ...(short && { short }) }, text: `Reflections: ${short ? `the ${n - rr.short.length}` : `all ${n}`} lines from objects to their reflections ${short && 'long enough to test '}${meet}, as one flat surface requires.${short}` });
    } else if (rr.reversed?.length) {
      // Some pairs head the other way (error near 180\u00b0, meaningless as a number).
      const rev = rr.reversed;
      const bw = rr.between || [];
      const off = rr.bad.filter((i) => !rev.includes(i) && !bw.includes(i));
      // Only pairs long enough to show their direction.
      const directed = rr.directed ?? k - dead.length;
      let t = `${wrongSide(rev, directed)}: ${REFL_SIDE}`;
      const tie = 2 * rev.length >= directed;
      t += tie ? (directed <= 2 ? ' Either of them may have been marked reflection first, or belong to another surface.'
        : ' Either side may have been marked reflection first, or belong to another surface.')
        : rev.length !== 1 ? ' They may have been marked reflection first, or they belong to another surface.'
          : ' It may have been marked reflection first, or it belongs to another surface.';
      t += separately(off);
      if (bw.length) t += ` Separately, the lines meet ${betweenOf(bw)}, which one flat surface can\u2019t do.`;
      const data = { outliers: rr.outliers.length, reversed: rev.length, tie };
      if (off.length) data.misses = off.length;
      if (bw.length) data.between = bw.length;
      items.push({ check: 'reflections', key: 'bad', status: 'bad', text: t, box: segBox((tie ? state.reflections.filter((_, i) => !dead.includes(i)) : rr.bad.map((i) => state.reflections[i]))), data });
    } else if (rr.between?.length) {
      // A pair straddles the meeting point.
      const bw = rr.between;
      const off = rr.bad.filter((i) => !bw.includes(i));
      let t = `The lines meet ${betweenOf(bw)}: ${REFL_BETWEEN} ${bw.length === 1 ? 'A point of that pair may be misplaced, or it' : 'A point may be misplaced, or they'} may belong to another surface.`;
      t += separately(off);
      items.push({ check: 'reflections', key: 'bad', status: 'bad', text: t, box: segBox(rr.bad.map((i) => state.reflections[i])), data: { outliers: 0, between: bw.length, misses: off.length } });
    } else {
      const worst = rr.bad.map(offBy);
      let t = `Reflections do not meet at one point: ${joinList(worst)}. One flat surface cannot produce this.`;
      // Name one odd pair only when it is the only one, as the hint does.
      if (rr.outliers.length === 1) t += ` The likeliest odd one out is R${rr.outliers[0] + 1}.`;
      else if (rr.outliers.length > 1) t += ` Removing any one of ${joinList(rr.outliers.map((i) => `R${i + 1}`))} makes the others meet.`;
      // A missing pair marked the wrong way round is often why it misses.
      const ids = (a) => joinList(a.map((i) => `R${i + 1}`));
      const mr = rr.missReversed || [];
      const mb = rr.missBetween || [];
      if (mr.length) t += ` ${ids(mr)} also ${mr.length === 1 ? 'heads' : 'head'} the other way from the pairs that meet, so ${mr.length === 1 ? 'it' : 'they'} may have been marked reflection first.`;
      if (mb.length) t += ` ${ids(mb)} also ${mb.length === 1 ? 'points' : 'point'} back past the point the others meet at, which one flat surface can\u2019t do.`;
      items.push({ check: 'reflections', key: 'bad', status: 'bad', text: t, box: segBox(rr.bad.map((i) => state.reflections[i])), data: { outliers: rr.outliers.length } });
    }
  }

  const hr = state.horizonResult;
  if (hr) {
    const names = hr.groups.map((i) => state.groups[i].name);
    if (hr.status === 'ok') {
      items.push({ check: 'lines', key: 'hz-ok', status: 'ok', text: `Horizon: the groups marked On ground (${joinList(names)}) share one horizon.` });
    } else if (hr.status === 'bad') {
      let t = `Horizon: groups ${joinList(names)} cannot all be on the same ground. One of them may not really be level, or may come from another photo.`;
      // Only one group that alone breaks it is named; with several, any of them could be.
      if (hr.outliers.length === 1) t += ` Without group ${names[hr.outliers[0]]}, the others share one horizon, so it is the likeliest odd one out.`;
      else if (hr.outliers.length) t += ` Leaving out any one of ${joinList([...hr.outliers].sort((p, q) => p - q).map((j) => names[j]))} lets the others share one horizon, so the lines don\u2019t show which one is off.`;
      else if (names.length === 3) t += ' Mark a fourth group On ground to find out which one.';
      const odd = hr.outliers.length === 1 ? state.groups[hr.groups[hr.outliers[0]]] : null;
      items.push({ check: 'lines', key: 'hz-bad', status: 'bad', text: t, box: odd ? groupBox(odd) : null });
    } else {
      const waiting = (hr.waiting || []).map((i) => state.groups[i].name);
      const wait = `${joinList(waiting)} ${waiting.length === 1 ? 'is' : 'are'} On ground but ${waiting.length === 1 ? 'doesn\u2019t' : 'don\u2019t'} fix a vanishing point yet.`;
      if (hr.close && !hr.line) {
        const t = `Horizon: groups ${joinList(names)} point the same way, so they can\u2019t fix a horizon.`;
        items.push({ check: 'lines', key: 'hz-need', status: 'info', data: { close: true, line: false }, text: `${t} ${waiting.length ? wait : 'Tick On ground for a group that runs in another direction.'}` });
      } else if (hr.close) {
        const t = `Horizon drawn from groups ${joinList(names)}. Some of them point nearly the same way, so they give only two directions.`;
        items.push({ check: 'lines', key: 'hz-need', status: 'info', data: { close: true, line: true }, text: `${t} ${waiting.length ? wait : 'Tick On ground for a group that runs in a third direction to test it.'}` });
      } else {
        const next = !waiting.length ? 'Mark a third group On ground to test it.' : wait;
        items.push({ check: 'lines', key: 'hz-need', status: 'info', text: `Horizon drawn from groups ${joinList(names)}. ${next}` });
      }
    }
  }
  return items;
}

// ---------- findings UI: one answer, then cards ----------
// Plain words first (src/plain.js); the expert wording is under Details.

let sheet = null; // the phone's bottom sheet (src/sheet.js), set up at the end

const ui = {
  view: 'home', // 'home' | 'detail' | 'mark'
  check: null, // the open finding
  focus: null, // {check, box, tour} drives the overlays on the photo
  mark: false, // "Mark it yourself" mode
  cards: [],
  progress: 0, // automatic pass: 0 edges, 1 lens and lines, 3 grain, 4 done
};

const MODE_CHECK = { shadow: 'shadows', lines: 'lines', reflect: 'reflections', grain: 'grain' };
const CHECK_MODE = { shadows: 'shadow', lines: 'lines', reflections: 'reflect', grain: 'grain', perspective: 'lines' };

// Boxes in image pixels, for zooming to a finding.
function bboxOf(points) {
  const pts = points.filter(Boolean);
  if (!pts.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return [x0, y0, x1, y1];
}
const groupBox = (g) => (g ? bboxOf(g.segments.flatMap((s) => [s.a, s.b])) : null);
const segBox = (segs) => bboxOf(segs.flatMap((s) => [s.a, s.b]));
function shadowBox(ix) {
  const ks = ix ? ix.map((i) => state.constraints[i]) : state.constraints;
  return bboxOf(ks.flatMap((k) => (k.type === 'attached' ? [k.p, k.n] : [k.s, k.o])));
}
/** The light area's point nearest the shadows, or null when none or far off
 * the photo. front/behind are only the largest pieces, so all are searched. */
function shadowLightPoint(sr, box = shadowBox()) {
  const front = sr.front?.length;
  const pieces = (front ? sr.frontAll : sr.behindAll) || [front ? sr.front : sr.behind];
  if (!box) return null;
  const c = { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 };
  let p = null, bd = Infinity;
  for (const piece of pieces) {
    if (!piece?.length) continue;
    const q = nearestTo(piece, c);
    const d = Math.hypot(q.x - c.x, q.y - c.y);
    if (d < bd) { bd = d; p = q; }
  }
  const far = 0.5 * Math.max(state.w, state.h);
  return p && p.x > -far && p.y > -far && p.x < state.w + far && p.y < state.h + far ? p : null;
}
/** The shadows plus the nearest light point, unless that is far off the
 * photo (an arrow points to it then). */
function shadowLightBox(sr) {
  const box = shadowBox();
  const p = box && shadowLightPoint(sr, box);
  if (!p) return box;
  return [Math.min(box[0], p.x), Math.min(box[1], p.y), Math.max(box[2], p.x), Math.max(box[3], p.y)];
}
/** Grain-canvas → photo scale per axis (the grain pass may run on a reduced copy). */
const grainScale = (gr) => [gr?.sx || gr?.scale || 1, gr?.sy || gr?.scale || 1];
function grainBox(p) {
  const [kx, ky] = grainScale(state.auto?.grain);
  return [(1 + p.x0 * BLOCK) / kx, (1 + p.y0 * BLOCK) / ky, (1 + p.x1 * BLOCK) / kx, (1 + p.y1 * BLOCK) / ky];
}

// Every mark's tolerance and its default, for the report to name the ones
// that were changed (src/report.js toleranceText). Lines have no slider, but
// an opened analysis can set theirs.
function toleranceMarks(id) {
  if (id === 'shadows') return state.constraints.map((k, i) => ({ label: label(i), deg: k.deg, dflt: k.type === 'attached' ? 5 : 3 }));
  if (id === 'reflections') return state.reflections.map((k, i) => ({ label: `R${i + 1}`, deg: k.deg, dflt: REFL_DEG }));
  if (id === 'lines' && perspMod) return state.groups.flatMap((g) => g.segments.map((sg, i) => ({ label: `${g.name}${i + 1}`, deg: sg.deg ?? perspMod.LINE_DEG, dflt: perspMod.LINE_DEG })));
  return [];
}

function cardsModel() {
  const items = verdictItems();
  const by = new Map();
  for (const it of items) {
    if (!it.check) continue;
    if (!by.has(it.check)) by.set(it.check, []);
    by.get(it.check).push(it);
  }
  const a = state.auto;
  const cards = [];
  for (const id of ORDER) {
    const its = by.get(id) || [];
    if ((id === 'perspective' || id === 'grain') && !a) continue;
    if (id === 'file' && !state.img) continue;
    if (['shadows', 'lines', 'reflections', 'ai'].includes(id) && !its.length) continue;
    // A photo only shows once the photo modules (cardsMod among them) are in.
    const pc = cardsMod.plainCard(id, its, {
      running: !!a?.running,
      failed: !!a?.failed || (id === 'perspective' && !!a?.linesFailed) || (id === 'grain' && !!a?.grainFailed),
      count: state.constraints.length - (state.shadowResult?.dead?.length || 0),
      stage: ai.stage,
      aiError: ai.error,
      aiNote: ai.note,
      aiMore: ai.more,
      reading: id === 'file' && !state.file && state.fileFailed !== state.fileRun,
      unreadable: id === 'file' && !state.file && state.fileFailed === state.fileRun,
    });
    const boxed = its.filter((x) => x.box).sort((x, y) => CHECK_RANK[x.status] - CHECK_RANK[y.status]);
    cards.push({ id, ...CHECKS[id], ...pc, items: its, box: boxed[0]?.box || null, tolerances: toleranceMarks(id) });
  }
  cards.sort((x, y) => CHECK_RANK[x.status] - CHECK_RANK[y.status]);
  return { items, cards };
}

function renderVerdict() {
  const { items, cards } = cardsModel();
  ui.cards = cards;
  renderSummary(items);
  renderCards(cards);
  if (ui.view === 'detail') renderDetail();
  labelCanvas();
  sheet?.refresh(true);
}

// The canvas says in words what it shows; the marks are listed as text elsewhere.
function labelCanvas() {
  if (!state.img) {
    canvas.setAttribute('aria-hidden', 'true');
    canvas.removeAttribute('aria-label');
    return;
  }
  const n = state.constraints.length + state.reflections.length +
    state.groups.reduce((s, g) => s + g.segments.length, 0);
  const c = ui.view === 'detail' ? ui.cards.find((x) => x.id === ui.check) : null;
  let t = state.name || 'The photo';
  if (c) t += `, showing the ${c.title} finding${c.box ? ', zoomed to where it applies' : ''}. Its marks are listed under Details.`;
  else if (ui.view === 'compare' && state.cmp) t += compareCanvasText ? compareCanvasText(state.cmp) : ', while it is compared with the other copy.';
  // The calm photo draws no marks until something shows them.
  else if (n && (ui.mark || ui.focus)) t += `, with ${n === 1 ? '1 mark' : `${n} marks`} drawn on it. They are listed under Mark it yourself.`;
  else if (n) t += `. It has ${n === 1 ? '1 mark' : `${n} marks`}, not drawn until shown. They are listed under Mark it yourself.`;
  else t += '.';
  // While marking the photo takes arrow keys: role application.
  if (ui.mark) t += ' Arrow keys move a cursor on the photo, with Shift to go further and Option or Alt for fine steps. Enter or Space places a point there, or picks up the point of a mark under the cursor so the arrow keys can move it.';
  const role = ui.mark ? 'application' : 'img';
  if (canvas.getAttribute('role') !== role) canvas.setAttribute('role', role);
  canvas.removeAttribute('aria-hidden');
  if (canvas.getAttribute('aria-label') !== t) canvas.setAttribute('aria-label', t);
}

function statusTile(status, name, cls = 'tile') {
  const t = document.createElement('span');
  t.className = `${cls} ${status}`;
  t.append(glyph(name));
  return t;
}

const STEPS = [
  { id: 'edges', label: 'Straight edges' },
  { id: 'lens', label: 'Lens' },
  { id: 'persp', label: 'Perspective' },
  { id: 'grain', label: 'Grain' },
  { id: 'file', label: 'File' },
  { id: 'ai', label: 'AI check' },
];

function stepState(id) {
  const p = ui.progress;
  if (id === 'edges') return p >= 1 ? 'done' : 'active';
  if (id === 'lens' || id === 'persp') return p >= 3 ? 'done' : p >= 1 ? 'active' : 'wait';
  if (id === 'grain') return p >= 4 ? 'done' : p >= 3 ? 'active' : 'wait';
  if (id === 'file') return state.file || state.fileRun === 0 || state.fileFailed === state.fileRun ? 'done' : 'active';
  if (id === 'ai') return aiOk && ai.cached ? 'wait' : 'skip';
  return 'wait';
}

// The same answer stays quiet; answers replaced within 0.5 s are not read.
let summarySaid = '';
let summaryNext = '';
let summaryTimer = 0;
// An automatic AI run or an analysis being applied holds the summary (15 s max).
let summaryHold = null;
let summaryHoldTimer = 0;
const checking = () => !!state.auto?.running || !!summaryHold?.analysis;
function holdSummary(owner) {
  if (summaryHold?.analysis && !owner.analysis) { summaryHold.next = owner; return; }
  if (owner.analysis && summaryHold) owner.next = summaryHold.analysis ? summaryHold.next : summaryHold;
  summaryHold = owner;
  clearTimeout(summaryHoldTimer);
  summaryHoldTimer = setTimeout(() => {
    releaseSummary(owner);
    if (owner.analysis && state.fileRun === owner.analysis) renderVerdict();
  }, 15000);
}
// No owner (a new photo opens): any hold goes.
function releaseSummary(owner = summaryHold) {
  if (owner && summaryHold?.next === owner) { summaryHold.next = null; return; }
  if (summaryHold !== owner) return;
  summaryHold = null;
  clearTimeout(summaryHoldTimer);
  // An AI run queued behind the analysis holds on its own if still running.
  const n = owner?.next;
  if (n && (!n.img || (ai.running && ai.img === n.img && state.img === n.img))) holdSummary(n);
}
function sayResult(text) {
  summaryNext = text;
  clearTimeout(summaryTimer);
  summaryTimer = setTimeout(speakSummary, 500);
}
// Mid drag or slide the answer is still moving: retry until it settles.
function speakSummary() {
  if (drag?.kind === 'point' || sliding || quickRun || summaryHold) {
    summaryTimer = setTimeout(speakSummary, 500);
    return;
  }
  if (summaryNext === summarySaid) return;
  summarySaid = summaryNext;
  announce(summaryNext);
}
// The marking hint just said the news, so the summary counts as said.
function summaryHeard() {
  if (ui.mark) summarySaid = summaryNext;
}

/** The one answer at the top, for the screen and the saved report alike. */
function summaryOf(items) {
  const a = state.auto;
  const manual = state.constraints.length || state.groups.some((g) => g.segments.length) || state.reflections.length;
  if (a?.failed && !items.some((x) => x.status !== 'info')) {
    return { status: 'info', title: "Couldn't analyse this photo", sub: 'The automatic checks could not run on this photo. You can still mark it yourself.', print: 'The automatic checks could not run on this photo.' };
  }
  // A failed pass must not be blamed on the photo.
  return overall(items, { manual, failed: !!(a?.failed || a?.linesFailed || a?.grainFailed) });
}

/** The next step under a summary that says little, or null. Screen only. */
function summaryStep(o) {
  const groups = state.auto?.groups || [];
  const manual = !!(state.constraints.length || state.groups.some((g) => g.segments.length) || state.reflections.length);
  // Lines stays the step until the strict test ran.
  const ran = !!state.autoStrict && state.autoStrict.status !== 'need-more';
  return nextStep(o, { manual, level: groups.filter((g) => !g.vertical).length, ground: groups.filter((g) => g.flat).length, ran });
}

function renderSummary(items) {
  const el = $('summary');
  const running = checking();
  el.dataset.peek = '';
  el.setAttribute('aria-busy', String(running));
  if (!state.img) { el.replaceChildren(); clearTimeout(summaryTimer); summarySaid = ''; return; }
  // Focus in the summary moves to the new title (or the next step's button).
  const held = el.contains(document.activeElement);
  if (running) {
    sayResult('Checking the photo.');
    // Each check ticks off as it finishes.
    let list = el.querySelector('.checklist');
    if (!list) {
      const h = document.createElement('h2');
      h.className = 'sum-title';
      h.id = 'sumTitle';
      h.textContent = 'Checking the photo';
      const sub = document.createElement('p');
      sub.className = 'sum-sub';
      sub.textContent = 'Nothing leaves this device.';
      list = document.createElement('ol');
      list.className = 'checklist';
      for (const s of STEPS) {
        const li = document.createElement('li');
        li.dataset.step = s.id;
        const mark = document.createElement('span');
        mark.className = 'step-mark';
        mark.append(glyph('ok', 'tick'));
        const t = document.createElement('span');
        t.className = 'step-label';
        t.textContent = s.label;
        const note = document.createElement('span');
        note.className = 'step-note';
        const said = document.createElement('span');
        said.className = 'vh';
        li.append(mark, t, said, note);
        list.append(li);
      }
      el.className = 'summary running';
      el.replaceChildren(h, sub, list);
      if (held) focusTitle(h);
    }
    for (const li of list.children) {
      const st = stepState(li.dataset.step);
      li.className = st;
      li.querySelector('.step-note').textContent = st === 'skip' ? 'Not checked' : '';
      li.querySelector('.vh').textContent = { done: ', done', active: ', checking', wait: ', waiting' }[st] || '';
    }
    return;
  }
  const o = summaryOf(items);
  // A clean answer is not a pass: a level dash, not a tick.
  const tile = statusTile(o.status, o.status === 'ok' ? 'minus' : o.status, 'sum-glyph');
  const h = document.createElement('h2');
  h.className = 'sum-title';
  h.id = 'sumTitle';
  h.textContent = o.title;
  const sub = document.createElement('p');
  sub.className = 'sum-sub';
  sub.textContent = o.sub;
  // A clean answer's limit, replacing the summary's "doesn't prove" sentence.
  let limit = null;
  if (o.status === 'ok') {
    const aiClean = items.some((x) => x.check === 'ai' && x.key === 'clean');
    limit = Object.assign(document.createElement('p'), {
      className: 'sum-limit',
      textContent: aiClean
        ? "That doesn't make it real: careful edits and many AI images pass these checks, the AI check included."
        : "That doesn't make it real: careful edits and many AI images pass these checks.",
    });
    sub.textContent = String(o.sub || '').replace("That doesn't prove the photo is genuine.", '').replace(/\s{2,}/g, ' ').trim();
  }
  // Leaving "Checking the photo" animates the answer in, once.
  const arrived = String(el.className).split(' ').includes('running');
  el.className = `summary ${o.status}`;
  const onStep = !!document.activeElement?.dataset?.next && el.contains(document.activeElement);
  el.replaceChildren(tile, h, ...(limit ? [limit] : []), ...(sub.textContent ? [sub] : []));
  const step = summaryStep(o);
  if (step) {
    // The peek ends above sum-step (see peekEnd).
    const p = Object.assign(document.createElement('p'), { className: 'sum-sub sum-step', textContent: step.text });
    const acts = Object.assign(document.createElement('div'), { className: 'd-actions' });
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn tint', textContent: step.action });
    b.dataset.next = step.mode;
    acts.append(b);
    el.append(p, acts);
    if (onStep) b.focus({ preventScroll: true });
  }
  if (held && !(onStep && step)) focusTitle(h);
  if (arrived && typeof el.animate === 'function') {
    const k = reducedMotion.matches ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }];
    el.animate(k, { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  }
  sayResult(limit ? `${o.title}. ${limit.textContent}${sub.textContent ? ` ${sub.textContent}` : ''}` : `${o.title}. ${o.sub}`);
}

function focusTitle(h) {
  h.tabIndex = -1;
  h.focus({ preventScroll: true });
}

function renderCards(cards) {
  const ul = $('cards');
  const running = checking();
    // Focus returns to the same row, or its place. Read before the list hides.
  const a = document.activeElement;
  const row = a?.closest?.('#cards li');
  const focused = row?.querySelector('[data-check]')?.dataset.check;
  const onAct = !!a?.classList?.contains('card-act');
  const at = row ? [...ul.children].indexOf(row) : -1;
  ul.hidden = running || !cards.length;
  $('h-cards').hidden = ul.hidden;
  ul.replaceChildren();
  for (const c of cards) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'card';
    b.dataset.check = c.id;
    const text = document.createElement('span');
    text.className = 'card-text';
    const t = document.createElement('span');
    t.className = 'card-title';
    t.textContent = c.title;
    const s = document.createElement('span');
    s.className = 'card-sub';
    s.textContent = c.summary;
    if (c.id === 'ai') s.dataset.aiSummary = '';
    text.append(t, s);
    const badge = document.createElement('span');
    badge.className = `badge ${c.status}`;
    // A dash, not a tick: one check passing proves nothing.
    badge.append(glyph(c.status === 'ok' ? 'minus' : c.status));
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', STATUS_WORD[c.status]);
    b.append(statusTile(c.status, c.glyph), text, badge, glyph('chevron', 'chev'));
    b.addEventListener('click', (e) => openDetail(c.id, { animate: e.detail !== 0 }));
    li.append(b);
    const act = c.items.find((x) => x.action)?.action;
    if (c.id === 'ai' && act) {
      const ab = document.createElement('button');
      ab.type = 'button';
      ab.className = 'btn tint small card-act';
      ab.textContent = ai.status === 'error' ? 'Try again' : 'Check now';
      ab.setAttribute('aria-label', `${ab.textContent}: AI check${ai.cached ? '' : `, ${aiSize()}`}`);
      ab.disabled = ai.running;
      ab.addEventListener('click', act.run);
      li.classList.add('has-act');
      li.append(ab);
    }
    ul.append(li);
  }
  if (!focused) return;
  if (ul.hidden) { if ($('sumTitle')) focusTitle($('sumTitle')); return; }
  const li = ul.querySelector(`[data-check="${focused}"]`)?.closest('li');
  const el = li ? (onAct && li.querySelector('.card-act')) || li.querySelector('[data-check]')
    : ul.children[Math.min(at, ul.children.length - 1)]?.querySelector('[data-check]');
  el?.focus({ preventScroll: true });
}

function renderDetail() {
  const c = ui.cards.find((x) => x.id === ui.check);
  if (!c) {
    // The finding may come back once the checks finish: stay open.
    if (checking()) return;
    goHome({ animate: false });
    return;
  }
  // The marks may have changed under the page: dim around the box as it is now.
  if (ui.focus && !ui.focus.tour && ui.focus.check === c.id) ui.focus.box = c.box;
  $('dTile').replaceWith(Object.assign(statusTile(c.status, c.glyph), { id: 'dTile' }));
  $('dTitle').textContent = c.title;
  const st = $('dStatus');
  st.className = `d-status ${c.status}`;
  st.textContent = STATUS_WORD[c.status];
  $('dSummary').textContent = c.summary;
  const body = $('dBody');
  body.replaceChildren(...c.body.map((t) => Object.assign(document.createElement('p'), { textContent: t })));
  // The AI card says "not proof" itself.
  const leadNote = c.id === 'perspective' || c.id === 'grain' ? 'A lead shows where to look.' : 'A lead is something to look into.';
  if (c.status === 'lead' && c.id !== 'ai') body.append(Object.assign(document.createElement('p'), { className: 'caveat', textContent: `${leadNote} It is not proof.` }));
  if (c.status === 'bad') body.append(Object.assign(document.createElement('p'), { className: 'caveat', textContent: badCaveat(c.id) }));
  $('dHow').textContent = c.how;
  for (const el of document.querySelectorAll('#vDetail [data-for]')) el.hidden = el.dataset.for !== c.id;

  const acts = $('dActions');
  // The checks finishing rebuild these buttons: focus on one stays in its place.
  const actAt = [...acts.children].indexOf(document.activeElement);
  acts.replaceChildren();
  if (CHECK_MODE[c.id] && c.id !== 'grain') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn tint';
    b.textContent = c.id === 'perspective' ? 'Check lines yourself' : 'Edit your marks';
    b.addEventListener('click', (e) => openMark(CHECK_MODE[c.id], { animate: e.detail !== 0 }));
    acts.append(b);
  }
  if (c.id === 'file') acts.append(compareButton());
  acts.hidden = !acts.children.length;
  if (actAt >= 0) (acts.children[Math.min(actAt, acts.children.length - 1)] || $('dTitle')).focus({ preventScroll: true });

  const ol = $('dTech');
  ol.replaceChildren();
  const ids = reportMod ? reportMod.chipIds(c.id, currentIds()) : new Set();
  for (const it of [...c.items].sort((a, b) => RANK[a.status] - RANK[b.status])) {
    const li = document.createElement('li');
    li.className = it.status;
    const p = document.createElement('p');
    if (STATUS_WORD[it.status]) p.append(Object.assign(document.createElement('span'), { className: 'vh', textContent: `${STATUS_WORD[it.status]}: ` }));
    appendWithIds(p, it.text, ids);
    if (it.progress != null) {
      const sp = document.createElement('span');
      sp.className = 'ai-find-prog';
      sp.textContent = it.progress;
      p.append(sp);
    }
    li.append(p);
    ol.append(li);
  }
  ol.hidden = !ol.children.length;
  labelCanvas();
}

// ---------- views ----------

const VIEWS = { home: 'vHome', detail: 'vDetail', mark: 'vMark', compare: 'vCompare' };

// The browser's Back leaves a finding page or the Examples page, not the app.
// One history entry covers them.
let popSkip = 0; // our own history.back() calls still to arrive
let pushed = false; // whether our entry is on top of the history
let galleryOpen = false; // the Examples page, open or on its way out
let galleryTok = 0; // bumped on each open, to drop stale animations
function syncHistory() {
  const away = ui.view !== 'home' || galleryOpen;
  if (away && !pushed) {
    history.pushState({ ppView: 'sub' }, '');
    pushed = true;
  } else if (!away && pushed) {
    pushed = false;
    popSkip++;
    history.back();
  }
}
// ?examples is dropped once a photo is open (after our entry pops), so a
// reload doesn't show the gallery.
let dropExamples = false;
function settleUrl() {
  if (!dropExamples || pushed || popSkip) return;
  dropExamples = false;
  const u = new URL(location.href);
  if (!u.searchParams.has('examples')) return;
  u.searchParams.delete('examples');
  try { history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch {}
}
function forgetExamplesParam() {
  dropExamples = true;
  settleUrl();
}
window.addEventListener('popstate', () => {
  if (popSkip) {
    popSkip--;
    settleUrl();
    return;
  }
  pushed = false;
  // Back closes the top layer only.
  if (galleryOpen) {
    hideGallery();
    syncHistory(); // still on a finding page
  } else if (ui.view !== 'home') goHome();
  settleUrl();
});

function showView(name, { animate = true, dir = 1 } = {}) {
  ui.view = name;
  syncHistory();
  for (const [k, id] of Object.entries(VIEWS)) $(id).hidden = k !== name;
  $('panelNav').hidden = name === 'home';
  $('navTitle').textContent = name === 'mark' ? 'Mark it yourself' : name === 'compare' ? 'Compare' : '';
  // An empty title is still read as a heading; hide it, keep its space.
  $('navTitle').style.visibility = name === 'mark' || name === 'compare' ? '' : 'hidden';
  $('navDone').hidden = name !== 'mark';
  $('navBack').style.visibility = name === 'mark' ? 'hidden' : '';
  $('panel').dataset.view = name;
  $('panelScroll').scrollTop = 0;
  sheet?.sync();
  labelCanvas();
  if (animate && !reducedMotion.matches) {
    $(VIEWS[name]).animate(
      [{ transform: `translateX(${dir * 28}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 240, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    );
  } else if (animate) {
    $(VIEWS[name]).animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' });
  }
}

// At the lowest detent the findings are inert, so focus goes to the grip.
function moveFocus(el) {
  const a = document.activeElement;
  const inPanel = !a || a === document.body || a === canvas || $('panel').contains(a) || a.closest?.('.zoom, .topbar, .undo-pill');
  if (el?.closest('[inert]')) el = $('grip');
  if (el && inPanel) el.focus({ preventScroll: true });
}

function openDetail(check, { animate = true } = {}) {
  if (!state.img) return;
  const c = ui.cards.find((x) => x.id === check);
  if (!c) return;
  const from = ui.view;
  ui.check = check;
  setMarking(false);
  if (CHECK_MODE[check]) state.mode = CHECK_MODE[check];
  state.selected = null;
  ui.focus = { check, box: c.box };
  if (tourStep >= 0) { tourApplied = false; renderTour(); }
  showView('detail', { animate, dir: from === 'home' ? 1 : -1 });
  renderDetail();
  $('dDetails').open = false;
  // A finding is read at half height, beside its part of the photo.
  if (sheet?.enabled && sheet.detent !== 'half') sheet.to('half', { animate });
  if (c.box) zoomToBox(c.box, animate);
  else fitView(animate);
  moveFocus($('dTitle'));
}

function goHome({ animate = true } = {}) {
  const back = ui.check;
  const fromMark = ui.view === 'mark';
  const fromCompare = ui.view === 'compare';
  ui.check = null;
  ui.focus = null;
  setMarking(false);
  state.selected = null;
  state.pending = null;
  showView('home', { animate, dir: -1 });
  renderVerdict();
  fitView(animate);
  setHint(null);
  draw();
  // Focus returns to what opened the page; a finding with no card left
  // sends it to Mark it yourself.
  const card = back && $('cards').querySelector(`[data-check="${back}"]`);
  moveFocus(card || (fromMark || back ? $('markBtn') : fromCompare ? cmpRowControl() : null));
}

function setMarking(on) {
  // Drop a keyboard-held point: removing tabindex need not fire blur.
  if (!on && drag?.keys) { cancelPointDrag(); sayHeldTick(); }
  ui.mark = on;
  document.body.classList.toggle('marking', on);
  if (on && state.img) canvas.tabIndex = 0;
  // hideKeyCursor empties the x/y readout too.
  else { canvas.removeAttribute('tabindex'); hideKeyCursor(); keyCursor = null; }
  labelCanvas();
  if (!on) setHint(null);
}

function openMark(mode, { animate = true } = {}) {
  if (!state.img) return;
  ui.check = null;
  ui.focus = null;
  // A finding left for marking is not framed again when the sheet moves.
  framedBox = null;
  if (tourStep >= 0) { tourApplied = false; renderTour(); }
  setMarking(true);
  showView('mark', { animate, dir: 1 });
  setMode(['shadow', 'lines', 'reflect'].includes(mode) ? mode : 'shadow');
  sheet?.to('peek', { animate });
  setHint(null);
  // Switching checks from the photo (S, L, R) keeps focus there.
  if (document.activeElement !== canvas) moveFocus($('navTitle'));
}

/** Item IDs that become chips: S1, R1, A1, V1, P1. User groups skip
 * G, P, R, S and V (see groupName), so IDs never clash. */
function currentIds() {
  const ids = new Set();
  state.constraints.forEach((_, i) => ids.add(label(i)));
  state.reflections.forEach((_, i) => ids.add(`R${i + 1}`));
  for (const g of state.groups) {
    ids.add(g.name);
    g.segments.forEach((_, i) => ids.add(`${g.name}${i + 1}`));
  }
  const a = state.auto;
  if (a && !a.running && !a.failed) {
    for (const g of a.groups || []) ids.add(g.name);
    (a.horizon?.regions || []).forEach((_, i) => ids.add(`P${i + 1}`));
  }
  return ids;
}

// Render text with item IDs (S3, A2, R4) as mono chips, without innerHTML.
function appendWithIds(el, text, ids = currentIds()) {
  const runs = reportMod ? reportMod.idRuns(text, ids) : [{ text, id: false }];
  for (const r of runs) {
    if (!r.id) { el.append(document.createTextNode(r.text)); continue; }
    const s = document.createElement('span');
    s.className = 'id';
    s.textContent = r.text;
    el.append(s);
  }
}

// ---------- file check (metadata) ----------

/** Draw an image (or bitmap) into a canvas, turned by an EXIF orientation. */
function orientedCanvas(src, w, h, orientation, maxSide) {
  const swap = orientation >= 5 && orientation <= 8;
  const ow = swap ? h : w;
  const oh = swap ? w : h;
  const k = Math.min(1, maxSide / Math.max(ow, oh));
  const cw = Math.max(1, Math.round(ow * k));
  const ch = Math.max(1, Math.round(oh * k));
  const cv = document.createElement('canvas');
  cv.width = cw;
  cv.height = ch;
  const g = cv.getContext('2d', { willReadFrequently: true });
  // iOS Safari gives no context once its canvas memory is used up.
  if (!g) { releaseCanvas(cv); throw new Error('No 2D canvas context'); }
  g.imageSmoothingQuality = 'high';
  // Map the stored image onto the displayed orientation (EXIF 1-8).
  const T = {
    2: [-1, 0, 0, 1, cw, 0], 3: [-1, 0, 0, -1, cw, ch], 4: [1, 0, 0, -1, 0, ch],
    5: [0, 1, 1, 0, 0, 0], 6: [0, 1, -1, 0, cw, 0], 7: [0, -1, -1, 0, cw, ch], 8: [0, -1, 1, 0, 0, ch],
  }[orientation];
  if (T) g.setTransform(...T);
  g.drawImage(src, 0, 0, swap ? ch : cw, swap ? cw : ch);
  return cv;
}

function grayOf(cv) {
  const g = cv.getContext('2d', { willReadFrequently: true });
  if (!g) throw new Error('No 2D canvas context');
  const d = g.getImageData(0, 0, cv.width, cv.height).data;
  const out = new Float32Array(cv.width * cv.height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return { gray: out, w: cv.width, h: cv.height };
}

/** Decode the EXIF thumbnail and compare it with a small copy of the image. */
async function checkThumb(run) {
  const t = state.file?.exif?.thumb;
  if (!t || !state.img || run !== state.fileRun || state.imgRun !== run || state.fileThumb || state.thumbBusy === run) return;
  state.thumbBusy = run;
  let bmp = null, tc = null, mc = null, kept = false;
  try {
    try {
      bmp = await createImageBitmap(new Blob([t.bytes], { type: 'image/jpeg' }), { imageOrientation: 'none' });
    } catch {
      try { bmp = await createImageBitmap(new Blob([t.bytes], { type: 'image/jpeg' })); } catch { return; }
    }
    if (run !== state.fileRun) return;
    const o = metaMod.shownOrientation(state.file) || 1;
    try {
      tc = orientedCanvas(bmp, bmp.width, bmp.height, o, 256);
      // The bitmap holds decoded pixels until closed, not until collected.
      bmp.close?.();
      bmp = null;
      // The browser already shows the main image upright.
      mc = orientedCanvas(state.img, state.w, state.h, 1, 384);
      const res = metaMod.compareThumb(grayOf(tc), grayOf(mc));
      res.thumbCanvas = tc;
      res.mainCanvas = mc;
      state.fileThumb = res;
      state.thumbFailed = 0;
      kept = true;
    } catch {
      // Out of canvas memory, say: the File card says so rather than nothing.
      state.thumbFailed = run;
    }
    analyze();
  } finally {
    bmp?.close?.();
    if (!kept) { releaseCanvas(tc); releaseCanvas(mc); }
    if (state.thumbBusy === run) state.thumbBusy = 0;
  }
}

/** Most lines of the file's own text the File section lists. */
const FILE_TEXT_MAX = 24;

function renderFileCard() {
  const info = state.file;
  const el = $('fileStats');
  const thumbs = $('fileThumbs');
  const text = $('fileText');
  if (!info) {
    el.textContent = !state.img ? '' : state.fileFailed === state.fileRun ? 'Couldn\u2019t read this file\u2019s details.' : 'Reading the file…';
    thumbs.hidden = true;
    text.hidden = true;
    return;
  }
  // Rebuilt as the checks finish: focus on Open in map stays on it.
  const onMap = !!document.activeElement?.closest?.('#fileStats');
  el.textContent = '';
  for (const [k, v, full] of metaMod.fileRows(info, { w: state.w, h: state.h, thumb: state.fileThumb })) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    // A cut value keeps its longer text in the tooltip.
    dd.title = full || v;
    const u = k === 'GPS' && metaMod.mapUrl(info.exif?.gps);
    if (u) {
      const a = Object.assign(document.createElement('a'), { href: u, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open in map' });
      a.append(Object.assign(document.createElement('span'), { className: 'vh', textContent: ' (opens in a new tab)' }));
      dd.append(document.createElement('br'), a);
    }
    el.append(dt, dd);
  }
  if (onMap) (el.querySelector('a') || $('dTitle')).focus({ preventScroll: true });

  const tc = state.fileThumb;
  thumbs.hidden = !tc?.thumbCanvas;
  if (tc?.thumbCanvas) {
    putCanvas('ftThumb', tc.thumbCanvas);
    putCanvas('ftMain', tc.mainCanvas);
    thumbs.classList.toggle('differs', !!tc.differs);
  }

  // Readable text: generator settings, comments, history.
  const ul = $('fileTextList');
  ul.textContent = '';
  const lines = [];
  // The claim generator is listed once, below, with the check's word.
  for (const g of info.generators) if (g.where !== 'C2PA claim generator') lines.push([g.where, g.text]);
  // By whole name: “Comment” is not “EXIF UserComment”.
  for (const tx of info.text) if (!info.generators.some((g) => g.where.endsWith(`“${tx.key}”`))) lines.push([tx.key, tx.value]);
  for (const h of info.xmp?.history || []) lines.push(['XMP history', [h.action, h.agent, h.when].filter(Boolean).join(' · ')]);
  // The check's word goes only with the name the validator read from the
  // active manifest. The hint read from the raw box is the store's first
  // claim generator, in an edited file an earlier manifest's: never checked.
  const cg = info.c2pa?.result?.generator;
  if (cg) lines.push(['C2PA claim generator', `${cg} (${info.c2pa.check?.short || 'not verified'})`]);
  else if (info.c2pa?.generator) lines.push(['C2PA claim generator', `${info.c2pa.generator} (not verified)`]);
  const seen = new Set();
  const unique = lines.filter(([k, v]) => {
    const key = `${k}|${v}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  for (const [k, v] of unique.slice(0, FILE_TEXT_MAX)) {
    const li = document.createElement('li');
    const b = document.createElement('span');
    b.className = 'ftk';
    b.textContent = k;
    const p = document.createElement('span');
    p.className = 'ftv';
    const s = String(v).replace(/\s+/g, ' ');
    p.textContent = clipText(s, 400);
    if (p.textContent !== s) p.title = clipText(s, metaMod.TITLE_MAX);
    li.append(b, p);
    ul.append(li);
  }
  // The parser keeps 50 history steps; past that the count is a floor.
  const more = unique.length - FILE_TEXT_MAX;
  if (more > 0 || info.xmp?.historyMore) {
    const li = document.createElement('li');
    li.className = 'ftk';
    li.textContent = !info.xmp?.historyMore ? `…and ${more} more not shown.` : more > 0 ? `…and over ${more} more not shown.` : '…and more history steps not shown.';
    ul.append(li);
  }
  text.hidden = !ul.children.length;
}

// ---------- compare with another copy ----------
// src/compare.js lines up another copy; its differences stay out of the report.

/** Long side of the other copy as drawn on the photo ("Other copy"). */
const CMP_VIEW_SIDE = 1600;
/** Longest stretch the comparison works before the page gets a turn. */
const CMP_SLICE_MS = 8;
// While true, a click on the hidden picker opens it even with a result shown.
let cmpPicking = false;

// The words for a result come with src/compare.js (see loadCompareFile).
let compareCard, compareAreaText, compareMetaMore, compareCanvasText;

const cmpAligned = (r) => !!r && ['same', 'scaled', 'mirror', 'crop'].includes(r.kind);

/** The home row: what it opens, and the last result in a few words. */
function renderCompareRow() {
  const c = state.cmp;
  const done = c && !c.busy && c.result ? c : c?.prev || null;
  $('cmpRowTitle').textContent = done ? `Compared with ${isolate(clipText(done.name, 60))}` : 'Compare with another copy';
  $('cmpRowSub').textContent = c?.busy ? 'Comparing…' : done ? compareCard(done.result).title : COMPARE_ROW;
  // With a result the row opens the comparison, so a button says so; the
  // file picker leaves the tab order until Choose another copy needs it.
  const open = !!c?.result;
  const btn = $('cmpOpen');
  const input = $('cmpFile');
  if (btn.hidden === !open) return;
  const had = document.activeElement === (open ? input : btn);
  btn.hidden = !open;
  if (open) input.tabIndex = -1;
  else input.removeAttribute('tabindex');
  input.toggleAttribute('aria-hidden', open);
  if (had) (open ? btn : input).focus({ preventScroll: true });
}

/** The home row's control: the button once there is a result, else the picker. */
const cmpRowControl = () => ($('cmpOpen').hidden ? $('cmpFile') : $('cmpOpen'));

/** Frees a comparison's canvases, and those of the one it replaces. */
function dropCompare(c) {
  if (!c) return;
  releaseCanvas(c.view);
  releaseCanvas(c.thumbA);
  releaseCanvas(c.thumbB);
  dropCompare(c.prev);
}

/** Forgets the comparison: a new photo opened, or Remove other copy. */
function clearCompare() {
  state.cmpRun++;
  dropCompare(state.cmp);
  state.cmp = null;
  renderCompareRow();
}

function pickCompare() {
  cmpPicking = true;
  try { $('cmpFile').click(); } finally { cmpPicking = false; }
}

/** The File finding's way in: the comparison if there is one, else the picker. */
function compareButton() {
  const has = !!state.cmp?.result;
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn tint', textContent: has ? 'Open the comparison' : 'Compare with another copy' });
  b.addEventListener('click', (e) => (state.cmp?.result ? openCompare({ animate: e.detail !== 0 }) : pickCompare()));
  return b;
}

/** A comparison that could not run: the one before it comes back, and the hint says why. */
function failCompare(text) {
  const prev = state.cmp?.prev || null;
  state.cmp = prev;
  renderCompareRow();
  if (ui.view === 'compare') {
    if (prev) {
      renderCompare();
      fitView(false);
      draw();
      if (document.activeElement === document.body) moveFocus($('navTitle'));
    } else goHome({ animate: false });
  }
  setHint(text);
}

/**
 * Compares `file` with the photo on screen. Each await checks the run is
 * still the newest; a stale one frees what it made and paints nothing.
 */
async function loadCompareFile(file) {
  if (!state.img) { setHint('Open a photo first, then compare it with another copy.'); return; }
  // No type (some shares): the browser tries.
  if (!file || !(file.type.startsWith('image/') || !file.type || IMAGE_EXT.test(file.name) || RAW_EXT.test(file.name))) {
    setHint(file ? openError(null) : 'Please choose a photo file.');
    return;
  }
  const run = ++state.cmpRun;
  const stale = () => run !== state.cmpRun || !state.img;
  // The result opens only if the user is still where the run started.
  const fromView = ui.view;
  const fromCheck = ui.check;
  // The last finished comparison stays until this one has a result.
  const prev = state.cmp?.busy ? state.cmp.prev : state.cmp?.result ? state.cmp : null;
  if (state.cmp?.busy) { state.cmp.prev = null; dropCompare(state.cmp); }
  if (prev) prev.prev = null;
  state.cmp = { name: cleanText(file.name || '').trim() || 'Pasted picture', busy: true, result: null, prev, show: 'diff', sel: -1 };
  renderCompareRow();
  if (ui.view === 'compare') {
    renderCompare();
    draw();
    moveFocus($('navTitle'));
  }
  let mod;
  try {
    mod = await loadCompare();
  } catch {
    if (!stale()) failCompare(MODULE_ERROR);
    return;
  }
  ({ compareCard, compareAreaText, compareMetaMore, compareCanvasText } = mod);
  if (stale()) return;
  // An <img> shows the picture upright, like the photo.
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    // The header's size too, as for a photo: a huge one is too large, not damaged.
    const head = await Promise.all([file.arrayBuffer().catch(() => 0), loadMetadata()]).then(async ([b, m]) => ({ kind: b ? m.sniffFormat(b) : 'unread', i: await Promise.resolve().then(() => m.readFileInfo(b)).catch(() => null) })).catch(() => null);
    if (!stale()) failCompare(openError(head?.kind ?? null, file.name, { w: head?.i?.width, h: head?.i?.height, form: head?.i?.form }));
    return;
  }
  const sizeB = { w: img.naturalWidth, h: img.naturalHeight };
  if (stale() || !sizeB.w || !sizeB.h) {
    URL.revokeObjectURL(url);
    if (!stale()) failCompare(NO_SIZE);
    return;
  }
  // Canvases can fail under memory pressure (iOS).
  const made = {};
  const failed = () => {
    dropCompare(made);
    if (!stale()) failCompare('These copies couldn’t be compared.');
  };
  try {
    made.view = orientedCanvas(img, sizeB.w, sizeB.h, 1, CMP_VIEW_SIDE);
  } catch {
    failed();
    return;
  } finally {
    URL.revokeObjectURL(url);
  }
  const pixels = (cv) => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height);
  // This photo's file info may still be being read.
  const [infoA, infoB] = await Promise.all([
    state.file || state.fileInfo || null,
    Promise.all([file.arrayBuffer(), loadMetadata()]).then(([b, m]) => m.readFileInfo(b)).catch(() => null),
  ]);
  if (stale()) { dropCompare(made); return; }
  let steps;
  try {
    made.thumbA = orientedCanvas(state.img, state.w, state.h, 1, mod.SIDE);
    made.thumbB = orientedCanvas(made.view, made.view.width, made.view.height, 1, mod.SIDE);
    steps = mod.compareCopies(pixels(made.thumbA), pixels(made.thumbB), { infoA, infoB, sizeA: { w: state.w, h: state.h }, sizeB });
  } catch {
    failed();
    return;
  }
  let result = null;
  try {
    result = await mod.runSliced(steps, stale, CMP_SLICE_MS);
  } catch {
    result = null;
  }
  if (stale() || !result) {
    dropCompare(made);
    if (!stale()) failCompare('These copies couldn’t be compared.');
    return;
  }
  dropCompare(prev);
  state.cmp = { ...state.cmp, ...made, busy: false, result, prev: null };
  renderCompareRow();
  const card = compareCard(result);
  const stayed = ui.view === fromView && ui.check === fromCheck && !state.pending && !ui.mark &&
    (fromView === 'home' || (fromView === 'detail' && fromCheck === 'file'));
  if (ui.view === 'compare') {
    renderCompare();
    fitView(false);
    draw();
    if (document.activeElement === document.body) moveFocus($('navTitle'));
  } else if (stayed) openCompare();
  else {
    // The user moved on: the home row has the result.
    announce(`Comparison ready. ${card.title}`);
    return;
  }
  announce(`${card.title} ${card.sub}`);
}

function openCompare({ animate = true } = {}) {
  if (!state.img || !state.cmp) return;
  const from = ui.view;
  ui.check = null;
  setMarking(false);
  state.selected = null;
  state.pending = null;
  ui.focus = { check: 'compare', box: null };
  if (tourStep >= 0) { tourApplied = false; renderTour(); }
  showView('compare', { animate, dir: from === 'home' ? 1 : -1 });
  renderCompare();
  if (sheet?.enabled && sheet.detent !== 'half') sheet.to('half', { animate });
  fitView(animate);
  draw();
  moveFocus($('navTitle'));
}

/** Fills the compare page from state.cmp. */
function renderCompare() {
  const c = state.cmp;
  const sum = $('cmpSummary');
  if (!c) return;
  const h = Object.assign(document.createElement('h2'), { className: 'sum-title', id: 'cmpTitle' });
  const sub = Object.assign(document.createElement('p'), { className: 'sum-sub' });
  sum.setAttribute('aria-busy', String(!!c.busy));
  $('cmpBody').hidden = !!c.busy;
  if (c.busy) {
    h.textContent = 'Comparing the copies';
    sub.textContent = 'Nothing leaves this device.';
    sum.className = 'summary running';
    sum.replaceChildren(h, sub);
    labelCanvas();
    return;
  }
  const r = c.result;
  const card = compareCard(r);
  h.textContent = card.title;
  sub.textContent = card.sub;
  sum.className = `summary ${card.status}`;
  sum.replaceChildren(statusTile(card.status, card.status, 'sum-glyph'), h, sub,
    ...card.notes.map((t) => Object.assign(document.createElement('p'), { className: 'sum-sub', textContent: t })));

  // The two copies side by side.
  putCanvas('cmpThis', c.thumbA);
  putCanvas('cmpOther', c.thumbB);
  $('cmpOtherCap').textContent = `Other copy: ${isolate(clipText(c.name, 40))}`;
  $('cmpOtherCap').title = c.name;

  // Flip between the differences and the other copy, lined up on the photo.
  $('cmpSeg').hidden = !cmpAligned(r);
  for (const b of $('cmpSeg').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.cmp === c.show));

  // The areas, each a row that zooms to it.
  const ul = $('cmpAreas');
  ul.replaceChildren();
  r.areas.forEach((a, i) => {
    const t = compareAreaText(a);
    const li = document.createElement('li');
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'row' });
    b.dataset.area = String(i);
    // The area chosen last, kept through a re-render (see showCompareArea).
    b.setAttribute('aria-current', String(i === c.sel));
    const id = Object.assign(document.createElement('span'), { className: 'cmp-id', textContent: `C${i + 1}` });
    const text = Object.assign(document.createElement('span'), { className: 'row-text' });
    text.append(Object.assign(document.createElement('span'), { className: 'row-title', textContent: t.name }),
      Object.assign(document.createElement('span'), { className: 'row-sub', textContent: t.sub }));
    b.append(id, text, glyph('chevron', 'chev'));
    b.addEventListener('click', (e) => showCompareArea(i, e.detail !== 0));
    li.append(b);
    ul.append(li);
  });
  ul.hidden = !r.areas.length;
  $('cmpAreasLabel').hidden = ul.hidden;

  // What the files say differently.
  const dl = $('cmpMeta');
  dl.replaceChildren();
  for (const [k, va, vb, full] of r.meta.rows) {
    const dt = Object.assign(document.createElement('dt'), { textContent: k });
    const dd = document.createElement('dd');
    // As in the File section, a cut value keeps its longer text in the tooltip.
    dd.append(Object.assign(document.createElement('span'), { className: 'cmp-v', textContent: `This photo: ${va}`, title: `This photo: ${full?.a ?? va}` }),
      Object.assign(document.createElement('span'), { className: 'cmp-v', textContent: `Other copy: ${vb}`, title: `Other copy: ${full?.b ?? vb}` }));
    dl.append(dt, dd);
  }
  const more = compareMetaMore(r.meta);
  $('cmpMetaMore').textContent = more;
  $('cmpMetaMore').hidden = !more;
  dl.hidden = !r.meta.rows.length;
  $('cmpEarlier').textContent = card.earlier;
  $('cmpCaveat').textContent = card.caveat;
  labelCanvas();
}

/** Zooms to a differing area and outlines it more strongly. */
function showCompareArea(i, animate = true) {
  const c = state.cmp;
  const a = c?.result?.areas[i];
  if (!a) return;
  c.sel = i;
  c.show = 'diff';
  for (const b of $('cmpSeg').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.cmp === 'diff'));
  // Its row in the list says it is the chosen one.
  for (const b of $('cmpAreas').querySelectorAll('button')) b.setAttribute('aria-current', String(Number(b.dataset.area) === i));
  // The photo's description follows: it may have shown the other copy.
  labelCanvas();
  zoomToBox([a.x0 * state.w, a.y0 * state.h, a.x1 * state.w, a.y1 * state.h], animate);
  draw();
}

/** The comparison on the photo: the areas outlined, or the other copy in its place. */
function drawCompare() {
  const c = state.cmp;
  const r = c?.result;
  if (!r || c.busy || rectOverride || !cmpAligned(r)) return;
  const v = state.view;
  const o = toScreen({ x: 0, y: 0 });
  const W = state.w * v.scale;
  const H = state.h * v.scale;
  const fr = r.frame;
  const p = toScreen({ x: fr.x * state.w, y: fr.y * state.h });
  const fw = fr.w * W;
  const fh = fr.h * H;
  if (c.show === 'other' && c.view) {
    ctx.save();
    ctx.translate(p.x, p.y);
    if (r.mirror) {
      ctx.translate(fw, 0);
      ctx.scale(-1, 1);
    }
    // Turned clockwise by r.turn quarter turns to line up, before any mirror.
    const q = r.turn || 0;
    if (q) {
      ctx.translate(q === 3 ? 0 : fw, q === 1 ? 0 : fh);
      ctx.rotate((q === 3 ? -1 : q) * Math.PI / 2);
    }
    if (q % 2) ctx.drawImage(c.view, 0, 0, fh, fw);
    else ctx.drawImage(c.view, 0, 0, fw, fh);
    ctx.restore();
    return;
  }
  const boxes = r.areas.map((a) => {
    const q0 = toScreen({ x: a.x0 * state.w, y: a.y0 * state.h });
    const q1 = toScreen({ x: a.x1 * state.w, y: a.y1 * state.h });
    return [q0.x - 4, q0.y - 4, q1.x - q0.x + 8, q1.y - q0.y + 8];
  });
  if (boxes.length) {
    // Dim the photo, then draw it again inside the areas, so they stand out.
    ctx.fillStyle = 'rgba(13, 14, 16, 0.5)';
    ctx.fillRect(o.x, o.y, W, H);
    ctx.save();
    ctx.beginPath();
    for (const b of boxes) ctx.rect(...b);
    ctx.clip();
    ctx.drawImage(photoFor(W * (window.devicePixelRatio || 1)), o.x, o.y, W, H);
    ctx.restore();
    ctx.strokeStyle = COLORS.bad;
    boxes.forEach((b, i) => {
      ctx.lineWidth = i === c.sel ? 3 : 1.5;
      ctx.strokeRect(...b);
      tag({ x: b[0], y: b[1] - 4 }, `C${i + 1}`, COLORS.bad);
    });
  }
  // A crop: where the other copy's picture reaches.
  if (r.kind === 'crop') {
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = COLORS.axis;
    ctx.strokeRect(p.x, p.y, fw, fh);
    ctx.setLineDash([]);
    tag({ x: Math.max(p.x, o.x), y: Math.max(p.y, o.y) + 18 }, 'Other copy', COLORS.axis);
  }
}

// ---------- side lists ----------

function renderLists() {
  renderGrainCard();
  renderFileCard();
  updateExportButtons();
  renderShadowList();
  renderGroupList();
  renderReflList();
  if (cleared && marksHistory.top() !== cleared) dropUndo();
  syncMarkButtons();
  syncHowto();
}

// Undo and Clear all depend on a half-made mark too, so a path that drops one
// without rebuilding the lists (picking another group) calls this. Otherwise
// Undo would still read "Undo first point" and take back a real mark instead.
function syncMarkButtons() {
  updateHistoryButtons();
  $('clear').disabled = !state.constraints.length && !state.groups.some((g) => g.segments.length) &&
    !state.reflections.length && !state.pending;
}

// The rest of an R or S row after its label: the tolerance slider, from 0.5
// to max degrees, its caption and the remove button. Only S values go
// through clampDeg, as before the two lists shared this.
function toleranceRow(list, id, k, tag, kind, i, max) {
  const name = `${tag}${i + 1}`;
  const li = document.createElement('li');
  const range = document.createElement('input');
  range.type = 'range';
  range.min = '0.5';
  range.max = max;
  range.step = '0.5';
  range.value = String(k.deg);
  range.setAttribute('aria-label', `Tolerance for ${name}, in degrees`);
  const val = document.createElement('span');
  val.className = 'val';
  const caption = () => `\u00b1${k.deg.toFixed(1)}\u00b0`;
  // The caption, and the words a screen reader says for the bare number.
  const show = () => {
    val.textContent = caption();
    range.setAttribute('aria-valuetext', `${k.deg} degree${k.deg === 1 ? '' : 's'}`);
  };
  show();
  // One undo step per slide: the marks are saved at its first move.
  let before = null;
  // Closed early when a point drag starts (endSlide); a slider the list
  // rebuilt meanwhile saves nothing, as its change never comes.
  const close = () => {
    if (endSlide === close) endSlide = null;
    if (range.isConnected) commit(before, `${name} tolerance`);
    before = null;
  };
  range.addEventListener('input', () => {
    // Not while a point is dragged: the drag's step holds the marks.
    if (drag?.kind === 'point') return void ((range.value = String(k.deg)), show());
    before ||= takeMarks();
    sliding = true;
    endSlide = close;
    k.deg = tag === 'S' ? solverMod.clampDeg(range.value) : Number(range.value);
    show();
    slideSoon(range);
  });
  // During a point drag the slide's step is already closed, and the drop
  // says the change.
  range.addEventListener('change', () => { sliding = false; dropSlideFrame(); reanalyze(); commit(before, `${name} tolerance`); before = null; if (endSlide === close) endSlide = null; if (drag?.kind !== 'point') sayMarkChange(seeMarks(), markSeen); });
  range.addEventListener('focus', () => select({ kind, i }));
  Object.assign(range.dataset, { kind, i });
  const del = deleteButton(`Remove ${name}`, () => removeSelected({ kind, i }));
  li.append(id, range, val, del);
  hoverSelects(li, { kind, i });
  list.append(li);
}

function renderReflList() {
  const list = $('reflList');
  $('reflCard').hidden = state.mode !== 'reflect';
  $('reflEmpty').hidden = state.reflections.length > 0;
  list.innerHTML = '';
  state.reflections.forEach((k, i) => {
    const id = document.createElement('span');
    id.className = 'tid';
    id.textContent = `R${i + 1}`;
    toleranceRow(list, id, k, 'R', 'refl', i, '15');
  });
  markLists();
}

// Rows select on mousemove, not mouseenter (which fires as rows slide under a still mouse).
let mouseAt = null; // where the mouse last moved, in screen pixels
window.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') mouseAt = { x: e.screenX, y: e.screenY };
});
function mouseMoved(e) {
  return e.pointerType === 'mouse' && (!mouseAt || mouseAt.x !== e.screenX || mouseAt.y !== e.screenY);
}
function hoverSelects(li, sel) {
  // The row's listener runs before the window's, which then records the spot.
  li.addEventListener('pointermove', (e) => {
    if (!mouseMoved(e)) return;
    const cur = state.selected;
    if (cur?.kind === sel.kind && cur.i === sel.i) return;
    select(sel);
  });
}

function renderShadowList() {
  const list = $('list');
  $('listCard').hidden = state.mode !== 'shadow';
  $('listEmpty').hidden = state.constraints.length > 0;
  list.innerHTML = '';
  state.constraints.forEach((k, i) => {
    const id = document.createElement('span');
    id.className = 'tid';
    // The word under it only fits the 52px column in the smaller sans face.
    id.textContent = `S${i + 1}`;
    if (k.type === 'attached') {
      id.title = 'Attached shadow';
      const kind = document.createElement('span');
      kind.textContent = 'Attached';
      kind.className = 'tid-kind';
      id.append(kind);
    }
    toleranceRow(list, id, k, 'S', 'shadow', i, '30');
  });
  markLists();
}

// A group row and its button, for the detected and the marked groups. The
// button's name is the visible words, so voice control matches what is shown.
function groupRow(g, swatch, pressed, action) {
  const li = document.createElement('li');
  li.className = 'group';
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'gpick';
  pick.style.setProperty('--g', g.color);
  pick.setAttribute('aria-pressed', String(pressed));
  const sw = document.createElement('span');
  sw.className = swatch;
  const nm = document.createElement('span');
  nm.className = 'gname';
  nm.textContent = g.name;
  const txt = document.createElement('span');
  txt.className = 'gtxt';
  const vh = (t) => Object.assign(document.createElement('span'), { className: 'vh', textContent: t });
  pick.append(sw, vh('Group '), nm, vh(', '), txt, vh(action));
  return { li, pick, txt };
}

// A group's On ground tick.
function groundBox(g) {
  const flat = document.createElement('label');
  flat.className = 'gflat';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = g.flat;
  // Every row has one: the name says whose it is.
  cb.setAttribute('aria-label', `On ground, group ${g.name}`);
  cb.addEventListener('change', () => {
    // Not while a point is dragged: the drag's step holds the marks.
    if (drag?.kind === 'point') { cb.checked = g.flat; return; }
    const back = listFocus(cb);
    const before = takeMarks();
    g.flat = cb.checked;
    commit(before, `group ${g.name} ${g.flat ? 'on' : 'not on'} the ground`);
    analyze();
    back();
  });
  flat.append(cb, document.createTextNode('On ground'));
  return flat;
}

function renderAutoGroups() {
  const wrap = $('autoGroups');
  wrap.innerHTML = '';
  const a = state.auto;
  $('autoNote').textContent = !a ? '' : a.running ? 'Detecting…' : a.failed || a.linesFailed ? "Edges couldn't be detected on this photo. You can still mark them yourself above, or press Detect again."
    : a.groups.length ? `${a.groups.length} group${a.groups.length === 1 ? '' : 's'} from ${a.segCount} straight edges. Tick On ground for the ones on the ground, such as floors, roads and paving.`
      : 'No straight edges found. You can still mark edges yourself above.';
  if (!a?.groups) return;
  a.groups.forEach((g, gi) => {
    const selected = state.selected?.kind === 'auto' && state.selected.g === gi;
    const { li, pick, txt } = groupRow(g, 'gswatch', selected, ': highlight');
    txt.textContent = `${g.segments.length} line${g.segments.length === 1 ? '' : 's'}${g.vertical ? ' · vertical' : ''}`;
    pick.addEventListener('click', () => {
      const back = listFocus(pick);
      // Read now, not when the row was built: a tap on the photo can change it since.
      const on = state.selected?.kind === 'auto' && state.selected.g === gi;
      state.selected = on ? null : { kind: 'auto', g: gi };
      renderAutoGroups();
      back();
      draw();
    });
    li.append(pick, g.vertical ? document.createElement('span') : groundBox(g));
    li.append(deleteButton(`Remove group ${g.name}`, () => {
      // One step in the history: Undo brings the group back, with its tick.
      // The detection's own list is kept aside the first time, so restoreMarks
      // can put a removed group back in its place.
      if (drag?.kind === 'point') return;
      const before = takeMarks();
      a.found ||= a.groups.slice();
      a.groups.splice(gi, 1);
      syncAutoHorizon();
      state.selected = null;
      commit(before, `detected group ${g.name} removed`);
      analyze();
      return `Detected group ${g.name} removed.`;
    }));
    wrap.append(li);
  });
}

function renderGrainCard() {
  const gr = state.auto?.grain;
  const el = $('grainStats');
  el.textContent = '';
  // The colour key lists only what the Grain view draws; hidden if nothing.
  const legend = el.parentElement?.querySelector('.legend');
  if (legend) {
    const odd = gr && gr.level !== 'none' ? gr.patches.length : 0;
    const shown = {
      'k-low': !!gr?.blocks.some((b) => b.sigma >= 0.3 && b.sigma < 1),
      'k-none': !!gr?.blocks.some((b) => b.sigma < 0.3),
      'k-odd': odd > 0,
    };
    for (const li of legend.children) li.hidden = !Object.keys(shown).some((k) => shown[k] && li.querySelector(`.${k}`));
    legend.hidden = !Object.values(shown).some(Boolean);
  }
  if (!gr) {
    el.textContent = state.auto?.running ? 'Measuring…'
      : state.auto?.grainFailed || state.auto?.failed ? "Grain couldn't be measured on this photo." : 'Open a photo to measure its grain.';
    return;
  }
  // Of the whole grid: blocks too dark, too bright or too strongly coloured
  // to measure count too. With none measured, give the Grain card's reason
  // (autoItems' level-none), by the same rule.
  const all = gr.cols * gr.rows, skipped = all - gr.total - (gr.clear || 0);
  const colour = gr.colour || 0, tone = skipped - colour;
  const rows = [
    ['Smooth areas', gr.level !== 'none' ? `${Math.round((gr.measured / Math.max(1, all)) * 100)}% of the photo`
      : gr.why === 'palette' ? 'not measured, the file holds at most 256 colours'
      : all < 8 ? 'photo too small to measure'
      : gr.why === 'flat' ? 'flat or smoothly shaded, no grain'
      : gr.why === 'pattern' ? 'a pixel pattern, no grain'
      : skipped <= gr.total ? 'too few to measure'
      : tone >= 2 * colour ? 'too dark or too bright to measure'
      : colour >= 2 * tone ? 'colours too strong to measure'
      : 'too dark, too bright or too strongly coloured to measure'],
    ['Typical grain', gr.median == null || gr.level === 'none' ? '–' : `σ ${sigmaText(gr.median)}`],
    ['Odd areas', gr.level === 'none' ? '–' : String(gr.patches.length)],
  ];
  // As the finding says it: a reduced copy is never 100% (16.1 MP is 0.996).
  if (gr.reduced) rows.push(['Measured at', `${Math.min(99, Math.round(gr.scale * 100))}% size`]);
  statRows(el, rows);
}

function renderGroupList() {
  const wrap = $('groups');
  $('groupCard').hidden = state.mode !== 'lines';
  renderAutoGroups();
  renderLensStats();
  wrap.innerHTML = '';
  state.groups.forEach((g, gi) => {
    const { li, pick } = groupRow(g, g.dots ? 'gswatch dots' : 'gswatch', gi === state.activeGroup, ': draw into it');
    // The rows are rebuilt, so focus goes back to this group's new button.
    pick.addEventListener('click', (e) => { state.activeGroup = gi; const back = listFocus(pick); state.pending = null; renderGroupList(); syncMarkButtons(); back(); setLinesHint(); lowerSheet(e.detail !== 0); draw(); });
    const flat = groundBox(g);
    const del = deleteButton(`Remove group ${g.name}`, () => removeGroup(gi));
    // The group's row can remove its selected line, for touch (no Delete key).
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'del-line';
    rm.hidden = true;
    const x = document.createElement('span');
    x.className = 'x';
    x.setAttribute('aria-hidden', 'true');
    x.textContent = '×';
    rm.append(x, document.createElement('span'));
    rm.addEventListener('click', () => removeLine(gi));
    li.append(pick, flat, del, rm);
    wrap.append(li);
  });
  markLists();
}

// A row's ×: focus moves to the row taking its place, the row above, or the
// section. onClick returns what to announce.
function deleteButton(aria, onClick) {
  const b = document.createElement('button');
  b.className = 'del';
  b.type = 'button';
  b.textContent = '×';
  b.setAttribute('aria-label', aria);
  b.addEventListener('click', () => {
    const back = listFocus(b, true);
    const said = onClick();
    back();
    announce(said, true);
  });
  return b;
}

function markLists() {
  const rbad = new Set(state.reflResult?.bad || []);
  // A conflicting row says so in words too, not by its red alone.
  // Group rows put the mark after the name inside their button, so it is part of its name.
  const fit = (li, on, t = li.querySelector('.tid'), at = () => t.firstChild?.nextSibling) => {
    li.classList.toggle('conflict', on);
    if (!li.fitBad === !on) return;
    li.fitBad = on;
    if (!on) t?.querySelector('.tid-bad')?.remove();
    // A red ! beside the ID keeps the row's height; the words are for screen readers.
    else t?.insertBefore(Object.assign(document.createElement('span'), { className: 'tid-bad', innerHTML: '<span aria-hidden="true">!</span><span class="vh"> doesn\u2019t fit</span>' }), at() || null);
  };
  [...$('reflList').children].forEach((li, i) => {
    fit(li, rbad.has(i));
    li.classList.toggle('sel', state.selected?.kind === 'refl' && state.selected.i === i);
  });
  const conflict = new Set(state.shadowResult?.conflict || []);
  [...$('list').children].forEach((li, i) => {
    fit(li, conflict.has(i));
    li.classList.toggle('sel', state.selected?.kind === 'shadow' && state.selected.i === i);
  });
  syncGroupPressed();
  [...$('groups').children].forEach((li, gi) => {
    const r = state.groupResults[gi];
    const hr = state.horizonResult;
    const hrBad = hr?.status === 'bad' && hr.groups.includes(gi) &&
      (hr.outliers.length !== 1 || hr.groups[hr.outliers[0]] === gi);
    fit(li, r?.status === 'bad' || hrBad, li.querySelector('.gpick'), () => li.querySelector('.gname')?.nextSibling);
    const txt = li.querySelector('.gtxt');
    const g = state.groups[gi];
    const words = g && `${g.segments.length} line${g.segments.length === 1 ? '' : 's'}`;
    // Written only when it changes: this runs every frame of a drag.
    if (txt && g && txt.textContent !== words) txt.textContent = words;
    li.classList.toggle('sel', gi === state.activeGroup);
    const rm = li.querySelector('.del-line');
    if (rm) {
      const s = state.selected;
      const on = s?.kind === 'line' && s.g === gi && !!g?.segments[s.i];
      rm.hidden = !on;
      if (on) {
        const name = `Remove ${markId(s)}`;
        rm.lastChild.textContent = name;
        rm.setAttribute('aria-label', name);
      }
    }
  });
}

// Written only on change (markLists runs every frame).
function syncGroupPressed() {
  const set = (list, on) => [...(list?.children || [])].forEach((li, gi) => {
    const pick = li.querySelector('.gpick');
    const v = String(on(gi));
    if (pick && pick.getAttribute('aria-pressed') !== v) pick.setAttribute('aria-pressed', v);
  });
  set($('groups'), (gi) => gi === state.activeGroup);
  set($('autoGroups'), (gi) => state.selected?.kind === 'auto' && state.selected.g === gi);
}

// The row's Remove line button takes the Delete key's path (one undo step).
function removeLine(gi) {
  const s = state.selected;
  if (s?.kind !== 'line' || s.g !== gi) return;
  const said = removeSelected(s);
  if (!said) return;
  const pick = $('groups').children[gi]?.querySelector('.gpick');
  if (pick) pick.focus({ preventScroll: true });
  announce(said, true);
}

function select(sel) {
  state.selected = sel;
  markLists();
  draw();
}

function removeSelected(sel = state.selected) {
  // Only the user's own marks can be removed; a highlighted detected group has no index.
  if (!sel || sel.kind === 'auto' || !Number.isInteger(sel.i)) return;
  // Not while a point is being dragged: the drag holds the mark's index.
  if (drag?.kind === 'point') return;
  const before = takeMarks();
  const id = markId(sel);
  if (sel.kind === 'shadow') state.constraints.splice(sel.i, 1);
  else if (sel.kind === 'refl') state.reflections.splice(sel.i, 1);
  else state.groups[sel.g]?.segments.splice(sel.i, 1);
  state.selected = null;
  commit(before, `${id} removed`);
  analyze();
  return `${id} removed.`;
}

// X: swap a cast shadow's or reflection pair's ends; with none selected, the hint's pick.
function swapSelected() {
  let s = state.selected;
  if (!Number.isInteger(s?.i)) s = swapPick();
  const m = s && { shadow: state.constraints, refl: state.reflections }[s.kind]?.[s.i];
  if (!m || m.type === 'attached' || drag?.kind === 'point') return;
  const before = takeMarks();
  if (m.o) [m.s, m.o] = [m.o, m.s];
  else [m.a, m.b] = [m.b, m.a];
  state.selected = s;
  commit(before, `${markId(s)} swapped`);
  analyze();
  return `${markId(s)} swapped.`;
}

// One of the user's groups, by its row's ×. The active group stays the same;
// if it is the one removed, the next takes over and a half-made line goes.
function removeGroup(gi) {
  const g = state.groups[gi];
  // Not while a point is being dragged: the drag holds the group's index.
  if (!g || drag?.kind === 'point') return;
  const before = takeMarks();
  const active = state.groups[state.activeGroup];
  state.groups.splice(gi, 1);
  const at = state.groups.indexOf(active);
  if (at < 0) state.pending = null;
  state.activeGroup = at >= 0 ? at : Math.max(0, Math.min(gi, state.groups.length - 1));
  state.selected = null;
  if (!state.groups.length) addGroup();
  commit(before, `group ${g.name} removed`);
  if (at < 0 && state.mode === 'lines') setLinesHint();
  analyze();
  return `Group ${g.name} removed.`;
}

function addGroup() {
  const i = state.groups.length;
  // The first free name: with A, C and D the next group is B.
  const names = new Set(state.groups.map((g) => g.name));
  let n = 0;
  while (names.has(groupName(n))) n++;
  state.groups.push({
    name: groupName(n),
    ...groupLook(state.groups),
    flat: false,
    segments: [],
  });
  state.activeGroup = i;
}

// The first free look: six colours solid, then dotted; past twelve they repeat.
function groupLook(groups) {
  const n = GROUP_COLORS.length;
  const taken = new Set(groups.map((g) => `${g.color}${g.dots ? '.' : ''}`));
  let k = 0;
  while (k < 2 * n && taken.has(`${GROUP_COLORS[k % n]}${k >= n ? '.' : ''}`)) k++;
  if (k === 2 * n) k = groups.length % (2 * n);
  return { color: GROUP_COLORS[k % n], dots: k >= n };
}

// ---------- mode ----------

// A switch lets go of marks the open check doesn't show, so Delete can't hit them.
const MODE_KINDS = { shadow: ['shadow'], lines: ['line', 'auto'], reflect: ['refl'] };

function setMode(mode) {
  state.mode = mode;
  state.pending = null;
  if (state.selected && !(MODE_KINDS[mode] || []).includes(state.selected.kind)) state.selected = null;
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  $('shadowHelp').hidden = mode !== 'shadow';
  $('linesHelp').hidden = mode !== 'lines';
  $('reflectHelp').hidden = mode !== 'reflect';
  if (mode === 'lines' && !state.groups.length) addGroup();
  if (state.img && ui.mark) setHint(null);
  analyze();
}

// "How to mark" opens by itself while the open check has no marks of its own,
// and stays as the user leaves it once marks appear. After it has been closed
// by hand once, it is left closed for good.
const modeHasMarks = (mode) => (mode === 'lines' ? state.groups.some((g) => g.segments.length)
  : mode === 'reflect' ? state.reflections.length > 0 : state.constraints.length > 0);
let howtoClosed = false;
try { howtoClosed = localStorage.getItem('pp-howto') === 'closed'; } catch {}
let howtoKey = '';
let howtoMode = '';
function syncHowto() {
  // Grain has no marks and no help box of its own.
  if (howtoClosed || state.mode === 'grain') return;
  const empty = !modeHasMarks(state.mode);
  const key = `${state.mode} ${empty}`;
  if (key === howtoKey) return;
  const sameMode = state.mode === howtoMode;
  howtoKey = key;
  howtoMode = state.mode;
  // A check with no marks opens the box. Its first mark closes it; switching
  // to a check that already has marks leaves the box as the user left it.
  // One the user opened by hand stays open.
  if (empty) $('howto').open = true;
  else if (sameMode && !howtoHand) $('howto').open = false;
}
let howtoHand = false;
// A click (or Enter or Space) on the summary of an open box closes it; on a
// closed one it opens it by hand.
$('howto').querySelector('summary').addEventListener('click', () => {
  if (!$('howto').open) { howtoHand = true; return; }
  howtoClosed = true;
  try { localStorage.setItem('pp-howto', 'closed'); } catch {}
});

function setLinesHint() {
  setHint(null);
}

// On a phone a full sheet comes down to half once a group is picked or added.
function lowerSheet(animate) {
  if (sheet?.enabled && sheet.detent === 'full') sheet.to('half', { animate });
}

// ---------- drawing ----------

function resize() {
  const r = stageRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // A framed finding is framed again in the new stage; a rotate could push
  // its marks off screen otherwise.
  const framed = state.img && !autoFit && framedBox;
  if (state.img && autoFit) fit();
  else if (framed) zoomToBox(reframeBox(), false);
  else {
    // A view the user moved stays in reach of the smaller stage.
    if (state.img) Object.assign(state.view, keepInView(state.view, state.w, state.h, visibleRect()));
    draw();
  }
}
// A screen with another pixel ratio leaves the stage size the same: the ratio is watched on its own.
function watchDpr() {
  window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', () => { resize(); watchDpr(); }, { once: true });
}
watchDpr();

function viewPolygon(margin = 200) {
  const r = stageRect();
  const a = toImage(-margin, -margin);
  const b = toImage(r.width + margin, r.height + margin);
  return [{ x: a.x, y: a.y }, { x: b.x, y: a.y }, { x: b.x, y: b.y }, { x: a.x, y: b.y }];
}

function clipToView(poly) {
  const v = viewPolygon();
  const hs = [
    { nx: -1, ny: 0, c: -v[0].x },
    { nx: 1, ny: 0, c: v[1].x },
    { nx: 0, ny: -1, c: -v[0].y },
    { nx: 0, ny: 1, c: v[2].y },
  ];
  let p = poly;
  for (const h of hs) { p = solverMod.clipPolygon(p, h); if (p.length < 3) return []; }
  return p;
}

function pathPoly(poly) {
  ctx.beginPath();
  poly.forEach((p, i) => {
    const q = toScreen(p);
    if (i === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
  });
  ctx.closePath();
}

function wedgePolygon(k, flip, reach) {
  let dx = k.o.x - k.s.x;
  let dy = k.o.y - k.s.y;
  if (flip) { dx = -dx; dy = -dy; }
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  const t = (Math.min(85, k.deg) * Math.PI) / 180;
  const rot = (a) => ({ x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) });
  const a = rot(t);
  const b = rot(-t);
  return [k.s, { x: k.s.x + a.x * reach, y: k.s.y + a.y * reach }, { x: k.s.x + b.x * reach, y: k.s.y + b.y * reach }];
}

let checker = null;
function checkerTile() {
  if (checker) return checker;
  checker = document.createElement('canvas');
  checker.width = checker.height = 16;
  const g = checker.getContext('2d');
  g.fillStyle = '#3a3a3c';
  g.fillRect(0, 0, 16, 16);
  g.fillStyle = '#48484a';
  g.fillRect(0, 0, 8, 8);
  g.fillRect(8, 8, 8, 8);
  return checker;
}

// The screen is drawn from reduced copies made once; analysis and close zoom use the full photo.
const PREVIEW_PIXELS = 8e6;
// About a phone screen's worth (2048 x 1536 at 4:3), made for photos of
// more than twice that.
const SCREEN_PIXELS = 3e6;
/** A reduced copy's size: at most `max` pixels and no side past the canvas
 * limit (wide panoramas), keeping the aspect ratio. */
function previewSize(w, h, max) {
  const f = fitCanvas(w, h, max);
  const k = Math.min(1, MAX_CANVAS_SIDE / Math.max(f.w, f.h));
  return k < 1 ? { w: Math.max(1, Math.floor(f.w * k)), h: Math.max(1, Math.floor(f.h * k)) } : f;
}
/** The reduced copies of a w x h photo, smallest first (empty for small ones). */
function makePreview(img, w, h) {
  const out = [];
  let src = img;
  for (const [max, over] of [[PREVIEW_PIXELS, MAX_CANVAS_PIXELS], [SCREEN_PIXELS, 2 * SCREEN_PIXELS]]) {
    if (w * h <= over) continue;
    let cv = null;
    try {
      const f = previewSize(w, h, max);
      cv = document.createElement('canvas');
      cv.width = f.w;
      cv.height = f.h;
      const g = cv.getContext('2d');
      g.imageSmoothingQuality = 'high';
      // From the next larger copy: a fraction of the work of the full photo.
      g.drawImage(src, 0, 0, f.w, f.h);
      out.unshift(cv);
      src = cv;
    } catch {
      releaseCanvas(cv);
    }
  }
  return out;
}
/** What to draw the photo from when it fills `px` device pixels across. */
function photoFor(px) {
  for (const p of state.preview || []) if (px <= p.width * 1.01) return p;
  return state.img;
}

// The checkerboard pattern, made once per context rather than every frame.
let checkerFill = null;
let checkerCtx = null;
function checkerPattern() {
  if (checkerCtx !== ctx) { checkerFill = ctx.createPattern(checkerTile(), 'repeat'); checkerCtx = ctx; }
  return checkerFill;
}

let zoomText = ''; // last zoom text shown, so frames skip the DOM write
// The bin shows while one of the user's marks is selected.
function syncDelSel() {
  const b = $('delSel');
  const s = state.selected;
  const on = !!(ui.mark && s && s.kind !== 'auto' && Number.isInteger(s.i));
  if (b.hidden === on) b.hidden = !on;
  // Swap: a cast shadow or a reflection pair.
  const w = $('swapSel');
  const sw = on && (s.kind === 'refl' || (s.kind === 'shadow' && state.constraints[s.i]?.type !== 'attached'));
  if (w && w.hidden === sw) w.hidden = !sw;
}

function draw() {
  try { syncDelSel(); } catch {}
  const r = stageRect();
  ctx.clearRect(0, 0, r.width, r.height);
  if (!state.img) return;
  tagBounds = visibleRect();
  tagArea = { w: r.width, h: r.height };
  // Labels wait until every mark is drawn, then are placed clear of each other.
  tagQueue = [];
  try {
    const zoom = `${Math.round(state.view.scale * 100)}%`;
    if (zoom !== zoomText) $('zoomPct').textContent = zoomText = zoom;
    const v = state.view;
    ctx.imageSmoothingQuality = 'high';
    // A checkerboard shows transparent parts of a PNG.
    ctx.fillStyle = checkerPattern();
    ctx.fillRect(v.tx, v.ty, state.w * v.scale, state.h * v.scale);
    ctx.drawImage(photoFor(state.w * v.scale * (window.devicePixelRatio || 1)), v.tx, v.ty, state.w * v.scale, state.h * v.scale);

    if (ui.mark) {
      // Marking by hand: the current check at full strength, the others faint.
      ctx.globalAlpha = state.mode !== 'shadow' ? 0.3 : 1;
      drawShadows();
      ctx.globalAlpha = 1;
      if (state.mode === 'lines') { drawAuto(); drawRegions(); }
      ctx.globalAlpha = state.mode !== 'lines' ? 0.3 : 1;
      drawLines();
      ctx.globalAlpha = state.mode !== 'reflect' ? 0.3 : 1;
      drawReflections();
      ctx.globalAlpha = 1;
    } else if (ui.focus) {
      // A calm photo: overlays only for the finding that is open.
      drawFocus(ui.focus);
    }
    // The half-made point and the keyboard cursor go over the labels, which
    // still keep clear of where they are.
    if (state.pending) markAt(toScreen(state.pending), 10);
    if (keyCursorShown && keyCursor && ui.mark && !rectOverride && document.activeElement === canvas) markAt(toScreen(keyCursor), 14);
    placeLabels();
    drawPending();
    drawKeyCursor();
  } finally {
    // A frame cut short must not leave later labels queued and never drawn.
    tagQueue = null;
  }
  drawLoupe();
}

function drawFocus(f) {
  const c = f.check;
  if (c !== 'grain') dimOutside(f.box);
  if (c === 'perspective') {
    drawAuto();
    drawRegions();
  } else if (c === 'lines') {
    drawLines();
  } else if (c === 'shadows') {
    drawShadows();
  } else if (c === 'reflections') {
    drawReflections();
  } else if (c === 'grain') {
    drawGrain();
  } else if (c === 'compare') drawCompare();
}

/** Dim the photo slightly outside the area a finding is about. */
function dimOutside(box) {
  if (!box || rectOverride) return;
  const [x0, y0, x1, y1] = padBox(box);
  const o = toScreen({ x: 0, y: 0 });
  const p = toScreen({ x: x0, y: y0 });
  const q = toScreen({ x: x1, y: y1 });
  ctx.save();
  ctx.beginPath();
  ctx.rect(o.x, o.y, state.w * state.view.scale, state.h * state.view.scale);
  ctx.roundRect(p.x, p.y, q.x - p.x, q.y - p.y, 14);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.fill('evenodd');
  ctx.restore();
}

// The padding stays on the photo, unless the box itself reaches past it (the
// light area of the shadows can lie outside the photo): with `within` false,
// zooming keeps that part and pads it too.
function padBox([x0, y0, x1, y1], within = true) {
  const pad = Math.max(24, 0.18 * Math.max(x1 - x0, y1 - y0));
  const lo = (v, edge) => (!within && v < edge ? v - pad : Math.max(edge, v - pad));
  const hi = (v, edge) => (!within && v > edge ? v + pad : Math.min(edge, v + pad));
  return [lo(x0, 0), lo(y0, 0), hi(x1, state.w), hi(y1, state.h)];
}

// While a finger aims or drags a point, a magnifier above it shows what is underneath.
let loupe = null; // {x, y} in screen pixels, or null
const LOUPE_R = 52;
const LOUPE_ZOOM = 3;
let loupeSnap = {}; // the last snap point the loupe showed, by image pixel

function drawLoupe() {
  if (!loupe || rectOverride) return;
  // Clear of the bars, the hint, the zoom column and the sheet: above, below, else beside.
  let v = visibleRect(true);
  const pad = LOUPE_R + 6;
  // Too little room clear of them: the whole stage, as before.
  if (v.w < 2 * pad || v.h < 2 * pad) { const r = stageRect(); v = { x: 0, y: 0, w: r.width, h: r.height }; }
  const gap = LOUPE_R + 44;
  const cl = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const top = v.y + pad, low = v.y + v.h - pad;
  const c = { x: cl(loupe.x, v.x + pad, v.x + v.w - pad), y: loupe.y - gap >= top ? loupe.y - gap : loupe.y + gap };
  if (c.y > low) {
    c.y = cl(loupe.y, top, low);
    c.x = cl(loupe.x - gap >= v.x + pad ? loupe.x - gap : loupe.x + gap, v.x + pad, v.x + v.w - pad);
  }
  const ip = toImage(loupe.x, loupe.y);
  const z = state.view.scale * LOUPE_ZOOM;
  const half = LOUPE_R / z;
  ctx.save();
  ctx.beginPath();
  ctx.arc(c.x, c.y, LOUPE_R, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.ink;
  ctx.fill();
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(state.img, ip.x - half, ip.y - half, half * 2, half * 2, c.x - LOUPE_R, c.y - LOUPE_R, LOUPE_R * 2, LOUPE_R * 2);
  // The marks nearby, the half-made one, and where snapping will put the point.
  const L = (q) => ({ x: c.x + (q.x - ip.x) * z, y: c.y + (q.y - ip.y) * z });
  const color = modeColor();
  const dot = (q, rad) => { const s = L(q); ctx.beginPath(); ctx.arc(s.x, s.y, rad, 0, 7); ctx.fill(); };
  const pts = state.mode === 'reflect' ? state.reflections.flatMap((m) => [m.a, m.b])
    : state.mode === 'lines' ? state.groups.flatMap((g) => g.segments.flatMap((m) => [m.a, m.b]))
      : state.constraints.flatMap((m) => [m.s || m.p, m.o || m.n]);
  ctx.fillStyle = color;
  for (const q of pts) if (Math.hypot(q.x - ip.x, q.y - ip.y) < half + 2) dot(q, 3);
  if (state.pending) {
    const s = L(state.pending);
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(c.x, c.y);
    ctx.stroke();
    ctx.setLineDash([]);
    dot(state.pending, 4);
  }
  if (state.snap) {
    // Refined once per image pixel, not every frame. The key is the same pixel
    // the snap itself searches from, so the circle shows exactly where the
    // point will land on release. Drawn only if snapping moves the point.
    const cell = snapCell(ip);
    const k = `${cell.x},${cell.y},${state.view.scale}`;
    if (loupeSnap.k !== k || loupeSnap.img !== state.img) {
      const r = refine(ip);
      loupeSnap = { k, img: state.img, q: r === ip ? null : r };
    }
    const q = loupeSnap.q;
    if (q && Math.hypot(q.x - ip.x, q.y - ip.y) > 0.5) {
      const s = L(q);
      ctx.strokeStyle = COLORS.sel;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 4, 0, 7);
      ctx.stroke();
    }
  }
  ctx.restore();
  // Crosshair with a gap at the centre, so the target pixel stays visible.
  ctx.lineWidth = 1;
  crosshair(c, 1, 14);
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(c.x, c.y, LOUPE_R, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#e7e7e4';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawShadows() {
  const res = state.shadowResult;
  if (!state.constraints.length) return;
  const conflict = new Set(res?.conflict || []);
  const behind = res && res.consistent && !res.front.length && res.behind.length;
  const reach = Math.max(state.w, state.h) * 60;
  const base = ctx.globalAlpha;

  state.constraints.forEach((k, i) => {
    if (k.type === 'attached') return;
    const poly = clipToView(wedgePolygon(res?.marks?.[i] || k, behind, reach));
    if (poly.length < 3) return;
    pathPoly(poly);
    ctx.fillStyle = conflict.has(i) ? COLORS.badWedge : COLORS.wedge;
    ctx.fill();
  });

  if (res && res.consistent && state.constraints.length >= 2) {
    const pieces = (res.front.length ? res.frontAll : res.behindAll) || [res.front.length ? res.front : res.behind];
    for (const piece of pieces) {
      const vis = clipToView(piece);
      if (vis.length < 3) continue;
      pathPoly(vis);
      ctx.fillStyle = COLORS.region;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = COLORS.regionEdge;
      ctx.stroke();
    }
    // The report's photo (rectOverride) always has it: it must not depend on
    // what the screen showed when it was saved.
    if (state.mode === 'shadow' || rectOverride) offscreenArrow(nearestToAll(pieces, { x: state.w / 2, y: state.h / 2 }), shadowArrowText(!res.front.length, res.front.length && res.behind.length), COLORS.regionEdge, tagQueue);
  }

  const odd = res?.outliers?.length === 1 ? res.outliers[0] : -1;
  state.constraints.forEach((k, i) => {
    const bad = conflict.has(i);
    const sel = state.selected?.kind === 'shadow' && state.selected.i === i;
    if (i === odd) oddRing(toScreen(k.o || k.p));
    if (k.type === 'attached') { drawAttached(k, i, bad, sel, behind, base); return; }
    const s = toScreen(k.s);
    const o = toScreen(k.o);
    ctx.lineWidth = sel ? 2.5 : 1.5;
    ctx.strokeStyle = bad ? COLORS.bad : COLORS.axis;
    // Dashed as well as red, so a conflict doesn't rest on colour alone.
    if (bad) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(o.x, o.y);
    ctx.stroke();
    const dx = o.x - s.x;
    const dy = o.y - s.y;
    const L = Math.hypot(dx, dy) || 1;
    const from = behind ? s : o;
    const sign = behind ? -1 : 1;
    ctx.setLineDash([6, 6]);
    ctx.globalAlpha = base * 0.6;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(from.x + (dx / L) * 4000 * sign, from.y + (dy / L) * 4000 * sign);
    ctx.stroke();
    ctx.globalAlpha = base;
    ctx.setLineDash([]);
    handle(s, 'square', bad ? COLORS.bad : COLORS.pt, sel, isHover('shadow', i, 's'));
    handle(o, 'circle', bad ? COLORS.bad : COLORS.pt, sel, isHover('shadow', i, 'o'));
    tag(o, `S${i + 1}`, bad ? COLORS.bad : COLORS.axis);
  });
}

// An attached shadow: a tick along the terminator, an arrow towards the lit
// side, and the half-plane boundary as a faint dashed line.
function drawAttached(k, i, bad, sel, behind, base) {
  const p = toScreen(k.p);
  const q = toScreen(k.n);
  let dx = q.x - p.x;
  let dy = q.y - p.y;
  const L = Math.hypot(dx, dy) || 1;
  dx /= L; dy /= L;
  const color = bad ? COLORS.bad : COLORS.axis;
  ctx.setLineDash([3, 5]);
  ctx.globalAlpha = base * 0.5;
  ctx.lineWidth = 1;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(p.x - dy * 4000, p.y + dx * 4000);
  ctx.lineTo(p.x + dy * 4000, p.y - dx * 4000);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = base;
  ctx.lineWidth = sel ? 3 : 2;
  // Dashed when it disagrees, as a cast shadow is.
  if (bad) ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(p.x - dy * 14, p.y + dx * 14);
  ctx.lineTo(p.x + dy * 14, p.y - dx * 14);
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(p.x + dx * 28, p.y + dy * 28);
  ctx.stroke();
  ctx.setLineDash([]);
  const hx = p.x + dx * 30;
  const hy = p.y + dy * 30;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(hx, hy);
  ctx.lineTo(hx - dx * 8 - dy * 5, hy - dy * 8 + dx * 5);
  ctx.lineTo(hx - dx * 8 + dy * 5, hy - dy * 8 - dx * 5);
  ctx.closePath();
  ctx.fill();
  handle(p, 'circle', color, sel, isHover('shadow', i, 'p'));
  handle(q, 'square', color, sel, isHover('shadow', i, 'n'), 4);
  tag(p, `S${i + 1}`, color);
}

// Long dashed lines are cut to the stage first, or a zoomed view lays millions of dashes.
const CLIP_MARGIN = 16;

/** Liang–Barsky: the part of segment p–q inside the box, as [p, q, t0] (t0
 * is where it starts along p–q, 0 to 1), or null when none is. */
function clipSegment(p, q, x0, y0, x1, y1) {
  if (![p.x, p.y, q.x, q.y].every(Number.isFinite)) return null;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  let t0 = 0;
  let t1 = 1;
  const edges = [[-dx, p.x - x0], [dx, x1 - p.x], [-dy, p.y - y0], [dy, y1 - p.y]];
  for (const [pe, qe] of edges) {
    if (pe === 0) {
      if (qe < 0) return null;
      continue;
    }
    const t = qe / pe;
    if (pe < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  return [{ x: p.x + t0 * dx, y: p.y + t0 * dy }, { x: p.x + t1 * dx, y: p.y + t1 * dy }, t0];
}

/** Add the visible part of screen segment p–q to the current path, its
 * dashes kept in step with the whole line's so they don't crawl as the view
 * pans. `dash` is the pattern's length. Returns the visible part, or null. */
function clippedLine(p, q, dash = 0) {
  const r = stageRect();
  const c = clipSegment(p, q, -CLIP_MARGIN, -CLIP_MARGIN, r.width + CLIP_MARGIN, r.height + CLIP_MARGIN);
  if (!c) return null;
  if (dash) ctx.lineDashOffset = (c[2] * Math.hypot(q.x - p.x, q.y - p.y)) % dash;
  ctx.moveTo(c[0].x, c[0].y);
  ctx.lineTo(c[1].x, c[1].y);
  return c;
}

function drawAuto() {
  const a = state.auto;
  if (!a?.groups) return;
  const rr = stageRect();
  // Horizon from the detected level groups, unless the user's own groups draw one.
  // Not when their points sit too close together: the card says no horizon
  // can be fixed, so a drawn one would contradict it.
  const line = state.autoStrict?.line || (a.horizon.detail === 'too-close' ? null : a.horizon.line);
  if (line && !state.horizonResult?.drawLine) {
    // After a lens correction the horizon is straight in the corrected
    // scene, so in the photo it is drawn as the curve it maps to.
    const path = a.lens?.corrected ? lensMod.horizonPath(line, a.lens.k1, state.w, state.h) : perspMod.horizonSegment(line, state.w, state.h);
    if (path) {
      ctx.setLineDash([10, 6]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = COLORS.horizon;
      // Piece by piece, each cut to the view.
      const pts = path.map(toScreen);
      for (let i = 1; i < pts.length; i++) {
        ctx.beginPath();
        if (clippedLine(pts[i - 1], pts[i], pts.length === 2 ? 16 : 0)) ctx.stroke();
      }
      ctx.lineDashOffset = 0;
      ctx.setLineDash([]);
    }
  }
  a.groups.forEach((g, gi) => {
    const flagged = g.flagged && (state.autoStrict?.status === 'ok' ? !state.autoStrict.groups.includes(gi) : state.autoStrict?.status !== 'bad');
    const bad = state.autoStrict?.status === 'bad' && state.autoStrict.outliers.length === 1 && state.autoStrict.groups[state.autoStrict.outliers[0]] === gi;
    const col = flagged || bad ? COLORS.bad : g.color;
    const sel = state.selected?.kind === 'auto' && state.selected.g === gi;
    ctx.strokeStyle = col;
    ctx.lineWidth = sel ? 2.5 : flagged || bad ? 1.75 : 1.25;
    const manual = state.groups.some((mg) => mg.segments.length);
    ctx.globalAlpha = (state.selected?.kind === 'auto' && !sel) || manual ? 0.35 : 0.9;
    // Dashed, where the user's own lines are solid.
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    for (const sg of g.segments) {
      const p = toScreen(sg.a);
      const q = toScreen(sg.b);
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    if (!g.vp.infinite) {
      const q = toScreen(g.vp);
      // As in drawLines: shown means inside visibleRect(). The group picked
      // in the list is the one the user is looking at, so its point under a
      // bar, the phone's sheet or off the stage gets an arrow, worded apart
      // from a drawn group's. Other groups keep their marker anywhere on stage.
      const vr = visibleRect();
      const shown = q.x >= vr.x && q.x <= vr.x + vr.w && q.y >= vr.y && q.y <= vr.y + vr.h;
      if (sel && !shown) {
        offscreenArrow(g.vp, `detected vanishing point ${g.name}`, col, tagQueue);
      } else if (q.x > 0 && q.x < rr.width && q.y > 0 && q.y < rr.height) {
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(q.x, q.y, 6, 0, Math.PI * 2);
        ctx.stroke();
        markAt(q, 7);
        tag({ x: q.x + 4, y: q.y + 2 }, g.name, col);
      }
    }
    // Name tag on the longest line of the group.
    const longest = g.segments.reduce((m, s) => (s.length > m.length ? s : m), g.segments[0]);
    const mid = toScreen({ x: (longest.a.x + longest.b.x) / 2, y: (longest.a.y + longest.b.y) / 2 });
    tag(mid, g.name, col);
  });
}

function drawRegions() {
  const regs = state.auto?.horizon?.regions || [];
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLORS.bad;
  regs.forEach((r, i) => {
    const pad = 8 / state.view.scale;
    const p = toScreen({ x: r.x0 - pad, y: r.y0 - pad });
    const q = toScreen({ x: r.x1 + pad, y: r.y1 + pad });
    ctx.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
    ctx.setLineDash([]);
    tag({ x: p.x, y: p.y - 4 }, `P${i + 1}`, COLORS.bad);
    ctx.setLineDash([6, 4]);
  });
  ctx.setLineDash([]);
}

function drawGrain() {
  const gr = state.auto?.grain;
  if (!gr) return;
  const [kx, ky] = grainScale(gr);
  const sw = (BLOCK / kx) * state.view.scale, sh = (BLOCK / ky) * state.view.scale;
  // Dim the photo so the measured areas read on bright skies too.
  const o = toScreen({ x: 0, y: 0 });
  ctx.fillStyle = 'rgba(13, 14, 16, 0.6)';
  ctx.fillRect(o.x, o.y, state.w * state.view.scale, state.h * state.view.scale);
  for (const b of gr.blocks) {
    if (b.sigma >= 1) continue;
    const p = toScreen({ x: (1 + b.x * BLOCK) / kx, y: (1 + b.y * BLOCK) / ky });
    const x0 = Math.round(p.x), y0 = Math.round(p.y);
    ctx.fillStyle = b.sigma < 0.3 ? 'rgba(82, 199, 255, 0.8)' : 'rgba(82, 199, 255, 0.4)';
    ctx.fillRect(x0, y0, Math.round(p.x + sw) - x0, Math.round(p.y + sh) - y0);
  }
  ctx.strokeStyle = COLORS.bad;
  ctx.lineWidth = 1.5;
  gr.patches.forEach((pt, i) => {
    const p = toScreen({ x: (1 + pt.x0 * BLOCK) / kx, y: (1 + pt.y0 * BLOCK) / ky });
    const q = toScreen({ x: (1 + pt.x1 * BLOCK) / kx, y: (1 + pt.y1 * BLOCK) / ky });
    ctx.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
    tag({ x: p.x, y: p.y - 4 }, `G${i + 1}`, COLORS.bad);
  });
}

function drawLines() {
  const base = ctx.globalAlpha;
  // Horizon first, under everything else.
  const hr = state.horizonResult;
  if (hr?.drawLine) {
    const seg = perspMod.horizonSegment(hr.drawLine, state.w, state.h);
    const trusted = hr.status !== 'bad' || hr.outliers.length === 1;
    ctx.setLineDash([10, 6]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = trusted ? COLORS.horizon : COLORS.bad;
    ctx.beginPath();
    // Only the part in view is stroked; none, when the line misses the view.
    const vis = seg && clippedLine(toScreen(seg[0]), toScreen(seg[1]), 16);
    if (vis) ctx.stroke();
    ctx.lineDashOffset = 0;
    ctx.setLineDash([]);
    if (vis) {
      const [a, b] = vis;
      // Label near the right edge of the part of the view that shows (not
      // under a phone's buttons or sheet), clear of the arrows there.
      const r = stageRect();
      const vb = tagBounds || { x: 0, y: 0, w: r.width, h: r.height };
      const text = trusted ? 'horizon' : 'best-fit horizon (groups disagree)';
      ctx.font = MONO;
      const tw = ctx.measureText(text).width;
      const label = (lx, ly) => {
        if (!(ly > vb.y + 18 && ly < vb.y + vb.h - 4)) return false;
        ctx.fillStyle = trusted ? COLORS.horizon : COLORS.bad;
        ctx.fillText(text, lx, ly - 6);
        // Tags and arrow labels placed later keep clear of this text.
        if (ctx.globalAlpha >= 1) blockAt(lx - 2, ly - 18, tw + 4, 16);
        return true;
      };
      const lx = Math.max(vb.x + 4, vb.x + vb.w - 56 - tw);
      const t = (lx + tw / 2 - a.x) / ((b.x - a.x) || 1e-9);
      if (!label(lx, a.y + (b.y - a.y) * t) && Math.abs(b.y - a.y) > 1) {
        // An upright or steep horizon never crosses that spot, so the label
        // goes beside the line near the top, on whichever side has room.
        const y = Math.max(Math.min(a.y, b.y), vb.y) + 40;
        const x = a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
        label(x + 8 + tw < vb.x + vb.w ? x + 8 : x - 8 - tw, y);
      }
    }
  }

  state.groups.forEach((g, gi) => {
    const r = state.groupResults[gi];
    const bad = new Set(r?.bad || []);
    const active = state.mode === 'lines' && gi === state.activeGroup;
    // Extensions towards the vanishing point.
    if (r?.vp && g.segments.length >= 2) {
      ctx.setLineDash([4, 6]);
      ctx.lineWidth = 1;
      ctx.globalAlpha = base * (active ? 0.75 : 0.45);
      ctx.strokeStyle = g.color;
      g.segments.forEach((sg, i) => {
        // A line with both ends on one spot has no direction and doesn't
        // count, so no guide: one would look like a line that fits.
        if (r.dead?.includes(i)) return;
        const m = { x: (sg.a.x + sg.b.x) / 2, y: (sg.a.y + sg.b.y) / 2 };
        const target = r.vp.infinite
          ? { x: m.x + r.vp.dx * state.w * 50, y: m.y + r.vp.dy * state.w * 50 }
          : r.vp;
        ctx.beginPath();
        if (clippedLine(toScreen(m), toScreen(target), 10)) ctx.stroke();
      });
      ctx.lineDashOffset = 0;
      ctx.setLineDash([]);
      ctx.globalAlpha = base;
      if (!r.vp.infinite) {
        const q = toScreen(r.vp);
        const rr = stageRect();
        // Shown means inside visibleRect(), the same box offscreenArrow()
        // uses, so the active group's point under a bar or the phone's sheet
        // gets the arrow. Other groups keep their marker anywhere on stage.
        const vr = visibleRect();
        const shown = q.x >= vr.x && q.x <= vr.x + vr.w && q.y >= vr.y && q.y <= vr.y + vr.h;
        if (shown || (!active && q.x > 0 && q.x < rr.width && q.y > 0 && q.y < rr.height)) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = g.color;
          ctx.beginPath();
          ctx.arc(q.x, q.y, 7, 0, Math.PI * 2);
          ctx.moveTo(q.x - 11, q.y);
          ctx.lineTo(q.x + 11, q.y);
          ctx.moveTo(q.x, q.y - 11);
          ctx.lineTo(q.x, q.y + 11);
          ctx.stroke();
          markAt(q, 11);
          tag({ x: q.x + 4, y: q.y + 2 }, g.name, g.color);
        } else if (active) {
          offscreenArrow(r.vp, `vanishing point ${g.name}`, g.color, tagQueue);
        }
      }
    }
    g.segments.forEach((sg, i) => {
      const sel = state.selected?.kind === 'line' && state.selected.g === gi && state.selected.i === i;
      const isBad = bad.has(i);
      const a = toScreen(sg.a);
      const b = toScreen(sg.b);
      ctx.lineWidth = (sel ? 3 : 2) + (g.dots ? 1 : 0);
      ctx.strokeStyle = isBad ? COLORS.bad : g.color;
      if (g.dots) { ctx.setLineDash(GROUP_DOTS); ctx.lineCap = 'round'; }
      // Dashed as well as red, as a shadow that disagrees is.
      if (isBad) { ctx.setLineDash([4, 3]); ctx.lineCap = 'butt'; }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      if (g.dots) { ctx.setLineDash([]); ctx.lineCap = 'butt'; }
      if (isBad) ctx.setLineDash([]);
      handle(a, 'circle', isBad ? COLORS.bad : g.color, sel, isHover('line', gi, 'a', i), 4);
      handle(b, 'circle', isBad ? COLORS.bad : g.color, sel, isHover('line', gi, 'b', i), 4);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      tag(mid, `${g.name}${i + 1}`, isBad ? COLORS.bad : g.color);
    });
  });
}

function drawReflections() {
  const r = state.reflResult;
  if (!state.reflections.length) return;
  const base = ctx.globalAlpha;
  const bad = new Set(r?.bad || []);
  if (r?.vp && state.reflections.length >= 2) {
    ctx.setLineDash([4, 6]);
    ctx.lineWidth = 1;
    ctx.globalAlpha = base * 0.6;
    ctx.strokeStyle = REFL_COLOR;
    state.reflections.forEach((sg, i) => {
      // A pair on one spot has no direction and the analysis skips it.
      if (r.dead?.includes(i)) return;
      const m = { x: (sg.a.x + sg.b.x) / 2, y: (sg.a.y + sg.b.y) / 2 };
      const target = r.vp.infinite ? { x: m.x + r.vp.dx * state.w * 50, y: m.y + r.vp.dy * state.w * 50 } : r.vp;
      const p = toScreen(m);
      ctx.beginPath();
      if (clippedLine(p, toScreen(target), 10)) ctx.stroke();
      if (r.vp.infinite) {
        const q2 = toScreen({ x: m.x - r.vp.dx * state.w * 50, y: m.y - r.vp.dy * state.w * 50 });
        ctx.beginPath();
        if (clippedLine(p, q2, 10)) ctx.stroke();
      }
    });
    ctx.lineDashOffset = 0;
    ctx.setLineDash([]);
    ctx.globalAlpha = base;
  }
  state.reflections.forEach((sg, i) => {
    const sel = state.selected?.kind === 'refl' && state.selected.i === i;
    const isBad = bad.has(i);
    const a = toScreen(sg.a);
    const b = toScreen(sg.b);
    const color = isBad ? COLORS.bad : REFL_COLOR;
    if (r?.outliers?.length === 1 && r.outliers[0] === i) oddRing(a);
    ctx.lineWidth = sel ? 3 : 2;
    ctx.strokeStyle = color;
    if (isBad) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    handle(a, 'circle', color, sel, isHover('refl', i, 'a'), 5);
    handle(b, 'square', color, sel, isHover('refl', i, 'b'), 4);
    tag({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, `R${i + 1}`, color);
  });
}

const modeColor = () => (state.mode === 'lines' ? (state.groups[state.activeGroup]?.color || COLORS.sel)
  : state.mode === 'reflect' ? REFL_COLOR : COLORS.sel);

function drawPending() {
  if (!state.pending) return;
  const s = toScreen(state.pending);
  const color = modeColor();
  if (state.mouse) {
    const m = toScreen(state.mouse);
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(m.x, m.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // The shape its finished mark gives it: a cast shadow's tip is a square, an
  // attached shadow's shade point a circle (see drawAttached).
  const square = state.mode === 'shadow' && state.shadowKind !== 'attached';
  handle(s, square ? 'square' : 'circle', color, true, false);
}

// The keyboard cursor: a crosshair with a gap, so its pixel stays visible.
function drawKeyCursor() {
  if (!keyCursorShown || !keyCursor || !ui.mark || rectOverride || document.activeElement !== canvas) return;
  const c = toScreen(keyCursor);
  crosshair(c, 1.5, 13);
}

// Four arms from 4 to `len` pixels out, dark under a `thin` selection line.
function crosshair(c, thin, len) {
  for (const [color, w] of [[COLORS.ink, 3], [COLORS.sel, thin]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(c.x + dx * 4, c.y + dy * 4);
      ctx.lineTo(c.x + dx * len, c.y + dy * len);
    }
    ctx.stroke();
  }
}

function isHover(kind, gOrI, which, i) {
  const h = state.hover;
  if (!h || h.kind !== kind || h.which !== which) return false;
  return kind === 'line' ? h.g === gOrI && h.i === i : h.i === gOrI;
}

// The likeliest odd mark out: a thin ring around one of its points.
function oddRing(p) {
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLORS.bad;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
  ctx.stroke();
}

function handle(p, shape, fill, sel, hover, size = 5) {
  const r = hover ? size + 1.5 : size;
  markAt(p, r + 1);
  ctx.lineWidth = sel ? 2 : 1.5;
  ctx.strokeStyle = sel ? COLORS.sel : COLORS.ink;
  ctx.fillStyle = fill;
  ctx.beginPath();
  if (shape === 'square') ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
  else ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

// The part of the stage labels should stay inside, measured once per draw:
// clear of the bars, the hint pill, the sheet and the phone's button column.
let tagBounds = null;
// The canvas on screen (tagBounds): labels for points off it are left out.
// Report figures (rectOverride) set it to null and keep every label.
let tagArea = null;
// Labels wait here while draw() runs, then placeLabels() sets them down; outside a frame it is null.
let tagQueue = null;
// While placeLabels() runs: the marks ({ x, y, r }) and the plates already
// set down ({ x, y, w, h }) that a label tries not to cover.
let tagMarks = null;
let tagTaken = null;
// The marks and plates in 32 px cells, so a label checks only what lies near it.
let tagCells = null;
// While tag() places a label: its point. Marks within 8 px are its own and
// never block it.
let tagSkip = null;
const TAG_CELL = 32;
const tagSpan = (x0, y0, x1, y1) => {
  const c0 = Math.floor(Math.min(x0, x1) / TAG_CELL), c1 = Math.floor(Math.max(x0, x1) / TAG_CELL);
  const r0 = Math.floor(Math.min(y0, y1) / TAG_CELL), r1 = Math.floor(Math.max(y0, y1) / TAG_CELL);
  return (c1 - c0 + 1) * (r1 - r0 + 1) <= 64 ? [c0, c1, r0, r1] : null;
};
const tagFile = (grid, item, x0, y0, x1, y1) => {
  const s = tagSpan(x0, y0, x1, y1);
  if (!s) { grid.wide.push(item); return; }
  for (let c = s[0]; c <= s[1]; c++) {
    for (let r = s[2]; r <= s[3]; r++) {
      const list = grid.cells.get(`${c} ${r}`);
      if (list) list.push(item);
      else grid.cells.set(`${c} ${r}`, [item]);
    }
  }
};
// Whether any item near the box passes `f`; every item without a grid.
const tagNear = (grid, all, x0, y0, x1, y1, f) => {
  if (!grid) return (all || []).some(f);
  const s = tagSpan(x0, y0, x1, y1);
  if (!s) return all.some(f);
  if (grid.wide.some(f)) return true;
  for (let c = s[0]; c <= s[1]; c++) {
    for (let r = s[2]; r <= s[3]; r++) {
      const list = grid.cells.get(`${c} ${r}`);
      if (list && list.some(f)) return true;
    }
  }
  return false;
};
const tagTake = (t) => {
  tagTaken.push(t);
  if (tagCells) tagFile(tagCells.taken, t, t.x - 2, t.y - 2, t.x + t.w + 2, t.y + t.h + 2);
};
const tagHits = (x, y, w, h, own, textOnly = false) => tagNear(tagCells?.taken, tagTaken, x, y, x + w, y + h, (t) => x < t.x + t.w + 2 && t.x < x + w + 2 && y < t.y + t.h + 2 && t.y < y + h + 2)
  || !textOnly && tagNear(tagCells?.marks, tagMarks, x, y, x + w, y + h, (m) => m !== own && (!tagSkip || Math.hypot(m.x - tagSkip.x, m.y - tagSkip.y) >= 8) && Math.max(x - m.x, 0, m.x - x - w) ** 2 + Math.max(y - m.y, 0, m.y - y - h) ** 2 < m.r * m.r);

function tag(p, text, color) {
  // Marks from the checks not in use are drawn faintly and without labels.
  if (ctx.globalAlpha < 1) return;
  if (tagArea && (p.x < 0 || p.y < 0 || p.x > tagArea.w || p.y > tagArea.h)) return;
  if (tagQueue) { tagQueue.push({ p, text, color }); return; }
  ctx.font = MONO;
  const w = ctx.measureText(text).width + 8;
  const right = Math.round(p.x + 9);
  const left = Math.round(p.x - 9 - w);
  const above = Math.round(p.y - 20);
  const below = Math.round(p.y + 6);
  let x = right;
  let y = above;
  // Off screen or under the buttons: left of the point; under the top bar: below it.
  const b = tagBounds;
  if (b) {
    if (x + w > b.x + b.w && p.x - 9 - w >= b.x) x = left;
    if (y < b.y && p.y + 6 + 15 <= b.y + b.h) y = below;
  }
  // A label covering another label or mark tries the other sides of its
  // point. Its own mark (within 8 px of p) never blocks it.
  if (tagTaken) {
    tagSkip = p;
    if (tagHits(x, y, w, 15)) {
      const fits = (cx, cy) => !b || (cx >= b.x && cx + w <= b.x + b.w && cy >= b.y && cy + 15 <= b.y + b.h);
      const sides = [[right, above], [left, above], [right, below], [left, below]];
      // Failing that, a side that covers only marks: text over text is unreadable.
      const spot = sides.find(([cx, cy]) => fits(cx, cy) && !tagHits(cx, cy, w, 15))
        || (tagHits(x, y, w, 15, undefined, true) ? sides.find(([cx, cy]) => fits(cx, cy) && !tagHits(cx, cy, w, 15, undefined, true)) : null);
      if (spot) [x, y] = spot;
    }
    tagSkip = null;
    tagTake({ x, y, w, h: 15 });
  }
  ctx.fillStyle = 'rgba(13, 14, 16, 0.86)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, 15, 3);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, x + 4, y + 11);
}

/** Note a mark drawn this frame, for the labels to keep clear of. */
function markAt(p, r) {
  // Faint marks (the checks not in use) don't push labels aside.
  if (tagQueue && ctx.globalAlpha >= 1) tagQueue.push({ x: p.x, y: p.y, r });
}

/** Note text drawn this frame outside the queue, for the labels to keep clear of. */
function blockAt(x, y, w, h) {
  if (tagQueue) tagQueue.push({ block: { x, y, w, h } });
}

/** Place the queued labels: mark tags first, then arrow labels. Each takes
 * its first free place, else its usual one. */
function placeLabels() {
  const q = tagQueue;
  tagQueue = null;
  if (!q) return;
  tagMarks = q.filter((e) => e.r);
  tagTaken = q.filter((e) => e.block).map((e) => e.block);
  tagCells = { marks: { cells: new Map(), wide: [] }, taken: { cells: new Map(), wide: [] } };
  for (const m of tagMarks) tagFile(tagCells.marks, m, m.x - Math.abs(m.r), m.y - Math.abs(m.r), m.x + Math.abs(m.r), m.y + Math.abs(m.r));
  for (const t of tagTaken) tagFile(tagCells.taken, t, t.x - 2, t.y - 2, t.x + t.w + 2, t.y + t.h + 2);
  try {
    for (const e of q) if (e.text) tag(e.p, e.text, e.color);
    for (const e of q) {
      if (!e.label) continue;
      const { x, y, w, lo, hi } = e.label;
      let at = [x, y];
      for (const [dx, dy] of [[0, 0], [0, 18], [0, -18], [0, 36], [0, -36], [-48, 0], [48, 0]]) {
        const cx = Math.min(hi.x, Math.max(lo.x, x + dx));
        const cy = Math.min(hi.y, Math.max(lo.y, y + dy));
        if (!tagHits(cx - 4, cy - 11, w + 8, 15, e.mark)) { at = [cx, cy]; break; }
      }
      tagTake({ x: at[0] - 4, y: at[1] - 11, w: w + 8, h: 15 });
      e.label.draw(at[0], at[1]);
    }
  } finally {
    tagMarks = null;
    tagTaken = null;
    tagCells = null;
    tagSkip = null;
  }
}

function nearestTo(poly, c) {
  let best = poly[0];
  let bd = Infinity;
  const pts = [...poly];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    if (!L2) continue;
    const t = Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / L2));
    pts.push({ x: a.x + dx * t, y: a.y + dy * t });
  }
  for (const p of pts) {
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/** The point nearest c over several polygons (e.g. frontAll); null if none. */
function nearestToAll(pieces, c) {
  let best = null;
  let bd = Infinity;
  for (const poly of pieces) {
    if (!poly?.length) continue;
    const p = nearestTo(poly, c);
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/** Point from the edge towards an off-screen target. With `later` (the
 * label queue) the label is queued rather than drawn now. */
function offscreenArrow(target, text, color, later) {
  if (!target) return;
  // What is under the bars or the phone's sheet counts as off screen.
  const r = stageRect();
  const vr = visibleRect();
  const t = toScreen(target);
  if (t.x >= vr.x && t.x <= vr.x + vr.w && t.y >= vr.y && t.y <= vr.y + vr.h) return;
  const cx = vr.x + vr.w / 2;
  const cy = vr.y + vr.h / 2;
  const dx = t.x - cx;
  const dy = t.y - cy;
  const k = Math.min((vr.w / 2 - 30) / Math.abs(dx || 1e-9), (vr.h / 2 - 30) / Math.abs(dy || 1e-9));
  const ax = cx + dx * k;
  const ay = cy + dy * k;
  const ang = Math.atan2(dy, dx);
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(ang);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(14, 0);
  ctx.lineTo(-8, -9);
  ctx.lineTo(-8, 9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.font = MONO;
  const tw = ctx.measureText(text).width;
  const lo = { x: 8, y: vr.y + 14 };
  const hi = { x: r.width - tw - 8, y: vr.y + vr.h - 8 };
  const lx = Math.min(hi.x, Math.max(lo.x, ax - tw / 2 - Math.cos(ang) * 40));
  // visibleRect() already leaves out the top bar and hint pill.
  const ly = Math.min(hi.y, Math.max(lo.y, ay - Math.sin(ang) * 26));
  // The same dark plate as tag(), to read on a busy photo.
  const draw = (x, y) => {
    ctx.font = MONO;
    ctx.fillStyle = 'rgba(13, 14, 16, 0.86)';
    ctx.beginPath();
    ctx.roundRect?.(Math.round(x - 4), Math.round(y - 11), Math.ceil(tw + 8), 15, 3);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };
  if (!later) { draw(lx, ly); return; }
  const mark = { x: ax, y: ay, r: 14 };
  later.push(mark, { mark, label: { x: lx, y: ly, w: tw, lo, hi, draw } });
}

// ---------- input ----------

// The nearest point within R; on a tie the selected mark, else the newest.
function hitTest(sx, sy, R = 12) {
  let best = null;
  let bd = R;
  const sel = state.selected;
  const at = (q, hit) => {
    const p = toScreen(q);
    const d = Math.hypot(p.x - sx, p.y - sy);
    const mine = sel?.kind === hit.kind && sel.i === hit.i && sel.g === hit.g;
    if (d <= R && (!best || d < bd || (d === bd && mine))) { best = hit; bd = d; }
  };
  if (state.mode === 'reflect') {
    for (let i = state.reflections.length - 1; i >= 0; i--) {
      for (const which of ['a', 'b']) at(state.reflections[i][which], { kind: 'refl', i, which });
    }
  } else if (state.mode === 'lines') {
    for (let gi = state.groups.length - 1; gi >= 0; gi--) {
      const segs = state.groups[gi].segments;
      for (let i = segs.length - 1; i >= 0; i--) {
        for (const which of ['a', 'b']) at(segs[i][which], { kind: 'line', g: gi, i, which });
      }
    }
  } else {
    for (let i = state.constraints.length - 1; i >= 0; i--) {
      for (const which of state.constraints[i].type === 'attached' ? ['n', 'p'] : ['o', 's']) at(state.constraints[i][which], { kind: 'shadow', i, which });
    }
  }
  return best;
}

function pointRef(hit) {
  if (hit.kind === 'shadow') return state.constraints[hit.i];
  if (hit.kind === 'refl') return state.reflections[hit.i];
  return state.groups[hit.g].segments[hit.i];
}

let drag = null;
// The step of a slide still held; a point drag closes it first.
let endSlide = null;
const pointers = new Map(); // for pinch zoom

// Pointer moves can outpace a reanalysis: the point follows at once, analysis waits for the next frame.
let dragFrame = 0;
let frameFor = null; // the drag the frame is for
let frameAnalyse = false; // a point moved: reanalyze, which also draws
function frameSoon(analyse) {
  if (frameFor !== drag) frameAnalyse = false;
  frameFor = drag;
  if (analyse) frameAnalyse = true;
  if (!dragFrame) dragFrame = requestAnimationFrame(runDragFrame);
}
function runDragFrame() {
  const d = frameFor;
  const analyse = frameAnalyse;
  dragFrame = 0;
  frameFor = null;
  frameAnalyse = false;
  // A drag that ended or changed since did its own analysis and drawing.
  if (!d || drag !== d) return;
  if (analyse) reanalyzeQuick();
  else draw();
}
// The gesture ends: its own full analysis or drawing follows, nothing later.
function dropDragFrame() {
  if (dragFrame) cancelAnimationFrame(dragFrame);
  dragFrame = 0;
  frameFor = null;
  frameAnalyse = false;
}

// Quick reanalysis while dragging: the conflict search waits for the full one.
function reanalyzeQuick() {
  quickRun = true;
  try {
    reanalyze();
  } finally {
    quickRun = false;
  }
}

// Tolerance sliders: one quick reanalysis per frame, the full one on change.
// A slider no longer on the page runs nothing.
let slideFrame = 0;
let slideFor = null; // the slider the frame is for
function slideSoon(range) {
  slideFor = range;
  if (!slideFrame) slideFrame = requestAnimationFrame(runSlideFrame);
}
function runSlideFrame() {
  const r = slideFor;
  slideFrame = 0;
  slideFor = null;
  if (r && r.isConnected && state.img) reanalyzeQuick();
}
// The slide ends, or another photo opens: nothing waiting runs later.
function dropSlideFrame() {
  if (slideFrame) cancelAnimationFrame(slideFrame);
  slideFrame = 0;
  slideFor = null;
}

function local(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

// Touch: a wider grab radius, and touch-and-hold aims with the loupe.
const isTouch = (e) => e.pointerType === 'touch' || e.pointerType === 'pen';
const HOLD_MS = 350;
// How far a press may wander and still be a tap or hold.
const slopFor = (e) => (e.pointerType === 'mouse' ? 4 : 10);

// Whether a screen point is on the canvas itself (hit-tested, not by framing area).
function inView(p) {
  const r = canvas.getBoundingClientRect();
  if (typeof document === 'undefined' || !document.elementFromPoint) return true;
  return document.elementFromPoint(r.left + p.x, r.top + p.y) === canvas;
}
let holdTimer = 0;

// Two fingers zoom: the first two still down, by id, so a third changes nothing.
function startPinch() {
  const [[ia, a], [ib, b]] = [...pointers];
  drag = { kind: 'pinch', ids: [ia, ib], dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

// A press whose release was lost (context menu, blur): a moved point goes
// back, no step is saved and no point is placed.
function abandonGesture() {
  clearTimeout(holdTimer);
  dropDragFrame();
  pointers.clear();
  const d = drag;
  drag = null;
  canvas.classList.remove('grab');
  loupe = null;
  if (d?.kind === 'point' && d.moved) cancelPointDrag(d);
  if (d) draw();
}

// Another photo opening abandons any press on the old one.
function dropGesture() {
  heldTick = '';
  clearTimeout(holdTimer);
  dropDragFrame();
  dropSlideFrame();
  pointers.clear();
  drag = null;
  loupe = null;
  canvas.classList.remove('grab');
}

canvas.addEventListener('pointerdown', (e) => {
  if (!state.img) return;
  // Main button only: other presses (and Mac Ctrl+click) may never release here.
  if (e.button !== 0 || (e.ctrlKey && e.pointerType === 'mouse')) return;
  // The same pointer pressed again: its release was lost, start afresh.
  if (pointers.has(e.pointerId)) abandonGesture();
  hideKeyCursor(); // a pointer takes over from the keyboard
  stopViewAnim(); // a touch catches the zoom mid-flight
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  const p = local(e);
  // A third finger is kept track of, but the pinch carries on.
  if (pointers.size >= 2) { pointers.set(e.pointerId, p); return; }
  pointers.set(e.pointerId, p);
  clearTimeout(holdTimer);
  if (pointers.size === 2) {
    // A second finger ends a point drag first, as one step.
    dropDragFrame();
    if (drag?.kind === 'point') finishPointDrag(drag);
    startPinch();
    loupe = null;
    draw();
    return;
  }
  const id = e.pointerId;
  const mouse = e.pointerType === 'mouse';
  const slop = slopFor(e);
  // Points can be grabbed only while marking; otherwise the photo just pans.
  const hit = ui.mark ? hitTest(p.x, p.y, isTouch(e) ? 22 : 12) : null;
  if (hit && !state.pending) {
    state.selected = hit.kind === 'line' ? { kind: 'line', g: hit.g, i: hit.i } : { kind: hit.kind, i: hit.i };
    // A tap only selects; dragging makes its group active (pointermove).
    // The grab offset keeps the point from jumping under the finger.
    const q = toScreen(pointRef(hit)[hit.which]);
    // `from` lets a drop onto its partner put it back; `before` makes the drag one undo step.
    const from = { ...pointRef(hit)[hit.which] };
    endSlide?.();
    drag = { kind: 'point', id, mouse, slop, hit, moved: false, start: p, from, off: { x: q.x - p.x, y: q.y - p.y }, before: takeMarks() };
    if (isTouch(e)) loupe = q;
    renderGroupList();
  } else {
    drag = { kind: 'pan', id, mouse, slop, start: p, last: p, moved: false };
    if (isTouch(e) && ui.mark) {
      const d = drag;
      holdTimer = setTimeout(() => {
        if (drag !== d || d.moved || pointers.size !== 1) return;
        drag = { kind: 'aim', id, at: d.start };
        loupe = d.start;
        state.mouse = toImage(d.start.x, d.start.y);
        draw();
      }, HOLD_MS);
    }
  }
  markLists();
  draw();
});

canvas.addEventListener('pointermove', (e) => {
  if (!state.img) return;
  const p = local(e);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
  // A mouse moving with no button held: the release was lost.
  if (drag && e.pointerType === 'mouse' && e.buttons === 0 && pointers.has(e.pointerId)) abandonGesture();
  state.mouse = toImage(p.x, p.y);
  const inside = state.mouse.x >= 0 && state.mouse.y >= 0 && state.mouse.x <= state.w && state.mouse.y <= state.h;
  $('coords').textContent = inside ? `x ${Math.round(state.mouse.x)}  y ${Math.round(state.mouse.y)}` : '';
  if (drag?.kind === 'pinch') {
    const a = pointers.get(drag.ids[0]);
    const b = pointers.get(drag.ids[1]);
    if (!a || !b || !drag.ids.includes(e.pointerId)) return;
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const prev = { ...state.view };
    state.view.tx += mid.x - drag.mid.x;
    viewMoved();
    state.view.ty += mid.y - drag.mid.y;
    // Fingers on top of each other have no distance to scale by.
    const zoomed = dist >= 1 && drag.dist >= 1;
    if (zoomed) zoomAt(mid.x, mid.y, dist / drag.dist);
    // Some of the photo stays in sight, as with the wheel.
    const t = keepInView(state.view, state.w, state.h, visibleRect(), prev);
    const clamped = t.tx !== state.view.tx || t.ty !== state.view.ty;
    if (clamped) Object.assign(state.view, t);
    if (clamped || !zoomed) draw();
    drag.dist = dist;
    drag.mid = mid;
    return;
  }
  // A one-pointer gesture follows only its own pointer.
  if (drag && drag.id !== e.pointerId) return;
  if (drag?.kind === 'pan') {
    if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > drag.slop) drag.moved = true;
    if (drag.moved) {
      // By the step since the last move, so a zoom mid-pan is kept.
      stopViewAnim();
      const prev = { ...state.view };
      state.view.tx += p.x - drag.last.x;
      viewMoved();
      state.view.ty += p.y - drag.last.y;
      Object.assign(state.view, keepInView(state.view, state.w, state.h, visibleRect(), prev));
      drag.last = p;
      canvas.classList.add('grab');
    }
    draw();
    return;
  }
  if (drag?.kind === 'aim') {
    drag.at = p;
    loupe = p;
    frameSoon(false);
    return;
  }
  if (drag?.kind === 'point') {
    // The point moves only past the slop, and then takes its group.
    if (!drag.took) {
      if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) <= drag.slop) return;
      drag.took = true;
      drag.moved = true;
      takeGroupOf(drag.hit);
    }
    // The ends may be 2 screen px apart at most, as placePoint allows.
    drag.min = 2 / state.view.scale;
    const q = { x: p.x + drag.off.x, y: p.y + drag.off.y };
    pointRef(drag.hit)[drag.hit.which] = { ...toImage(q.x, q.y), px: 1 / state.view.scale };
    if (loupe) loupe = q;
    frameSoon(true);
    return;
  }
  const h = ui.mark ? hitTest(p.x, p.y) : null;
  const changed = JSON.stringify(h) !== JSON.stringify(state.hover);
  state.hover = h;
  canvas.classList.toggle('over-handle', !!h && !state.pending);
  if (changed || state.pending) draw();
});

// A line being dragged becomes the active group, and the hint names it.
function takeGroupOf(hit) {
  if (hit.kind !== 'line' || hit.g === state.activeGroup) return;
  state.activeGroup = hit.g;
  state.pending = null;
  // The result before the drag, for this group, so its end can say the change.
  if (markSeen) markSeen = { ...markSeen, g: hit.g, status: markStatus() };
  renderGroupList();
  syncMarkButtons();
  if (state.mode === 'lines') setLinesHint();
}

/** Snap a moved point and save one undo step. Dropped onto its mark's other
 * end, it goes back with no step. */
function finishPointDrag(d) {
  if (!d.moved) return;
  const ref = pointRef(d.hit);
  const p = refine(ref[d.hit.which]);
  const q = ref[{ a: 'b', b: 'a', s: 'o', o: 's', p: 'n', n: 'p' }[d.hit.which]];
  if (q && Math.hypot(p.x - q.x, p.y - q.y) < d.min) {
    ref[d.hit.which] = d.from;
    // Nothing changed, so the group picked when the drag began goes back too.
    if (d.took) {
      state.activeGroup = d.before.activeGroup;
      if (state.mode === 'lines') setLinesHint();
    }
    announce(`Too close to the other end of ${markId(d.hit)}. The point is back where it was.`);
    analyze();
    return true; // said so
  }
  // Back on its start point, no closer zoomed: no step, and the group it made active goes back.
  if (d.from && p.x === d.from.x && p.y === d.from.y && !(p.px < d.from.px)) {
    ref[d.hit.which] = d.from;
    if (d.took) state.activeGroup = d.before.activeGroup;
    analyze();
    return;
  }
  ref[d.hit.which] = p;
  commit(d.before, `${markId(d.hit)} moved`);
  analyze();
}

function endPointer(e) {
  if (!pointers.delete(e.pointerId)) return; // never pressed here, or already over
  const d = drag;
  if (!state.img || !d) {
    clearTimeout(holdTimer);
    if (loupe) { loupe = null; draw(); }
    return;
  }
  if (d.kind === 'pinch') {
    if (!d.ids.includes(e.pointerId)) return; // a third finger
    // One finger left: it pans on from where it is, and never places a point.
    if (pointers.size >= 2) startPinch();
    else if (pointers.size === 1) {
      const [[id, p]] = [...pointers];
      drag = { kind: 'pan', id, mouse: false, slop: 10, start: p, last: p, moved: true };
    } else drag = null;
    return;
  }
  // Only the release of the pointer that started it ends the gesture, or taps.
  if (e.pointerId !== d.id) return;
  clearTimeout(holdTimer);
  dropDragFrame();
  if (loupe) { loupe = null; draw(); }
  drag = null;
  canvas.classList.remove('grab');
  // Lifted off the photo: an aim places nothing and a dragged point goes back.
  if (d.kind === 'aim') {
    if (e.type === 'pointerup' && inView(d.at)) addPoint(toImage(d.at.x, d.at.y));
    return;
  }
  if (d.kind === 'point') {
    // Anything but a release on the photo (a cancel, a lost capture) puts it back.
    const q = local(e);
    if (d.moved && (e.type !== 'pointerup' || !inView({ x: q.x + d.off.x, y: q.y + d.off.y }))) cancelPointDrag(d);
    else finishPointDrag(d);
    // A tap on a touch screen selects: say how to move or remove it.
    // Not over a result or other advice still standing.
    let idle = true;
    try { const h = $('hint'); idle = h.hidden || h.textContent === touchWords(defaultHint()) || h.textContent.includes(' selected. Drag'); } catch {}
    if (idle && !d.moved && !d.mouse && e.type === 'pointerup' && typeof setHint === 'function') setHint(`${markId(d.hit)} selected. Drag a point to move it, or tap the bin to remove it.`);
    return;
  }
  const p = local(e);
  if (d.kind === 'pan' && !d.moved && e.type === 'pointerup') addPoint(toImage(p.x, p.y));
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
// Lost capture without a release counts as a cancel.
canvas.addEventListener('lostpointercapture', endPointer);
// A context menu swallows the release on a Mac, and long press opens one on
// Android: none during a touch press. Right click keeps it.
canvas.addEventListener('contextmenu', (e) => {
  if (state.img && drag && !drag.mouse) e.preventDefault();
  if (drag?.mouse) abandonGesture();
});
window.addEventListener('blur', () => { if (drag || pointers.size) abandonGesture(); });

// Esc mid-drag puts the mark and its group back with no step; the release
// then places nothing. `d`: a drag that ended another way.
function cancelPointDrag(d = drag) {
  if (d?.kind !== 'point') return false;
  clearTimeout(holdTimer);
  dropDragFrame();
  if (drag === d) drag = null;
  loupe = null;
  canvas.classList.remove('grab');
  if (d.moved) pointRef(d.hit)[d.hit.which] = d.from;
  if (d.took) {
    state.activeGroup = d.before.activeGroup;
    if (state.mode === 'lines') setLinesHint();
  }
  analyze();
  // A point pressed but not moved went nowhere: nothing to say.
  if (d.moved) announce(`Move cancelled. ${markId(d.hit)} is back where it was.`);
  return true;
}

canvas.addEventListener('pointerleave', () => {
  state.mouse = null;
  state.hover = null;
  $('coords').textContent = '';
  draw();
});

/** Whether a wheel event zooms. Pinch (ctrlKey) and ⌘/Ctrl + scroll zoom;
 * a trackpad scroll pans; a mouse wheel zooms. A mouse is guessed from lines
 * or pages, or one axis in whole steps of 50 px or more (after multiplying by
 * a fractional `dpr`). Mid-scroll (`panning`) keeps panning. */
function wheelZooms(e, panning = false, dpr = 1) {
  if (e.ctrlKey || e.metaKey) return true;
  if (panning) return false;
  if (e.deltaMode !== 0) return true;
  if (e.deltaX !== 0 || !(Math.abs(e.deltaY) >= 50)) return false;
  const whole = (n) => Math.abs(n - Math.round(n)) < 0.01;
  return Number.isInteger(e.deltaY) || (!Number.isInteger(dpr) && whole(e.deltaY * dpr));
}

/** A wheel event's deltas in pixels: lines as 16 px, pages as `page` px. */
function wheelPx(e, page) {
  const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? page : 1;
  return { x: e.deltaX * k, y: e.deltaY * k };
}

/** Keep at least `keep` px of the photo inside `vr` on each axis. A view
 * `prev` already outside may stay but not go further. */
function keepInView(view, w, h, vr, prev = null, keep = 80) {
  const axis = (t, size, from, span, was) => {
    const k = Math.min(keep, size, span);
    const lo = Math.min(from + k - size, was ?? Infinity);
    const hi = Math.max(from + span - k, was ?? -Infinity);
    return Math.min(hi, Math.max(lo, t));
  };
  return {
    scale: view.scale,
    tx: axis(view.tx, w * view.scale, vr.x, vr.w, prev?.tx),
    ty: axis(view.ty, h * view.scale, vr.y, vr.h, prev?.ty),
  };
}

// The last wheel event that panned, for wheelZooms.
let wheelPanAt = -Infinity;
canvas.addEventListener('wheel', (e) => {
  if (!state.img) return;
  e.preventDefault();
  const now = performance.now();
  // Safari may send a pinch as gesture events and a ctrl wheel: zoom once.
  if ((e.ctrlKey || e.metaKey) && gestureOn && now - gestureAt < 1000) return;
  const d = wheelPx(e, stageRect().height);
  const v = state.view;
  if (wheelZooms(e, now - wheelPanAt < 200, window.devicePixelRatio || 1)) {
    wheelPanAt = -Infinity;
    const p = local(e);
    // A pinch sends small steps; a wheel notch about 100 px.
    zoomAt(p.x, p.y, Math.exp(-d.y * (e.ctrlKey ? 0.01 : 0.0015)));
    // Zoomed out around a point off the photo, it may drift out of sight.
    const t = keepInView(v, state.w, state.h, visibleRect());
    if (t.tx !== v.tx || t.ty !== v.ty) { Object.assign(v, t); draw(); }
    return;
  }
  wheelPanAt = now;
  stopViewAnim();
  const prev = { ...v };
  v.tx -= d.x;
  v.ty -= d.y;
  Object.assign(v, keepInView(v, state.w, state.h, visibleRect(), prev));
  viewMoved();
  draw();
}, { passive: false });

// Safari on a Mac sends a trackpad pinch as gesture events; with fingers
// down the pointer pinch handles it.
let gestureScale = 1;
let gestureOn = false;
let gestureAt = -Infinity;
canvas.addEventListener('gesturestart', (e) => {
  if (!state.img || pointers.size) return;
  e.preventDefault();
  gestureScale = 1;
  gestureOn = true;
  gestureAt = performance.now();
});
canvas.addEventListener('gesturechange', (e) => {
  if (!state.img || pointers.size || !(e.scale > 0)) return;
  e.preventDefault();
  gestureAt = performance.now();
  const p = local(e);
  zoomAt(p.x, p.y, e.scale / gestureScale);
  gestureScale = e.scale;
  const t = keepInView(state.view, state.w, state.h, visibleRect());
  if (t.tx !== state.view.tx || t.ty !== state.view.ty) { Object.assign(state.view, t); draw(); }
});
canvas.addEventListener('gestureend', () => { gestureOn = false; });

// Keyboard marking: arrows move a crosshair, Enter or Space places a point.
function showKeyCursor() {
  if (!ui.mark || !state.img) return;
  const vr = visibleRect();
  const s = keyCursor && toScreen(keyCursor);
  const onScreen = s && s.x >= vr.x && s.x <= vr.x + vr.w && s.y >= vr.y && s.y <= vr.y + vr.h;
  if (!onScreen || keyCursor.x > state.w || keyCursor.y > state.h) keyCursor = cursorStart(state.view, vr, state.w, state.h);
  keyCursorShown = true;
  followKeyCursor();
}

function hideKeyCursor() {
  if (!keyCursorShown) return;
  keyCursorShown = false;
  state.mouse = null;
  $('coords').textContent = '';
  draw();
}

function followKeyCursor() {
  state.mouse = keyCursor;
  $('coords').textContent = `x ${Math.round(keyCursor.x)}  y ${Math.round(keyCursor.y)}`;
  draw();
}

// Keyboard move: Enter or Space picks up and puts down (one step); Esc,
// blur or a press puts it back.
const POINT_WORD = { s: 'shadow point', o: 'object point', p: 'shade point', n: 'lit point' };
function keyPointName(hit) {
  const pt = POINT_WORD[hit.which] || (hit.kind === 'line' ? (hit.which === 'a' ? 'first end' : 'second end') : (hit.which === 'a' ? 'object point' : 'reflection point'));
  return `${{ shadow: 'Shadow', refl: 'Reflection', line: 'Line' }[hit.kind]} ${markId(hit)}, ${pt}`;
}

function grabKeyPoint(hit) {
  const at = pointRef(hit)[hit.which];
  endSlide?.();
  state.selected = hit.kind === 'line' ? { kind: 'line', g: hit.g, i: hit.i } : { kind: hit.kind, i: hit.i };
  drag = { kind: 'point', keys: true, hit, moved: false, took: false, from: { ...at }, before: takeMarks(), min: 2 / state.view.scale };
  keyCursor = { ...at };
  renderGroupList();
  markLists();
  followKeyCursor();
  announce(`${keyPointName(hit)} picked up. Arrow keys move it, and Enter or Space puts it down. Escape puts it back.`);
}

function moveKeyPoint() {
  const d = drag;
  if (!d.took) { d.took = true; takeGroupOf(d.hit); }
  d.moved = true;
  d.min = 2 / state.view.scale;
  pointRef(d.hit)[d.hit.which] = { ...keyCursor, px: 1 / state.view.scale };
  frameSoon(true);
}

function dropKeyPoint() {
  const d = drag;
  dropDragFrame();
  drag = null;
  if (!d.moved) { draw(); announce(`${markId(d.hit)} put down where it was.`); }
  else {
    const said = finishPointDrag(d);
    const now = pointRef(d.hit)[d.hit.which];
    // Snapping can pull the point off the pixel the arrows chose: say so, as
    // placing a point does, and bring the crosshair onto where it went.
    const snapped = now && keyCursor && (now.x !== keyCursor.x || now.y !== keyCursor.y);
    if (snapped) keyCursor = { ...now };
    if (now && (now.x !== d.from.x || now.y !== d.from.y)) announce(`${markId(d.hit)} moved.${snapped ? ' Snapped to an edge.' : ''}`, true);
    else if (!said) announce(`${markId(d.hit)} put down where it was.`, true);
  }
  // No pointerup follows a keyboard move to show a held detection note.
  sayHeldTick();
}

canvas.addEventListener('focus', () => {
  let keyboard = true;
  try { keyboard = canvas.matches(':focus-visible'); } catch {}
  if (keyboard) showKeyCursor();
});
canvas.addEventListener('blur', hideKeyCursor);
canvas.addEventListener('blur', () => { if (drag?.keys) { cancelPointDrag(); sayHeldTick(); } });
// A press anywhere ends a keyboard move first, before the press's own gesture.
window.addEventListener('pointerdown', () => { if (drag?.keys) cancelPointDrag(); }, true);

canvas.addEventListener('keydown', (e) => {
  if (!ui.mark || !state.img || e.metaKey || e.ctrlKey || keysDialog.open) return;
  if (e.key === 'Escape') return; // the window's handler cancels and says so
  const dir = CURSOR_KEYS[e.key];
  const place = e.key === 'Enter' || e.key === ' ';
  // A point held from the keyboard takes no other shortcut until it is put down.
  if (drag?.keys && !dir && !place && e.key !== 'Tab') { e.preventDefault(); return; }
  if (!dir && !place) return;
  e.preventDefault(); // no page scroll, and the window's shortcuts skip it
  // After a click focused the photo, the first key only shows the cursor.
  if (!keyCursorShown) { showKeyCursor(); return; }
  if (place) {
    if (e.repeat) return;
    if (drag?.keys) { dropKeyPoint(); return; }
    // On a mark's point it picks the point up, as a press there does.
    const at = toScreen(keyCursor);
    const hit = !drag && !state.pending ? hitTest(at.x, at.y) : null;
    if (hit) grabKeyPoint(hit);
    else addPoint(keyCursor, { keys: true });
    return;
  }
  const k = cursorStep(e);
  keyCursor = moveCursor(keyCursor, dir[0] * k, dir[1] * k, state.view, state.w, state.h);
  if (drag?.keys) moveKeyPoint();
  // Keep the cursor in view: the photo pans under it near the edges.
  const d = panToShow(toScreen(keyCursor), visibleRect());
  if (d.dx || d.dy) {
    stopViewAnim();
    state.view.tx += d.dx;
    state.view.ty += d.dy;
    viewMoved();
  }
  followKeyCursor();
});

// Snapping reads only the pixels near the point: a full-size canvas fails in
// Safari above about 16.7 MP.
let snapCanvas = null;
function refine(p) {
  p = { ...p, px: 1 / state.view.scale };
  const r = snapRadius(state.view.scale);
  if (!state.snap || !state.img || !r) return p;
  try {
    const win = snapWindow(p, r, state.w, state.h);
    snapCanvas ||= document.createElement('canvas');
    snapCanvas.width = win.w; snapCanvas.height = win.h;
    const cx = snapCanvas.getContext('2d', { willReadFrequently: true });
    cx.clearRect(0, 0, win.w, win.h);
    cx.drawImage(state.img, win.x, win.y, win.w, win.h, 0, 0, win.w, win.h);
    const g = toGray(cx.getImageData(0, 0, win.w, win.h).data, win.w, win.h);
    const s = snapToEdge(g, win.w, win.h, { x: p.x - win.x, y: p.y - win.y }, r);
    return s.x === p.x - win.x && s.y === p.y - win.y ? p : { ...p, x: s.x + win.x, y: s.y + win.y };
  } catch { return p; } // tainted canvas: leave the point as clicked
}

// A keyboard placement says its own, shorter text instead of the hint.
let hintQuiet = false;
// Why a finished mark left the check waiting, in the hint's words.
let markNote = '';

/** Place a point where a click or Enter landed; from the keyboard, say what happened. */
function addPoint(p, { keys = false } = {}) {
  if (!ui.mark || state.mode === 'grain') return;
  const at = p;
  p = refine(p);
  const snapped = p.x !== at.x || p.y !== at.y;
  hintQuiet = keys;
  markNote = '';
  const hr = state.horizonResult;
  let done;
  try { done = placePoint(p); } finally { hintQuiet = false; }
  if (!keys || !done) return;
  // Horizon news no result carried: the hint shows it but says nothing.
  const horizonSaid = state.horizonResult !== hr && !done.result && hzNews ? ` ${horizonHint()}` : '';
  if (done.full) announce(done.full);
  else if (done.tooClose) announce('Too close to the first point. Move the cursor a little further.');
  else announce(touchWords(keyPointText({ mode: state.mode, shadowKind: state.shadowKind, snapped, ...done }) + (done.result ? ` ${done.result}` : '') + (done.id && markNote ? ` ${markNote}` : '') + horizonSaid + oddMarkText(done)));
}

// A finished mark that the check flags, when the result has not said so already.
function oddMarkText(done) {
  if (!done.id || done.result || !markDisagrees(state.selected)) return '';
  return ` ${done.id} disagrees with the others.`;
}

/** Whether a mark is one the analysis flags (drawn red, its row marked). */
function markDisagrees(sel) {
  if (!sel || !Number.isInteger(sel.i)) return false;
  if (sel.kind === 'shadow') return !!state.shadowResult?.conflict?.includes(sel.i);
  if (sel.kind === 'refl') return !!state.reflResult?.bad?.includes(sel.i);
  if (sel.kind === 'line') {
    return !!state.groupResults[sel.g]?.bad?.includes(sel.i);
  }
  return false;
}

// Where the check being marked stands: 'need', 'ok' or 'bad', as of the last
// full analysis (markSeen); hzNews is the horizon's news then, or ''.
let markSeen = null;
let markQuiet = false;
let hzNews = '';

// Takes the new snapshot and returns the one before it.
function seeMarks() {
  const was = markSeen;
  markSeen = markNow();
  hzNews = horizonNews(was, markSeen);
  return was;
}

function markNow() {
  const hr = state.horizonResult;
  let hz = 'none';
  if (hr) hz = hr.status === 'ok' ? 'ok' : hr.status === 'bad' ? `bad${hr.outliers.length === 1 ? hr.groups[hr.outliers[0]] : ''}` : hr.close ? (hr.line ? 'close-line' : 'close') : 'need';
  // Which shadows conflict, as named when bad; a quick result keeps the last full set.
  const sr = state.shadowResult;
  const cf = sr?.quick ? markSeen?.cf : [...(sr?.conflict || [])].sort((a, b) => a - b).join();
  return { mode: state.mode, g: state.activeGroup, status: markStatus(), hz, cf };
}

// The horizon result once testable, and whenever it changes.
function horizonNews(was, now) {
  if (!was || now.mode !== 'lines' || was.mode !== 'lines' || was.hz === now.hz) return '';
  const hr = state.horizonResult;
  if (!hr) return '';
  if (hr.status === 'ok') return 'The groups On ground share one horizon.';
  if (hr.status === 'bad') {
    const odd = hr.outliers.length === 1 ? state.groups[hr.groups[hr.outliers[0]]] : null;
    return odd
      ? `The groups On ground don\u2019t share one horizon. ${odd.name} is the likeliest odd one out.`
      : 'The groups On ground don\u2019t share one horizon.';
  }
  if (hr.close) return horizonCloseText(hr);
  return horizonWaitText(hr) || 'Mark a third group On ground to test the horizon.';
}

/** What a horizon of near-parallel On ground groups needs: analyzeHorizon's
 * need-more with `close`. */
function horizonCloseText(hr) {
  const names = joinList(hr.groups.map((i) => state.groups[i].name));
  const wait = horizonWaitText(hr);
  return hr.line
    ? `Some groups On ground point nearly the same way, so they give only two directions. ${wait || 'Tick On ground for a group that runs in a third direction to test the horizon.'}`
    : `${names} point the same way, so they can\u2019t fix a horizon. ${wait || 'Tick On ground for a group that runs in another direction.'}`;
}

// On ground groups whose lines fix no point yet, in the finding's words, or ''.
function horizonWaitText(hr) {
  const w = (hr.waiting || []).map((i) => state.groups[i].name);
  if (!w.length) return '';
  return `${joinList(w)} ${w.length === 1 ? 'is' : 'are'} On ground but ${w.length === 1 ? 'doesn\u2019t' : 'don\u2019t'} fix a vanishing point yet.`;
}

// After a mark changes: the result if it changed, else the usual instruction.
function sayMarkChange(was, now) {
  if (!ui.mark || !state.img || !was || was.mode !== now.mode) return;
  const shadowNews = now.mode !== 'reflect' && now.mode !== 'lines' && now.status === 'bad' && was.cf !== now.cf;
  const moved = was.g === now.g && (was.status !== now.status || shadowNews);
  if (!moved && was.hz === now.hz) return;
  const why = moved ? waitNote() : '';
  if (moved && now.status !== 'need') {
    setHint(markResultText(now.status));
    summaryHeard();
  } else if (why) setHint(hzNews ? `${why} ${hzNews}` : why);
  else if (hzNews) setHint(horizonHint());
  else setHint(null);
}

function horizonHint() {
  return state.horizonResult?.status === 'ok' || state.horizonResult?.status === 'bad'
    ? `${hzNews} Add more, or click Done.`
    : hzNews;
}

function markStatus() {
  if (state.mode === 'reflect' || state.mode === 'lines') {
    const r = state.mode === 'reflect' ? state.reflResult : state.groupResults[state.activeGroup];
    // Pairs heading the wrong way are named, so a change in which ones is news.
    if (r?.reversed?.length) return `bad-rev${r.reversed.join()}`;
    if (r?.between?.length) return `bad-bw${r.between.join()}`;
    // The hint names one odd pair (or line in the active group) out, so a new
    // odd one is news too.
    if (r?.status === 'bad' && r.outliers?.length === 1) return `bad-odd${r.outliers[0]}`;
    return !r || r.status === 'need-more' ? 'need' : r.status === 'ok' ? 'ok' : 'bad';
  }
  const sr = state.shadowResult;
  const n = state.constraints.length - (sr?.dead?.length || 0);
  if (!sr || n < 2) return 'need';
  if (!sr.consistent) return 'bad';
  return n >= 3 && !sr.why ? 'ok' : 'need';
}

// The result in a few words, for the hint. A disagreement names its ordinary
// causes first, so a beginner checks the marks.
// Lines that meet inside their own drawn length (why 'between'), worded after
// "Lines A"; live is how many lines count.
function betweenLines(g, r, live) {
  const where = r.bad.length >= live ? 'cross inside their own drawn length'
    : `meet inside the drawn length of ${joinList(r.bad.map((i) => `${g.name}${i + 1}`))}`;
  return `${where}, so they can\u2019t be parallel edges in the scene; check that each line follows one straight edge.`;
}

function markResultText(status) {
  const end = ' Add more, or click Done.';
  let tip = ' Press X to swap its ends.';
  try { if (coarse.matches) tip = ' Tap ⇄ to swap its ends.'; } catch {}
  // A pass speaks only for the marks long enough to test.
  const all = (fit, n, what = '') => (fit?.short?.length ? `The ${n - fit.short.length}${what} long enough to test` : `All ${n}${what}`);
  const rest = (fit, name) => (fit?.short?.length ? shortNote(fit.short, name) : '');
  // One odd mark out: name it as the first to check, in place of the general advice.
  const odd = (fit, name, gen, swap) => {
    if (fit?.outliers?.length !== 1) return gen;
    const n = name(fit.outliers[0]);
    return ` Without ${n} the others agree, so ${n} is the likeliest odd one out${swap ? `. It may have been marked object first.${tip}` : '; check it first.'}`;
  };
  if (state.mode === 'reflect') {
    const fit = state.reflResult;
    const live = state.reflections.length - (fit?.dead?.length || 0);
    const rev = fit?.reversed;
    const R = (i) => `R${i + 1}`;
    if (status === 'ok') return `${all(fit, live, ' reflections')} fit one flat surface.${rest(fit, R)}${end}`;
    const bw = fit?.between;
    // One pair against an even split names no one to swap.
    return rev?.length ? `${wrongSide(rev, fit.directed ?? live)}.${rev.includes(fit.outliers?.[0]) ? '' : odd(fit, R, '')}${rev.length === 1 && (fit.directed ?? live) > 2 ? tip : ''}${end}`
      : bw?.length ? `The lines meet ${betweenOf(bw)}, which one flat surface can’t do.${odd(fit, R, ` Check ${bw.length === 1 ? 'that pair' : 'those pairs'} before reading anything into it.`)}`
      : `The reflections don’t meet at one point.${odd(fit, R, ' One misplaced point or a curved surface does this too, so check each pair before reading anything into it.')}`;
  }
  if (state.mode === 'lines') {
    const g = state.groups[state.activeGroup];
    const hz = hzNews ? ` ${hzNews}` : '';
    const fit = state.groupResults?.[state.activeGroup];
    const live = g.segments.length - (fit?.dead?.length || 0);
    const L = (i) => `${g.name}${i + 1}`;
    if (status !== 'ok' && fit?.why === 'between') return `Lines ${g.name} ${betweenLines(g, fit, live)}${hz}`;
    return status === 'ok'
      ? `Lines ${g.name}: ${all(fit, live).toLowerCase()} meet at one point.${rest(fit, L)}${hz}${end}`
      : `Lines ${g.name} don’t meet at one point.${odd(fit, L, ' One misplaced point or an edge that isn’t really parallel does this too, so check each line before reading anything into it.')}${hz}`;
  }
  const sr = state.shadowResult;
  return status === 'ok'
    ? `${all(sr, state.constraints.length - (sr?.dead?.length || 0), ' shadows')} fit one light.${rest(sr, label)}${end}`
    : `${joinList(sr.conflict.map(label))} can’t share one light.${odd(sr, label, ' One misplaced point does this too, so check each pair before reading anything into it.', sr.swapFits)}`;
}

// The mark the hint says to swap (one backwards reflection pair, or a shadow
// that fits swapped), or null.
function swapPick() {
  const r = state.reflResult;
  const sr = state.shadowResult;
  return state.mode === 'reflect' ? (r?.reversed?.length === 1 && (r.directed ?? state.reflections.length - (r.dead?.length || 0)) > 2 ? { kind: 'refl', i: r.reversed[0] } : null)
    : state.mode === 'shadow' && sr?.swapFits && !sr.consistent ? { kind: 'shadow', i: sr.outliers[0] } : null;
}

// Why the check waits though it has marks enough, or ''. Two on one line
// only with three live marks one short.
function waitNote() {
  const fit = state.mode === 'reflect' ? state.reflResult : state.mode === 'lines' ? state.groupResults?.[state.activeGroup] : state.shadowResult;
  if (fit?.together) return 'These lie too close to one line to show where they meet. Mark the next one farther from the others.';
  if (fit?.why === 'weak') return 'These are too short for a real test. Mark longer ones, or zoom in and place the points again.';
  if (fit?.why !== 'same-line') return '';
  const live = (state.mode === 'reflect' ? state.reflections : state.mode === 'lines' ? state.groups[state.activeGroup]?.segments || [] : state.constraints).length - (fit.dead?.length || 0);
  return live === 3 && fit.more === 1 ? 'Two of these run along the same line, so they count once. Mark the next one away from it.'
    : 'Some of these run along the same line, so they count once. Mark the next one on a line of its own.';
}

// The most marks of each kind. Must match LIMITS in report.js (a test checks).
const MARK_LIMITS = { shadows: 500, reflections: 40, lineGroups: 200, linesPerGroup: 30, lines: 300 };

/** Why the open check takes no more marks, or ''. Asked before a first
 * point, so no half-made mark is lost. */
function markLimit() {
  const L = MARK_LIMITS;
  if (state.mode === 'reflect') {
    return state.reflections.length >= L.reflections ? `${L.reflections} reflection pairs is the most the check can handle.` : '';
  }
  if (state.mode === 'shadow') {
    return state.constraints.length >= L.shadows ? `${L.shadows} shadows is the most the check can handle.` : '';
  }
  if (state.mode !== 'lines') return '';
  const g = state.groups[state.activeGroup];
  if (g && g.segments.length >= L.linesPerGroup) {
    return `Group ${g.name} has ${L.linesPerGroup} lines, the most one group can check. Start a new group for more.`;
  }
  const total = state.groups.reduce((n, x) => n + x.segments.length, 0);
  return total >= L.lines ? `${L.lines} lines in all is the most the check can handle.` : '';
}

function placePoint(p) {
  if (!state.pending) {
    const full = markLimit();
    if (full) {
      setHint(full);
      return { full };
    }
    state.pending = p;
    setHint({
      shadow: state.shadowKind === 'attached'
        ? 'Now click well away from it, into the lit part.'
        : 'Now click the exact point on the object that made that shadow tip.',
      lines: 'Now click the other end of the edge.',
      reflect: 'Now click the same point in the reflection.',
    }[state.mode]);
    $('clear').disabled = false;
    updateHistoryButtons();
    draw();
    return { first: true };
  }
  if (Math.hypot(p.x - state.pending.x, p.y - state.pending.y) < 2 / state.view.scale) return { tooClose: true };
  const before = takeMarks();
  const was = markStatus();
  let more = false;
  // Marks with both points on one spot don't count; the new one never is (tooClose).
  if (state.mode === 'reflect') {
    state.reflections.push({ a: state.pending, b: p, deg: REFL_DEG });
    state.selected = { kind: 'refl', i: state.reflections.length - 1 };
    more = state.reflections.length - (state.reflResult?.dead?.length || 0) < 3;
    setHint(more ? 'Good. Pick another object and its reflection in the same surface.' : null);
  } else if (state.mode === 'shadow' && state.shadowKind === 'attached') {
    state.constraints.push({ type: 'attached', p: state.pending, n: p, deg: 5 });
    state.selected = { kind: 'shadow', i: state.constraints.length - 1 };
    // Counted as a cast pair is, so the keyboard note says what comes next.
    more = state.constraints.length - (state.shadowResult?.dead?.length || 0) < 3;
    setHint(null);
  } else if (state.mode === 'shadow') {
    state.constraints.push({ s: state.pending, o: p, deg: 3 });
    state.selected = { kind: 'shadow', i: state.constraints.length - 1 };
    more = state.constraints.length - (state.shadowResult?.dead?.length || 0) < 3;
    // The second pair is the one beginners put on the same object.
    const live = state.constraints.length - (state.shadowResult?.dead?.length || 0);
    setHint(!more ? null : live <= 1 ? 'Good. Now the shadow of a different object, away from the first.' : 'Good. Click a point on another shadow.');
  } else {
    const g = state.groups[state.activeGroup];
    g.segments.push({ a: state.pending, b: p, deg: perspMod.LINE_DEG });
    state.selected = { kind: 'line', g: state.activeGroup, i: g.segments.length - 1 };
    more = g.segments.length - (state.groupResults?.[state.activeGroup]?.dead?.length || 0) < 3;
    setHint(more
      ? `Group ${g.name}: draw another edge that is parallel to this one in the real world.`
      : null);
  }
  const id = markId(state.selected);
  state.pending = null;
  commit(before, `${id} added`);
  // The result is said here, once, rather than by the analysis.
  markQuiet = true;
  try { analyze(); } finally { markQuiet = false; }
  // Say the result once testable and whenever it changes; else the next instruction.
  const now = markStatus();
  const result = now !== 'need' && now !== was ? markResultText(now) : '';
  // Enough marks, but along one line: they can't be tested until spread out.
  const wait = !result && waitNote();
  if (result) {
    setHint(result);
    summaryHeard();
    // The hint names a mark to swap: select it, so X and the buttons act on it.
    try { const sp = swapPick(); if (sp) { state.selected = sp; markLists(); draw(); } } catch {}
  } else if (wait) setHint(markNote = wait);
  else if (hzNews) setHint(horizonHint());
  else if (more) {
    // Once, after a first mark on a touch screen: how to aim finely.
    try {
      if (coarse.matches && !localStorage.getItem('pp-aimtip')) {
        localStorage.setItem('pp-aimtip', '1');
        setHint(`${$('hint').hidden ? defaultHint() : $('hint').textContent} Touch and hold to aim with a magnifier; drag a point to fine-tune it.`);
      }
    } catch {}
  }
  return { id, more, result };
}

/** The ID a mark goes by in the lists: S1, R2, A3. */
function markId(sel) {
  if (!sel) return '';
  if (sel.kind === 'shadow') return label(sel.i);
  if (sel.kind === 'refl') return `R${sel.i + 1}`;
  return `${state.groups[sel.g]?.name || ''}${sel.i + 1}`;
}

function setSnap(on) {
  state.snap = on;
  $('snap').checked = on;
  try { localStorage.setItem('pp-snap', on ? '1' : '0'); } catch {}
}
$('snap').addEventListener('change', () => setSnap($('snap').checked));
{ let v = '1'; try { v = localStorage.getItem('pp-snap') ?? '1'; } catch {} state.snap = v === '1'; $('snap').checked = state.snap; }

// The hint pill: instructions while marking, else messages that fade (or stay
// on the empty screen).
const coarse = window.matchMedia('(pointer: coarse)');
// On a touch screen the instructions say tap, not click.
const touchWords = (t) => (coarse.matches ? t.replace(/\bClick/g, 'Tap').replace(/\bclick/g, 'tap') : t);
let hintTimer = 0;
let hintWaits = false;
for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => { if (hintWaits) setHint(null); }, true);
function setHint(text, said = '') {
  const el = $('hint');
  clearTimeout(hintTimer);
  hintWaits = false;
  const was = el.hidden;
  if (!text && !(ui.mark && state.img)) { el.hidden = true; refitForHint(was); return; }
  const t = touchWords(text || defaultHint());
  el.textContent = t;
  el.hidden = false;
  refitForHint(was);
  // Live regions miss a pill that appears, so the shared one says it; the
  // standing hint stays quiet. `said`: shorter spoken text.
  if (text && !hintQuiet) announce(said ? touchWords(said) : t);
  // Long enough to read: at least 3.6 s, about 65 ms a character.
  if (!state.img) hintWaits = true;
  else if (!ui.mark) {
    hintTimer = setTimeout(() => { if (!ui.mark) el.hidden = true; }, Math.max(3600, 65 * t.length));
  }
}

// A fitted phone view follows the pill as it comes and goes (hintReach).
function refitForHint(wasHidden) {
  const h = $('hint');
  // The start page's hero (Open with it) moves down clear of the pill.
  $('empty').style.paddingTop = state.img || h.hidden ? '' : `${h.offsetHeight + 24}px`;
  if (wasHidden !== h.hidden && sheet?.enabled && autoFit && state.img) fitView(true);
}

function defaultHint() {
  if (!state.img) return 'Open a photo to begin.';
  // A half-made mark: say which point comes next, as placePoint does, or a
  // second shadow tip would be taken as the object, a wrong pairing.
  if (state.pending) {
    if (state.mode === 'lines') return 'Now click the other end of the edge.';
    if (state.mode === 'reflect') return 'Now click the same point in the reflection.';
    if (state.shadowKind === 'attached') return 'Now click well away from it, into the lit part.';
    return 'Now click the exact point on the object that made that shadow tip.';
  }
  if (state.mode === 'lines') {
    const g = state.groups[state.activeGroup];
    return g ? `Click both ends of an edge to add it to group ${g.name}.` : 'Click both ends of an edge.';
  }
  if (state.mode === 'reflect') return 'Click a point on an object, then the same point in its reflection.';
  if (state.shadowKind === 'attached') return 'Click a point where light turns to shade on an object.';
  return 'Click the tip of a shadow first, such as the shadow of a post\u2019s top. Then click the top of the post itself.';
}

const keysDialog = $('keys');
// Older Safari doesn't restore focus when a modal closes: do it here.
let keysReturn = null;
function showKeys() {
  if (keysDialog.open) return;
  keysReturn = document.activeElement;
  keysDialog.showModal();
}
keysDialog.addEventListener('close', () => {
  const a = document.activeElement;
  const el = keysReturn;
  keysReturn = null;
  const lost = !a || a === document.body || keysDialog.contains(a);
  if (lost && el && el !== document.body && el.isConnected && !el.closest('[hidden], [inert]')) el.focus({ preventScroll: true });
});
$('keysBtn').addEventListener('click', showKeys);

// Speech input types words as letters, which would fire the single-key
// shortcuts (WCAG 2.1.4), so the shortcuts list can turn them off.
let singleKeys = true;
// While single keys are off, controls stop naming them and the list marks them off.
// The zoom buttons name +, - and 0 only in their tooltips.
const singleKeyEls = [...document.querySelectorAll('[aria-keyshortcuts], [title]')].filter((el) => el.getAttribute('aria-keyshortcuts')?.length === 1 || / \(.\)$/.test(el.title));
const keyOffs = [...document.querySelectorAll('.keylist .k1 + dd')].map((d) => d.appendChild(Object.assign(document.createElement('span'), { textContent: ' (off)', hidden: true })));
function setSingleKeys(on) {
  singleKeys = on;
  $('singleKeys').checked = on;
  try { localStorage.setItem('pp-single-keys', on ? '1' : '0'); } catch {}
  document.documentElement.classList.toggle('keys-off', !on);
  for (const s of keyOffs) s.hidden = on;
  for (const el of singleKeyEls) {
    if (!el.dataset.key) el.dataset.key = el.getAttribute('aria-keyshortcuts') ?? '';
    if (el.title && !el.dataset.title) el.dataset.title = el.title;
    if (el.dataset.title) el.title = on ? el.dataset.title : el.dataset.title.replace(/ \(.\)$/, '');
    if (on && el.dataset.key) el.setAttribute('aria-keyshortcuts', el.dataset.key);
    else el.removeAttribute('aria-keyshortcuts');
  }
}
$('singleKeys').addEventListener('change', () => setSingleKeys($('singleKeys').checked));
window.addEventListener('storage', (e) => { if (e.key === 'pp-single-keys') setSingleKeys((e.newValue ?? '1') === '1'); });
{ let v = '1'; try { v = localStorage.getItem('pp-single-keys') ?? '1'; } catch {} if (v !== '1') setSingleKeys(false); }
for (const b of document.querySelectorAll('[data-keys]')) b.addEventListener('click', showKeys);
keysDialog.querySelector('[data-close]').addEventListener('click', () => keysDialog.close());
// A click on the backdrop lands on the dialog element itself.
keysDialog.addEventListener('click', (e) => { if (e.target === keysDialog) keysDialog.close(); });

// Inputs that hold no text, so Cmd/Ctrl+Z on them means the marks.
const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file']);

// Keyboard actions are never animated: they are repeated often and should feel instant.
window.addEventListener('keydown', (e) => {
  const t = e.target;
  // A slider has no use for Esc, so Esc there works as from a checkbox.
  const typing = (t instanceof HTMLInputElement && t.type !== 'checkbox' && !(t.type === 'range' && e.key === 'Escape')) || t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement || t.isContentEditable;
  // Cmd/Ctrl+Z undoes; Shift+Cmd/Ctrl+Z and Ctrl+Y redo. Text fields keep them.
  const textEntry = (t instanceof HTMLInputElement && !NOT_TEXT.has(t.type)) || t instanceof HTMLTextAreaElement || t.isContentEditable;
  const k = e.key.toLowerCase();
  const undoKey = (e.metaKey || e.ctrlKey) && !e.altKey && k === 'z';
  const redoY = e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && k === 'y';
  // Not behind an open dialog: the shortcuts or the examples.
  if ((undoKey || redoY) && !textEntry && !e.defaultPrevented && !keysDialog.open && $('gallery').hidden) {
    // A held slider saves its step first, so Undo takes back only the slide.
    endSlide?.();
    if (stepHistory(redoY || e.shiftKey ? 1 : -1)) e.preventDefault();
    return;
  }
  // Leave browser and system shortcuts (Cmd+R, Ctrl+S) and text fields alone.
  // [ and ] need Option or AltGr on some layouts (German), so those pass.
  const brk = (e.key === '[' || e.key === ']') && !e.metaKey && (!e.ctrlKey || e.getModifierState?.('AltGraph'));
  if (e.defaultPrevented || (!brk && (e.metaKey || e.ctrlKey || e.altKey))) return;
  // Delete or Backspace on a slider removes its mark. Text fields keep them.
  const sliderDelete = (e.key === 'Delete' || e.key === 'Backspace') && t instanceof HTMLInputElement && t.type === 'range';
  if (typing && !sliderDelete) return;
  // A slider deletes its own mark, even if the mouse rests on another row.
  const delSel = sliderDelete && t.dataset.kind ? { kind: t.dataset.kind, i: Number(t.dataset.i) } : state.selected;
  if (keysDialog.open) return; // the dialog handles Esc itself
  // With single keys off, only keys that type no character still act here:
  // Esc, the arrows, Delete and Backspace. Undo and redo were handled above.
  if (!singleKeys && e.key.length === 1) return;
  if (e.key === '?') { e.preventDefault(); showKeys(); return; }
  // Caps Lock or Shift should not break the letter shortcuts.
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (!$('gallery').hidden) {
    if (e.key === 'Escape') hideGallery();
    return;
  }
  const quiet = { animate: false };
  // The arrows step the walkthrough only from the notes or with no focus.
  const tourKeys = t === document.body || $('tour').contains(t);
  if (tourStep >= 0 && !state.pending && ui.view === 'home' && tourKeys) {
    if (e.key === 'ArrowRight') { e.preventDefault(); tourNext(false, { refocus: t === document.body }); sayTourStep(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); tourGo(tourStep - 1, false); sayTourStep(); return; }
  }
  if (e.key === 'Escape') {
    if (drag?.kind === 'point') {
      // Picked up from the keyboard and not moved: said too.
      if (drag.keys && !drag.moved) announce(`${markId(drag.hit)} put back.`);
      cancelPointDrag();
      sayHeldTick();
    } else if (state.pending) {
      state.pending = null;
      setHint(null);
      renderLists();
      draw();
      announce('Mark cancelled.');
    } else if (ui.view !== 'home') {
      goHome(quiet);
    } else if (tourStep >= 0) {
      closeTour(false, { refocus: t === document.body });
    } else if (sheet?.enabled && sheet.detent === 'full') {
      sheet.to('half', quiet);
    }
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && ui.mark && delSel && delSel.kind !== 'auto' && Number.isInteger(delSel.i) && !(e.target instanceof HTMLButtonElement) && drag?.kind !== 'point') {
    e.preventDefault();
    if (delSel !== state.selected) select(delSel);
    const id = markId(delSel);
    // From a slider, focus moves on to the next row as the row's × button does.
    const back = listFocus(t, true);
    removeSelected(delSel);
    back();
    announce(`${id} removed.`, true);
  } else if (e.key === '+' || e.key === '=') {
    zoomKey(1.25);
  } else if (e.key === '-') {
    zoomKey(0.8);
  } else if (e.key === '0') {
    fit();
  } else if (key === 's' || key === 'l' || key === 'r') {
    // Elsewhere focus moves to the marking page's title, which says it.
    const onPhoto = t === canvas;
    const mode = MODE_KEYS[key];
    openMark(mode, quiet);
    if (onPhoto && state.img) announce(MODE_SAID[mode]);
  } else if (key === 'p') {
    openDetail('perspective', quiet);
  } else if (key === 'g') {
    openDetail('grain', quiet);
  } else if (key === 'f') {
    openDetail('file', quiet);
  } else if (key === 'e') {
    setSnap(!state.snap);
    // A focused checkbox speaks its own change.
    if (t !== $('snap')) announce(`Snap to edges ${state.snap ? 'on' : 'off'}.`);
  } else if (key === 'n' && ui.mark && state.mode === 'lines') {
    $('newGroup').click();
  } else if ((key === '[' || key === ']') && ui.mark && state.mode === 'lines' && state.groups.length > 1 && drag?.kind !== 'point') {
    const n = state.groups.length;
    state.activeGroup = (state.activeGroup + (key === ']' ? 1 : n - 1)) % n;
    state.pending = null;
    const inRows = $('groups').contains(t);
    renderGroupList();
    syncMarkButtons();
    // Focus on a row moves with the active group, as the rebuilt rows lose it.
    if (inRows) $('groups').children[state.activeGroup]?.querySelector('.gpick')?.focus({ preventScroll: true });
    setLinesHint();
    draw();
    announce(`Group ${state.groups[state.activeGroup].name}.`);
  } else if (key === 'x' && ui.mark) {
    const said = swapSelected();
    if (said) announce(said, true);
  } else if (key === 'a' && ui.mark && state.mode === 'shadow') {
    setShadowKind(state.shadowKind === 'cast' ? 'attached' : 'cast');
    if (!t.closest?.('button[data-kind]')) announce(state.shadowKind === 'attached' ? 'Attached shadow.' : 'Cast shadow.');
  }
});

// What the S, L and R keys open, and what they say when pressed on the photo.
const MODE_KEYS = { s: 'shadow', l: 'lines', r: 'reflect' };
const MODE_SAID = { shadow: 'Shadows.', lines: 'Lines.', reflect: 'Reflections.' };

// ---------- walkthrough ----------

// A guided tour of the sample case. Boxes are in sample-image pixels.
const TOUR = [
  {
    mode: 'shadow', box: null, sel: null,
    title: 'Three things here were altered for the demo',
    text: 'This sample scene was drawn with one light and one camera, then three things were altered on purpose for this demo. The findings already name them. Step through to see how each check catches one. In a real photo, a flag is a lead to look at, not proof.',
  },
  {
    mode: 'shadow', box: null, sel: { kind: 'shadow', i: 3 },
    title: 'Shadows',
    text: 'Each faint wedge is where the light could be, judged from one post and its shadow. S1, S2, S3 and S5 agree on a light far to the upper right. S4 cannot: that post was lit from the left. S3 and S5 are red only because, together with S4, they make the contradiction.',
  },
  {
    mode: 'lines', box: [250, 600, 1600, 1000], sel: { kind: 'line', g: 2, i: 0 },
    title: 'Perspective',
    text: 'Paving joints (groups A and B) and painted lines (group D) are on the ground, so the points their lines run towards (vanishing points) sit on one horizon. The crate edges C1 to C3 meet far above it: the crate was drawn from another camera.',
  },
  {
    mode: 'reflect', box: [60, 440, 560, 570], sel: { kind: 'refl', i: 3 },
    title: 'Reflections',
    text: 'In still water each reflection lies straight below its object, so every object-to-reflection line points the same way. R4 is slanted: that reflection was moved.',
  },
  {
    mode: 'shadow', box: null, sel: null,
    title: 'Your turn',
    text: 'Open your own photo and add at least three marks per check. Choose points you can place exactly. Where a shadow is soft or a reflection is blurred, slide that mark\u2019s tolerance to the right.',
  },
];
let steps = TOUR; // the walkthrough, or one case's notes
let stepsMeta = { label: 'Walkthrough', credit: null };
let tourStep = -1;
let pendingTour = false;
let pendingTourFocus = null; // where the gallery put focus back, if it did

/** The view that frames a padded box of the photo. `full`: the visible stage;
 * `buttons`: button rects over it; `content`: marks and light point in photo
 * px, kept `margin` screen px clear of the buttons.
 *  1. Scale to fit the box (down to half when it reaches past the photo).
 *  2. Centre the box; pan only so content larger than the screen covers it
 *     and smaller content stays whole.
 *  3. Nudge content out from under buttons by the smallest move keeping 2.
 *  4. Also try smaller, larger and cover scales; the first with
 *     no empty canvas wins, else the least, dropping 2 before covering a mark. */
function frameBox([x0, y0, x1, y1], vr, pad, fitS, w, h, full = vr, content = null, buttons = null, margin = null) {
  const btns = buttons || (vr.x + vr.w < full.x + full.w - 0.5
    ? [{ x0: vr.x + vr.w, y0: full.y, x1: full.x + full.w, y1: full.y + full.h }]
    : []);
  const items = content && content.length ? content : [[x0, y0, x1, y1]];
  const m = margin || { l: 0, t: 0, r: 0, b: 0 };
  // The content: the photo and the box together.
  const E = [Math.min(0, x0), Math.min(0, y0), Math.max(w, x1), Math.max(h, y1)];
  const boxS = Math.min((full.w - pad * 2) / (x1 - x0), (full.h - pad * 2) / (y1 - y0));
  const outside = x0 < 0 || y0 < 0 || x1 > w || y1 > h;
  const floor = outside ? Math.min(fitS, Math.max(fitS * 0.5, boxS)) : fitS;
  const s0 = Math.max(floor, Math.min(4, fitS * 2.4, boxS));
  const clamp = (t, lo, hi) => Math.min(hi, Math.max(lo, t));
  // Per axis (box b0..b1, content e0..e1, visible f0..f0+fl): the centred pan
  // and the range rule 2 allows.
  const axis = (s, b0, b1, e0, e1, n, f0, fl) => {
    const a = f0 + fl - e1 * s;
    const b = f0 - e0 * s;
    // A box too long even at the floor centres on its part on the photo.
    const long = (b1 - b0) * s > fl - pad * 2 + 0.5;
    const [c0, c1] = long ? [Math.max(0, b0), Math.min(n, b1)] : [b0, b1];
    const t = a >= b
      ? clamp(f0 + fl / 2 - ((e0 + e1) / 2) * s, b, a)
      : clamp(f0 + fl / 2 - ((c0 + c1) / 2) * s, a, b);
    return { t, lo: Math.min(a, b), hi: Math.max(a, b) };
  };
  const at = (s) => [axis(s, x0, x1, E[0], E[2], w, full.x, full.w), axis(s, y0, y1, E[1], E[3], h, full.y, full.h)];
  // Content rects on screen under a pan, dot and label margin included.
  const rects = (s, tx, ty) => items.map(([a0, a1, a2, a3]) => [a0 * s + tx - m.l, a1 * s + ty - m.t, a2 * s + tx + m.r, a3 * s + ty + m.b]);
  const hits = (r, q) => r[0] < q.x1 && r[2] > q.x0 && r[1] < q.y1 && r[3] > q.y0;
  // On screen, with up to `d` of the margin sticking out.
  const SLACK = 0.5;
  const within = (r, d) => r[0] + d.l >= full.x - SLACK && r[1] + d.t >= full.y - SLACK &&
    r[2] - d.r <= full.x + full.w + SLACK && r[3] - d.b <= full.y + full.h + SLACK;
  // The room a dot needs from each screen edge, capped by the photo's margin.
  const room = (s) => items.map(([a0, a1, a2, a3]) => {
    const l = Math.min(m.l, Math.max(0, (a0 - E[0]) * s));
    const t = Math.min(m.t, m.b, Math.max(0, (a1 - E[1]) * s));
    const r = Math.min(m.r, m.l, Math.max(0, (E[2] - a2) * s));
    const b = Math.min(m.b, Math.max(0, (E[3] - a3) * s));
    return { l: m.l - l, t: m.t - t, r: m.r - r, b: m.b - b };
  });
  // The least move within rule 2 that shows every mark and dot, or null.
  const panOnScreen = (s, X, Y) => {
    const dots = room(s);
    let [xlo, xhi, ylo, yhi] = [X.lo, X.hi, Y.lo, Y.hi];
    items.forEach(([a0, a1, a2, a3], i) => {
      const d = dots[i];
      xlo = Math.max(xlo, full.x - SLACK + m.l - d.l - a0 * s);
      xhi = Math.min(xhi, full.x + full.w + SLACK - m.r + d.r - a2 * s);
      ylo = Math.max(ylo, full.y - SLACK + m.t - d.t - a1 * s);
      yhi = Math.min(yhi, full.y + full.h + SLACK - m.b + d.b - a3 * s);
    });
    if (xlo > xhi || ylo > yhi) return null;
    return [{ ...X, t: clamp(X.t, xlo, xhi) }, { ...Y, t: clamp(Y.t, ylo, yhi) }];
  };
  // The smallest move (anywhere if `free`) that clears every button and keeps
  // visible marks visible, or null.
  const clear = (s, X, Y, free) => {
    const rs = rects(s, X.t, Y.t);
    if (!rs.some((r) => btns.some((q) => hits(r, q)))) return { tx: X.t, ty: Y.t };
    const shown = rs.map((r) => within(r, m));
    const dots = room(s);
    const dxs = [0];
    const dys = [0];
    for (const r of rs) {
      for (const q of btns) {
        dxs.push(q.x0 - r[2], q.x1 - r[0]);
        dys.push(q.y0 - r[3], q.y1 - r[1]);
      }
    }
    let best = null;
    for (const dx of dxs) {
      for (const dy of dys) {
        const d = Math.hypot(dx, dy);
        if (best && d >= best.d) continue;
        const tx = X.t + dx;
        const ty = Y.t + dy;
        if (!free && (tx < X.lo - 1e-6 || tx > X.hi + 1e-6 || ty < Y.lo - 1e-6 || ty > Y.hi + 1e-6)) continue;
        const moved = rects(s, tx, ty);
        if (moved.some((r, i) => (shown[i] && !within(r, dots[i])) || btns.some((q) => hits(r, q)))) continue;
        best = { tx, ty, d };
      }
    }
    return best && { tx: best.tx, ty: best.ty };
  };
  // The fit scale, up to two smaller steps, then one larger if the unpadded box fits.
  const scales = [s0];
  while (scales.length < 3 && scales[scales.length - 1] * 0.9 >= floor - 1e-9) scales.push(scales[scales.length - 1] * 0.9);
  const tight = Math.min(4, fitS * 2.4, full.w / (x1 - x0), full.h / (y1 - y0));
  if (s0 / 0.9 <= tight + 1e-9) scales.push(s0 / 0.9);
  // A photo leaving empty canvas may zoom to cover the screen if every mark stays shown.
  const cover = Math.min(4, Math.max(full.w / (E[2] - E[0]), full.h / (E[3] - E[1])));
  if (cover > s0 + 1e-9 && !scales.some((s) => Math.abs(s - cover) < 1e-9)) scales.push(cover);
  // Empty canvas on screen beyond the content, in square pixels.
  const empty = (s, tx, ty) => {
    const cw = Math.max(0, Math.min(full.x + full.w, E[2] * s + tx) - Math.max(full.x, E[0] * s + tx));
    const ch = Math.max(0, Math.min(full.y + full.h, E[3] * s + ty) - Math.max(full.y, E[1] * s + ty));
    return full.w * full.h - cw * ch;
  };
  let best = null;
  for (const free of [false, true]) {
    for (const s of scales) {
      // Clearing the buttons keeps marks on screen that were (see clear()).
      const XY = s === cover ? panOnScreen(s, ...at(s)) : at(s);
      const p = XY && clear(s, ...XY, free);
      if (!p) continue;
      const e = empty(s, p.tx, p.ty);
      if (e < 1) return { scale: s, tx: p.tx, ty: p.ty };
      if (!best || e < best.e - 1) best = { scale: s, tx: p.tx, ty: p.ty, e };
    }
  }
  if (best) return { scale: best.scale, tx: best.tx, ty: best.ty };
  const [X, Y] = at(s0);
  return { scale: s0, tx: X.t, ty: Y.t };
}

// A finding's marks in its box as photo-px rects, light area corners included.
function framingContent(box) {
  const [x0, y0, x1, y1] = box;
  const pts = [];
  for (const k of state.constraints) pts.push(...(k.type === 'attached' ? [k.p, k.n] : [k.s, k.o]));
  // Line and reflection labels stand at the middle of their line.
  const seg = (sg) => pts.push(sg.a, sg.b, sg.a && sg.b ? { x: (sg.a.x + sg.b.x) / 2, y: (sg.a.y + sg.b.y) / 2 } : null);
  for (const g of state.groups) g.segments.forEach(seg);
  state.reflections.forEach(seg);
  const sr = state.shadowResult;
  const light = sr?.consistent && state.constraints.length >= 2 ? shadowLightPoint(sr) : null;
  if (light) pts.push(light);
  const tol = 1;
  const inBox = pts.filter((p) => p && p.x >= x0 - tol && p.x <= x1 + tol && p.y >= y0 - tol && p.y <= y1 + tol);
  // The light area's corners near its nearest point count too.
  if (light && inBox.includes(light)) {
    const near = 0.25 * Math.max(x1 - x0, y1 - y0);
    // Every piece of the area: the light point may lie on any of them.
    const front = sr.front?.length;
    const pieces = (front ? sr.frontAll : sr.behindAll) || [(front ? sr.front : sr.behind) || []];
    for (const piece of pieces) {
      for (const p of piece) if (Math.hypot(p.x - light.x, p.y - light.y) <= near) inBox.push(p);
    }
  }
  return inBox.length ? inBox.map((p) => [p.x, p.y, p.x, p.y]) : [box];
}

// The zoom group and the undo group, each where it stands over the stage.
function buttonRects(r) {
  const out = [];
  for (const el of stage.querySelectorAll('.zoom')) {
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    out.push({ x0: b.left - r.left - 4, y0: b.top - r.top - 4, x1: b.right - r.left + 4, y1: b.bottom - r.top + 4 });
  }
  return out;
}

function zoomToBox(box, animate = true) {
  if (!box) { fitView(animate); return; }
  const r = stageRect();
  const pad = r.width < 600 ? 20 : 40;
  autoFit = false;
  framedBox = box;
  // Labels sit up-right of their point and flip left at visibleRect()'s edge
  // (tag()); on desktop the label's width stays clear.
  const margin = { l: 10, t: 22, r: sheet?.enabled ? 10 : 48, b: 10 };
  const full = visibleRect(false);
  const t = frameBox(padBox(box, false), full, pad, fitTarget().scale, state.w, state.h, full,
    framingContent(box), buttonRects(r), margin);
  animateViewTo(t, animate);
}

let tourApplied = false; // whether the current step is shown on the photo

function checkForMode(mode) {
  if (mode === 'lines') return state.groups.some((g) => g.segments.length) ? 'lines' : 'perspective';
  return MODE_CHECK[mode] || null;
}

/** Show a walkthrough step (or a case's notes) on the photo. */
function tourGo(i, animate = true) {
  tourStep = Math.max(0, Math.min(steps.length - 1, i));
  tourApplied = true;
  const st = steps[tourStep];
  if (ui.view !== 'home') showView('home', { animate: false });
  setMarking(false);
  ui.check = null;
  if (st.sel?.kind === 'line') state.activeGroup = st.sel.g;
  state.mode = st.mode;
  state.selected = st.sel;
  ui.focus = { check: checkForMode(st.mode), box: st.box || null, tour: true };
  // Back is disabled on the first step; focus on it moves on to Next.
  const onBack = tourStep === 0 && document.activeElement === $('tourBack');
  renderTour();
  if (onBack) $('tourNext').focus({ preventScroll: true });
  // A sheet raised to full comes down to half so the photo shows.
  if (sheet?.enabled && sheet.detent === 'full') sheet.to('half', { animate });
  if (st.box) zoomToBox(st.box, animate);
  else fitView(animate);
  labelCanvas();
  draw();
}

/** Back to the calm photo, keeping the notes open. */
function tourHide(animate = true) {
  tourApplied = false;
  if (ui.focus?.tour) ui.focus = null;
  state.selected = null;
  renderTour();
  fitView(animate);
  labelCanvas();
  draw();
}

function closeTour(animate = true, { refocus = false } = {}) {
  const was = tourStep >= 0;
  // Focus in the notes would be lost as they hide.
  const held = was && (refocus || $('tour').contains(document.activeElement));
  tourStep = -1;
  if (ui.focus?.tour) {
    ui.focus = null;
    state.selected = null;
    if (was) fitView(animate);
  }
  tourApplied = false;
  renderTour();
  labelCanvas();
  draw();
  if (held) {
    focusAfterTour();
    announce(`${stepsMeta.label} closed.`);
  }
}

// After the notes close, focus goes to the first finding, heading or summary;
// at the lowest detent, to the grip.
function focusAfterTour() {
  const cards = $('cards');
  let el = cards.hidden ? null : cards.querySelector('button.card');
  if (!el) el = $('h-cards').hidden ? $('sumTitle') : $('h-cards');
  if (el && !(el instanceof HTMLButtonElement) && !el.hasAttribute('tabindex')) el.tabIndex = -1;
  if (!el || el.closest('[hidden], [inert]')) el = $('grip');
  if (el && !el.closest('[hidden], [inert]')) el.focus();
}

/** Say the step the arrow keys moved to, and bring the notes into view. */
function sayTourStep({ scroll = true } = {}) {
  if (tourStep < 0) return; // the last step closed them, which says so
  const st = steps[tourStep];
  if (steps.length > 1) announce(`${tourStep + 1} of ${steps.length}. ${st.title}`);
  else announce(tourApplied ? 'The marks are shown on the photo.' : 'Showing the whole photo.');
  if (scroll) $('tour').scrollIntoView({ block: 'nearest' });
}

// A walkthrough opening with a new photo takes focus only if focus was lost or
// went back to the Examples button as the gallery closed (`back`).
function offerTour(back) {
  const a = document.activeElement;
  const lost = !a || a === document.body || (back && a === back) || !!a.closest?.('[hidden], [inert]');
  if (lost) {
    let el = $('tourTitle');
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
    if (el.closest('[inert]')) el = $('grip');
    if (el && !el.closest('[hidden], [inert]')) el.focus();
  }
  announce(`${stepsMeta.label} open.`);
}

function renderTour() {
  const el = $('tour');
  el.hidden = tourStep < 0;
  if (tourStep < 0) return;
  const st = steps[tourStep];
  const multi = steps.length > 1;
  $('tourLabel').textContent = stepsMeta.label;
  $('tourCount').textContent = multi ? `${tourStep + 1} of ${steps.length}` : '';
  $('tourBack').hidden = !multi;
  $('tourActs').hidden = !stepsMeta.original;
  const credit = $('tourCredit');
  credit.hidden = !stepsMeta.credit;
  credit.textContent = '';
  if (stepsMeta.credit) {
    const c = stepsMeta.credit;
    if (c.href) {
      const a = document.createElement('a');
      a.href = c.href;
      a.textContent = c.text;
      a.target = '_blank';
      a.rel = 'noopener';
      // Said, not shown: the link leaves the notes for a new tab.
      a.append(Object.assign(document.createElement('span'), { className: 'vh', textContent: ' (opens in a new tab)' }));
      credit.append(a, ', via Wikimedia Commons');
    } else credit.textContent = c.text;
  }
  $('tourTitle').textContent = st.title;
  const body = $('tourText');
  body.textContent = '';
  // A case opens on the calm photo, so notes say first where named marks are.
  if (!multi && !tourApplied && MARKED_NOTE.has(st.mode)) body.append(NOTES_UNSHOWN + ' ');
  appendWithIds(body, st.text);
  renderTourStale();
  $('tourBack').disabled = tourStep === 0;
  const next = $('tourNext');
  if (!multi) next.textContent = tourApplied ? 'Show whole photo' : 'Show on photo';
  else if (!tourApplied && tourStep === 0) next.textContent = 'Start';
  else next.textContent = walkthroughEnd() ? 'Open a photo' : tourStep === steps.length - 1 ? 'Done' : 'Next';
}

// The last step, "Your turn", leads to the user's own photo.
function walkthroughEnd() {
  return steps === TOUR && tourStep === TOUR.length - 1;
}

// Notes describe the example's own marks; once changed, they say so.
const STALE_NOTE = 'You’ve changed the marks since these notes were written.';
function renderTourStale() {
  const body = $('tourText');
  let p = body.parentNode.querySelector('.notes-stale');
  // Not baseMarks: loading or saving an analysis moves those.
  const stale = tourStep >= 0 && !!state.img && marksKey() !== state.notesMarks;
  if (!stale) { p?.remove(); return; }
  if (p) return;
  p = document.createElement('p');
  p.className = 'notes-text notes-stale';
  p.style.marginTop = '8px';
  const em = document.createElement('em');
  em.textContent = STALE_NOTE;
  p.append(em);
  body.after(p);
}

// The checks whose case notes name marks (S1, group A, R1).
const MARKED_NOTE = new Set(['shadow', 'lines', 'reflect']);
const NOTES_UNSHOWN = 'Show on photo draws the marks named here.';

// `opts` reaches closeTour when the last step closes the notes.
function tourNext(animate, opts) {
  if (steps.length === 1) { tourApplied ? tourHide(animate) : tourGo(0, animate); return; }
  if (tourStep === steps.length - 1 && tourApplied) { closeTour(animate, opts); return; }
  tourGo(tourApplied ? tourStep + 1 : tourStep === 0 ? 1 : tourStep, animate);
}

// ---------- export ----------

const RANK = { bad: 0, lead: 1, ok: 2, info: 3 };

/** The image with the given checks' overlays, sized for the report. Marks are
 * drawn as on a photo about 520 px wide (z), readable on a phone. */
function renderFigure(show) {
  // A camera spring still running would keep writing to the view this replaces.
  stopViewAnim();
  // Capped by area (Safari, about 16.7 MP) and long side (32,767 px in Chrome and Firefox).
  const kw = reportMod.FIGURE_WIDTH / state.w;
  const k = Math.min(kw * fitCanvas(state.w * kw, state.h * kw).scale, MAX_CANVAS_SIDE / Math.max(state.w, state.h));
  const fw = Math.max(1, Math.round(state.w * k));
  const fh = Math.max(1, Math.round(state.h * k));
  const cv = document.createElement('canvas');
  cv.width = fw;
  cv.height = fh;
  // iOS gives no context once the page's canvas memory is used up. Fail here,
  // before the screen's own context is swapped out, or every later frame throws.
  const figCtx = cv.getContext('2d');
  if (!figCtx) {
    releaseCanvas(cv);
    throw new Error('No canvas for the report figure');
  }
  const saved = { ctx, view: { ...state.view }, sel: state.selected, hover: state.hover, pending: state.pending, tagBounds, tagArea };
  ctx = figCtx;
  const z = Math.max(1, fw / 520);
  ctx.scale(z, z);
  state.view = { scale: k / z, tx: 0, ty: 0 };
  rectOverride = { width: fw / z, height: fh / z, left: 0, top: 0 };
  state.selected = null;
  state.hover = null;
  state.pending = null;
  // Labels flip at the figure's own edges (visibleRect() under rectOverride).
  tagBounds = { x: 0, y: 0, w: fw / z, h: fh / z };
  tagArea = null;
  try {
    // As on screen: labels wait for every mark, then are placed clear of each other.
    tagQueue = [];
    // Smooth when scaling down; enlarged more than 2x, pixels stay sharp.
    ctx.imageSmoothingEnabled = k <= 2;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photoFor(fw), 0, 0, fw / z, fh / z);
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 1;
    if (show.has('perspective')) drawAuto();
    if (show.has('perspective') || show.has('regions')) drawRegions();
    if (show.has('shadows')) drawShadows();
    if (show.has('lines')) drawLines();
    if (show.has('reflections')) drawReflections();
    placeLabels();
  } finally {
    tagQueue = null;
    ctx = saved.ctx;
    state.view = saved.view;
    rectOverride = null;
    state.selected = saved.sel;
    state.hover = saved.hover;
    state.pending = saved.pending;
    tagArea = saved.tagArea;
    tagBounds = saved.tagBounds;
  }
  return cv;
}

/** What a built report shows, to tell later whether it still matches the
 * screen. A copy kept for a second Share tap goes out only while this is
 * unchanged (sameReport). */
function reportKey(cards, summary) {
  return {
    img: state.img,
    run: state.fileRun,
    auto: state.auto,
    text: JSON.stringify([
      marksKey(), state.groups.map((g) => [g.name, g.color]), state.name, state.w, state.h,
      ai.status, ai.score, summary.status, summary.title, summary.sub, summary.print,
      reportMod.reportFindings(cards), cards.map((c) => (c.items || []).map((it) => [it.key, it.status, it.box || null])),
    ]),
  };
}

/** Whether a report built under key `k` still shows what the screen does. */
function sameReport(k) {
  if (!k || k.img !== state.img || k.run !== state.fileRun || k.auto !== state.auto || state.auto?.running) return false;
  const { items, cards } = cardsModel();
  return reportKey(cards, summaryOf(items)).text === k.text;
}

/** The report page as a PNG blob, with its file name and headline. */
async function buildReport() {
  const img = state.img;
  const name = state.name;
  const { renderReport, figureChecks, baseName } = reportMod;
  const run = state.fileRun;
  const hash = await state.hashPromise;
  // Another photo opened meanwhile: its findings must not go under this hash.
  if (run !== state.fileRun || img !== state.img || checking()) return null;
  const { items, cards } = cardsModel();
  const summary = summaryOf(items);
  const key = reportKey(cards, summary);
  const figure = renderFigure(figureChecks(cards));
  // The page canvas comes after the large figure, so on iOS it is the one most
  // likely to get no context once canvas memory runs out. Free the figure even
  // then: left to the collector it keeps that memory taken, and every later
  // save fails the same way.
  let page;
  try {
    page = renderReport(figure, {
      name,
      w: state.w,
      h: state.h,
      hash,
      cards,
      ids: currentIds(),
      summary,
      date: `${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`,
      version: APP_VERSION,
    });
  } finally {
    releaseCanvas(figure);
  }
  const blob = await new Promise((resolve) => page.toBlob(resolve, 'image/png'));
  releaseCanvas(page);
  // Another photo opened while it encoded: the caller says it could not be made.
  if (!blob || img !== state.img) return null;
  return { img, blob, filename: `${baseName(name)}-photo-physics-report.png`, headline: summary.title, at: Date.now(), key };
}

// Building takes about a second; a second press meanwhile does nothing.
let savingReport = false;
async function exportReport() {
  if (!state.img || savingReport) return;
  // Mid-pass the cards are half filled in.
  if (checking()) { setHint('Wait for the checks to finish, then save the report.'); return; }
  savingReport = true;
  const row = $('expPng');
  const title = row.querySelector('.row-title');
  const label = title?.textContent;
  row.setAttribute('aria-busy', 'true');
  if (title) title.textContent = 'Saving report…';
  try {
    const r = await buildReport();
    if (!r) { setHint('The report could not be created.'); return; }
    reportMod.download(r.blob, r.filename);
    setHint('Report saved as a picture in your downloads. It lists what was and wasn\u2019t checked.');
  } catch {
    setHint('The report could not be created.');
  } finally {
    savingReport = false;
    row.removeAttribute('aria-busy');
    if (title) title.textContent = label;
  }
}

// ---------- share ----------
// Share sends the report PNG to the system share sheet where files can be shared.

/** Whether this browser's share sheet takes a PNG file. */
function canShareFiles() {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
      && navigator.canShare({ files: [new File([new Uint8Array(1)], 'report.png', { type: 'image/png' })] });
  } catch {
    return false;
  }
}

// A report built for a share the browser refused (no fresh tap); the next
// tap shares it unless the screen changed.
let readyShare = null;
let sharing = false;

async function shareReport() {
  if (!state.img || sharing) return;
  if (checking()) { setHint('Wait for the checks to finish, then share the report.'); return; }
  sharing = true;
  try {
    let r = readyShare && readyShare.img === state.img && Date.now() - readyShare.at < 30000 && sameReport(readyShare.key) ? readyShare : null;
    readyShare = null;
    if (!r) r = await buildReport();
    if (!r) { setHint('The report could not be created.'); return; }
    // Only the file: WebKit drops it, or "Save Image", when text or a title comes too.
    const data = { files: [new File([r.blob], r.filename, { type: 'image/png' })] };
    if (!navigator.canShare?.(data)) {
      reportMod.download(r.blob, r.filename);
      setHint('This browser could not share the report, so it was saved instead.');
      return;
    }
    try {
      await navigator.share(data);
    } catch (e) {
      if (e?.name === 'AbortError') return; // the user closed the share sheet
      if (e?.name === 'NotAllowedError') {
        readyShare = r;
        setHint('The report is ready. Choose Share again to send it.');
        return;
      }
      throw e;
    }
  } catch {
    setHint('The report could not be shared. Save report still works.');
  } finally {
    sharing = false;
  }
}

// ---------- copy as text ----------
// The report as plain text (src/report.js); without a clipboard, a .txt file.

/** The report's meta, as buildReport passes it to renderReport. */
function reportTextFor(hash) {
  const { items, cards } = cardsModel();
  return reportMod.reportText({
    name: state.name,
    w: state.w,
    h: state.h,
    hash,
    cards,
    summary: summaryOf(items),
    date: `${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`,
    version: APP_VERSION,
    location: Number.isFinite(state.file?.exif?.gps?.lat) ? metaMod.gpsText(state.file.exif.gps) : null,
  });
}

let copyingText = false;
async function copyReportText() {
  if (!state.img || copyingText) return;
  if (checking()) { setHint('Wait for the checks to finish, then copy the report.'); return; }
  copyingText = true;
  try {
    const run = state.fileRun;
        // Safari allows clipboard writes only during the tap.
    const hash = state.hashDone ? state.hash : await state.hashPromise;
    if (run !== state.fileRun) { setHint('The photo changed before the report was copied. Copy it again.'); return; }
    if (checking()) { setHint('Wait for the checks to finish, then copy the report.'); return; }
    const text = reportTextFor(hash);
    try {
      if (typeof navigator.clipboard?.writeText !== 'function') throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      setHint('Report copied as text. Paste it into your write-up.');
    } catch {
      reportMod.download(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${reportMod.baseName(state.name)}-photo-physics-report.txt`);
      setHint('This browser could not copy the text, so it was saved as a text file instead.');
    }
  } catch {
    setHint('The report could not be created.');
  } finally {
    copyingText = false;
  }
}

async function exportAnalysis() {
  if (!state.img) return;
  const run = state.fileRun;
  const hash = await state.hashPromise;
  // Another photo opened meanwhile.
  if (run !== state.fileRun) {
    setHint('The photo changed before the analysis was saved. Save it again.');
    return;
  }
  const { serialize, download, baseName } = reportMod;
  // Ticks on detected groups, or an opened analysis's ticks still waiting.
  const autoGround = state.auto?.groups ? state.auto.groups.filter((g) => g.flat && !g.vertical && g.vph).map((g) => ({ name: g.name, vph: g.vph }))
    : state.autoPending;
  const data = serialize({ name: state.name, w: state.w, h: state.h, hash, constraints: state.constraints, groups: state.groups, reflections: state.reflections, autoGround });
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `${baseName(state.name)}-analysis.json`);
  // Saved marks no longer hold the wordmark or update pill.
  state.baseMarks = marksKey();
  setHint('Analysis saved. Open the same photo later, then Open a saved analysis.');
}

/** A saved analysis scaled by sx and sy; null past MAX_COORD (report.js). */
function scalePreset(preset, sx, sy) {
  let far = false;
  const sc = (p) => {
    const q = { x: p.x * sx, y: p.y * sy };
    if (!(Math.abs(q.x) <= 1e6 && Math.abs(q.y) <= 1e6)) far = true;
    return q;
  };
  const out = {
    ...preset,
    shadows: preset.shadows.map((k) => (k.type === 'attached' ? { ...k, p: sc(k.p), n: sc(k.n) } : { ...k, s: sc(k.s), o: sc(k.o) })),
    groups: preset.groups.map((g) => ({ ...g, segments: g.segments.map((sg) => ({ ...sg, a: sc(sg.a), b: sc(sg.b) })) })),
    reflections: preset.reflections.map((r) => ({ ...r, a: sc(r.a), b: sc(r.b) })),
  };
  return far ? null : out;
}

async function loadAnalysisFile(file) {
  // Only the newest pick counts, and only on the photo it was picked for.
  const pick = ++state.anaRun;
  let run = state.fileRun;
  // With no photo open the file is read now and kept until one opens.
  const held = !state.img;
  // The newest pick replaces one still kept for the next photo.
  state.pendingAnalysis = null;
  // A real analysis is a few kB; a huge file is not read at all.
  if (file.size > 5 * 1024 * 1024) {
    setHint('That file is too large to be a Photo Physics analysis (over 5 MB), so it was not read.');
    return;
  }
  // The user's photo is still opening: keep the file but read it now.
  if (held && settledSeq !== loadSeq && state.loadingOwn) state.pendingAnalysis = file;
  // The summary waits for the marks: an unmarked result is never shown or said.
  let hold = !held && state.auto && (state.auto.running || summaryHold?.analysis === run) ? { analysis: run } : null;
  if (hold) holdSummary(hold);
  // Not applied: release the summary (unless a newer pick holds it).
  const letGo = () => {
    if (!hold) return;
    releaseSummary(hold);
    if (run === state.fileRun) analyze();
  };
  let preset;
  try {
    // A module that did not arrive is not the file's fault.
    const report = held ? await loadReport().catch(() => { throw new Error(MODULE_ERROR); }) : reportMod;
    const text = await file.text();
    // JSON.parse takes hundreds of MB on arrays nested millions deep; an analysis nests 6.
    for (let i = 0, d = 0, q, c; c = text[i]; i++) {
      if (q) { if (c == '\\') i++; else if (c == '"') q = 0; } else if (c == '"') q = 1;
      else if (c == '[' || c == '{') { if (++d > 64) throw new Error('That file is not a Photo Physics analysis.'); } else d -= c == ']' || c == '}';
    }
    preset = report.parseAnalysis(JSON.parse(text));
  } catch (err) {
    if (state.pendingAnalysis === file) state.pendingAnalysis = null;
    letGo();
    if (pick !== state.anaRun) return;
    // Only parseAnalysis's plain Errors are for the user.
    setHint(err instanceof SyntaxError ? 'That file is not valid JSON.'
      : err?.constructor === Error && err.message ? err.message
        : 'That file could not be read as a Photo Physics analysis.');
    return;
  }
  if (pick !== state.anaRun) { letGo(); return; }
  if (held) {
    // loadImage hands it back once the user's next photo has opened.
    if (!state.img || settledSeq !== loadSeq || !state.loadingOwn) {
      state.pendingAnalysis = file;
      // While the user's first photo is on its way, it is applied without a word.
      if (settledSeq !== loadSeq && state.loadingOwn) return;
      const name = preset.image?.name ? clipText(cleanText(preset.image.name).trim(), 48) : '';
      setHint(`Analysis kept. Now open the photo it was made on${name ? `: ${isolate(name)}` : ''}.`);
      return;
    }
    // A photo opened while the file was read: it goes on that one.
    run = state.fileRun;
    if (state.auto?.running) holdSummary(hold = { analysis: run });
  }
  const hash = await state.hashPromise;
  if (pick !== state.anaRun) { letGo(); return; }
  // A photo that opened, or is still opening, would take the marks or wipe them.
  if (run !== state.fileRun || settledSeq !== loadSeq) {
    letGo();
    setHint('The photo changed while the analysis was read, so it was not applied. Load it again on its own photo.');
    return;
  }
  // The same photo at another size: marks are scaled to it. Another shape, or
  // the fingerprinted file itself, keeps them as saved.
  const from = preset.image || {};
  const sx = state.w / from.width, sy = state.h / from.height;
  const same = !!(from.sha256 && hash && from.sha256 === hash);
  let scaled = !same && sx >= 0.01 && sx <= 100 && sy > 0 && (sx !== 1 || sy !== 1) && Math.abs(sx / sy - 1) < 0.01;
  if (scaled) {
    const s = scalePreset(preset, sx, sy);
    if (s) preset = s;
    else scaled = false;
  }
  // One history step. A point drag holds an index into the old marks: cancel it first.
  cancelPointDrag();
  const before = takeMarks();
  applyMarks(preset);
  // Saved ticks go on when the detection finishes, within this step.
  const tickNote = state.auto?.groups ? applyAutoTicks() : '';
  state.baseMarks = marksKey();
  // Marking lines needs an active group.
  if (state.mode === 'lines' && !state.groups.length) addGroup();
  state.activeGroup = 0;
  state.selected = null;
  state.pending = null;
  commit(before, 'analysis loaded');
  if (hold) releaseSummary(hold);
  markQuiet = true;
  try { analyze(); } finally { markQuiet = false; }
  // A match is claimed only if the fingerprint or size was compared.
  const img = preset.image || {};
  const name = img.name ? clipText(cleanText(img.name).trim(), 48) : '';
  const named = name ? ` (${isolate(name)})` : '';
  const check = 'Check that the marks line up.';
  let msg;
  if (file.kept) {
    // From the Restore pill (src/keep.js): no file was opened, and it was only
    // offered because the fingerprint matched.
    msg = 'Your marks from earlier are back. Undo takes them away again.';
  } else if (scaled) {
    msg = `Analysis loaded. It was made on a copy of another size${named}, so its marks were scaled to this one. ${check}`;
  } else if (img.sha256 && hash) {
    // The same file at another size, e.g. turned by its EXIF orientation in one browser only.
    msg = img.sha256 !== hash ? `Analysis loaded, but it was made on a different file${named}. ${check}`
      : img.width && img.height && (img.width !== state.w || img.height !== state.h) ? `Analysis loaded. The file matches, but the analysis was saved with the photo at another size (it may be turned). ${check}`
        : 'Analysis loaded. The file matches.';
  } else if (img.width && img.height) {
    msg = img.width === state.w && img.height === state.h ? 'Analysis loaded. The photo size matches.'
      : `Analysis loaded, but it was made on a photo of another size${named}. ${check}`;
  } else {
    msg = `Analysis loaded. ${name ? `It was made on ${isolate(name)}, but gives no size or fingerprint to compare` : 'It does not say which photo it was made on'}. ${check}`;
  }
  // Read out, the tick note is cut to its gist; the hint keeps it whole.
  const tickSaid = tickMissed === 1 ? 'One On ground tick matches no group found and is not ticked.'
    : `${tickMissed} On ground ticks match no group found and are not ticked.`;
  setHint(tickNote ? `${msg} ${tickNote}` : msg, tickNote ? `${msg} ${tickSaid}` : '');
}

/** Put saved On ground ticks on detected groups, matched by vanishing
 * direction. Returns a sentence naming unmatched ticks, or ''. */
let tickMissed = 0; // how many ticks the last applyAutoTicks left off
function applyAutoTicks() {
  const saved = state.autoPending;
  state.autoPending = null;
  const groups = state.auto?.groups;
  tickMissed = 0;
  if (!saved || !groups) return '';
  const { ticks, missed } = reportMod.matchAutoTicks(saved, groups);
  groups.forEach((g, i) => { g.flat = ticks.includes(i); });
  tickMissed = missed.length;
  if (!missed.length) return '';
  // Each name once, and only a few: a long list says no more than the count.
  const named = [...new Set(missed.filter((t) => t.name).map((t) => t.name))];
  const one = missed.length === 1;
  const which = missed.every((t) => t.name) && named.length <= 5 ? ` on ${joinList(named)}` : '';
  // Ticks kept over Detect again were never saved.
  const word = missed.every((t) => t.kept) ? '' : 'saved ';
  return one
    ? `The ${word}On ground tick${which} matches none of the line groups found this time, so it is not ticked. Tick the group again if it is still there.`
    : `${missed.length} ${word}On ground ticks${which} match none of the line groups found this time, so they are not ticked. Tick the groups again if they are still there.`;
}

// ---------- AI signal (experimental) ----------
// Two trained models score the image (src/detector.js). After the user's
// first run it runs after every automatic pass.


function resetAi(img) {
  // An older photo's check still running is given up on, so this photo never
  // waits for a result nobody will see; the worker keeps its models.
  if (ai.running && ai.img !== img) loadDetector().then((d) => d.cancelAiSignal?.(), () => {});
  // Only the latest reset's answer counts.
  const ask = ++ai.ask;
  ai.img = img;
  ai.status = 'idle';
  ai.score = null;
  ai.threshold = null;
  ai.flagged = false;
  ai.error = '';
  ai.stage = '';
  ai.timing = '';
  ai.note = '';
  ai.dataAsk = '';
  renderAiCard();
  // Asked only where the check can run, so other browsers never load the detector.
  const cached = aiOk ? loadDetector().then((d) => d.modelCached().then(async (c) => { ai.more = c ? 0 : d.missingMB ? await d.missingMB() : null; return c; }), () => false) : Promise.resolve(false);
  cached.then((c) => {
    if (ask !== ai.ask) return;
    ai.cached = c;
    if (ai.img !== img) return;
    if (c) maybeAutoAi();
    else if (state.img === img) { renderAiCard(); renderVerdict(); }
  });
}

// Once cached, the model runs on its own after the automatic pass.
function maybeAutoAi() {
  if (!aiOk || !ai.cached || !state.img || ai.img !== state.img || ai.status !== 'idle') return;
  if (!state.auto || state.auto.running) return;
  ai.auto = true;
  runAi();
}

const STAGE_TEXT = (p) => ({
  runtime: 'loading the runtime…',
  model: p.cached ? 'loading the model from this device…' : `downloading the models, ${MB(p.loaded)} of ${MB(p.total)} MB…`,
  prepare: 'preparing the model…',
  infer: 'running the model…',
}[p.stage]);

function aiProgress(p) {
  const bar = $('aiBar');
  const track = $('aiBarTrack');
  const determinate = p.stage === 'model' && p.total;
  // Leaving the sweep jumps: easing from its 30% would slide backwards.
  const jump = determinate && track.classList.contains('indet');
  if (jump) bar.style.transition = 'none';
  track.classList.toggle('indet', !determinate);
  bar.style.transform = determinate ? `scaleX(${p.loaded / p.total})` : '';
  if (jump) { void bar.offsetWidth; bar.style.transition = ''; }
  ai.stage = STAGE_TEXT(p) || '';
  const t = ai.stage.charAt(0).toUpperCase() + ai.stage.slice(1);
  $('aiProgText').textContent = t;
  // Without a value the progress bar reads as busy (indeterminate).
  if (determinate) {
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', String(Math.round((100 * p.loaded) / p.total)));
  } else track.removeAttribute('aria-valuenow');
  track.setAttribute('aria-valuetext', t);
  // Each stage is said once a run, not every megabyte nor again for a model read back;
  // one read from this device that goes on to download says so.
  const k = `${ai.stage.split(',')[0]}|`;
  if (ai.saidStage !== 'quiet' && !ai.saidStage.includes(k)) {
    ai.saidStage += k;
    announce(`AI check: ${ai.stage}`);
  }
  for (const el of document.querySelectorAll('.ai-find-prog')) el.textContent = ai.stage;
  for (const el of document.querySelectorAll('[data-ai-summary]')) el.textContent = `Checking… ${ai.stage}`;
}

// The probe's distance from its threshold; below it rounds up, never "0.00 below".
const fmtScore = (s, t) => (s >= t ? `${(s - t).toFixed(2)} above its threshold` : `${(Math.ceil((t - s) * 100) / 100).toFixed(2)} below its threshold`);

/** The findings line for the AI signal, or null when no image is open. */
function aiItem() {
  if (!state.img || ai.img !== state.img) return null;
  if (!aiOk) return { check: 'ai', key: 'unsupported', status: 'info', text: `AI generation: not checked. ${AI_UNSUPPORTED.short}`, print: "AI generation: not checked. The browser used can't run the AI check; it needs iOS 16.4 or newer, or a current Chrome, Edge, Firefox or Safari." };
  const tested = aiTestLine(ACC);
  if (ai.status === 'running') {
    return { check: 'ai', key: 'running', status: 'info', text: 'AI generation: checking with a trained model: ', progress: ai.stage || 'starting…' };
  }
  if (ai.status === 'done') {
    const s = fmtScore(ai.score, ai.threshold);
    if (ai.flagged) {
      return {
        check: 'ai', key: 'hit',
        status: 'lead',
        text: `Lead: AI generation. A trained model finds signs of AI generation: its score (not a probability) is ${s}. ${tested} This is a signal, not proof.`,
      };
    }
    return {
      check: 'ai', key: 'clean',
      status: 'info',
      text: `AI generation: no signs found by the trained model (its score is ${s}). ${aiMissLine(ACC)} ${AI_LIMITS}`,
    };
  }
  if (ai.status === 'error') {
    return { check: 'ai', key: 'error', status: 'info', text: `AI generation: the check could not run. ${ai.error}`.trim(), action: { label: 'Try again', run: runAi } };
  }
  if (ai.cached) return { check: 'ai', key: 'wait', status: 'info', text: 'AI generation: waiting for the automatic checks to finish.' };
  return {
    check: 'ai', key: 'off',
    status: 'info',
    text: `AI generation: not checked. A trained model can look for traces of image generators, on this device, in a few seconds. ${tested}`,
    action: { label: ai.dataAsk || `Check now, ${aiSize()}`, run: runAi },
  };
}

function renderAiCard() {
  const el = $('aiResult');
  if (!aiOk) {
    $('aiRun').hidden = true;
    $('aiRun').disabled = true;
    $('aiCost').hidden = true;
    $('aiProg').hidden = true;
    const p = document.createElement('p');
    p.className = 'ai-err';
    p.textContent = AI_UNSUPPORTED.short;
    el.replaceChildren(p);
    return;
  }
  $('aiRun').disabled = !state.img || ai.running;
  $('aiRun').textContent = ai.status === 'error' ? 'Try again' : ai.cached ? 'Run again' : ai.dataAsk || 'Check now';
  // After a failed run it says what is still missing, or that nothing is.
  $('aiCost').hidden = ai.status === 'done' || (ai.cached && ai.status !== 'error');
  $('aiCost').textContent = ai.cached || ai.more === 0 ? 'Nothing more to download. Runs on this device.' : `${ai.more ? `About ${ai.more} MB more` : 'About 200 MB'}, downloaded once. Runs on this device.`;
  $('aiRun').hidden = ai.status === 'done';
  if (ai.status !== 'running') $('aiProg').hidden = true;
  if (ai.status === 'error') {
    const p = document.createElement('p');
    p.className = 'ai-err';
    p.textContent = `The check could not run. ${ai.error}`.trim();
    el.replaceChildren(p);
    return;
  }
  if (ai.status !== 'done') { el.replaceChildren(); return; }
  // No number: the probe's score is not a probability (see Details).
  const res = document.createElement('p');
  const b = document.createElement('strong');
  const sub = document.createElement('p');
  sub.className = 'ai-res-sub';
  const tail = `${ai.timing ? ` ${ai.timing}` : ''}${ai.note ? ` ${ai.note}` : ''}`;
  if (ai.flagged) {
    res.className = 'ai-res hit';
    b.textContent = 'Signs of AI generation';
    res.append(b, '.');
    sub.textContent = `In our test it flagged ${ofN(ACC.realFlagged, ACC.realTotal)} genuine photos and caught ${ofN(ACC.aiCaught, ACC.aiTotal)} AI images. A signal, not proof.${tail}`;
  } else {
    res.className = 'ai-res';
    b.textContent = 'No signs detected';
    res.append(b, '.');
    sub.textContent = `${aiMissLine(ACC)} ${AI_LIMITS}${tail}`;
  }
  el.replaceChildren(res, sub);
}

// After a run ends (done, failed or stalled), counts again what is still to
// download: part of it may be on this device now, or a damaged part gone.
async function recountAi(img) {
  let c;
  let more;
  try {
    const d = await loadDetector();
    if (!d.modelCached) return;
    c = await d.modelCached();
    more = c ? 0 : d.missingMB ? await d.missingMB() : null;
  } catch { return; }
  if (ai.running || ai.img !== img) return;
  ai.cached = c;
  ai.more = more;
  if (state.img === img) { renderAiCard(); renderVerdict(); }
}

async function runAi() {
  const auto = ai.auto;
  ai.auto = false;
  if (!aiOk || !state.img || ai.running) return;
  // Every file kept (only the checked note missing) downloads nothing, so it does not ask.
  if (!auto && !ai.cached && ai.more !== 0 && !ai.dataOk && dataCost()) {
    if (!ai.dataAsk) {
      ai.dataAsk = `Download ${aiSize().replace(' once', '')} ${dataCost()}?`;
      ai.askedAt = Date.now();
      renderAiCard();
      renderVerdict();
      announce(`${ai.dataAsk} Press it again to go ahead.`);
      return;
    }
    // A double tap is one press: going ahead takes a second, separate one.
    if (Date.now() - ai.askedAt < 600) return;
    ai.dataOk = true;
  }
  ai.dataAsk = '';
  const img = state.img;
  ai.running = true;
  // A run on its own: the summary waits for it, 15 s at most.
  const hold = auto ? { img } : null;
  if (hold) holdSummary(hold);
  ai.img = img;
  ai.status = 'running';
  ai.error = '';
  ai.stage = '';
  $('aiResult').replaceChildren();
  // A requested run says each stage; an automatic one only its result.
  ai.saidStage = auto ? 'quiet' : '';
  $('aiCard').setAttribute('aria-busy', 'true');
  $('aiProg').hidden = false;
  aiProgress({ stage: 'runtime' });
  // The button disables then hides, so focus on it goes to the finding's title.
  const onRun = document.activeElement === $('aiRun');
  renderAiCard();
  if (onRun) moveFocus($('dTitle'));
  renderVerdict();
  try {
    const blob = await (await fetch(state.src)).blob();
    // Another photo opened meanwhile: this one's check stops before the model.
    if (state.img !== img) return;
    let detector;
    try {
      detector = await loadDetector();
    } catch {
      if (state.img !== img) return;
      // Safari keeps a failed module, so trying again fails until a reload.
      throw Object.assign(new Error(MODULE_ERROR), { code: 'module' });
    }
    if (state.img !== img) return;
    const r = await detector.runAiSignal(blob, (p) => { if (state.img === img) aiProgress(p); });
    ai.cached = true;
    if (state.img !== img) return;
    ai.status = 'done';
    ai.score = r.score;
    ai.threshold = r.threshold;
    ai.flagged = !!r.flagged;
    const secs = (ms) => (ms / 1000).toFixed(1);
    ai.timing = r.timings.load > 50
      ? `Model ready in ${secs(r.timings.load)} s, image scored in ${secs(r.timings.infer)} s.`
      : `Image scored in ${secs(r.timings.infer)} s.`;
    ai.note = r.note || '';
  } catch (err) {
    if (state.img !== img) return;
    ai.status = 'error';
    // Only the plain wording from src/detector.js, not raw engine messages.
    ai.error = err?.code === 'module' || Object.prototype.hasOwnProperty.call(AI_ERRORS, err?.code) ? err.message : AI_ERRORS.failed;
    setHint('The AI check could not run.');
  } finally {
    ai.running = false;
    recountAi(img);
    if (hold) releaseSummary(hold);
    $('aiCard').removeAttribute('aria-busy');
    if (state.img === img) {
      if (ai.status === 'done') {
        announce(`AI check: ${ai.flagged ? 'signs of AI generation' : 'no signs detected'}.`);
      }
      renderAiCard();
      renderVerdict();
    } else if (state.img) {
      // Another image opened meanwhile: check it too if the model is now
      // cached (resetAi()'s auto-run gave up while this one was busy).
      if (ai.img !== state.img) {
        ai.img = state.img;
        ai.status = 'idle';
      }
      // Its Check now buttons were drawn disabled while this one ran.
      renderAiCard();
      renderVerdict();
      if (ai.status === 'idle') maybeAutoAi();
    }
  }
}

$('aiRun').addEventListener('click', runAi);

function updateExportButtons() {
  const share = canShareFiles();
  $('expShareItem').hidden = !share;
  $('saveLabel').textContent = share ? 'Share and save' : 'Save';
  $('expShare').disabled = !state.img;
  $('expPng').disabled = !state.img;
  $('expJson').disabled = !state.img;
  $('expText').disabled = !state.img;
}

// ---------- loading ----------

function applyMarks(preset) {
  const copy = (p) => ({ ...p });
  state.constraints = (preset?.shadows || []).map((k) => (k.type === 'attached'
    ? { type: 'attached', p: copy(k.p), n: copy(k.n), deg: k.deg }
    : { s: copy(k.s), o: copy(k.o), deg: k.deg }));
  state.groups = [];
  for (const g of preset?.groups || []) {
    addGroup();
    const ng = state.groups[state.groups.length - 1];
    // A saved analysis keeps group names and looks; off-palette colours are ignored.
    if (g.name) ng.name = g.name;
    if (GROUP_COLORS.includes(g.color)) Object.assign(ng, { color: g.color, dots: !!g.dots });
    ng.flat = !!g.flat;
    ng.segments = g.segments.map((sg) => ({ a: copy(sg.a), b: copy(sg.b), deg: sg.deg ?? perspMod.LINE_DEG }));
  }
  // A group the file gives no look takes one no other group has, later ones included.
  state.groups.forEach((ng, i) => GROUP_COLORS.includes(preset.groups[i].color) || Object.assign(ng, groupLook(state.groups.filter((x) => x !== ng))));
  state.reflections = (preset?.reflections || []).map((k) => ({ a: copy(k.a), b: copy(k.b), deg: k.deg ?? REFL_DEG }));
  // Ticks on detected groups wait for the detection.
  state.autoPending = preset?.autoGround ? preset.autoGround.map((t) => ({ name: t.name, vph: t.vph.slice() })) : null;
}

// Each open request gets a number. Only the newest may take over the screen,
// and only once decoded; a failed or overtaken one leaves the screen as is.
let loadSeq = 0;
// The newest request that has opened or failed; behind loadSeq while one is on its way.
let settledSeq = 0;

// Long names are cut in the middle, keeping the end that tells files apart.
function setFileName(name) {
  const el = $('fname');
  const [head, tail] = splitName(name);
  const h = Object.assign(document.createElement('span'), { className: 'fn-head', textContent: head });
  const t = Object.assign(document.createElement('span'), { className: 'fn-tail', textContent: tail });
  el.replaceChildren(h, t);
  el.title = name;
}
let ownedUrl = null; // object URL of the opened file, revoked when replaced
const NO_SIZE = 'This picture has no size of its own in pixels (an SVG without a width and height), so it cannot be checked.';

/** The file info could not be read: the File card says so (never a lead). */
function fileFail(run, info) {
  if (info || run !== state.fileRun) return;
  state.fileFailed = run;
  if (!state.img) return;
  const back = listFocus();
  analyze();
  back();
}

// Start reading a photo's bytes: its hash, and its file info (null without bytes).
function readPhotoBytes(bytes) {
  if (!bytes) return [Promise.resolve(null), null];
  return [
    Promise.all([bytes, loadReport()]).then(([b, r]) => r.sha256(b)).catch(() => null),
    Promise.all([bytes, loadMetadata()]).then(([b, m]) => m.readFileInfo(b)).catch(() => null),
  ];
}

// The photo whose Restore pill a request still opening hid.
let keptHidden = null;

// A request that did not open: free its URL; if latest, settle, drop its notes
// and say why. True when it was the latest.
function failLoad(seq, url, owned, tour = false, why = null) {
  if (owned) URL.revokeObjectURL(url);
  if (seq !== loadSeq) return false;
  settledSeq = seq;
  opening();
  dropNotes(tour);
  if (why) setHint(why);
  // The photo still shown gets back the Restore pill this request hid.
  if (keptHidden === state.fileRun && state.img && !touched) offerKept(keptHidden);
  keptHidden = null;
  return true;
}

// A new photo hides the finding, mark and compare pages. Focus lost there goes
// to the summary title (call the returned function once it shows).
function pageFocus() {
  const a = document.activeElement;
  // The pills over the photo go with it.
  const on = a === canvas || !!a?.closest?.('.undo-pill') || (!!a && $('panel').contains(a) && !$('vHome').contains(a));
  return () => {
    if (!on || (a !== canvas && document.activeElement === a && !a.closest('[hidden], [inert]'))) return;
    const h = $('sumTitle');
    if (!h) return;
    h.tabIndex = -1;
    moveFocus(h);
  };
}

function loadImage(url, name, preset = null, bytes = null, hint = null, { mode = null, owned = false } = {}) {
  if (keepMod?.shown?.()) keptHidden = state.fileRun;
  const img = new Image();
  const seq = ++loadSeq;
  keepMod?.hide?.();
  // The user's own photo: an analysis dropped while it loads goes on it.
  state.loadingOwn = !preset;
  // The walkthrough or case notes belong to this request only.
  const tour = pendingTour;
  const tourBack = pendingTourFocus;
  pendingTour = false;
  pendingTourFocus = null;
  // Read the bytes now; the results are used only if the image opens.
  const modsP = loadPhotoModules();
  modsP.catch(() => {});
  const [hashP, infoP] = readPhotoBytes(bytes);
  img.onload = async () => {
    // Drop the error handler: its closure holds the file's bytes.
    img.onerror = null;
    bytes = null;
    if (seq !== loadSeq) return failLoad(seq, url, owned);
    // An SVG without a width and height decodes with no pixel size to check.
    if (!img.naturalWidth || !img.naturalHeight) return failLoad(seq, url, owned, tour, NO_SIZE);
    opening(`${img.naturalWidth}×${img.naturalHeight}`);
    try {
      await modsP;
    } catch {
      return failLoad(seq, url, owned, tour, MODULE_ERROR);
    }
    if (seq !== loadSeq) return failLoad(seq, url, owned);
    settledSeq = seq;
    if (ownedUrl && ownedUrl !== url) URL.revokeObjectURL(ownedUrl);
    ownedUrl = owned ? url : null;
    const fileRun = ++state.fileRun;
    metaMod.stopCredentials?.();
    state.hash = null;
    state.hashDone = false;
    state.hashPromise = hashP.then((h) => {
      if (fileRun === state.fileRun) { state.hash = h; state.hashDone = true; }
      return h;
    });
    state.file = null;
    // A comparison started before the file info is read waits for it.
    state.fileInfo = infoP ? infoP.then((info) => (fileRun === state.fileRun ? info : null), () => null) : null;
    state.thumbFailed = 0;
    releaseCanvas(state.fileThumb?.thumbCanvas);
    releaseCanvas(state.fileThumb?.mainCanvas);
    state.fileThumb = null;
    clearCompare();
    infoP?.then((info) => {
      if (!info || fileRun !== state.fileRun) return fileFail(fileRun, info);
      state.file = info;
      paletteCheck();
      metaMod.verifyCredentials(info)?.then(() => {
        if (fileRun !== state.fileRun || !state.img) return;
        const back = listFocus();
        analyze();
        back();
      });
      checkThumb(fileRun);
      if (!state.img) return;
      const back = listFocus();
      analyze();
      back();
    });
    const refocus = pageFocus();
    if (mode) state.mode = mode;
    state.img = img;
    state.preview?.forEach((cv) => releaseCanvas(cv));
    state.preview = makePreview(img, img.naturalWidth, img.naturalHeight);
    state.src = url;
    // A new photo is announced even when its verdict reads like the last one's.
    clearTimeout(summaryTimer);
    summarySaid = '';
    // An old photo's AI run, still going, no longer holds the summary.
    releaseSummary();
    resetAi(img);
    state.w = img.naturalWidth;
    state.h = img.naturalHeight;
    // The last photo's detection, ticks and all, is not this one's marks.
    state.auto = null;
    applyMarks(preset);
    state.baseMarks = marksKey();
    state.notesMarks = state.baseMarks;
    state.activeGroup = 0;
    state.pending = null;
    state.selected = null;
    dropGesture();
    resetHistory();
    $('empty').hidden = true;
    stage.classList.add('has-img');
    document.body.classList.remove('no-img');
    stopViewAnim();
    ui.focus = null;
    framedBox = null;
    ui.check = null;
    setMarking(false);
    if (ui.view !== 'home') showView('home', { animate: false });
    forgetExamplesParam();
    const rose = layout(true);
    sheet?.to('peek', { animate: rose });
    // No control or bidi characters from the file name; tab title cut to 80.
    state.name = cleanText(name).replace(/\s+/g, ' ').trim();
    document.title = state.name ? `${clipText(state.name, 80)} – Photo Physics` : 'Photo Physics';
    setFileName(state.name);
    $('dims').textContent = `${state.w} × ${state.h}`;
  // No pointer spot from the last photo.
  $('coords').textContent = '';
  state.mouse = state.hover = null;
    fit();
    requestAnimationFrame(fit);
    setMode(state.mode);
    startAuto();
    offerKept(fileRun);
    state.imgRun = fileRun;
    checkThumb(fileRun);
    // A waiting hint (a shared photo that failed, say) goes once one opens.
    if (hintWaits) setHint(null);
    if (hint) setHint(hint);
    if (tour) {
      // Notes are offered, not forced: the photo stays calm until asked.
      tourStep = 0;
      tourApplied = false;
      renderTour();
      offerTour(tourBack);
    } else {
      closeTour(false);
      refocus();
    }
    // An analysis dropped with or before this photo goes on it (not on examples).
    const kept = preset ? null : state.pendingAnalysis;
    if (kept) {
      state.pendingAnalysis = null;
      loadAnalysisFile(kept);
    }
    // The second of two photos dropped or pasted together: only for this load.
    const pc = state.pendingCompare;
    if (pc?.seq === seq) { state.pendingCompare = null; loadCompareFile(pc.file); }
  };
  img.onerror = async () => {
    if (!failLoad(seq, url, owned, tour)) return;
    // Say why from the bytes (empty, not a picture, a format this browser lacks, damaged, unread).
    const head = bytes ? await Promise.all([bytes.catch(() => 0), loadMetadata()]).then(([b, m]) => (b ? m.sniffFormat(b) : 'unread')).catch(() => null) : null;
    const info = infoP ? await infoP : null;
    if (seq !== loadSeq) return;
    setHint(openError(head, name, { w: info?.width, h: info?.height, form: info?.form }));
  };
  img.src = url;
}

// A failed request clears the pending user photo and restores the walkthrough notes.
function dropNotes(tour) {
  state.loadingOwn = false;
  if (!tour) return;
  steps = TOUR;
  stepsMeta = { label: 'Walkthrough', credit: null };
}

// Some systems hand over photos without a MIME type, or as
// application/octet-stream; trust the extension then (RAW too, for its hint).
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|bmp|tiff?|hei[cf]|jxl)$/i;

function loadFile(file) {
  // Hide the gallery now so the hint shows if the file is refused or fails.
  hideGallery();
  // No type (some shares): the browser tries.
  if (!file || !(file.type.startsWith('image/') || !file.type || IMAGE_EXT.test(file.name) || RAW_EXT.test(file.name))) {
    setHint(file ? openError(null) : 'Please choose a photo file.');
    return;
  }
  opening(String(file.size));
  loadImage(URL.createObjectURL(file), file.name, null, file.arrayBuffer(), null, { mode: 'lines', owned: true });
}

$('file').addEventListener('change', (e) => {
  const f = e.target.files[0];
  // Cleared, so picking the same file again still fires change.
  e.target.value = '';
  if (f) loadFile(f);
});
// Clicking Open (or its label) starts the photo modules while the picker is up.
$('file').addEventListener('click', warmPhotoModules);
// Changed marks are held before the picker opens; cancelling keeps it shut.
$('file').addEventListener('click', (e) => { if (!mayReplace('Open it again')) e.preventDefault(); });
$('anaFile').addEventListener('change', (e) => { if (e.target.files[0]) loadAnalysisFile(e.target.files[0]); e.target.value = ''; });
$('expShare').addEventListener('click', shareReport);
updateExportButtons();
$('expPng').addEventListener('click', exportReport);
$('expText').addEventListener('click', copyReportText);
// Next and Back keep focus, so the new step is said, as with the arrow keys.
$('tourNext').addEventListener('click', (e) => {
  // The notes stay until the new photo opens.
  if (walkthroughEnd()) $('file').click();
  else { tourNext(e.detail !== 0); sayTourStep({ scroll: false }); }
});
$('tourBack').addEventListener('click', (e) => { tourGo(tourStep - 1, e.detail !== 0); sayTourStep({ scroll: false }); });
$('tourClose').addEventListener('click', (e) => closeTour(e.detail !== 0));
$('tourCompare').addEventListener('click', compareUntouched);
for (const b of document.querySelectorAll('[data-tour]')) b.addEventListener('click', () => { if (mayReplace('Press it again')) demo(); });
$('expJson').addEventListener('click', exportAnalysis);

// The drawn sample's name, as in the gallery and its files.
const sampleName = () => EXAMPLES.find((c) => c.id === 'sample')?.title;
async function demo() {
  const back = hideGallery();
  closeTour();
  // An analysis waiting for a photo of the user's own never goes on the sample.
  state.pendingAnalysis = null;
  warmPhotoModules();
  // A newer request (an example, a file) wins over this one.
  const seq = ++loadSeq;
  // Not the user's own: an analysis dropped meanwhile waits for one, and says so.
  state.loadingOwn = false;
  let d;
  try {
    d = (await loadDemo()).renderDemo();
  } catch {
    // A photo of the user's own left opening for this one is not opening any more.
    if (seq === loadSeq) { settledSeq = seq; opening(); setHint(MODULE_ERROR); }
    return;
  }
  // Another photo was opened while the sample loaded.
  if (seq !== loadSeq) return;
  steps = TOUR;
  stepsMeta = { label: 'Walkthrough', credit: null };
  pendingTour = true;
  pendingTourFocus = back || null;
  loadImage(d.url, sampleName() || d.name, d, fetch(d.url).then((r) => r.arrayBuffer()));
}

// ---------- example gallery ----------

// The words under each example, as the summary puts them. Generated examples
// carry no marks, so their result is the automatic checks'.
const AUTO_VERDICT = { 'generated-tailor': 'clear', 'generated-lake': 'clear' };
const VERDICT_WORD = { ok: 'Nothing stood out', bad: "Doesn't add up", lead: 'Worth a closer look', clear: 'Nothing stood out', auto: 'Automatic checks' };
const caseVerdict = (c) => (c.verdict === 'auto' && AUTO_VERDICT[c.id]) || c.verdict;
let galleryBuilt = false;

function buildGallery() {
  if (galleryBuilt) return;
  galleryBuilt = true;
  const grid = $('galGrid');
  for (const c of EXAMPLES) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'case';
    const img = document.createElement('img');
    img.alt = '';
    if (c.id === 'sample') {
      // Drawn here, not fetched, by src/demo.js, which loads with the gallery.
      loadDemo().then((m) => { img.src = m.demoThumbUrl(); }, () => {});
    } else {
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = thumbUrl(c);
    }
    // Short name; the rest is read as its description.
    const title = document.createElement('span');
    title.className = 'case-title';
    title.id = `case-${c.id}-title`;
    title.textContent = c.title;
    const meta = document.createElement('span');
    meta.className = 'case-meta';
    meta.id = `case-${c.id}-meta`;
    meta.textContent = c.meta;
    const verdict = document.createElement('span');
    const v = caseVerdict(c);
    verdict.className = `case-verdict ${v}`;
    verdict.id = `case-${c.id}-verdict`;
    verdict.textContent = VERDICT_WORD[v];
    const credit = document.createElement('span');
    credit.className = 'case-credit';
    credit.id = `case-${c.id}-credit`;
    credit.textContent = c.credit.text;
    b.setAttribute('aria-labelledby', `${title.id} ${verdict.id}`);
    b.setAttribute('aria-describedby', `${meta.id} ${credit.id}`);
    b.append(img, title, meta, verdict, credit);
    b.addEventListener('click', () => { if (mayReplace('Choose it again')) openCase(c); });
    li.append(b);
    grid.append(li);
  }
}

// The examples open as a full-screen page over everything, rising from the bottom.
let galleryReturn = null;

// The page behind the examples is inert, for screen readers' browse mode.
// Only what was set here is undone.
let galleryInert = [];
function inertBehindGallery(on) {
  for (const n of galleryInert) n.inert = false;
  galleryInert = [];
  if (!on) return;
  galleryInert = [$('topbar'), document.querySelector('main')].filter((n) => n && !n.inert);
  for (const n of galleryInert) n.inert = true;
}

function showGallery(e) {
  // Any case opened from here needs the photo modules.
  warmPhotoModules();
  buildGallery();
  const g = $('gallery');
  if (!g.hidden) return;
  galleryReturn = document.activeElement;
  g.hidden = false;
  inertBehindGallery(true);
  galleryOpen = true;
  syncHistory();
  g.scrollTop = 0;
  // Hide the page only once the gallery covers it.
  const tok = ++galleryTok;
  const browse = () => { if (tok === galleryTok && galleryOpen && !g.hidden) document.body.classList.add('browsing'); };
  if (e?.detail !== 0 && !reducedMotion.matches && e && typeof g.animate === 'function') {
    g.animate(
      [{ transform: 'translateY(32px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 250, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
    ).finished.then(browse, () => {});
  } else browse();
  // Move focus into the gallery so Tab continues from the first card.
  $('galGrid').querySelector('button')?.focus({ preventScroll: true });
}

/** Close the examples; returns where focus went back to, if it was inside. */
function hideGallery(e) {
  const g = $('gallery');
  if (g.hidden) return null;
  // The page comes back first, so the fade-out reveals it rather than a gap.
  document.body.classList.remove('browsing');
  // Focus inside or lost goes back to the opener if it is a control (Safari
  // does not focus a tapped button).
  const a = document.activeElement;
  const hadFocus = !a || a === document.body || g.contains(a);
  const opener = galleryReturn?.isConnected && galleryReturn !== document.body ? galleryReturn : null;
  // The bar's Examples is hidden until a photo is open (style.css).
  const back = hadFocus ? (opener || $(document.body.classList.contains('no-img') ? 'demo2' : 'demo')) : null;
  if (galleryOpen) {
    galleryOpen = false;
    syncHistory();
  }
  const done = () => {
    g.hidden = true;
    inertBehindGallery(false);
    back?.focus({ preventScroll: true });
  };
  // Leave the way it came, a little faster than it arrived.
  if (e?.detail > 0 && !reducedMotion.matches) {
    g.animate(
      [{ transform: 'none', opacity: 1 }, { transform: 'translateY(32px)', opacity: 0 }],
      { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    ).finished.then(done, done);
  } else done();
  return back;
}

async function openCase(c) {
  if (c.id === 'sample') { demo(); return; }
  const back = hideGallery();
  closeTour();
  // An analysis waiting for a photo of the user's own never goes on an example.
  state.pendingAnalysis = null;
  setHint(`Loading ${c.title}…`);
  // A newer request (another example, a file) wins over this one.
  const seq = ++loadSeq;
  // Not the user's own: an analysis dropped meanwhile waits for one, and says so.
  state.loadingOwn = false;
  let preset, blob;
  const reportP = loadReport();
  reportP.catch(() => {});
  // The photo is fetched once: the same bytes give hash, metadata and image.
  const photoP = fetch(imageUrl(c)).then((r) => {
    if (!r.ok) throw new Error(r.statusText);
    return r.blob();
  });
  photoP.catch(() => {});
  try {
    const res = await fetch(analysisUrl(c));
    if (!res.ok) throw new Error(res.statusText);
    const data = await res.json();
    let report;
    try { report = await reportP; } catch { if (seq === loadSeq) { settledSeq = seq; opening(); setHint(MODULE_ERROR); } return; }
    preset = report.parseAnalysis(data);
    blob = await photoP;
  } catch {
    // A photo of the user's own left opening for this one is not opening any more.
    if (seq === loadSeq) { settledSeq = seq; opening(); setHint('This example could not be loaded. Check your connection and try again.'); }
    return;
  }
  // Another photo was opened while this one loaded.
  if (seq !== loadSeq) return;
  steps = [{ mode: c.note.mode, box: c.note.box || null, sel: c.note.sel || null, title: c.note.title, text: c.note.text }];
  stepsMeta = { label: 'Case notes', credit: c.credit, original: c.compareWith || null };
  pendingTour = true;
  pendingTourFocus = back || null;
  loadImage(URL.createObjectURL(blob), c.title, preset, blob.arrayBuffer(), null, { owned: true, mode: exampleMode(c) });
}

// A doctored example's notes offer its original as the other copy (maybe uncached offline).
async function compareUntouched() {
  const id = stepsMeta.original;
  if (!id || !state.img) return;
  const img = state.img;
  let blob;
  try {
    const r = await fetch(imageUrl({ id }));
    if (!r.ok) throw new Error(r.statusText);
    blob = await r.blob();
  } catch {
    if (state.img === img) setHint('The untouched copy could not be loaded. Check your connection and try again.');
    return;
  }
  // Another photo was opened while it loaded.
  if (state.img !== img) return;
  loadCompareFile(new File([blob], `${id}.jpg`, { type: blob.type || 'image/jpeg' }));
}

// The check an example's notes are about, so Mark it yourself opens on it.
function exampleMode(c) {
  const m = c.note?.mode;
  return m === 'shadow' || m === 'lines' || m === 'reflect' ? m : null;
}

// The wordmark reloads the start page. With changed marks the first tap
// points to Save analysis; a second starts over.
const homeLink = document.querySelector('a.wordmark') || Object.assign(document.createElement('a'), { className: 'wordmark', href: './' });
if (!homeLink.isConnected) {
  // The heading keeps its level and wraps the link.
  const h1 = document.querySelector('h1.wordmark');
  homeLink.textContent = h1.textContent;
  h1.replaceChildren(homeLink);
}
let leaveUntil = 0;
homeLink.addEventListener('click', (e) => {
  // A new tab or window leaves this page as it is.
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!state.img) {
    // Already at the start: only the Examples page can be in the way.
    e.preventDefault();
    hideGallery(e);
    return;
  }
  if (marksChanged() && Date.now() > leaveUntil) {
    e.preventDefault();
    leaveUntil = Date.now() + 5000;
    setHint('Starting over drops the marks you changed. Save analysis keeps them. Press Photo Physics again to start over.');
  }
});

// The update pill (src/pwa.js) holds changed marks the same way, via a cancelable event.
let reloadUntil = 0;
window.addEventListener('pwa-reload', (e) => {
  if (marksChanged() && Date.now() > reloadUntil) {
    e.preventDefault();
    reloadUntil = Date.now() + 5000;
    setHint('Reloading drops the marks you changed. Save analysis keeps them. Press Updated again to reload.');
    return;
  }
  // The reload goes ahead: keep the marks now, since older iOS Safari fires no
  // visibilitychange as the page unloads. saveKept skips untouched marks.
  keepMarks();
});
// The pill appears once, in the top bar, and is said once; focus stays put.
window.addEventListener('pwa-shown', () => {
  announce('A new version of Photo Physics is ready. Press Updated in the top bar to reload and use it.');
});

// Opening another photo resets the history, so changed marks are held as by
// the wordmark: the first try warns, a second within seconds goes.
let replaceUntil = 0;
let noteTimer = 0;
function mayReplace(again) {
  if (!marksChanged() || Date.now() <= replaceUntil) {
    replaceUntil = 0;
    return true;
  }
  replaceUntil = Date.now() + 5000;
  const text = `Opening another photo drops the marks you changed. Save analysis keeps them. ${again} to go ahead.`;
  // Over the examples the hint pill is out of sight: a note in the page says it.
  if ($('gallery').hidden) {
    setHint(text);
    return false;
  }
  // The live status note stays on the page (one appearing with text may not be
  // read); text comes a moment after clearing, so repeats are read.
  const note = $('galNote');
  note.textContent = '';
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    note.textContent = text;
    noteTimer = setTimeout(() => { note.textContent = ''; }, 5000);
  }, 50);
  return false;
}

// Closing or reloading the tab: the browser asks.
window.addEventListener('beforeunload', (e) => {
  if (!marksChanged() || Date.now() <= Math.max(leaveUntil, reloadUntil)) return;
  e.preventDefault();
  // Safari before 17 and older Chrome ask only when returnValue is set.
  e.returnValue = '';
});
// iOS may discard a hidden tab: the marks are kept first. A reload is no crash.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) keepMarks();
  try { const v = sessionStorage.getItem('pp-opening'); if (v) opening(v.replace(/^~/, '')); } catch {}
});
// A backstop for browsers that unload without visibilitychange.
addEventListener('pagehide', keepMarks);
addEventListener('pagehide', () => opening());

/** Offer marks kept for this photo once its fingerprint is known. */
function offerKept(run) {
  keepMod?.hide?.();
  Promise.all([loadKeep(), state.hashPromise]).then(([k]) => {
    keepMod = k;
    // One pill at a time: the newer takes the older's place.
    if (run === state.fileRun && k.offer(state, reportMod.serialize, (b) => run === state.fileRun && loadAnalysisFile(b), announce, undefined, undefined, focusAfterUndoPill)) {
      const f = undoPill?.contains(document.activeElement);
      hideUndo();
      if (f) focusAfterUndoPill();
    }
  }, () => {});
}

$('demo').addEventListener('click', (e) => ($('gallery').hidden ? showGallery(e) : hideGallery(e)));
$('demo2').addEventListener('click', showGallery);
$('galClose').addEventListener('click', hideGallery);
$('markBtn').addEventListener('click', (e) => openMark(state.mode === 'grain' ? 'shadow' : state.mode, { animate: e.detail !== 0 }));
// The summary's next step opens the hand check it names.
$('summary').addEventListener('click', (e) => {
  const b = e.target.closest?.('button[data-next]');
  if (b) openMark(b.dataset.next, { animate: e.detail !== 0 });
});
$('navBack').addEventListener('click', (e) => goHome({ animate: e.detail !== 0 }));

// Explicit aria-expanded on each <summary> helps older screen readers.
for (const d of document.querySelectorAll('details')) {
  const sum = d.querySelector(':scope > summary');
  if (!sum) continue;
  const sync = () => sum.setAttribute('aria-expanded', String(d.open));
  sync();
  d.addEventListener('toggle', sync);
}
$('navDone').addEventListener('click', (e) => goHome({ animate: e.detail !== 0 }));

// ---------- undo and redo ----------
// Every change to the marks first saves how they were (src/history.js).
const marksHistory = createHistory();
// On ground ticks and removed detected groups go through the history too,
// keyed by name and detection run; older runs' steps change only the marks.
const autoTicks = () => {
  const a = state.auto;
  const shown = a?.groups || [];
  return {
    run: state.autoRun,
    flat: shown.filter((g) => g.flat).map((g) => g.name),
    removed: a?.found ? a.found.filter((g) => !shown.includes(g)).map((g) => g.name) : [],
    pending: state.autoPending || null,
  };
};
const takeMarks = () => ({ ...snapshotMarks(state), auto: autoTicks() });
// Ticks from an earlier detection change nothing on screen, so steps of
// only those are skipped by Undo, Redo and their buttons alike.
marksHistory.idle = (m, now) => (m.auto?.run === now.auto?.run ? sameMarks(m, now)
  : sameMarks({ ...m, auto: null }, { ...now, auto: null }));

/** Save the marks as they were before a change; returns the saved step. */
function commit(before, label) {
  if (!before || sameMarks(before, takeMarks())) return null;
  const step = marksHistory.push(before, label);
  touched = true;
  keepMarks();
  // The first change ends an offer of kept marks.
  keepMod?.hide?.();
  updateHistoryButtons();
  return step;
}

function resetHistory() {
  marksHistory.reset();
  touched = false;
  dropUndo();
  updateHistoryButtons();
}

function restoreMarks(m) {
  state.constraints = m.constraints;
  state.groups = m.groups;
  state.reflections = m.reflections;
  state.activeGroup = Math.min(m.activeGroup, Math.max(0, m.groups.length - 1));
  let tickNote = '';
  if (m.auto?.run === state.autoRun) {
    const a = state.auto;
    // Removed groups come back, or go again, in the detection's order.
    if (a?.found) a.groups = a.found.filter((g) => !(m.auto.removed || []).includes(g.name));
    syncAutoHorizon();
    for (const g of a?.groups || []) g.flat = m.auto.flat.includes(g.name);
    // Ticks still waiting go on now if the detection has finished meanwhile.
    state.autoPending = m.auto.pending ? structuredClone(m.auto.pending) : null;
    tickNote = state.autoPending && state.auto?.groups ? applyAutoTicks() : '';
  }
  if (state.mode === 'lines' && !state.groups.length) addGroup();
  state.pending = null;
  state.selected = null;
  setHint(tickNote || null);
}

/** Undo (dir -1) or redo (dir 1) one step; a half-made mark goes first.
 * Outside marking only the pill's Clear all; never mid-drag. */
function stepHistory(dir) {
  if (!state.img || drag?.kind === 'point') return false;
  if (!ui.mark && !(dir < 0 && cleared && undoPill && !undoPill.hidden && marksHistory.top() === cleared)) return false;
  if (dir < 0 && state.pending) {
    state.pending = null;
    setHint(null);
    renderLists();
    draw();
    announce('Undone: first point.');
    return true;
  }
  // Steps that would change nothing (marksHistory.idle) are dropped.
  const now = takeMarks();
  const step = dir < 0 ? marksHistory.undo(now) : marksHistory.redo(now);
  if (!step) { updateHistoryButtons(); return false; }
  // The side lists are only on screen while marking.
  const dropped = dir > 0 && !!state.pending; // restoring marks drops a half-made one
  const onPill = !!undoPill?.contains(document.activeElement);
  const back = ui.mark ? listFocus() : () => {};
  restoreMarks(step.marks);
  keepMarks();
  analyze();
  back();
  if (onPill) focusAfterUndoPill(); // the pill hides once its clear is undone
  announce(`${dir < 0 ? 'Undone' : 'Redone'}: ${step.label}.${dropped ? ' First point dropped.' : ''}`, true);
  return true;
}

// After an undo or removal, focus goes to the same control in the same row
// (or the row above, or the section).
const SECTION_FOCUS = { groups: 'newGroup', autoGroups: 'redetect' };
function listFocus(a = document.activeElement, inSection = false) {
  const ul = a?.closest?.('#panel ul.rows[id]');
  const li = ul && a.closest('li');
  if (!li) return () => {};
  const controls = (row) => [...row.querySelectorAll('button, input')];
  const row = [...ul.children].indexOf(li);
  const k = controls(li).indexOf(a);
  const section = ul.closest('section');
  return () => {
    if (a.isConnected) return;
    const list = $(ul.id);
    const r = list?.children[Math.min(row, list.children.length - 1)];
    // Rows differ, so match the kind of control before its position.
    const same = r && controls(r).find((c) => c.className === a.className && c.type === a.type);
    let el = r && (same || controls(r)[k] || controls(r)[0]);
    if (!el && inSection && section && !section.hidden) {
      const b = $(SECTION_FOCUS[ul.id]);
      const h = $(section.getAttribute('aria-labelledby'));
      if (b && !b.hidden && !b.disabled) el = b;
      else if (h) {
        if (!h.hasAttribute('tabindex')) h.tabIndex = -1;
        el = h;
      }
    }
    if (el) el.focus({ preventScroll: true });
    else if (canvas.tabIndex === 0) canvas.focus({ preventScroll: true });
  };
}

function updateHistoryButtons() {
  const u = $('undo');
  const r = $('redo');
  // Named after the step Undo or Redo would really take, past any they skip.
  const now = takeMarks();
  const back = marksHistory.peek(-1, now);
  const fwd = marksHistory.peek(1, now);
  const canUndo = !!back || !!state.pending;
  const undoName = state.pending ? 'Undo first point' : back ? `Undo ${back.label}` : 'Undo';
  const redoName = fwd ? `Redo ${fwd.label}` : 'Redo';
  // A button that turns disabled under focus hands it to its partner.
  const focused = document.activeElement;
  u.disabled = !canUndo;
  r.disabled = !fwd;
  u.setAttribute('aria-label', undoName);
  r.setAttribute('aria-label', redoName);
  u.title = undoName;
  r.title = redoName;
  if (focused === u && u.disabled && !r.disabled) r.focus({ preventScroll: true });
  else if (focused === r && r.disabled && !u.disabled) u.focus({ preventScroll: true });
}
// A held slider saves its step first, as in the keys' handler.
for (const [id, dir] of [['undo', -1], ['redo', 1]]) $(id).addEventListener('click', () => { endSlide?.(); stepHistory(dir); });
// The bin takes the Delete key's path.
$('delSel').addEventListener('click', (e) => {
  endSlide?.();
  // Asked first: the bin hides itself once its mark is gone.
  const had = document.activeElement === e.currentTarget;
  const said = removeSelected();
  if (!said) return;
  // The removal's analysis has already set the hint (a new result, or the next
  // step), as with the Delete key and the row's ×, so it is left as it is.
  if (had) $('undo').focus({ preventScroll: true });
  announce(said, true);
});
// The swap button takes the X key's path; its mark stays selected, so it stays.
$('swapSel').addEventListener('click', (e) => {
  endSlide?.();
  const had = document.activeElement === e.currentTarget;
  const said = swapSelected();
  if (!said) return;
  if (had && e.currentTarget.hidden) $('undo').focus({ preventScroll: true });
  announce(said, true);
});

// Clearing needs no confirm: it is one step, and a pill offers Undo.
let cleared = null; // the history step of the last clear, while its pill can undo it
let undoTimer = 0;
const UNDO_MS = 6000;

// The marks as they bear on the findings, as Save analysis keeps them.
// Empty groups, names and the active group do not count.
function marksKey() {
  const pts = (o) => JSON.stringify(o);
  const auto = state.auto?.groups ? state.auto.groups.filter((g) => g.flat && !g.vertical && g.vph).map((g) => g.name)
    : (state.autoPending || []).map((t) => t.name);
  return pts([state.constraints, state.reflections, state.groups.filter((g) => g.segments.length).map((g) => [!!g.flat, g.segments]), auto]);
}
/** Whether the marks differ from the ones the photo, example or analysis file came with. */
const marksChanged = () => !!state.img && marksKey() !== state.baseMarks;

function clearMarks() {
  // Not while a point is being dragged: the drag holds the mark's index.
  if (drag?.kind === 'point') return;
  // Empty groups count too, but not outside Lines, where they are hidden.
  const before = takeMarks();
  state.constraints = [];
  if (state.mode === 'lines' || state.groups.some((g) => g.segments.length)) state.groups = [];
  state.reflections = [];
  if (state.mode === 'lines') addGroup();
  state.pending = null;
  state.selected = null;
  cleared = commit(before, 'marks cleared');
  setHint(null);
  analyze();
  if (cleared) showUndo();
}

/** The pill's Undo: only while the clear is still the last step. */
function undoClear() {
  if (!cleared || marksHistory.top() !== cleared) { dropUndo(); return false; }
  state.pending = null;
  return stepHistory(-1);
}

let undoPill = null;
function showUndo() {
  if (!undoPill) {
    undoPill = document.createElement('div');
    undoPill.className = 'undo-pill';
    const t = document.createElement('span');
    t.className = 'undo-text';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'undo-btn';
    b.textContent = 'Undo';
    b.addEventListener('click', () => {
      const back = document.activeElement === b;
      undoClear();
      if (back) focusAfterUndoPill();
    });
    undoPill.append(t, b);
    $('stage').append(undoPill);
  }
  const said = clearedText(cleared.marks);
  undoPill.querySelector('.undo-text').textContent = said;
  // The pill is new or was hidden, so a live region on it would be missed.
  announce(`${said}. Undo is above the photo for a few seconds.`);
  // Sit just below the hint pill when it shows, so neither covers the other.
  const h = $('hint');
  undoPill.style.top = h.hidden ? '' : `${h.offsetTop + h.offsetHeight + 8}px`;
  undoPill.hidden = false;
  clearTimeout(undoTimer);
  // It stays while its Undo has focus or hover, and checks again later.
  const later = () => {
    const kept = undoPill.contains(document.activeElement) ||
      (!!undoPill.matches?.(':hover') && matchMedia('(hover: hover)').matches);
    if (kept) undoTimer = setTimeout(later, UNDO_MS);
    else hideUndo();
  };
  undoTimer = setTimeout(later, UNDO_MS);
}
// When the pill hides, focus on it moves to Clear all, or the open page's start.
const UNDO_FOCUS = { mark: 'clear', home: 'markBtn', detail: 'dTitle' };
function focusAfterUndoPill() {
  let el = $(UNDO_FOCUS[ui.view]);
  const usable = (x) => x && !x.disabled && !x.closest('[hidden], [inert]');
  // While marking, a disabled Clear all (just cleared) hands focus to the photo.
  if (!usable(el) && ui.view === 'mark') el = $('canvas');
  if (!usable(el)) el = $('grip');
  if (el && !el.closest('[hidden], [inert]')) el.focus({ preventScroll: true });
}
function hideUndo() {
  clearTimeout(undoTimer);
  if (undoPill) undoPill.hidden = true;
}
/** Forget the pill's clear: a later step or another image makes it stale. */
function dropUndo() {
  cleared = null;
  hideUndo();
}

// Clear all is disabled once the marks are gone, so focus moves to the pill's Undo.
$('clear').addEventListener('click', () => {
  const held = document.activeElement === $('clear');
  clearMarks();
  if (held && cleared && undoPill && !undoPill.hidden) undoPill.querySelector('.undo-btn').focus({ preventScroll: true });
});

$('redetect').addEventListener('click', () => { if (state.img) startAuto(); });
$('newGroup').addEventListener('click', (e) => {
  // Not while a point is being dragged: the drag's step holds the marks.
  if (drag?.kind === 'point') return;
  if (state.groups.length >= MARK_LIMITS.lineGroups) {
    const full = `${MARK_LIMITS.lineGroups} groups is the most the check can handle.`;
    setHint(full);
    return;
  }
  const before = takeMarks();
  addGroup();
  const name = state.groups[state.activeGroup].name;
  commit(before, `group ${name} added`);
  state.pending = null;
  setLinesHint();
  analyze();
  lowerSheet(e.detail !== 0);
  // The new row is not focused and the standing hint is quiet, so say it.
  announce(`Group ${name} added. New lines go into it.`);
});

for (const b of document.querySelectorAll('[data-mode]')) {
  b.addEventListener('click', () => setMode(b.dataset.mode));
}

function setShadowKind(kind) {
  state.shadowKind = kind;
  state.pending = null;
  // Buttons only: sliders carry data-kind too, and a slider has no pressed state.
  for (const b of document.querySelectorAll('button[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
  setHint(null);
  // Dropping a first point changes the Undo label and can disable Clear all.
  const back = listFocus();
  renderLists();
  draw();
  back();
}
for (const b of document.querySelectorAll('button[data-kind]')) b.addEventListener('click', () => setShadowKind(b.dataset.kind));

// A pointer press springs; keyboard activation (detail 0) stays instant.
$('zin').addEventListener('click', (e) => (e.detail ? zoomStep : zoomKey)(1.25));
$('zout').addEventListener('click', (e) => (e.detail ? zoomStep : zoomKey)(0.8));
$('zfit').addEventListener('click', (e) => fitView(e.detail !== 0));

// The photo modules start once per drag, on enter, not on every dragover.
stage.addEventListener('dragenter', warmPhotoModules);
// The highlight goes only once every enter is matched by a leave.
let dragDepth = 0;
const endDrag = () => { dragDepth = 0; stage.classList.remove('drag'); };
stage.addEventListener('dragenter', () => { dragDepth += 1; });
// Any drag may drop (text is refused with a reason); only files light the stage.
stage.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!dragsFiles(e)) return;
  stage.classList.add('drag');
  stage.classList.toggle('drag-replace', marksChanged());
});
stage.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) stage.classList.remove('drag');
});
window.addEventListener('dragend', endDrag);
// A file dropped beside the photo is taken too, so the browser doesn't open it.
const dragsFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragover', (e) => { if (dragsFiles(e)) e.preventDefault(); });
const isJson = (f) => f.type === 'application/json' || /\.json$/i.test(f.name);
const isPhoto = (f) => f.type.startsWith('image/') || IMAGE_EXT.test(f.name) || RAW_EXT.test(f.name);
window.addEventListener('drop', (e) => {
  endDrag();
  if (!dragsFiles(e) && !stage.contains(e.target)) return;
  e.preventDefault();
  const files = [...(e.dataTransfer.files || [])];
  // A picture dragged out of a web page brings its address, not the file.
  if (!files.length && [...(e.dataTransfer.types || [])].includes('text/uri-list')) {
    setHint('That picture came from a web page. Save it to your computer first, then drop the file here.');
    return;
  }
  // A photo and its analysis may come together, in either order.
  const json = files.find(isJson);
  const photo = files.find(isPhoto) || files.find((f) => !isJson(f));
  if (photo) {
    if (!mayReplace('Drop it again')) return;
    loadFile(photo);
    // Applied by loadImage once this photo has opened; supersedes older reads.
    if (json && isPhoto(photo)) { ++state.anaRun; state.pendingAnalysis = json; }
    // Two photos: the second is compared with the first once it has opened.
    const pics = files.filter(isPhoto);
    if (!json && pics.length === 2) state.pendingCompare = { file: pics[1], seq: loadSeq };
  } else if (json) {
    hideGallery();
    loadAnalysisFile(json);
  } else loadFile(files[0]);
});
window.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
  // A copied RAW file may have no image type: it counts by its name.
  const pics = [...(e.clipboardData?.files || [])].filter(isPhoto);
  if (!(item || pics[0]) || !mayReplace('Paste it again')) return;
  // Two copied files (not one picture in two formats): the first opens and the
  // second is compared. The first image item may be the second file.
  const stem = (f) => f.name.replace(/\.[^.]*$/, '');
  const two = pics.length === 2 && stem(pics[0]) !== stem(pics[1]);
  loadFile(two || !item ? pics[0] : item.getAsFile());
  if (two) state.pendingCompare = { file: pics[1], seq: loadSeq };
});

// iOS applies :active on touch only below a touchstart listener.
document.addEventListener('touchstart', () => {}, { passive: true });

// ---------- layout: sidebar on wide screens, bottom sheet on phones ----------

const phone = window.matchMedia('(max-width: 759px)');
// The last thing the lowest detent shows: the answer, without a next step under it.
const peekEnd = () => {
  if (ui.view === 'mark') {
    const empty = state.mode === 'shadow' ? $('listEmpty') : state.mode === 'reflect' ? $('reflEmpty') : null;
    return empty && !empty.hidden ? empty : $('tools');
  }
  if (ui.view !== 'home') return $(ui.view === 'detail' ? 'dSummary' : ui.view === 'compare' ? 'cmpSummary' : 'tools');
  const sum = $('summary');
  return sum.querySelector('.sum-step')?.previousElementSibling || sum;
};
// The mark page's peek ends at an empty note while one shows: follow it.
// Every list rebuild sets hidden again, so only a real change counts.
const peekSeen = new Map();
const peekWatch = new MutationObserver((ms) => {
  let moved = false;
  for (const { target: el } of ms) if (peekSeen.get(el) !== el.hidden) { peekSeen.set(el, el.hidden); moved = true; }
  if (moved && ui.view === 'mark') sheet.refresh(true);
});
for (const id of ['listCard', 'listEmpty', 'reflCard', 'reflEmpty']) { peekSeen.set($(id), $(id).hidden); peekWatch.observe($(id), { attributeFilter: ['hidden'] }); }
sheet = createSheet($('panel'), {
  grip: $('gripWrap'),
  header: $('panelNav'),
  scroller: $('panelScroll'),
  announce,
  // The peek shows the top of the current page: the answer, or the finding's title.
  peekEnd,
  peek: () => {
    const view = $(VIEWS[ui.view]);
    const anchor = peekEnd();
    // Both rectangles move with the sheet, so their difference is the layout offset.
    let bottom = anchor.getBoundingClientRect().bottom - $('panel').getBoundingClientRect().top;
    // Ended inside the answer's box (a next step follows): add the box's own
    // padding and border below, as when the box ends there.
    const box = anchor.parentElement?.closest('.summary');
    if (box) {
      const cs = getComputedStyle(box);
      bottom += (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    }
    return Math.max(112, Math.min(window.innerHeight * 0.46, (view.hidden ? 160 : bottom) + 14 + safeBottom()));
  },
    // As the sheet heads for a detent, the photo moves into the space it leaves,
    // unless the user panned or zoomed, or the sheet springs back.
  onTarget: (d, { from, drag } = {}) => {
    if (d === 'full' || !state.img) return;
    if (drag && from === d) return;
    if (autoFit) fitView(true);
    else if (framedBox) zoomToBox(reframeBox(), true);
  },
});

// `rise`: the first photo just opened, so the sheet springs up from below.
function layout(rise = false) {
  const on = phone.matches && !!state.img;
  const changed = on !== sheet.enabled;
  if (changed) sheet.enable(on, { animate: rise && on });
  document.body.classList.toggle('sheet-on', on);
  return changed && on;
}
phone.addEventListener('change', () => { layout(); if (state.img) fit(); });

// ---------- compare with another copy: listeners ----------
// The home row's label opens the picker; once there is a result, it opens
// the comparison instead (Choose another copy picks a new one).
$('cmpFile').addEventListener('click', (e) => {
  if (cmpPicking) return;
  if (!state.img) {
    e.preventDefault();
    setHint('Open a photo first, then compare it with another copy.');
  } else if (state.cmp?.result) {
    e.preventDefault();
    openCompare({ animate: e.detail !== 0 });
  }
});
$('cmpFile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) loadCompareFile(f);
});
$('cmpOpen').addEventListener('click', (e) => {
  if (state.cmp?.result) openCompare({ animate: e.detail !== 0 });
});
$('cmpAgain').addEventListener('click', pickCompare);
$('cmpRemove').addEventListener('click', (e) => {
  clearCompare();
  goHome({ animate: e.detail !== 0 });
  announce('Other copy removed.');
});
for (const b of $('cmpSeg').querySelectorAll('button')) {
  b.addEventListener('click', () => {
    if (!state.cmp?.result) return;
    state.cmp.show = b.dataset.cmp;
    for (const x of $('cmpSeg').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    labelCanvas();
    draw();
  });
}
$('cmpLimitList').replaceChildren(...COMPARE_LIMITS.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
// While the compare page is open, a dropped or pasted picture is the other
// copy, not a new photo; not while the Examples gallery covers it. These run first (capture, on window) and stop the
// usual handlers only then.
window.addEventListener('drop', (e) => {
  if (ui.view !== 'compare' || !state.img || !$('gallery').hidden) return;
  const f = [...(e.dataTransfer?.files || [])].find(isPhoto);
  if (!f) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  endDrag();
  loadCompareFile(f);
}, true);
window.addEventListener('paste', (e) => {
  if (ui.view !== 'compare' || !state.img || !$('gallery').hidden) return;
  const f = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'))?.getAsFile() || [...(e.clipboardData?.files || [])].find(isPhoto);
  if (!f) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  loadCompareFile(f);
}, true);

$('aiIntro').textContent = `Two trained models look for traces of image generators: ${AI_ABOUT}. They download about 200 MB once, then run on this device, on every photo you open. They look at five parts of each photo, so the check takes a few seconds longer than the others. ${aiTestLine(ACC)} ${AI_LIMITS} Below its threshold it says nothing about authenticity.`;

new ResizeObserver(() => { resize(); sheet.refresh(); }).observe(stage);
layout();
resize();
renderVerdict();

try {
  const v = sessionStorage.getItem('pp-opening');
  if (v) opening();
  if (v && v[0] !== '~') loadKeep().then((k) => setHint(k.crashText(v)), () => {});
} catch {}

// Set up: tells the boot check in index.html that the app started.
document.documentElement.setAttribute('data-booted', '');

const params = new URLSearchParams(location.search);
if (['lines', 'reflect'].includes(params.get('mode'))) state.mode = params.get('mode');
if (params.has('shared') || 'launchQueue' in window) loadKeep().then((k) => k.incoming(loadFile, setHint), () => {});
if (params.has('demo')) demo();
else if (params.has('examples')) showGallery();
