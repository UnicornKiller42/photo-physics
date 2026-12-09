import { analyzeShadows, clipPolygon, clampDeg, MIN_DEG } from './solver.js';
import { analyzeGroup, analyzeHorizon, horizonSegment, LINE_DEG } from './perspective.js';
import { renderDemo } from './demo.js';
import { serialize, parseAnalysis, renderReport, download, baseName, sha256, idRuns } from './report.js';
import { toGray, snapToEdge } from './snap.js';
import { EXAMPLES, imageUrl, thumbUrl, analysisUrl } from './examples.js';
import { runAuto } from './auto.js';
import { horizonPath } from './lens.js';
import { BLOCK } from './grain.js';
import { runAiSignal, modelCached, THRESHOLD as AI_THRESHOLD, ACCURACY as AI_ACCURACY } from './detector.js';
import { readFileInfo, fileFindings, fileRows, compareThumb } from './metadata.js';

const $ = (id) => document.getElementById(id);
const canvas = $('canvas');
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
const MONO = '500 11px ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';
const GROUP_NAMES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const state = {
  img: null,
  src: '', // URL of the opened file, for the AI signal
  name: '',
  hash: null, // SHA-256 of the opened file
  hashPromise: null,
  w: 0,
  h: 0,
  mode: 'shadow', // 'lines' | 'grain' | 'shadow' | 'reflect'
  shadowKind: 'cast', // 'cast' | 'attached'
  constraints: [], // shadow matches: {s, o, deg}
  groups: [], // {name, color, flat, segments: [{a, b, deg}]}
  reflections: [], // {a: object point, b: its reflection, deg}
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
  autoStrict: null, // horizon test over detected groups the user marked as on the ground
  file: null, // what the file's own bytes say (src/metadata.js)
  fileThumb: null, // EXIF thumbnail compared with the image
  fileRun: 0,
  imgRun: 0, // fileRun of the image now shown
  thumbBusy: 0,
};

// AI signal state (see the AI signal section below).
const ai = { running: false, img: null, status: 'idle', score: null, error: '', cached: false, stage: '' };
const MB = (n) => Math.round(n / 1e6);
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

function fit() {
  if (!state.img) return;
  const r = stageRect();
  const pad = 24;
  // Before layout settles the stage can be tiny; keep a sane scale and
  // refit when it resizes (see resize()).
  const s = Math.max(0.01, Math.min((r.width - pad * 2) / state.w, (r.height - pad * 2) / state.h));
  state.view.scale = s;
  autoFit = true;
  state.view.tx = (r.width - state.w * s) / 2;
  state.view.ty = (r.height - state.h * s) / 2;
  draw();
}

function zoomAt(sx, sy, f) {
  const v = state.view;
  const ns = Math.min(40, Math.max(0.02, v.scale * f));
  const k = ns / v.scale;
  v.tx = sx - (sx - v.tx) * k;
  v.ty = sy - (sy - v.ty) * k;
  v.scale = ns;
  autoFit = false;
  draw();
}

// ---------- analysis ----------

function compute() {
  const center = { x: state.w / 2, y: state.h / 2 };
  state.shadowResult = state.constraints.length ? analyzeShadows(state.constraints, center) : null;
  state.reflResult = state.reflections.length ? analyzeGroup(state.reflections, state.w, state.h) : null;
  state.groupResults = state.groups.map((g) => (g.segments.length ? analyzeGroup(g.segments, state.w, state.h) : null));
  const flat = state.groups
    .map((g, i) => ({ g, i, r: state.groupResults[i] }))
    .filter((x) => x.g.flat && x.r && x.r.vph);
  state.horizonResult = null;
  if (flat.length >= 2) {
    const vphs = flat.map((x) => x.r.vph);
    const hr = analyzeHorizon(vphs, state.w, state.h);
    // Draw the horizon the trustworthy groups agree on, when one stands out.
    hr.drawLine = hr.line;
    if (hr.outliers.length) {
      hr.drawLine = analyzeHorizon(vphs.filter((_, j) => j !== hr.outliers[0]), state.w, state.h).line;
    }
    state.horizonResult = { ...hr, groups: flat.map((x) => x.i) };
  }
  state.autoStrict = null;
  const ag = state.auto?.groups || [];
  const aflat = ag.map((g, i) => ({ g, i })).filter((x) => x.g.flat);
  if (aflat.length >= 2) {
    state.autoStrict = { ...analyzeHorizon(aflat.map((x) => x.g.vph), state.w, state.h), groups: aflat.map((x) => x.i) };
  }
}

// ---------- automatic pass ----------

const AUTO_VERTICAL = '#8c8f95';

function startAuto() {
  const run = ++state.autoRun;
  state.auto = { running: true };
  document.body.classList.add('analysing');
  renderVerdict();
  runAuto(state.img, state.w, state.h, (step) => { if (run === state.autoRun) setHint(step); })
    .then((res) => {
      if (run !== state.autoRun) return;
      let c = 0;
      res.groups = res.groups.map((g, i) => ({
        ...g,
        name: `D${i + 1}`,
        color: g.vertical ? AUTO_VERTICAL : GROUP_COLORS[c++ % GROUP_COLORS.length],
        flat: false,
        flagged: res.horizon.flagged.includes(i),
      }));
      state.auto = res;
      setHint(defaultHint());
    })
    .catch(() => {
      if (run !== state.autoRun) return;
      state.auto = { failed: true };
      setHint('The automatic analysis could not run on this image.');
    })
    .finally(() => {
      if (run !== state.autoRun) return;
      document.body.classList.remove('analysing');
      analyze();
      maybeAutoAi();
    });
}

function autoItems() {
  const items = [];
  const a = state.auto;
  if (!a || a.running || a.failed) return items;
  const groups = a.groups;
  const level = groups.filter((g) => !g.vertical);
  if (!groups.length) {
    items.push({ status: 'info', text: 'Perspective (automatic): no straight-line structure found. This check needs buildings, roads, furniture or other straight edges.' });
  } else {
    const strict = state.autoStrict;
    const names = (ix) => joinList(ix.map((i) => groups[i].name));
    if (strict && strict.status !== 'need-more') {
      if (strict.status === 'ok') items.push({ status: 'ok', text: `Perspective: the groups you marked as on the ground (${names(strict.groups)}) share one horizon.` });
      else {
        let t = `Perspective: the groups you marked as on the ground (${names(strict.groups)}) cannot share one horizon.`;
        if (strict.outliers.length) t += ` Without ${groups[strict.groups[strict.outliers[0]]].name}, the others agree.`;
        items.push({ status: 'bad', text: t });
      }
    } else {
      const hz = a.horizon;
      if (hz.flagged.length) {
        const g = groups[hz.flagged[0]];
        const e = hz.errors[hz.flat.indexOf(hz.flagged[0])];
        const others = hz.flat.filter((i) => i !== hz.flagged[0]);
        items.push({
          status: 'lead',
          text: `Lead: lines in ${g.name} point ${e.toFixed(1)}° off the horizon that ${names(others)} share. That is normal for sloped surfaces (roofs, ramps, awnings) and leaning objects, but not for a box or building standing on level ground. Tick "On ground" for the groups that lie level to test this strictly.`,
        });
      } else if (hz.status === 'ok') {
        items.push({ status: 'ok', text: `Perspective (automatic): no large line group points far off the horizon the main directions share. Small groups of a few edges are not judged; they can meet by chance.` });
      } else {
        const why = hz.reason === 'no-vertical'
          ? 'there is no upright structure (buildings, posts, frames), so the tool cannot tell which lines are level.'
          : hz.reason === 'weak-horizon' && hz.detail === 'not-square'
            ? 'no horizon the line groups suggest sits square to the upright edges, so some of those lines are probably not level (roofs, slopes, wires).'
          : hz.reason === 'weak-horizon'
            ? 'the vanishing points are too close together to fix a horizon.'
            : 'it needs three level directions.';
        items.push({ status: 'info', text: `Perspective (automatic): found ${groups.length} line group${groups.length === 1 ? '' : 's'} from ${a.segCount} straight edges. No horizon test: ${why}` });
      }
    }
  }

  const lens = lensItem(a);
  if (lens) items.push(lens);

  (a.horizon?.regions || []).forEach((r, i) => {
    const off = Math.min(...r.errors).toFixed(0);
    const what = r.kind === 'face'
      ? `the top and bottom edges of an upright face meet ${off}° off the scene's horizon, while the object's other edges meet on it`
      : `edges run in two directions whose vanishing points both sit at least ${off}° off the scene's horizon`;
    items.push({
      status: 'lead',
      text: `Lead: in area P${i + 1} (outlined in the Perspective view), ${what}. An object there may come from another photo or another camera angle, or it may simply be tilted, such as a box lying on a slope.`,
    });
  });

  const gr = a.grain;
  const sig = gr.median?.toFixed(1);
  if (gr.level === 'none') {
    items.push({ status: 'info', text: 'Grain: too few smooth areas (sky, walls, plain surfaces) to measure.' });
  } else if (gr.level === 'grainy') {
    items.push({ status: 'info', text: `Grain: smooth areas show ordinary camera grain (σ ${sig}).` });
  } else {
    items.push({
      status: 'info',
      text: `Grain: smooth areas are ${gr.level === 'clean' ? 'very clean' : 'fairly clean'} (σ ${sig}). AI-generated images often look like this, but so do photos that were denoised, resized or compressed. On its own, this proves nothing.`,
    });
  }
  if (gr.patches.length) {
    const p = gr.patches[0];
    items.push({
      status: 'lead',
      text: `Lead: one smooth area (${p.blocks} blocks, outlined in the Grain view) has far less grain than similar areas in the same image. It may have been retouched, pasted or generated.`,
    });
  }
  return items;
}

