import { analyzeShadows, clipPolygon, clampDeg, MIN_DEG } from './solver.js';
import { analyzeGroup, analyzeHorizon, horizonSegment, LINE_DEG } from './perspective.js';
import { renderDemo } from './demo.js';

const $ = (id) => document.getElementById(id);
const canvas = $('canvas');
const ctx = canvas.getContext('2d');
const stage = $('stage');

const COLORS = {
  wedge: 'rgba(59, 130, 196, 0.16)',
  axis: 'rgba(110, 170, 230, 0.95)',
  pt: '#3b82c4',
  bad: '#e5533f',
  badWedge: 'rgba(229, 83, 63, 0.20)',
  region: 'rgba(76, 200, 120, 0.30)',
  regionEdge: 'rgba(76, 200, 120, 0.95)',
  sel: '#f0b030',
  horizon: '#f0d050',
};
const GROUP_COLORS = ['#a970ff', '#20b2aa', '#ff8c42', '#e05fa8', '#7ec850', '#5aa9ff'];
const GROUP_NAMES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

const state = {
  img: null,
  w: 0,
  h: 0,
  mode: 'shadow', // 'shadow' | 'lines'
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
};

const REFL_DEG = 2;
const REFL_COLOR = '#35c4e8';

// ---------- coordinates ----------

const toScreen = (p) => ({ x: p.x * state.view.scale + state.view.tx, y: p.y * state.view.scale + state.view.ty });
const toImage = (x, y) => ({ x: (x - state.view.tx) / state.view.scale, y: (y - state.view.ty) / state.view.scale });
const stageRect = () => stage.getBoundingClientRect();

function fit() {
  if (!state.img) return;
  const r = stageRect();
  const pad = 24;
  const s = Math.min((r.width - pad * 2) / state.w, (r.height - pad * 2) / state.h);
  state.view.scale = s;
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

const label = (n) => `#${n + 1}`;
function joinList(a) {
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

function verdictItems() {
  const items = []; // {status:'ok'|'bad'|'info', text}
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
  el.className = 'card verdict';
  const items = verdictItems();
  let title;
  let body = null;
  if (!state.img) {
    title = 'No photo yet';
    body = 'Open a photo, then match shadows or draw lines.';
  } else if (!items.length) {
    title = { shadow: 'Add shadow matches', lines: 'Draw lines', reflect: 'Add reflection pairs' }[state.mode];
    body = {
      shadow: 'Click a point on a shadow, then the point on the object that casts it.',
      lines: 'Click the two ends of an edge that is straight in the real world. Put edges that are parallel in the real world in the same group.',
      reflect: 'Click a point on an object, then the same point in its reflection in a mirror, window or water.',
    }[state.mode];
  } else if (items.some((x) => x.status === 'bad')) {
    el.classList.add('bad');
    title = 'Inconsistent';
  } else if (items.some((x) => x.status === 'ok')) {
    el.classList.add('ok');
    title = 'No inconsistency found';
  } else {
    title = 'Keep going';
  }
  el.innerHTML = '';
  const t = document.createElement('p');
  t.className = 'v-title';
  t.textContent = title;
  el.append(t);
  if (body) {
    const b = document.createElement('p');
    b.className = 'v-body';
    b.textContent = body;
    el.append(b);
  }
  if (items.length) {
    const ul = document.createElement('ul');
    ul.className = 'v-list';
    for (const it of items) {
      const li = document.createElement('li');
      li.className = it.status;
      li.textContent = it.text;
      ul.append(li);
    }
    el.append(ul);
    const foot = document.createElement('p');
    foot.className = 'v-foot';
    foot.textContent = items.some((x) => x.status === 'bad')
      ? 'If every match and line is right, something in the picture does not belong to the same scene, or there is more than one light. Check the marked items first.'
      : 'This does not prove the photo is real: careful fakes and some generated images get light and perspective right.';
    el.append(foot);
  }
}

// ---------- side lists ----------

function renderLists() {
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
    const num = document.createElement('span');
    num.className = 'num refl';
    num.textContent = `R${i + 1}`;
    const deg = document.createElement('label');
    deg.className = 'deg';
    const span = document.createElement('span');
    const caption = () => `Reflection ${i + 1}: \u00b1${k.deg.toFixed(1)}\u00b0 tolerance`;
    span.textContent = caption();
    const range = document.createElement('input');
    range.type = 'range';
    range.min = '0.5';
    range.max = '15';
    range.step = '0.5';
    range.value = String(k.deg);
    range.setAttribute('aria-label', `Tolerance for reflection ${i + 1}, in degrees`);
    range.addEventListener('input', () => {
      k.deg = Number(range.value);
      span.textContent = caption();
      reanalyze();
    });
    range.addEventListener('focus', () => select({ kind: 'refl', i }));
    deg.append(span, range);
    const del = deleteButton(`Remove reflection ${i + 1}`, () => removeSelected({ kind: 'refl', i }));
    li.append(num, deg, del);
    li.addEventListener('mouseenter', () => select({ kind: 'refl', i }));
    list.append(li);
  });
  markLists();
}

function renderShadowList() {
  const list = $('list');
  $('listCard').hidden = state.mode !== 'shadow' || state.constraints.length === 0;
  list.innerHTML = '';
  state.constraints.forEach((k, i) => {
    const li = document.createElement('li');
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = i + 1;
    const deg = document.createElement('label');
    deg.className = 'deg';
    const span = document.createElement('span');
    const caption = () => `Shadow ${i + 1}: ±${k.deg.toFixed(1)}° uncertainty`;
    span.textContent = caption();
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(MIN_DEG);
    range.max = '30';
    range.step = '0.5';
    range.value = String(k.deg);
    range.setAttribute('aria-label', `Uncertainty for shadow ${i + 1}, in degrees`);
    range.addEventListener('input', () => {
      k.deg = clampDeg(range.value);
      span.textContent = caption();
      reanalyze();
    });
    range.addEventListener('focus', () => select({ kind: 'shadow', i }));
    deg.append(span, range);
    const del = deleteButton(`Remove shadow ${i + 1}`, () => removeSelected({ kind: 'shadow', i }));
    li.append(num, deg, del);
    li.addEventListener('mouseenter', () => select({ kind: 'shadow', i }));
    list.append(li);
  });
  markLists();
}

function renderGroupList() {
  const wrap = $('groups');
  $('groupCard').hidden = state.mode !== 'lines';
  wrap.innerHTML = '';
  state.groups.forEach((g, gi) => {
    const li = document.createElement('li');
    li.className = 'group';
    if (gi === state.activeGroup) li.classList.add('active');
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'gpick';
    pick.style.setProperty('--g', g.color);
    pick.setAttribute('aria-pressed', String(gi === state.activeGroup));
    pick.innerHTML = '';
    const dot = document.createElement('span');
    dot.className = 'gdot';
    dot.textContent = g.name;
    const txt = document.createElement('span');
    txt.className = 'gtxt';
    txt.textContent = `${g.segments.length} line${g.segments.length === 1 ? '' : 's'}`;
    pick.append(dot, txt);
    pick.addEventListener('click', () => { state.activeGroup = gi; state.pending = null; renderGroupList(); setLinesHint(); draw(); });

    const flat = document.createElement('label');
    flat.className = 'gflat';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = g.flat;
    cb.addEventListener('change', () => { g.flat = cb.checked; analyze(); });
    flat.append(cb, document.createTextNode(' flat on the ground'));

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
  if (mode === 'lines' && !state.groups.length) addGroup();
  if (state.img) {
    if (mode === 'lines') setLinesHint();
    else if (mode === 'reflect') setHint('Click a point on an object, then the same point in its reflection.');
    else setHint('Click a sharp point on a shadow to start.');
  }
  analyze();
}

function setLinesHint() {
  const g = state.groups[state.activeGroup];
  if (g) setHint(`Drawing group ${g.name}: click both ends of a straight edge.`);
}

// ---------- drawing ----------

function resize() {
  const r = stageRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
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
  const v = state.view;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(state.img, v.tx, v.ty, state.w * v.scale, state.h * v.scale);

  const dimShadows = state.mode !== 'shadow';
  ctx.globalAlpha = dimShadows ? 0.35 : 1;
  drawShadows();
  ctx.globalAlpha = state.mode !== 'lines' ? 0.35 : 1;
  drawLines();
  ctx.globalAlpha = state.mode !== 'reflect' ? 0.35 : 1;
  drawReflections();
  ctx.globalAlpha = 1;
  drawPending();
}

function drawShadows() {
  const res = state.shadowResult;
  if (!state.constraints.length) return;
  const conflict = new Set(res?.conflict || []);
  const behind = res && res.consistent && !res.front.length && res.behind.length;
  const reach = Math.max(state.w, state.h) * 60;
  const base = ctx.globalAlpha;

  state.constraints.forEach((k, i) => {
    const poly = clipToView(wedgePolygon(k, behind, reach));
    if (poly.length < 3) return;
    pathPoly(poly);
    ctx.fillStyle = conflict.has(i) ? COLORS.badWedge : COLORS.wedge;
    ctx.fill();
  });

  if (res && res.consistent && state.constraints.length >= 2) {
    const region = res.front.length ? res.front : res.behind;
    const vis = clipToView(region);
    if (vis.length >= 3) {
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
    tag(o, String(i + 1), bad ? COLORS.bad : 'rgba(20, 20, 18, 0.8)');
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
      // Label near the left edge of the view.
      const r = stageRect();
      const t = (12 - a.x) / ((b.x - a.x) || 1e-9);
      const ly = a.y + (b.y - a.y) * t;
      if (ly > 10 && ly < r.height - 10) {
        ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.fillStyle = trusted ? COLORS.horizon : COLORS.bad;
        ctx.fillText(trusted ? 'horizon' : 'best-fit horizon (groups disagree)', 12, ly - 6);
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
      ctx.lineWidth = sel ? 4 : 3;
      ctx.strokeStyle = isBad ? COLORS.bad : g.color;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      handle(a, 'circle', isBad ? COLORS.bad : g.color, sel, isHover('line', gi, 'a', i), 5);
      handle(b, 'circle', isBad ? COLORS.bad : g.color, sel, isHover('line', gi, 'b', i), 5);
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
    ctx.lineWidth = sel ? 4 : 3;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    handle(a, 'circle', color, sel, isHover('refl', i, 'a'), 6);
    handle(b, 'square', color, sel, isHover('refl', i, 'b'), 5);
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

function handle(p, shape, fill, sel, hover, size = 6) {
  const r = hover ? size + 2 : size;
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = sel ? COLORS.sel : fill;
  ctx.beginPath();
  if (shape === 'square') ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
  else ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function tag(p, text, bg) {
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const w = ctx.measureText(text).width + 10;
  const x = p.x + 10;
  const y = p.y - 22;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, w, 18, 9);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(text, x + 5, y + 13);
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
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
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

function hitTest(sx, sy) {
  const R = 12;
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
    for (const which of ['o', 's']) {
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

canvas.addEventListener('pointerdown', (e) => {
  if (!state.img) return;
  canvas.setPointerCapture(e.pointerId);
  const p = local(e);
  pointers.set(e.pointerId, p);
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    drag = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    return;
  }
  const hit = hitTest(p.x, p.y);
  if (hit && !state.pending) {
    state.selected = hit.kind === 'line' ? { kind: 'line', g: hit.g, i: hit.i } : { kind: hit.kind, i: hit.i };
    if (hit.kind === 'line') state.activeGroup = hit.g;
    drag = { kind: 'point', hit, moved: false };
    renderGroupList();
  } else {
    drag = { kind: 'pan', start: p, tx: state.view.tx, ty: state.view.ty, moved: false };
  }
  markLists();
  draw();
});

canvas.addEventListener('pointermove', (e) => {
  if (!state.img) return;
  const p = local(e);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
  state.mouse = toImage(p.x, p.y);
  if (drag?.kind === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    state.view.tx += mid.x - drag.mid.x;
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
      state.view.ty = drag.ty + dy;
      canvas.classList.add('grab');
    }
    draw();
    return;
  }
  if (drag?.kind === 'point') {
    drag.moved = true;
    pointRef(drag.hit)[drag.hit.which] = toImage(p.x, p.y);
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
  if (!state.img || !drag) return;
  const p = local(e);
  const d = drag;
  if (d.kind === 'pinch') {
    if (pointers.size === 0) drag = null;
    return;
  }
  drag = null;
  canvas.classList.remove('grab');
  if (d.kind === 'point') {
    if (d.moved) analyze();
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

function addPoint(p) {
  if (!state.pending) {
    state.pending = p;
    setHint({
      shadow: 'Now click the matching point on the object that casts this shadow.',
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

function setHint(text) {
  const el = $('hint');
  if (!text) { el.hidden = true; return; }
  el.textContent = text;
  el.hidden = false;
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const r = stageRect();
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
  } else if (e.key === 's') {
    setMode('shadow');
  } else if (e.key === 'l') {
    setMode('lines');
  } else if (e.key === 'r') {
    setMode('reflect');
  }
});

// ---------- loading ----------

function loadImage(url, name, preset = null) {
  const img = new Image();
  img.onload = () => {
    state.img = img;
    state.w = img.naturalWidth;
    state.h = img.naturalHeight;
    const copy = (p) => ({ x: p.x, y: p.y });
    state.constraints = (preset?.shadows || []).map((k) => ({ s: copy(k.s), o: copy(k.o), deg: k.deg }));
    state.groups = [];
    for (const g of preset?.groups || []) {
      addGroup();
      const ng = state.groups[state.groups.length - 1];
      ng.flat = !!g.flat;
      ng.segments = g.segments.map((sg) => ({ a: copy(sg.a), b: copy(sg.b), deg: sg.deg ?? LINE_DEG }));
    }
    state.reflections = (preset?.reflections || []).map((k) => ({ a: copy(k.a), b: copy(k.b), deg: k.deg ?? REFL_DEG }));
    state.activeGroup = 0;
    state.pending = null;
    state.selected = null;
    $('empty').hidden = true;
    document.title = `${name} – Photo Physics`;
    fit();
    setMode(state.mode);
    if (preset) setHint('Demo: three things in this scene were faked. Try Shadows, Lines and Reflections to find them.');
  };
  img.onerror = () => setHint('That file could not be opened as an image.');
  img.src = url;
}

function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    setHint('Please choose an image file.');
    return;
  }
  loadImage(URL.createObjectURL(file), file.name);
}

$('file').addEventListener('change', (e) => loadFile(e.target.files[0]));

function demo() {
  const d = renderDemo();
  loadImage(d.url, d.name, d);
}
$('demo').addEventListener('click', demo);
$('demo2').addEventListener('click', demo);

$('clear').addEventListener('click', () => {
  state.constraints = [];
  state.groups = [];
  state.reflections = [];
  if (state.mode === 'lines') addGroup();
  state.pending = null;
  state.selected = null;
  setHint(state.img ? (state.mode === 'shadow' ? 'Click a sharp point on a shadow to start.' : 'Click both ends of a straight edge.') : null);
  analyze();
});

$('newGroup').addEventListener('click', () => {
  addGroup();
  state.pending = null;
  setLinesHint();
  analyze();
});

for (const b of document.querySelectorAll('[data-mode]')) {
  b.addEventListener('click', () => setMode(b.dataset.mode));
}

$('zin').addEventListener('click', () => { const r = stageRect(); zoomAt(r.width / 2, r.height / 2, 1.25); });
$('zout').addEventListener('click', () => { const r = stageRect(); zoomAt(r.width / 2, r.height / 2, 0.8); });
$('zfit').addEventListener('click', fit);

stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drag'); });
stage.addEventListener('dragleave', () => stage.classList.remove('drag'));
stage.addEventListener('drop', (e) => {
  e.preventDefault();
  stage.classList.remove('drag');
  loadFile(e.dataTransfer.files[0]);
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