// Lens distortion is a property of the camera, not a sign of editing, so it
// is always a note: it says how far the perspective leads can be trusted.
function lensItem(a) {
  const L = a.lens;
  if (!L || !a.groups.length) return null;
  const k = L.k1 == null ? '' : `k1 ${fmtK(L.k1)} ± ${L.sigma.toFixed(3)}`;
  if (L.corrected) {
    const kind = L.k1 < 0 ? 'bow outwards (barrel distortion, typical of wide-angle lenses)' : 'bow inwards (pincushion distortion, typical of telephoto zooms)';
    const bow = Math.abs(L.bow * 100);
    return {
      status: 'info',
      text: `Lens: ${L.lines} long straight edges ${kind}; ${k}. An edge across the top of the frame bends by about ${bow < 1 ? bow.toFixed(1) : Math.round(bow)}% of the image height. The automatic perspective check straightens the edges before grouping them, using a simple one-parameter lens model centred on the image, so its leads are less exact than in an undistorted photo. Your own lines are not corrected: prefer edges near the centre.`,
    };
  }
  if (L.measured) {
    return { status: 'info', text: `Lens: ${L.lines} long edges are straight within measurement (${k}). No lens distortion large enough to affect the perspective check.` };
  }
  // Not measurable: only worth saying when perspective raised a lead.
  const leads = (a.horizon?.flagged?.length || 0) + (a.horizon?.regions?.length || 0);
  if (!leads) return null;
  return {
    status: 'info',
    text: L.reason === 'inconsistent'
      ? 'Lens: the long edges disagree on how the lens bends them (some may be curved in the world), so distortion was not measured or corrected. If this photo was taken with a wide-angle lens, bent edges near the frame can cause perspective leads.'
      : `Lens: too few long straight edges (${L.chains}) to measure lens distortion. If this photo was taken with a wide-angle lens, bent edges near the frame can cause perspective leads.`,
  };
}

function fmtK(k) {
  return (k < 0 ? '−' : '+') + Math.abs(k).toFixed(3);
}

function renderLensStats() {
  const el = $('lensStats');
  el.textContent = '';
  const a = state.auto;
  const L = a?.lens;
  if (!L) { el.textContent = a?.running ? 'Measuring…' : ''; return; }
  const rows = [
    ['Long edges used', `${L.lines} of ${L.chains}`],
    ['k1 (division model)', L.k1 == null ? '–' : `${fmtK(L.k1)} ± ${L.sigma.toFixed(3)}`],
    ['Edge bow at top', L.measured ? `${(Math.abs(L.bow) * 100).toFixed(1)}% of height` : '–'],
    ['Result', L.corrected ? (L.k1 < 0 ? 'barrel, corrected' : 'pincushion, corrected') : L.measured ? 'straight' : L.reason === 'inconsistent' ? 'edges disagree' : 'too few edges'],
  ];
  for (const [k, v] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    el.append(dt, dd);
  }
}

function analyze() {
  compute();
  renderVerdict();
  renderLists();
  draw();
}

// Quick update while dragging or sliding: no list rebuild (keeps focus).
function reanalyze() {
  compute();
  renderVerdict();
  markLists();
  draw();
}

const label = (n) => `S${n + 1}`;
function joinList(a) {
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

function verdictItems() {
  const items = autoItems(); // {status:'ok'|'bad'|'lead'|'info', text}
  if (state.file && !state.auto?.running) items.push(...fileFindings(state.file, { w: state.w, h: state.h, thumb: state.fileThumb }));
  const aiIt = state.auto?.running ? null : aiItem();
  if (aiIt) items.push(aiIt);
  const sr = state.shadowResult;
  const n = state.constraints.length;
  if (n === 1) {
    items.push({ status: 'info', text: 'Shadows: one match cannot contradict itself. Add at least two more.' });
  } else if (n >= 2 && sr.consistent) {
    const where = sr.front.length ? 'in front of' : 'behind';
    let t = `Shadows: all ${n} can come from one light source ${where} the camera.`;
    if (n === 2) t += ' Two always agree, so add a third for a real test.';
    items.push({ status: n >= 3 ? 'ok' : 'info', text: t });
  } else if (n >= 2) {
    let t = `Shadows ${joinList(sr.conflict.map(label))} cannot all come from one light source.`;
    if (sr.outliers.length === 1) t += ` Without ${label(sr.outliers[0])}, all the others agree, so it is the likeliest odd one out.`;
    else if (sr.outliers.length > 1 && sr.outliers.length < n) t += ` Removing any one of ${joinList(sr.outliers.map(label))} makes the others agree.`;
    items.push({ status: 'bad', text: t });
  }

  state.groups.forEach((g, gi) => {
    const r = state.groupResults[gi];
    if (!r) return;
    const k = g.segments.length;
    if (r.status === 'need-more') {
      items.push({ status: 'info', text: `Lines ${g.name}: ${k} drawn. Add ${3 - k} more for a real test; two lines always meet.` });
    } else if (r.status === 'ok') {
      items.push({ status: 'ok', text: `Lines ${g.name}: all ${k} meet at one vanishing point.` });
    } else {
      const worst = r.bad.map((i) => `${g.name}${i + 1} (off by ${r.errors[i].toFixed(1)}°)`);
      let t = `Lines ${g.name} do not meet at one point: ${joinList(worst)}.`;
      if (r.outliers.length) t += ` The likeliest odd one out is ${g.name}${r.outliers[0] + 1}.`;
      items.push({ status: 'bad', text: t });
    }
  });

  const rr = state.reflResult;
  if (rr) {
    const k = state.reflections.length;
    if (rr.status === 'need-more') {
      items.push({ status: 'info', text: `Reflections: ${k} drawn. Add ${3 - k} more for a real test; two lines always meet.` });
    } else if (rr.status === 'ok') {
      items.push({ status: 'ok', text: `Reflections: all ${k} lines from objects to their reflections meet at one point, as one flat mirror or water surface requires.` });
    } else {
      const worst = rr.bad.map((i) => `R${i + 1} (off by ${rr.errors[i].toFixed(1)}\u00b0)`);
      let t = `Reflections do not meet at one point: ${joinList(worst)}. A flat mirror or water surface cannot produce this.`;
      if (rr.outliers.length) t += ` The likeliest odd one out is R${rr.outliers[0] + 1}.`;
      items.push({ status: 'bad', text: t });
    }
  }

  const hr = state.horizonResult;
  if (hr) {
    const names = hr.groups.map((i) => state.groups[i].name);
    if (hr.status === 'ok') {
      items.push({ status: 'ok', text: `Horizon: the flat groups ${joinList(names)} share one horizon.` });
    } else if (hr.status === 'bad') {
      let t = `Horizon: groups ${joinList(names)} cannot all lie flat on the same ground. One of them is tilted, or belongs to another photo.`;
      if (hr.outliers.length) t += ` Without group ${names[hr.outliers[0]]}, the others share one horizon, so it is the likeliest odd one out.`;
      else if (names.length === 3) t += ' Mark a fourth flat group to find out which one.';
      items.push({ status: 'bad', text: t });
    } else {
      items.push({ status: 'info', text: `Horizon drawn from groups ${joinList(names)}. Mark a third flat group to test it.` });
    }
  }
  return items;
}

function renderVerdict() {
  const el = $('verdict');
  el.innerHTML = '';
  const items = verdictItems();
  const nBad = items.filter((x) => x.status === 'bad').length;
  const nLead = items.filter((x) => x.status === 'lead').length;
  const summary = document.createElement('p');
  summary.className = 'summary';
  const sub = document.createElement('p');
  sub.className = 'summary-sub';
  if (!state.img) {
    summary.textContent = 'No image';
    sub.textContent = 'Open an image, or browse the worked examples.';
  } else if (state.auto?.running) {
    summary.textContent = 'Analysing…';
    sub.textContent = 'Finding straight edges and measuring grain. Nothing leaves this device.';
  } else if (!items.length) {
    summary.textContent = 'Nothing marked yet';
    sub.textContent = {
      shadow: 'Pair points on shadows with the points that cast them.',
      lines: 'Trace edges that are parallel in the real world.',
      grain: 'No smooth areas to measure.',
      reflect: 'Pair points on objects with the same points in a reflection.',
    }[state.mode];
  } else if (nBad) {
    summary.classList.add('bad');
    summary.textContent = `${nBad} inconsistenc${nBad === 1 ? 'y' : 'ies'}`;
    sub.textContent = 'These marks cannot all belong to one physical scene.';
  } else if (nLead) {
    summary.classList.add('lead');
    summary.textContent = `${nLead} lead${nLead === 1 ? '' : 's'} to check`;
    sub.textContent = 'Worth a closer look. Leads are not proof.';
  } else if (items.some((x) => x.status === 'ok')) {
    summary.classList.add('ok');
    summary.textContent = 'No inconsistency found';
    sub.textContent = 'Within the tolerances you set.';
  } else if (state.auto && !state.auto.running && !items.some((x) => x.status === 'info' && /^(Lines|Shadows|Reflections)/.test(x.text))) {
    summary.textContent = 'No leads found';
    sub.textContent = 'The automatic checks found nothing unusual.';
  } else {
    summary.textContent = 'Not enough marks yet';
    sub.textContent = 'Each check needs at least three marks to mean anything.';
  }
  el.append(summary, sub);
  if (!items.length) return;

  const ul = document.createElement('ol');
  ul.className = 'findings';
  const rank = { bad: 0, lead: 1, ok: 2, info: 3 };
  const ids = currentIds();
  for (const it of [...items].sort((a, b) => rank[a.status] - rank[b.status])) {
    const li = document.createElement('li');
    const g = document.createElement('span');
    g.className = `glyph ${it.status}`;
    g.textContent = { bad: '×', lead: '!', ok: '✓', info: '–' }[it.status];
    g.setAttribute('aria-label', { bad: 'Inconsistent', lead: 'Lead', ok: 'Consistent', info: 'Note' }[it.status]);
    const p = document.createElement('p');
    appendWithIds(p, it.text, ids);
    if (it.progress != null) {
      const sp = document.createElement('span');
      sp.className = 'ai-find-prog';
      sp.textContent = it.progress;
      p.append(sp);
    }
    if (it.action) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn small find-act';
      b.textContent = it.action.label;
      b.addEventListener('click', it.action.run);
      p.append(document.createElement('br'), b);
    }
    li.append(g, p);
    ul.append(li);
  }
  el.append(ul);
  const foot = document.createElement('p');
  foot.className = 'foot';
  foot.textContent = nBad
    ? 'Check the marked items first. A wrong pairing, a second light, or a surface that is not flat can also cause this.'
    : nLead
      ? 'Leads show where to look. Sloped surfaces, retouching for print or web, and lens distortion can also cause them.'
      : 'A clean result does not prove the image is genuine.';
  el.append(foot);
}

/** Item IDs of the current analysis: shadows S1, reflections R1, lines A1,
 * automatic groups D1 and perspective areas P1. Only these become chips. */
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
  for (const r of idRuns(text, ids)) {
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
  const d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height).data;
  const out = new Float32Array(cv.width * cv.height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return { gray: out, w: cv.width, h: cv.height };
}

/** Decode the EXIF thumbnail and compare it with a small copy of the image. */
async function checkThumb(run) {
  const t = state.file?.exif?.thumb;
  if (!t || !state.img || run !== state.fileRun || state.imgRun !== run || state.fileThumb || state.thumbBusy === run) return;
  state.thumbBusy = run;
  let bmp;
  try {
    bmp = await createImageBitmap(new Blob([t.bytes], { type: 'image/jpeg' }), { imageOrientation: 'none' });
  } catch {
    try { bmp = await createImageBitmap(new Blob([t.bytes], { type: 'image/jpeg' })); } catch { return; }
  }
  if (run !== state.fileRun) return;
  const o = state.file.exif.orientation || 1;
  const tc = orientedCanvas(bmp, bmp.width, bmp.height, o, 256);
  // The browser already shows the main image upright.
  const mc = orientedCanvas(state.img, state.w, state.h, 1, 384);
  const res = compareThumb(grayOf(tc), grayOf(mc));
  res.thumbCanvas = tc;
  res.mainCanvas = mc;
  state.fileThumb = res;
  analyze();
}

function renderFileCard() {
  const card = $('fileCard');
  const info = state.file;
  card.hidden = !state.img;
  const el = $('fileStats');
  el.textContent = '';
  const thumbs = $('fileThumbs');
  const text = $('fileText');
  if (!info) {
    el.textContent = state.img ? 'Reading the file…' : '';
    thumbs.hidden = true;
    text.hidden = true;
    return;
  }
  for (const [k, v] of fileRows(info, { w: state.w, h: state.h, thumb: state.fileThumb })) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    dd.title = v;
    el.append(dt, dd);
  }

  const tc = state.fileThumb;
  thumbs.hidden = !tc?.thumbCanvas;
  if (tc?.thumbCanvas) {
    const put = (id, cv) => {
      const fig = $(id);
      fig.querySelector('canvas')?.remove();
      cv.setAttribute('aria-hidden', 'true');
      fig.prepend(cv);
    };
    put('ftThumb', tc.thumbCanvas);
    put('ftMain', tc.mainCanvas);
    thumbs.classList.toggle('differs', !!tc.differs);
  }

  // Readable text from the metadata: generator settings, comments, history.
  const ul = $('fileTextList');
  ul.textContent = '';
  const lines = [];
  for (const g of info.generators) lines.push([g.where, g.text]);
  for (const tx of info.text) if (!info.generators.some((g) => g.where.includes(tx.key))) lines.push([tx.key, tx.value]);
  for (const h of info.xmp?.history || []) lines.push(['XMP history', [h.action, h.agent, h.when].filter(Boolean).join(' · ')]);
  if (info.c2pa?.generator) lines.push(['C2PA claim generator', `${info.c2pa.generator} (not verified)`]);
  const seen = new Set();
  for (const [k, v] of lines) {
    const key = `${k}|${v}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const li = document.createElement('li');
    const b = document.createElement('span');
    b.className = 'ftk';
    b.textContent = k;
    const p = document.createElement('span');
    p.className = 'ftv';
    const s = String(v).replace(/\s+/g, ' ');
    p.textContent = s.length > 400 ? `${s.slice(0, 399)}…` : s;
    li.append(b, p);
    ul.append(li);
    if (ul.children.length >= 24) break;
  }
  text.hidden = !ul.children.length;
}

// ---------- side lists ----------

function renderLists() {
  renderGrainCard();
  renderFileCard();
  updateExportButtons();
  renderShadowList();
  renderGroupList();
  renderReflList();
  $('clear').disabled = !state.constraints.length && !state.groups.some((g) => g.segments.length) &&
    !state.reflections.length && !state.pending;
}

function renderReflList() {
  const list = $('reflList');
  $('reflCard').hidden = state.mode !== 'reflect' || state.reflections.length === 0;
  list.innerHTML = '';
  state.reflections.forEach((k, i) => {
    const li = document.createElement('li');
    const id = document.createElement('span');
    id.className = 'tid';
    id.textContent = `R${i + 1}`;
    const range = document.createElement('input');
    range.type = 'range';
    range.min = '0.5';
    range.max = '15';
    range.step = '0.5';
    range.value = String(k.deg);
    range.setAttribute('aria-label', `Tolerance for R${i + 1}, in degrees`);
    const val = document.createElement('span');
    val.className = 'val';
    const caption = () => `\u00b1${k.deg.toFixed(1)}\u00b0`;
    val.textContent = caption();
    range.addEventListener('input', () => {
      k.deg = Number(range.value);
      val.textContent = caption();
      reanalyze();
    });
    range.addEventListener('focus', () => select({ kind: 'refl', i }));
    const del = deleteButton(`Remove R${i + 1}`, () => removeSelected({ kind: 'refl', i }));
    li.append(id, range, val, del);
    li.addEventListener('mouseenter', () => select({ kind: 'refl', i }));
    list.append(li);
  });
  markLists();
}

function renderShadowList() {
  const list = $('list');
  $('listCard').hidden = state.mode !== 'shadow';
  $('listEmpty').hidden = state.constraints.length > 0;
  list.innerHTML = '';
  state.constraints.forEach((k, i) => {
    const li = document.createElement('li');
    const id = document.createElement('span');
    id.className = 'tid';
    id.textContent = k.type === 'attached' ? `S${i + 1} att` : `S${i + 1}`;
    if (k.type === 'attached') id.title = 'Attached shadow';
    const range = document.createElement('input');
    range.type = 'range';
    range.min = '0.5';
    range.max = '30';
    range.step = '0.5';
    range.value = String(k.deg);
    range.setAttribute('aria-label', `Tolerance for S${i + 1}, in degrees`);
    const val = document.createElement('span');
    val.className = 'val';
    const caption = () => `\u00b1${k.deg.toFixed(1)}\u00b0`;
    val.textContent = caption();
    range.addEventListener('input', () => {
      k.deg = clampDeg(range.value);
      val.textContent = caption();
      reanalyze();
    });
    range.addEventListener('focus', () => select({ kind: 'shadow', i }));
    const del = deleteButton(`Remove S${i + 1}`, () => removeSelected({ kind: 'shadow', i }));
    li.append(id, range, val, del);
    li.addEventListener('mouseenter', () => select({ kind: 'shadow', i }));
    list.append(li);
  });
  markLists();
}

function renderAutoGroups() {
  const wrap = $('autoGroups');
  wrap.innerHTML = '';
  const a = state.auto;
  $('autoNote').textContent = !a ? '' : a.running ? 'Detecting…' : a.failed ? 'Detection failed on this image.'
    : a.groups.length ? `${a.groups.length} group${a.groups.length === 1 ? '' : 's'} from ${a.segCount} straight edges. Tick the ones that lie level, such as floors, roads and the tops of walls.`
      : 'No straight-line structure found.';
  if (!a?.groups) return;
  a.groups.forEach((g, gi) => {
    const li = document.createElement('li');
    li.className = 'group';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'gpick';
    pick.style.setProperty('--g', g.color);
    const selected = state.selected?.kind === 'auto' && state.selected.g === gi;
    pick.setAttribute('aria-pressed', String(selected));
    pick.setAttribute('aria-label', `Highlight group ${g.name}`);
    const sw = document.createElement('span');
    sw.className = 'gswatch';
    const nm = document.createElement('span');
    nm.className = 'gname';
    nm.textContent = g.name;
    const txt = document.createElement('span');
    txt.className = 'gtxt';
    txt.textContent = `${g.segments.length} lines${g.vertical ? ' · vertical' : ''}`;
    pick.append(sw, nm, txt);
    pick.addEventListener('click', () => {
      state.selected = selected ? null : { kind: 'auto', g: gi };
      renderAutoGroups();
      draw();
    });
    li.append(pick);
    if (!g.vertical) {
      const flat = document.createElement('label');
      flat.className = 'gflat';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = g.flat;
      cb.addEventListener('change', () => { g.flat = cb.checked; analyze(); });
      flat.append(cb, document.createTextNode('On ground'));
      li.append(flat);
    } else {
      li.append(document.createElement('span'));
    }
    li.append(deleteButton(`Remove group ${g.name}`, () => {
      a.groups.splice(gi, 1);
      state.selected = null;
      analyze();
    }));
    wrap.append(li);
  });
}

function renderGrainCard() {
  const gr = state.auto?.grain;
  const el = $('grainStats');
  el.textContent = '';
  if (!gr) { el.textContent = state.auto?.running ? 'Measuring…' : 'Open an image to measure its grain.'; return; }
  const rows = [
    ['Smooth areas', gr.level === 'none' ? 'too few to measure' : `${Math.round((gr.measured / Math.max(1, gr.total)) * 100)}% of the image`],
    ['Typical grain', gr.median == null || gr.level === 'none' ? '–' : `σ ${gr.median.toFixed(2)}`],
    ['Odd areas', String(gr.patches.length)],
  ];
  if (gr.reduced) rows.push(['Measured at', `${Math.round(gr.scale * 100)}% size`]);
  for (const [k, v] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    el.append(dt, dd);
  }
}

function renderGroupList() {
  const wrap = $('groups');
  $('groupCard').hidden = state.mode !== 'lines';
  renderAutoGroups();
  renderLensStats();
  wrap.innerHTML = '';
  state.groups.forEach((g, gi) => {
    const li = document.createElement('li');
    li.className = 'group';
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'gpick';
    pick.style.setProperty('--g', g.color);
    pick.setAttribute('aria-pressed', String(gi === state.activeGroup));
    pick.setAttribute('aria-label', `Draw into group ${g.name}`);
    const sw = document.createElement('span');
    sw.className = 'gswatch';
    const nm = document.createElement('span');
    nm.className = 'gname';
    nm.textContent = g.name;
    const txt = document.createElement('span');
    txt.className = 'gtxt';
    pick.append(sw, nm, txt);
    pick.addEventListener('click', () => { state.activeGroup = gi; state.pending = null; renderGroupList(); setLinesHint(); draw(); });

    const flat = document.createElement('label');
    flat.className = 'gflat';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = g.flat;
    cb.addEventListener('change', () => { g.flat = cb.checked; analyze(); });
    flat.append(cb, document.createTextNode('On ground'));

    const del = deleteButton(`Remove group ${g.name}`, () => {
      state.groups.splice(gi, 1);
      state.activeGroup = Math.max(0, Math.min(state.activeGroup, state.groups.length - 1));
      state.selected = null;
      if (!state.groups.length) addGroup();
      analyze();
    });
    li.append(pick, flat, del);
    wrap.append(li);
  });
  markLists();
}

function deleteButton(aria, onClick) {
  const b = document.createElement('button');
  b.className = 'del';
  b.type = 'button';
  b.textContent = '×';
  b.setAttribute('aria-label', aria);
  b.addEventListener('click', onClick);
  return b;
}

function markLists() {
  const rbad = new Set(state.reflResult?.bad || []);
  [...$('reflList').children].forEach((li, i) => {
    li.classList.toggle('conflict', rbad.has(i));
    li.classList.toggle('sel', state.selected?.kind === 'refl' && state.selected.i === i);
  });
  const conflict = new Set(state.shadowResult?.conflict || []);
  [...$('list').children].forEach((li, i) => {
    li.classList.toggle('conflict', conflict.has(i));
    li.classList.toggle('sel', state.selected?.kind === 'shadow' && state.selected.i === i);
  });
  [...$('groups').children].forEach((li, gi) => {
    const r = state.groupResults[gi];
    const hr = state.horizonResult;
    const hrBad = hr?.status === 'bad' && hr.groups.includes(gi) &&
      (!hr.outliers.length || hr.groups[hr.outliers[0]] === gi);
    li.classList.toggle('conflict', r?.status === 'bad' || hrBad);
    const txt = li.querySelector('.gtxt');
    const g = state.groups[gi];
    if (txt && g) txt.textContent = `${g.segments.length} line${g.segments.length === 1 ? '' : 's'}`;
    li.classList.toggle('sel', gi === state.activeGroup);
  });
}

function select(sel) {
  state.selected = sel;
  markLists();
  draw();
}

function removeSelected(sel = state.selected) {
  if (!sel) return;
  if (sel.kind === 'shadow') state.constraints.splice(sel.i, 1);
  else if (sel.kind === 'refl') state.reflections.splice(sel.i, 1);
  else state.groups[sel.g]?.segments.splice(sel.i, 1);
  state.selected = null;
  analyze();
}

function addGroup() {
  const i = state.groups.length;
  state.groups.push({
    name: GROUP_NAMES[i % 26] + (i >= 26 ? String(Math.floor(i / 26)) : ''),
    color: GROUP_COLORS[i % GROUP_COLORS.length],
    flat: false,
    segments: [],
  });
  state.activeGroup = i;
}

// ---------- mode ----------

function setMode(mode) {
  state.mode = mode;
  state.pending = null;
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  }
  $('shadowHelp').hidden = mode !== 'shadow';
  $('linesHelp').hidden = mode !== 'lines';
  $('reflectHelp').hidden = mode !== 'reflect';
  $('grainHelp').hidden = mode !== 'grain';
  $('grainCard').hidden = mode !== 'grain';
  if (mode === 'lines' && !state.groups.length) addGroup();
  if (state.img) {
    if (mode === 'lines') setLinesHint();
    else if (mode === 'grain') setHint('Blue: smooth areas with little grain. Red outline: much less grain than similar areas.');
    else if (mode === 'reflect') setHint('Click a point on an object, then the same point in its reflection.');
    else setHint('Click a sharp point on a shadow to start.');
  }
  analyze();
}

function setLinesHint() {
  setHint(defaultHint());
}

// ---------- drawing ----------

function resize() {
  // On a phone the gallery grows the stage to its full length; the hidden canvas need not follow.
  if (stage.classList.contains('browsing')) return;
  const r = stageRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (state.img && autoFit) fit();
  else draw();
}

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
  for (const h of hs) { p = clipPolygon(p, h); if (p.length < 3) return []; }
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
  const t = (k.deg * Math.PI) / 180;
  const rot = (a) => ({ x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) });
  const a = rot(t);
  const b = rot(-t);
  return [k.s, { x: k.s.x + a.x * reach, y: k.s.y + a.y * reach }, { x: k.s.x + b.x * reach, y: k.s.y + b.y * reach }];
}

function draw() {
  const r = stageRect();
  ctx.clearRect(0, 0, r.width, r.height);
  if (!state.img) return;
  $('zoomPct').textContent = `${Math.round(state.view.scale * 100)}%`;
  const v = state.view;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(state.img, v.tx, v.ty, state.w * v.scale, state.h * v.scale);

  const dimShadows = state.mode !== 'shadow';
  ctx.globalAlpha = dimShadows ? 0.3 : 1;
  drawShadows();
  ctx.globalAlpha = 1;
  if (state.mode === 'grain') drawGrain();
  if (state.mode === 'lines') { drawAuto(); drawRegions(); }
  ctx.globalAlpha = state.mode !== 'lines' ? 0.3 : 1;
  drawLines();
  ctx.globalAlpha = state.mode !== 'reflect' ? 0.3 : 1;
  drawReflections();
  ctx.globalAlpha = 1;
  drawPending();
  drawLoupe();
}

// While a finger aims or drags a point, a magnifier above it shows what is underneath.
let loupe = null; // {x, y} in screen pixels, or null
const LOUPE_R = 52;
const LOUPE_ZOOM = 3;

function drawLoupe() {
  if (!loupe || rectOverride) return;
  const r = stageRect();
  const gap = LOUPE_R + 44;
  const c = {
    x: Math.min(r.width - LOUPE_R - 4, Math.max(LOUPE_R + 4, loupe.x)),
    y: loupe.y - gap >= LOUPE_R + 4 ? loupe.y - gap : loupe.y + gap,
  };
  const ip = toImage(loupe.x, loupe.y);
  const half = LOUPE_R / (state.view.scale * LOUPE_ZOOM);
  ctx.save();
  ctx.beginPath();
  ctx.arc(c.x, c.y, LOUPE_R, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.ink;
  ctx.fill();
  ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(state.img, ip.x - half, ip.y - half, half * 2, half * 2, c.x - LOUPE_R, c.y - LOUPE_R, LOUPE_R * 2, LOUPE_R * 2);
  ctx.restore();
  // Crosshair with a gap at the centre, so the target pixel stays visible.
  ctx.lineWidth = 1;
  for (const [color, w] of [[COLORS.ink, 3], [COLORS.sel, 1]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(c.x + dx * 4, c.y + dy * 4);
      ctx.lineTo(c.x + dx * 14, c.y + dy * 14);
    }
    ctx.stroke();
  }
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
    const poly = clipToView(wedgePolygon(k, behind, reach));
    if (poly.length < 3) return;
    pathPoly(poly);
    ctx.fillStyle = conflict.has(i) ? COLORS.badWedge : COLORS.wedge;
    ctx.fill();
  });

  if (res && res.consistent && state.constraints.length >= 2) {
    const region = res.front.length ? res.front : res.behind;
    for (const piece of res.front.length ? res.frontAll : res.behindAll) {
      const vis = clipToView(piece);
      if (vis.length < 3) continue;
      pathPoly(vis);
      ctx.fillStyle = COLORS.region;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = COLORS.regionEdge;
      ctx.stroke();
    }
    if (state.mode === 'shadow') offscreenArrow(nearestTo(region, { x: state.w / 2, y: state.h / 2 }), 'light is this way', COLORS.regionEdge);
  }

  state.constraints.forEach((k, i) => {
    const bad = conflict.has(i);
    const sel = state.selected?.kind === 'shadow' && state.selected.i === i;
    if (k.type === 'attached') { drawAttached(k, i, bad, sel, behind, base); return; }
    const s = toScreen(k.s);
    const o = toScreen(k.o);
    ctx.lineWidth = sel ? 2.5 : 1.5;
    ctx.strokeStyle = bad ? COLORS.bad : COLORS.axis;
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
  ctx.beginPath();
  ctx.moveTo(p.x - dy * 14, p.y + dx * 14);
  ctx.lineTo(p.x + dy * 14, p.y - dx * 14);
  ctx.moveTo(p.x, p.y);
  ctx.lineTo(p.x + dx * 28, p.y + dy * 28);
  ctx.stroke();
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

function drawAuto() {
  const a = state.auto;
  if (!a?.groups) return;
  const rr = stageRect();
  // Horizon from the detected level groups, unless the user's own groups draw one.
  const line = state.autoStrict?.line || a.horizon.line;
  if (line && !state.horizonResult?.drawLine) {
    // After a lens correction the horizon is straight in the corrected
    // scene, so in the photo it is drawn as the curve it maps to.
    const path = a.lens?.corrected ? horizonPath(line, a.lens.k1, state.w, state.h) : horizonSegment(line, state.w, state.h);
    if (path) {
      ctx.setLineDash([10, 6]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = COLORS.horizon;
      ctx.beginPath();
      path.forEach((pt, i) => {
        const p = toScreen(pt);
        if (i) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  a.groups.forEach((g, gi) => {
    const flagged = g.flagged && !state.autoStrict;
    const bad = state.autoStrict?.status === 'bad' && state.autoStrict.outliers.length && state.autoStrict.groups[state.autoStrict.outliers[0]] === gi;
    const col = flagged || bad ? COLORS.bad : g.color;
    const sel = state.selected?.kind === 'auto' && state.selected.g === gi;
    ctx.strokeStyle = col;
    ctx.lineWidth = sel ? 2.5 : flagged || bad ? 1.75 : 1.25;
    const manual = state.groups.some((mg) => mg.segments.length);
    ctx.globalAlpha = (state.selected?.kind === 'auto' && !sel) || manual ? 0.35 : 0.9;
    ctx.beginPath();
    for (const sg of g.segments) {
      const p = toScreen(sg.a);
      const q = toScreen(sg.b);
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (!g.vp.infinite) {
      const q = toScreen(g.vp);
      if (q.x > 0 && q.x < rr.width && q.y > 0 && q.y < rr.height) {
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(q.x, q.y, 6, 0, Math.PI * 2);
        ctx.stroke();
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
  const k = gr.scale;
  const size = (BLOCK / k) * state.view.scale;
  // Dim the photo so the measured areas read on bright skies too.
  const o = toScreen({ x: 0, y: 0 });
  ctx.fillStyle = 'rgba(13, 14, 16, 0.6)';
  ctx.fillRect(o.x, o.y, state.w * state.view.scale, state.h * state.view.scale);
  for (const b of gr.blocks) {
    if (b.sigma >= 1) continue;
    const p = toScreen({ x: (1 + b.x * BLOCK) / k, y: (1 + b.y * BLOCK) / k });
    const x0 = Math.round(p.x), y0 = Math.round(p.y);
    ctx.fillStyle = b.sigma < 0.3 ? 'rgba(82, 199, 255, 0.8)' : 'rgba(82, 199, 255, 0.4)';
    ctx.fillRect(x0, y0, Math.round(p.x + size) - x0, Math.round(p.y + size) - y0);
  }
  ctx.strokeStyle = COLORS.bad;
  ctx.lineWidth = 1.5;
  gr.patches.forEach((pt, i) => {
    const p = toScreen({ x: (1 + pt.x0 * BLOCK) / k, y: (1 + pt.y0 * BLOCK) / k });
    const q = toScreen({ x: (1 + pt.x1 * BLOCK) / k, y: (1 + pt.y1 * BLOCK) / k });
    ctx.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
    tag({ x: p.x, y: p.y - 4 }, `G${i + 1}`, COLORS.bad);
  });
}

function drawLines() {
  const base = ctx.globalAlpha;
  // Horizon first, under everything else.
  const hr = state.horizonResult;
  if (hr?.drawLine) {
    const seg = horizonSegment(hr.drawLine, state.w, state.h);
    if (seg) {
      const a = toScreen(seg[0]);
      const b = toScreen(seg[1]);
      ctx.setLineDash([10, 6]);
      ctx.lineWidth = 2;
      const trusted = hr.status !== 'bad' || hr.outliers.length > 0;
      ctx.strokeStyle = trusted ? COLORS.horizon : COLORS.bad;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      // Label near the right edge of the view, clear of the arrows on the left.
      const r = stageRect();
      const text = trusted ? 'horizon' : 'best-fit horizon (groups disagree)';
      ctx.font = MONO;
      const tw = ctx.measureText(text).width;
      const lx = r.width - 56 - tw;
      const t = (lx + tw / 2 - a.x) / ((b.x - a.x) || 1e-9);
      const ly = a.y + (b.y - a.y) * t;
      if (ly > 10 && ly < r.height - 10) {
        ctx.fillStyle = trusted ? COLORS.horizon : COLORS.bad;
        ctx.fillText(text, lx, ly - 6);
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
      g.segments.forEach((sg) => {
        const m = { x: (sg.a.x + sg.b.x) / 2, y: (sg.a.y + sg.b.y) / 2 };
        const target = r.vp.infinite
          ? { x: m.x + r.vp.dx * state.w * 50, y: m.y + r.vp.dy * state.w * 50 }
          : r.vp;
        const p = toScreen(m);
        const q = toScreen(target);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
      });
      ctx.setLineDash([]);
      ctx.globalAlpha = base;
      if (!r.vp.infinite) {
        const q = toScreen(r.vp);
        const rr = stageRect();
        if (q.x > 0 && q.x < rr.width && q.y > 0 && q.y < rr.height) {
          ctx.lineWidth = 2;
          ctx.strokeStyle = g.color;
          ctx.beginPath();
          ctx.arc(q.x, q.y, 7, 0, Math.PI * 2);
          ctx.moveTo(q.x - 11, q.y);
          ctx.lineTo(q.x + 11, q.y);
          ctx.moveTo(q.x, q.y - 11);
          ctx.lineTo(q.x, q.y + 11);
          ctx.stroke();
          tag({ x: q.x + 4, y: q.y + 2 }, g.name, g.color);
        } else if (active) {
          offscreenArrow(r.vp, `vanishing point ${g.name}`, g.color);
        }
      }
    }
    g.segments.forEach((sg, i) => {
      const sel = state.selected?.kind === 'line' && state.selected.g === gi && state.selected.i === i;
      const isBad = bad.has(i);
      const a = toScreen(sg.a);
      const b = toScreen(sg.b);
      ctx.lineWidth = sel ? 3 : 2;
      ctx.strokeStyle = isBad ? COLORS.bad : g.color;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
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
    state.reflections.forEach((sg) => {
      const m = { x: (sg.a.x + sg.b.x) / 2, y: (sg.a.y + sg.b.y) / 2 };
      const target = r.vp.infinite ? { x: m.x + r.vp.dx * state.w * 50, y: m.y + r.vp.dy * state.w * 50 } : r.vp;
      const p = toScreen(m);
      const q = toScreen(target);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
      if (r.vp.infinite) {
        const q2 = toScreen({ x: m.x - r.vp.dx * state.w * 50, y: m.y - r.vp.dy * state.w * 50 });
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q2.x, q2.y);
        ctx.stroke();
      }
    });
    ctx.setLineDash([]);
    ctx.globalAlpha = base;
  }
  state.reflections.forEach((sg, i) => {
    const sel = state.selected?.kind === 'refl' && state.selected.i === i;
    const isBad = bad.has(i);
    const a = toScreen(sg.a);
    const b = toScreen(sg.b);
    const color = isBad ? COLORS.bad : REFL_COLOR;
    ctx.lineWidth = sel ? 3 : 2;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    handle(a, 'circle', color, sel, isHover('refl', i, 'a'), 5);
    handle(b, 'square', color, sel, isHover('refl', i, 'b'), 4);
    tag({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, `R${i + 1}`, color);
  });
}

function drawPending() {
  if (!state.pending) return;
  const s = toScreen(state.pending);
  const color = state.mode === 'lines' ? (state.groups[state.activeGroup]?.color || COLORS.sel)
    : state.mode === 'reflect' ? REFL_COLOR : COLORS.sel;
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
  handle(s, state.mode === 'shadow' ? 'square' : 'circle', color, true, false);
}

function isHover(kind, gOrI, which, i) {
  const h = state.hover;
  if (!h || h.kind !== kind || h.which !== which) return false;
  return kind === 'line' ? h.g === gOrI && h.i === i : h.i === gOrI;
}

function handle(p, shape, fill, sel, hover, size = 5) {
  const r = hover ? size + 1.5 : size;
  ctx.lineWidth = sel ? 2 : 1.5;
  ctx.strokeStyle = sel ? COLORS.sel : COLORS.ink;
  ctx.fillStyle = fill;
  ctx.beginPath();
  if (shape === 'square') ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
  else ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function tag(p, text, color) {
  // Marks from the checks not in use are drawn faintly and without labels.
  if (ctx.globalAlpha < 1) return;
  ctx.font = MONO;
  const w = ctx.measureText(text).width + 8;
  const x = Math.round(p.x + 9);
  const y = Math.round(p.y - 20);
  ctx.fillStyle = 'rgba(13, 14, 16, 0.86)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, 15, 3);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(text, x + 4, y + 11);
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

/** When a target point is off screen, point towards it from the edge. */
function offscreenArrow(target, text, color) {
  if (!target) return;
  const r = stageRect();
  const t = toScreen(target);
  if (t.x >= 0 && t.x <= r.width && t.y >= 0 && t.y <= r.height) return;
  const cx = r.width / 2;
  const cy = r.height / 2;
  const dx = t.x - cx;
  const dy = t.y - cy;
  const k = Math.min((r.width / 2 - 30) / Math.abs(dx || 1e-9), (r.height / 2 - 30) / Math.abs(dy || 1e-9));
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
  const lx = Math.min(r.width - tw - 8, Math.max(8, ax - tw / 2 - Math.cos(ang) * 40));
  // Keep clear of the hint pill at the top.
  const ly = Math.min(r.height - 8, Math.max(64, ay - Math.sin(ang) * 26));
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.strokeText(text, lx, ly);
  ctx.fillStyle = color;
  ctx.fillText(text, lx, ly);
}

// ---------- input ----------

function hitTest(sx, sy, R = 12) {
  if (state.mode === 'reflect') {
    for (let i = state.reflections.length - 1; i >= 0; i--) {
      for (const which of ['a', 'b']) {
        const p = toScreen(state.reflections[i][which]);
        if (Math.hypot(p.x - sx, p.y - sy) <= R) return { kind: 'refl', i, which };
      }
    }
    return null;
  }
  if (state.mode === 'lines') {
    for (let gi = state.groups.length - 1; gi >= 0; gi--) {
      const segs = state.groups[gi].segments;
      for (let i = segs.length - 1; i >= 0; i--) {
        for (const which of ['a', 'b']) {
          const p = toScreen(segs[i][which]);
          if (Math.hypot(p.x - sx, p.y - sy) <= R) return { kind: 'line', g: gi, i, which };
        }
      }
    }
    return null;
  }
  for (let i = state.constraints.length - 1; i >= 0; i--) {
    for (const which of state.constraints[i].type === 'attached' ? ['n', 'p'] : ['o', 's']) {
      const p = toScreen(state.constraints[i][which]);
      if (Math.hypot(p.x - sx, p.y - sy) <= R) return { kind: 'shadow', i, which };
    }
  }
  return null;
}

function pointRef(hit) {
  if (hit.kind === 'shadow') return state.constraints[hit.i];
  if (hit.kind === 'refl') return state.reflections[hit.i];
  return state.groups[hit.g].segments[hit.i];
}

let drag = null;
const pointers = new Map(); // for pinch zoom

function local(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

// Fingers are less precise than a mouse: a wider grab radius, and touch and
// hold to aim with the loupe before a point is placed.
const isTouch = (e) => e.pointerType === 'touch' || e.pointerType === 'pen';
const HOLD_MS = 350;
let holdTimer = 0;

canvas.addEventListener('pointerdown', (e) => {
  if (!state.img) return;
  canvas.setPointerCapture(e.pointerId);
  const p = local(e);
  pointers.set(e.pointerId, p);
  clearTimeout(holdTimer);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    drag = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    loupe = null;
    draw();
    return;
  }
  const hit = hitTest(p.x, p.y, isTouch(e) ? 22 : 12);
  if (hit && !state.pending) {
    state.selected = hit.kind === 'line' ? { kind: 'line', g: hit.g, i: hit.i } : { kind: hit.kind, i: hit.i };
    if (hit.kind === 'line') state.activeGroup = hit.g;
    // Keep the grab offset, so the point does not jump to the centre of the finger.
    const q = toScreen(pointRef(hit)[hit.which]);
    drag = { kind: 'point', hit, moved: false, off: { x: q.x - p.x, y: q.y - p.y } };
    if (isTouch(e)) loupe = q;
    renderGroupList();
  } else {
    drag = { kind: 'pan', start: p, tx: state.view.tx, ty: state.view.ty, moved: false };
    if (isTouch(e) && state.mode !== 'grain') {
      const d = drag;
      holdTimer = setTimeout(() => {
        if (drag !== d || d.moved || pointers.size !== 1) return;
        drag = { kind: 'aim', at: d.start };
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
  state.mouse = toImage(p.x, p.y);
  const inside = state.mouse.x >= 0 && state.mouse.y >= 0 && state.mouse.x <= state.w && state.mouse.y <= state.h;
  $('coords').textContent = inside ? `x ${Math.round(state.mouse.x)}  y ${Math.round(state.mouse.y)}` : '';
  if (drag?.kind === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    state.view.tx += mid.x - drag.mid.x;
    autoFit = false;
    state.view.ty += mid.y - drag.mid.y;
    zoomAt(mid.x, mid.y, dist / (drag.dist || dist));
    drag.dist = dist;
    drag.mid = mid;
    return;
  }
  if (drag?.kind === 'pan') {
    const dx = p.x - drag.start.x;
    const dy = p.y - drag.start.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) {
      state.view.tx = drag.tx + dx;
      autoFit = false;
      state.view.ty = drag.ty + dy;
      canvas.classList.add('grab');
    }
    draw();
    return;
  }
  if (drag?.kind === 'aim') {
    drag.at = p;
    loupe = p;
    draw();
    return;
  }
  if (drag?.kind === 'point') {
    drag.moved = true;
    const q = { x: p.x + drag.off.x, y: p.y + drag.off.y };
    pointRef(drag.hit)[drag.hit.which] = toImage(q.x, q.y);
    if (loupe) loupe = q;
    reanalyze();
    return;
  }
  const h = hitTest(p.x, p.y);
  const changed = JSON.stringify(h) !== JSON.stringify(state.hover);
  state.hover = h;
  canvas.classList.toggle('over-handle', !!h && !state.pending);
  if (changed || state.pending) draw();
});

function endPointer(e) {
  pointers.delete(e.pointerId);
  clearTimeout(holdTimer);
  if (loupe) { loupe = null; draw(); }
  if (!state.img || !drag) return;
  const p = local(e);
  const d = drag;
  if (d.kind === 'pinch') {
    if (pointers.size === 0) drag = null;
    return;
  }
  drag = null;
  canvas.classList.remove('grab');
  if (d.kind === 'aim') {
    if (e.type === 'pointerup') addPoint(toImage(d.at.x, d.at.y));
    return;
  }
  if (d.kind === 'point') {
    if (d.moved) {
      const ref = pointRef(d.hit);
      ref[d.hit.which] = refine(ref[d.hit.which]);
      analyze();
    }
    return;
  }
  if (d.kind === 'pan' && !d.moved && e.type === 'pointerup') addPoint(toImage(p.x, p.y));
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

canvas.addEventListener('pointerleave', () => {
  state.mouse = null;
  state.hover = null;
  draw();
});

canvas.addEventListener('wheel', (e) => {
  if (!state.img) return;
  e.preventDefault();
  const p = local(e);
  zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
}, { passive: false });

let grayCache = null;
function refine(p) {
  if (!state.snap || !state.img) return p;
  try {
    if (!grayCache || grayCache.img !== state.img) {
      const c = document.createElement('canvas');
      c.width = state.w; c.height = state.h;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(state.img, 0, 0);
      grayCache = { img: state.img, g: toGray(cx.getImageData(0, 0, state.w, state.h).data, state.w, state.h) };
    }
    return snapToEdge(grayCache.g, state.w, state.h, p, Math.max(3, Math.round(8 / state.view.scale)));
  } catch { return p; } // tainted canvas: leave the point as clicked
}

function addPoint(p) {
  if (state.mode === 'grain') return;
  p = refine(p);
  if (!state.pending) {
    state.pending = p;
    setHint({
      shadow: state.shadowKind === 'attached'
        ? 'Now click a little way towards the lit side.'
        : 'Now click the matching point on the object that casts this shadow.',
      lines: 'Now click the other end of the edge.',
      reflect: 'Now click the same point in the reflection.',
    }[state.mode]);
    $('clear').disabled = false;
    draw();
    return;
  }
  if (Math.hypot(p.x - state.pending.x, p.y - state.pending.y) < 2 / state.view.scale) return;
  if (state.mode === 'reflect') {
    state.reflections.push({ a: state.pending, b: p, deg: REFL_DEG });
    state.selected = { kind: 'refl', i: state.reflections.length - 1 };
    setHint(state.reflections.length < 3 ? 'Good. Pick another object and its reflection in the same surface.' : null);
  } else if (state.mode === 'shadow' && state.shadowKind === 'attached') {
    state.constraints.push({ type: 'attached', p: state.pending, n: p, deg: 5 });
    state.selected = { kind: 'shadow', i: state.constraints.length - 1 };
    setHint(null);
  } else if (state.mode === 'shadow') {
    state.constraints.push({ s: state.pending, o: p, deg: 3 });
    state.selected = { kind: 'shadow', i: state.constraints.length - 1 };
    setHint(state.constraints.length < 3 ? 'Good. Click a point on another shadow.' : null);
  } else {
    const g = state.groups[state.activeGroup];
    g.segments.push({ a: state.pending, b: p, deg: LINE_DEG });
    state.selected = { kind: 'line', g: state.activeGroup, i: g.segments.length - 1 };
    setHint(g.segments.length < 3
      ? `Group ${g.name}: draw another edge that is parallel to this one in the real world.`
      : null);
  }
  state.pending = null;
  analyze();
}

function setSnap(on) {
  state.snap = on;
  $('snap').setAttribute('aria-pressed', String(on));
  try { localStorage.setItem('pp-snap', on ? '1' : '0'); } catch {}
}
$('snap').addEventListener('click', () => setSnap(!state.snap));
{ let v = '1'; try { v = localStorage.getItem('pp-snap') ?? '1'; } catch {} state.snap = v === '1'; $('snap').setAttribute('aria-pressed', String(state.snap)); }

const coarse = window.matchMedia('(pointer: coarse)');
function setHint(text) {
  let t = text || defaultHint();
  if (coarse.matches) t = t.replace(/\bClick/g, 'Tap').replace(/\bclick/g, 'tap');
  $('hint').textContent = t;
}

function defaultHint() {
  if (!state.img) return 'Open an image to begin.';
  if (state.mode === 'grain') return 'Blue: smooth areas with little grain. Red outline: much less grain than similar areas.';
  if (state.mode === 'lines') {
    const g = state.groups[state.activeGroup];
    const add = g ? `To add your own lines to group ${g.name}, click both ends of an edge.` : 'To add your own lines, click both ends of an edge.';
    return state.auto?.groups?.length ? `Detected lines are drawn by group. ${add}` : add;
  }
  if (state.mode === 'reflect') return 'Click a point on an object, then the same point in its reflection.';
  if (state.shadowKind === 'attached') return 'Click a point where light turns to shade on an object, then towards the lit side.';
  return 'Click a sharp point on a shadow, then the point that casts it.';
}

const keysDialog = $('keys');
function showKeys() {
  if (!keysDialog.open) keysDialog.showModal();
}
$('keysBtn').addEventListener('click', showKeys);
keysDialog.querySelector('[data-close]').addEventListener('click', () => keysDialog.close());
// A click on the backdrop lands on the dialog element itself.
keysDialog.addEventListener('click', (e) => { if (e.target === keysDialog) keysDialog.close(); });

window.addEventListener('keydown', (e) => {
  // Leave browser and system shortcuts (Cmd+R, Ctrl+S) and text fields alone.
  if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
  const t = e.target;
  if ((t instanceof HTMLInputElement && t.type !== 'checkbox') || t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement || t.isContentEditable) return;
  if (keysDialog.open) return; // the dialog handles Esc itself
  if (e.key === '?') { e.preventDefault(); showKeys(); return; }
  // Caps Lock or Shift should not break the letter shortcuts.
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const r = stageRect();
  if (e.key === 'Escape' && !$('gallery').hidden) { hideGallery(); return; }
  if (tourStep >= 0 && !state.pending) {
    if (e.key === 'ArrowRight') { tourStep === steps.length - 1 ? closeTour() : tourGo(tourStep + 1); return; }
    if (e.key === 'ArrowLeft') { tourGo(tourStep - 1); return; }
    if (e.key === 'Escape') { closeTour(); return; }
  }
  if (e.key === 'Escape' && state.pending) {
    state.pending = null;
    setHint(null);
    renderLists();
    draw();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    removeSelected();
  } else if (e.key === '+' || e.key === '=') {
    zoomAt(r.width / 2, r.height / 2, 1.25);
  } else if (e.key === '-') {
    zoomAt(r.width / 2, r.height / 2, 0.8);
  } else if (e.key === '0') {
    fit();
  } else if (key === 's') {
    setMode('shadow');
  } else if (key === 'l' || key === 'p') {
    setMode('lines');
  } else if (key === 'g') {
    setMode('grain');
  } else if (key === 'r') {
    setMode('reflect');
  } else if (key === 'e') {
    setSnap(!state.snap);
  } else if (key === 'a' && state.mode === 'shadow') {
    setShadowKind(state.shadowKind === 'cast' ? 'attached' : 'cast');
  }
});

// ---------- walkthrough ----------

// A guided tour of the sample case. Boxes are in sample-image pixels.
const TOUR = [
  {
    mode: 'shadow', box: null, sel: null,
    title: 'Three things here were faked',
    text: 'This sample scene was drawn with one light and one camera, then three things were altered. The findings already name them. Step through to see how each check catches one.',
  },
  {
    mode: 'shadow', box: null, sel: { kind: 'shadow', i: 3 },
    title: 'Shadows',
    text: 'Each faint wedge is where the light could be, judged from one post and its shadow. S1, S2, S3 and S5 agree on a light far to the upper right. S4 cannot: that post was lit from the left.',
  },
  {
    mode: 'lines', box: [250, 600, 1600, 1000], sel: { kind: 'line', g: 2, i: 0 },
    title: 'Perspective',
    text: 'Paving joints (groups A and B) and painted lines (group D) lie flat, so their vanishing points sit on one horizon. The crate edges C1 to C3 meet far above it: the crate was drawn from another camera.',
  },
  {
    mode: 'reflect', box: [60, 440, 560, 570], sel: { kind: 'refl', i: 3 },
    title: 'Reflections',
    text: 'In still water each reflection lies straight below its object, so every object-to-reflection line points the same way. R4 is slanted: that reflection was moved.',
  },
  {
    mode: 'shadow', box: null, sel: null,
    title: 'Your turn',
    text: 'Open your own image and mark at least three items per check. Choose points you can identify with certainty, and raise the tolerance where a shadow is soft or an edge is blurry.',
  },
];
let steps = TOUR; // the walkthrough, or one case's notes
let stepsMeta = { label: 'Walkthrough', credit: null };
let tourStep = -1;
let pendingTour = false;

function zoomToBox(box) {
  if (!box) { fit(); return; }
  const r = stageRect();
  const pad = 32;
  const [x0, y0, x1, y1] = box;
  const s = Math.min(4, (r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0));
  state.view.scale = s;
  state.view.tx = r.width / 2 - ((x0 + x1) / 2) * s;
  autoFit = false;
  state.view.ty = r.height / 2 - ((y0 + y1) / 2) * s;
  draw();
}

function tourGo(i) {
  tourStep = Math.max(0, Math.min(steps.length - 1, i));
  const st = steps[tourStep];
  if (st.sel?.kind === 'line') state.activeGroup = st.sel.g;
  setMode(st.mode);
  state.selected = st.sel;
  markLists();
  zoomToBox(st.box);
  renderTour();
}

function closeTour() {
  tourStep = -1;
  renderTour();
}

function renderTour() {
  const el = $('tour');
  el.hidden = tourStep < 0;
  if (tourStep < 0) return;
  const st = steps[tourStep];
  const multi = steps.length > 1;
  $('tourLabel').textContent = stepsMeta.label;
  $('tourCount').textContent = multi ? `${tourStep + 1} / ${steps.length}` : '';
  $('tourBack').parentElement.hidden = !multi;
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
      credit.append(a, ', via Wikimedia Commons');
    } else credit.textContent = c.text;
  }
  $('tourTitle').textContent = st.title;
  const body = $('tourText');
  body.textContent = '';
  appendWithIds(body, st.text);
  $('tourBack').disabled = tourStep === 0;
  $('tourNext').textContent = tourStep === steps.length - 1 ? 'Done' : 'Next';
}

// ---------- export ----------

const RANK = { bad: 0, lead: 1, ok: 2, info: 3 };
const sortedItems = () => [...verdictItems()].sort((a, b) => RANK[a.status] - RANK[b.status]);

function summaryFor(items) {
  const nBad = items.filter((x) => x.status === 'bad').length;
  if (!items.length) return { cls: 'info', title: 'Nothing marked', sub: 'No checks were run on this image.' };
  if (nBad) return { cls: 'bad', title: `${nBad} inconsistenc${nBad === 1 ? 'y' : 'ies'}`, sub: 'These marks cannot all belong to one physical scene.' };
  const nLead = items.filter((x) => x.status === 'lead').length;
  if (nLead) return { cls: 'lead', title: `${nLead} lead${nLead === 1 ? '' : 's'} to check`, sub: 'Worth a closer look. Leads are not proof.' };
  if (items.some((x) => x.status === 'ok')) return { cls: 'ok', title: 'No inconsistency found', sub: 'Within the tolerances set by the analyst.' };
  return { cls: 'info', title: 'Not enough marks', sub: 'Each check needs at least three marks to mean anything.' };
}

/** The image with every overlay at full strength, sized for the report. */
function renderFigure() {
  const k = Math.min(2, 1472 / state.w);
  const fw = Math.round(state.w * k);
  const fh = Math.round(state.h * k);
  const cv = document.createElement('canvas');
  cv.width = fw;
  cv.height = fh;
  const saved = { ctx, view: { ...state.view }, sel: state.selected, hover: state.hover, pending: state.pending };
  ctx = cv.getContext('2d');
  state.view = { scale: k, tx: 0, ty: 0 };
  rectOverride = { width: fw, height: fh, left: 0, top: 0 };
  state.selected = null;
  state.hover = null;
  state.pending = null;
  try {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.img, 0, 0, fw, fh);
    ctx.globalAlpha = 1;
    drawShadows();
    drawLines();
    drawReflections();
  } finally {
    ctx = saved.ctx;
    state.view = saved.view;
    rectOverride = null;
    state.selected = saved.sel;
    state.hover = saved.hover;
    state.pending = saved.pending;
  }
  return cv;
}

async function exportReport() {
  if (!state.img) return;
  const hash = await state.hashPromise;
  const items = sortedItems();
  const page = renderReport(renderFigure(), {
    name: state.name,
    w: state.w,
    h: state.h,
    hash,
    items,
    ids: currentIds(),
    summary: summaryFor(items),
    date: `${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`,
  });
  page.toBlob((blob) => {
    if (!blob) { setHint('The report could not be created.'); return; }
    download(blob, `${baseName(state.name)}-photo-physics-report.png`);
    setHint('Report saved.');
  }, 'image/png');
}

async function exportAnalysis() {
  if (!state.img) return;
  const hash = await state.hashPromise;
  const data = serialize({ name: state.name, w: state.w, h: state.h, hash, constraints: state.constraints, groups: state.groups, reflections: state.reflections });
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `${baseName(state.name)}-analysis.json`);
  setHint('Analysis saved. Open it later on the same image to continue.');
}

async function loadAnalysisFile(file) {
  if (!state.img) {
    setHint('Open the image first, then load its analysis.');
    return;
  }
  let preset;
  try {
    preset = parseAnalysis(JSON.parse(await file.text()));
  } catch (err) {
    setHint(err instanceof SyntaxError ? 'That file is not valid JSON.' : err.message);
    return;
  }
  const hash = await state.hashPromise;
  applyMarks(preset);
  state.activeGroup = 0;
  state.selected = null;
  state.pending = null;
  analyze();
  const warnings = [];
  if (preset.image.sha256 && hash && preset.image.sha256 !== hash) warnings.push('it was made on a different file');
  else if (preset.image.width && (preset.image.width !== state.w || preset.image.height !== state.h)) warnings.push('the image size differs');
  setHint(warnings.length
    ? `Analysis loaded, but ${warnings.join(' and ')}. Check that the marks line up.`
    : 'Analysis loaded. The file matches.');
}

// ---------- AI signal (experimental) ----------
// A whole-image score from a trained model (Community Forensics, src/detector.js).
// The findings list always says whether it ran. The first run is the user's
// choice, because it downloads about 100 MB; once the model is in the Cache API
// it runs on every image after the automatic pass. A score at or above the
// threshold is a lead; below it, the finding says nothing about authenticity.


function resetAi(img) {
  ai.img = img;
  ai.status = 'idle';
  ai.score = null;
  ai.error = '';
  ai.stage = '';
  renderAiCard();
  modelCached().then((c) => {
    ai.cached = c;
    if (ai.img !== img) return;
    if (c) maybeAutoAi();
    else if (state.img === img) renderVerdict();
  });
}

// Runs the model on its own once it is cached, after the automatic pass so
// the two do not compete for the processor.
function maybeAutoAi() {
  if (!ai.cached || !state.img || ai.img !== state.img || ai.status !== 'idle') return;
  if (!state.auto || state.auto.running) return;
  runAi();
}

const STAGE_TEXT = (p) => ({
  runtime: 'loading the runtime…',
  model: p.cached ? 'loading the model from this device…' : `downloading the model, ${MB(p.loaded)} of ${MB(p.total)} MB…`,
  prepare: 'preparing the model…',
  infer: 'running the model…',
}[p.stage]);

function aiProgress(p) {
  const bar = $('aiBar');
  const determinate = p.stage === 'model' && p.total;
  bar.parentElement.classList.toggle('indet', !determinate);
  bar.style.width = determinate ? `${(100 * p.loaded) / p.total}%` : '';
  ai.stage = STAGE_TEXT(p) || '';
  const t = ai.stage.charAt(0).toUpperCase() + ai.stage.slice(1);
  $('aiProgText').textContent = t;
  for (const el of document.querySelectorAll('.ai-find-prog')) el.textContent = ai.stage;
}

const fmtScore = (s) => (s < 0.01 ? 'below 0.01' : s.toFixed(2));

/** The findings line for the AI signal, or null when no image is open. */
function aiItem() {
  if (!state.img || ai.img !== state.img) return null;
  const tested = `In our test it caught ${ACC.aiCaught} of ${ACC.aiTotal} AI images with ${ACC.realFlagged} false alarms on ${ACC.realTotal} genuine photos, but only ${ACC.gptCaught} of ${ACC.gptTotal} GPT Image files.`;
  if (ai.status === 'running') {
    return { status: 'info', text: 'AI generation: checking with a trained model: ', progress: ai.stage || 'starting…' };
  }
  if (ai.status === 'done') {
    const s = fmtScore(ai.score);
    if (ai.score >= AI_THRESHOLD) {
      return {
        status: 'lead',
        text: `Lead: AI generation. A trained model (Community Forensics) scores this image ${s}, at or above its threshold of ${AI_THRESHOLD}, so it takes the image for generated. ${tested} It has scored a heavily processed press photo above the threshold, so this is a signal, not proof.`,
      };
    }
    return {
      status: 'info',
      text: `AI generation: no signs found by the trained model (score ${s}, threshold ${AI_THRESHOLD}). This does not mean the image is genuine: it missed ${ACC.aiTotal - ACC.aiCaught} of ${ACC.aiTotal} AI images in our test, including ${ACC.gptTotal - ACC.gptCaught} of ${ACC.gptTotal} GPT Image files.`,
    };
  }
  if (ai.status === 'error') {
    return { status: 'info', text: `AI generation: the check could not run. ${ai.error}`.trim(), action: { label: 'Try again', run: runAi } };
  }
  if (ai.cached) return { status: 'info', text: 'AI generation: waiting for the automatic checks to finish.' };
  return {
    status: 'info',
    text: `AI generation: not checked. A trained model (Community Forensics) can look for traces of image generators, on this device. ${tested}`,
    action: { label: 'Check now, about 100 MB once', run: runAi },
  };
}

function renderAiCard() {
  const el = $('aiResult');
  $('aiRun').disabled = !state.img || ai.running;
  $('aiRun').textContent = ai.cached ? 'Run again' : 'Check now (about 100 MB, once)';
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
  const score = ai.score;
  const res = document.createElement('p');
  const sc = document.createElement('span');
  sc.className = 'score';
  sc.textContent = fmtScore(score);
  const b = document.createElement('strong');
  const sub = document.createElement('p');
  sub.className = 'ai-res-sub';
  if (score >= AI_THRESHOLD) {
    res.className = 'ai-res hit';
    b.textContent = 'Signs of AI generation';
    res.append(b, ' (score ', sc, ')');
    sub.textContent = `In our test this flagged ${ACC.realFlagged} of ${ACC.realTotal} genuine photos and caught ${ACC.aiCaught} of ${ACC.aiTotal} AI images. A signal, not proof.`;
  } else {
    res.className = 'ai-res';
    b.textContent = 'No signs detected';
    res.append(b, ' (score ', sc, ').');
    sub.textContent = `This does not mean the image is genuine: the model missed ${ACC.aiTotal - ACC.aiCaught} of ${ACC.aiTotal} AI images in our test, including ${ACC.gptTotal - ACC.gptCaught} of ${ACC.gptTotal} GPT Image files.`;
  }
  el.replaceChildren(res, sub);
}

async function runAi() {
  if (!state.img || ai.running) return;
  const img = state.img;
  ai.running = true;
  ai.img = img;
  ai.status = 'running';
  ai.error = '';
  ai.stage = '';
  $('aiResult').replaceChildren();
  $('aiProg').hidden = false;
  aiProgress({ stage: 'runtime' });
  renderAiCard();
  renderVerdict();
  try {
    const blob = await (await fetch(state.src)).blob();
    const r = await runAiSignal(blob, (p) => { if (state.img === img) aiProgress(p); });
    ai.cached = true;
    if (state.img !== img) return;
    ai.status = 'done';
    ai.score = r.score;
    const secs = (ms) => (ms / 1000).toFixed(1);
    setHint(r.timings.load > 50
      ? `AI generation: model ready in ${secs(r.timings.load)} s, image scored in ${secs(r.timings.infer)} s.`
      : `AI generation: image scored in ${secs(r.timings.infer)} s.`);
  } catch (err) {
    if (state.img !== img) return;
    ai.status = 'error';
    ai.error = err?.message || '';
    setHint('The AI generation check could not run.');
  } finally {
    ai.running = false;
    if (state.img === img) {
      renderAiCard();
      renderVerdict();
    } else if (state.img && ai.img !== state.img) {
      // The user opened another image meanwhile: check it too if the model is now cached.
      ai.img = state.img;
      ai.status = 'idle';
      renderAiCard();
      maybeAutoAi();
    }
  }
}

$('aiRun').addEventListener('click', runAi);

function updateExportButtons() {
  $('expPng').disabled = !state.img;
  $('expJson').disabled = !state.img;
}

// ---------- loading ----------

function applyMarks(preset) {
  const copy = (p) => ({ x: p.x, y: p.y });
  state.constraints = (preset?.shadows || []).map((k) => (k.type === 'attached'
    ? { type: 'attached', p: copy(k.p), n: copy(k.n), deg: k.deg }
    : { s: copy(k.s), o: copy(k.o), deg: k.deg }));
  state.groups = [];
  for (const g of preset?.groups || []) {
    addGroup();
    const ng = state.groups[state.groups.length - 1];
    ng.flat = !!g.flat;
    ng.segments = g.segments.map((sg) => ({ a: copy(sg.a), b: copy(sg.b), deg: sg.deg ?? LINE_DEG }));
  }
  state.reflections = (preset?.reflections || []).map((k) => ({ a: copy(k.a), b: copy(k.b), deg: k.deg ?? REFL_DEG }));
}

function loadImage(url, name, preset = null, bytes = null, hint = null) {
  const img = new Image();
  state.hash = null;
  state.hashPromise = bytes
    ? bytes.then(sha256).then((h) => { state.hash = h; return h; }).catch(() => null)
    : Promise.resolve(null);
  const fileRun = ++state.fileRun;
  state.file = null;
  state.fileThumb = null;
  if (bytes) {
    bytes.then(readFileInfo).then((info) => {
      if (fileRun !== state.fileRun) return;
      state.file = info;
      checkThumb(fileRun);
      if (state.img) analyze();
    }).catch(() => {});
  }
  img.onload = () => {
    state.img = img;
    state.src = url;
    resetAi(img);
    state.w = img.naturalWidth;
    state.h = img.naturalHeight;
    applyMarks(preset);
    state.activeGroup = 0;
    state.pending = null;
    state.selected = null;
    $('empty').hidden = true;
    stage.classList.add('has-img');
    document.title = `${name} – Photo Physics`;
    state.name = name;
    $('fname').textContent = name;
    $('dims').textContent = `${state.w} × ${state.h}`;
    fit();
    requestAnimationFrame(fit);
    setMode(state.mode);
    startAuto();
    state.imgRun = fileRun;
    checkThumb(fileRun);
    if (hint) setHint(hint);
    if (pendingTour) { pendingTour = false; tourGo(0); }
  };
  img.onerror = () => setHint('That file could not be opened as an image.');
  img.src = url;
}

function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    setHint('Please choose an image file.');
    return;
  }
  hideGallery();
  closeTour();
  state.mode = 'lines';
  loadImage(URL.createObjectURL(file), file.name, null, file.arrayBuffer());
}

$('file').addEventListener('change', (e) => loadFile(e.target.files[0]));
$('anaFile').addEventListener('change', (e) => { if (e.target.files[0]) loadAnalysisFile(e.target.files[0]); e.target.value = ''; });
$('expPng').addEventListener('click', exportReport);
$('tourNext').addEventListener('click', () => (tourStep === steps.length - 1 ? closeTour() : tourGo(tourStep + 1)));
$('tourBack').addEventListener('click', () => tourGo(tourStep - 1));
$('tourClose').addEventListener('click', closeTour);
for (const b of document.querySelectorAll('[data-tour]')) b.addEventListener('click', demo);
$('expJson').addEventListener('click', exportAnalysis);

function demo() {
  hideGallery();
  closeTour();
  const d = renderDemo();
  steps = TOUR;
  stepsMeta = { label: 'Walkthrough', credit: null };
  pendingTour = true;
  loadImage(d.url, d.name, d, fetch(d.url).then((r) => r.arrayBuffer()), 'Sample case: three things in this scene were faked.');
}

// ---------- example gallery ----------

const VERDICT_WORD = { ok: 'Consistent', bad: 'Inconsistent', auto: 'Automatic checks only' };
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
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = c.id === 'sample' ? renderDemo().url : thumbUrl(c);
    const title = document.createElement('span');
    title.className = 'case-title';
    title.textContent = c.title;
    const meta = document.createElement('span');
    meta.className = 'case-meta';
    meta.textContent = c.meta;
    const verdict = document.createElement('span');
    verdict.className = `case-verdict ${c.verdict}`;
    verdict.textContent = VERDICT_WORD[c.verdict];
    const credit = document.createElement('span');
    credit.className = 'case-credit';
    credit.textContent = c.credit.text;
    b.append(img, title, meta, verdict, credit);
    b.addEventListener('click', () => openCase(c));
    li.append(b);
    grid.append(li);
  }
}

function showGallery() {
  buildGallery();
  $('gallery').hidden = false;
  $('empty').hidden = true;
  $('galClose').hidden = !state.img;
  stage.classList.add('browsing');
  setHint('Choose an example to open it with its analysis.');
  // Move focus into the gallery so Tab continues from the first card.
  $('galGrid').querySelector('button')?.focus({ preventScroll: true });
}

function hideGallery() {
  if ($('gallery').hidden) return;
  const hadFocus = $('gallery').contains(document.activeElement);
  $('gallery').hidden = true;
  if (hadFocus) $('demo').focus();
  stage.classList.remove('browsing');
  resize();
  if (!state.img) $('empty').hidden = false;
  setHint(state.img ? defaultHint() : 'Open an image to begin.');
}

async function openCase(c) {
  if (c.id === 'sample') { demo(); return; }
  hideGallery();
  closeTour();
  setHint(`Loading ${c.title}…`);
  let preset;
  try {
    const res = await fetch(analysisUrl(c));
    if (!res.ok) throw new Error(res.statusText);
    preset = parseAnalysis(await res.json());
  } catch {
    setHint('This example could not be loaded. Check your connection and try again.');
    return;
  }
  const url = imageUrl(c);
  steps = [{ mode: c.note.mode, box: c.note.box || null, sel: c.note.sel || null, title: c.note.title, text: c.note.text }];
  stepsMeta = { label: 'Case notes', credit: c.credit };
  pendingTour = true;
  loadImage(url, c.title, preset, fetch(url).then((r) => r.arrayBuffer()), `Example: ${c.title}.`);
}

$('demo').addEventListener('click', () => ($('gallery').hidden ? showGallery() : hideGallery()));
$('demo2').addEventListener('click', showGallery);
$('galClose').addEventListener('click', hideGallery);

$('clear').addEventListener('click', () => {
  state.constraints = [];
  state.groups = [];
  state.reflections = [];
  if (state.mode === 'lines') addGroup();
  state.pending = null;
  state.selected = null;
  setHint(state.img ? defaultHint() : null);
  analyze();
});

$('redetect').addEventListener('click', () => { if (state.img) startAuto(); });
$('newGroup').addEventListener('click', () => {
  addGroup();
  state.pending = null;
  setLinesHint();
  analyze();
});

for (const b of document.querySelectorAll('[data-mode]')) {
  b.addEventListener('click', () => setMode(b.dataset.mode));
}

function setShadowKind(kind) {
  state.shadowKind = kind;
  state.pending = null;
  for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
  setHint(null);
  draw();
}
for (const b of document.querySelectorAll('[data-kind]')) b.addEventListener('click', () => setShadowKind(b.dataset.kind));

$('zin').addEventListener('click', () => { const r = stageRect(); zoomAt(r.width / 2, r.height / 2, 1.25); });
$('zout').addEventListener('click', () => { const r = stageRect(); zoomAt(r.width / 2, r.height / 2, 0.8); });
$('zfit').addEventListener('click', fit);

stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drag'); });
stage.addEventListener('dragleave', () => stage.classList.remove('drag'));
stage.addEventListener('drop', (e) => {
  e.preventDefault();
  stage.classList.remove('drag');
  const f = e.dataTransfer.files[0];
  if (f && (f.type === 'application/json' || /\.json$/i.test(f.name))) loadAnalysisFile(f);
  else loadFile(f);
});
window.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
  if (item) loadFile(item.getAsFile());
});

new ResizeObserver(() => resize()).observe(stage);
resize();
renderVerdict();

const params = new URLSearchParams(location.search);
if (['lines', 'reflect'].includes(params.get('mode'))) state.mode = params.get('mode');
if (params.has('demo')) demo();
else if (params.has('examples')) showGallery();
