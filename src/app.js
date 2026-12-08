import { analyzeShadows, clipPolygon, clampDeg, MIN_DEG } from './solver.js';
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
};

const state = {
  img: null, // HTMLImageElement
  w: 0,
  h: 0,
  constraints: [], // {s:{x,y}, o:{x,y}, deg}
  pending: null, // first click of a new match (shadow point)
  selected: -1,
  hover: null, // {i, which}
  mouse: null, // image coords of the cursor
  view: { scale: 1, tx: 0, ty: 0 },
  result: null,
};

// ---------- coordinates ----------

const toScreen = (p) => ({ x: p.x * state.view.scale + state.view.tx, y: p.y * state.view.scale + state.view.ty });
const toImage = (x, y) => ({ x: (x - state.view.tx) / state.view.scale, y: (y - state.view.ty) / state.view.scale });

function fit() {
  if (!state.img) return;
  const r = stage.getBoundingClientRect();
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

function analyze() {
  state.result = state.constraints.length
    ? analyzeShadows(state.constraints, { x: state.w / 2, y: state.h / 2 })
    : null;
  renderVerdict();
  renderList();
  draw();
}

function renderVerdict() {
  const el = $('verdict');
  const n = state.constraints.length;
  el.className = 'card verdict';
  let title;
  let body;
  if (!state.img) {
    title = 'No photo yet';
    body = 'Open a photo, then match shadows to the objects that cast them.';
  } else if (n === 0) {
    title = 'Add shadow matches';
    body = 'Click a point on a shadow, then the point on the object that casts it.';
  } else if (n === 1) {
    title = 'Add more matches';
    body = 'One match cannot contradict itself. Add at least two more.';
  } else if (state.result.consistent) {
    el.classList.add('ok');
    const where = state.result.front.length ? 'in front of' : 'behind';
    title = 'No inconsistency found';
    body = `All ${n} shadows can come from one light source ${where} the camera. ` +
      'This does not prove the photo is real: careful fakes and some generated images get shadows right.';
    if (n === 2) body += ' Two matches always agree somewhere, so add a third for a meaningful test.';
  } else {
    el.classList.add('bad');
    const list = state.result.conflict.map((i) => `#${i + 1}`);
    title = 'Inconsistent shadows';
    body = `Shadows ${joinList(list)} cannot all come from one light source. ` +
      'If every match is right and there is a single light, at least one of these objects or shadows does not belong in the scene. ';
    const odd = state.result.outliers;
    if (odd.length === 1) {
      body += `Without shadow #${odd[0] + 1}, all the others agree, so it is the likeliest odd one out. `;
    } else if (odd.length > 1 && odd.length < n) {
      body += `Removing any one of ${joinList(odd.map((i) => `#${i + 1}`))} makes the others agree. `;
    }
    body += 'Check those matches first, or widen their angles if the shadows are soft.';
  }
  el.innerHTML = '';
  const t = document.createElement('p');
  t.className = 'v-title';
  t.textContent = title;
  const b = document.createElement('p');
  b.className = 'v-body';
  b.textContent = body;
  el.append(t, b);
}

function joinList(a) {
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

function renderList() {
  const list = $('list');
  $('listCard').hidden = state.constraints.length === 0;
  $('clear').disabled = state.constraints.length === 0 && !state.pending;
  const conflict = new Set(state.result?.conflict || []);
  list.innerHTML = '';
  state.constraints.forEach((k, i) => {
    const li = document.createElement('li');
    if (i === state.selected) li.classList.add('sel');
    if (conflict.has(i)) li.classList.add('conflict');

    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = i + 1;

    const deg = document.createElement('label');
    deg.className = 'deg';
    const span = document.createElement('span');
    span.textContent = `Shadow ${i + 1}: ±${k.deg.toFixed(1)}° uncertainty`;
    const range = document.createElement('input');
    range.type = 'range';
    range.min = String(MIN_DEG);
    range.max = '30';
    range.step = '0.5';
    range.value = String(k.deg);
    range.setAttribute('aria-label', `Uncertainty for shadow ${i + 1}, in degrees`);
    range.addEventListener('input', () => {
      k.deg = clampDeg(range.value);
      span.textContent = `Shadow ${i + 1}: ±${k.deg.toFixed(1)}° uncertainty`;
      state.result = analyzeShadows(state.constraints, { x: state.w / 2, y: state.h / 2 });
      renderVerdict();
      markConflicts();
      draw();
    });
    range.addEventListener('focus', () => { state.selected = i; markSelection(); draw(); });
    deg.append(span, range);

    const del = document.createElement('button');
    del.className = 'del';
    del.type = 'button';
    del.textContent = '×';
    del.setAttribute('aria-label', `Remove shadow ${i + 1}`);
    del.addEventListener('click', () => removeConstraint(i));

    li.append(num, deg, del);
    li.addEventListener('mouseenter', () => { state.selected = i; markSelection(); draw(); });
    list.append(li);
  });
}

// Update classes without rebuilding the list (keeps slider focus while dragging).
function markConflicts() {
  const conflict = new Set(state.result?.conflict || []);
  [...$('list').children].forEach((li, i) => li.classList.toggle('conflict', conflict.has(i)));
}
function markSelection() {
  [...$('list').children].forEach((li, i) => li.classList.toggle('sel', i === state.selected));
}

function removeConstraint(i) {
  state.constraints.splice(i, 1);
  state.selected = -1;
  analyze();
}

// ---------- drawing ----------

function resize() {
  const r = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

/** The visible area in image coordinates, with a margin, as a polygon. */
function viewPolygon(margin = 200) {
  const r = stage.getBoundingClientRect();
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
  return [
    k.s,
    { x: k.s.x + a.x * reach, y: k.s.y + a.y * reach },
    { x: k.s.x + b.x * reach, y: k.s.y + b.y * reach },
  ];
}

function draw() {
  const r = stage.getBoundingClientRect();
  ctx.clearRect(0, 0, r.width, r.height);
  if (!state.img) return;
  const v = state.view;

  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(state.img, v.tx, v.ty, state.w * v.scale, state.h * v.scale);

  const res = state.result;
  const conflict = new Set(res?.conflict || []);
  const behind = res && res.consistent && !res.front.length && res.behind.length;
  const reach = Math.max(state.w, state.h) * 60;

  // Wedges.
  state.constraints.forEach((k, i) => {
    const poly = clipToView(wedgePolygon(k, behind, reach));
    if (poly.length < 3) return;
    pathPoly(poly);
    ctx.fillStyle = conflict.has(i) ? COLORS.badWedge : COLORS.wedge;
    ctx.fill();
  });

  // Where the light can be.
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
    drawOffscreenArrow(region);
  }

  // Axes and handles.
  state.constraints.forEach((k, i) => {
    const bad = conflict.has(i);
    const sel = i === state.selected;
    const s = toScreen(k.s);
    const o = toScreen(k.o);
    ctx.setLineDash([]);
    ctx.lineWidth = sel ? 2.5 : 1.5;
    ctx.strokeStyle = bad ? COLORS.bad : COLORS.axis;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(o.x, o.y);
    ctx.stroke();
    // Faint extension beyond the object point.
    const dx = o.x - s.x;
    const dy = o.y - s.y;
    const L = Math.hypot(dx, dy) || 1;
    ctx.setLineDash([6, 6]);
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(o.x, o.y);
    const ex = behind ? -1 : 1;
    if (behind) ctx.moveTo(s.x, s.y);
    ctx.lineTo((behind ? s.x : o.x) + (dx / L) * 4000 * ex, (behind ? s.y : o.y) + (dy / L) * 4000 * ex);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    handle(s, 'square', bad, sel, hoverIs(i, 's'));
    handle(o, 'circle', bad, sel, hoverIs(i, 'o'));
    label(o, i + 1, bad);
  });

  // Half-made match.
  if (state.pending) {
    const s = toScreen(state.pending);
    if (state.mouse) {
      const m = toScreen(state.mouse);
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = COLORS.sel;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(m.x, m.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    handle(s, 'square', false, true, false);
  }
}

function hoverIs(i, which) {
  return state.hover && state.hover.i === i && state.hover.which === which;
}

function handle(p, shape, bad, sel, hover) {
  const r = hover ? 8 : 6;
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = sel ? COLORS.sel : bad ? COLORS.bad : COLORS.pt;
  ctx.beginPath();
  if (shape === 'square') ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
  else ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function label(p, n, bad) {
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const text = String(n);
  const w = ctx.measureText(text).width + 10;
  const x = p.x + 10;
  const y = p.y - 22;
  ctx.fillStyle = bad ? COLORS.bad : 'rgba(20, 20, 18, 0.8)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, 18, 9);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(text, x + 5, y + 13);
}

/** When the light region is off screen, point towards it from the edge. */
function drawOffscreenArrow(region) {
  if (!region.length) return;
  const r = stage.getBoundingClientRect();
  // Use the region point nearest the photo centre as the target.
  const c = { x: state.w / 2, y: state.h / 2 };
  let best = region[0];
  let bd = Infinity;
  for (const p of nearestPoints(region, c)) {
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d < bd) { bd = d; best = p; }
  }
  const t = toScreen(best);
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
  ctx.fillStyle = COLORS.regionEdge;
  ctx.beginPath();
  ctx.moveTo(14, 0);
  ctx.lineTo(-8, -9);
  ctx.lineTo(-8, 9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillStyle = COLORS.regionEdge;
  const txt = 'light is this way';
  const tw = ctx.measureText(txt).width;
  const lx = Math.min(r.width - tw - 8, Math.max(8, ax - tw / 2 - Math.cos(ang) * 40));
  const ly = Math.min(r.height - 8, Math.max(18, ay - Math.sin(ang) * 26));
  ctx.fillText(txt, lx, ly);
}

// Vertices plus the closest point on each edge to c.
function nearestPoints(poly, c) {
  const out = [...poly];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    if (!L2) continue;
    const t = Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / L2));
    out.push({ x: a.x + dx * t, y: a.y + dy * t });
  }
  return out;
}

// ---------- input ----------

function hitTest(sx, sy) {
  const R = 12;
  for (let i = state.constraints.length - 1; i >= 0; i--) {
    for (const which of ['o', 's']) {
      const p = toScreen(state.constraints[i][which]);
      if (Math.hypot(p.x - sx, p.y - sy) <= R) return { i, which };
    }
  }
  return null;
}

let drag = null; // {kind:'pan'|'point', ...}

function local(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

canvas.addEventListener('pointerdown', (e) => {
  if (!state.img) return;
  canvas.setPointerCapture(e.pointerId);
  const p = local(e);
  const hit = hitTest(p.x, p.y);
  if (hit && !state.pending) {
    state.selected = hit.i;
    drag = { kind: 'point', hit, moved: false };
  } else {
    drag = { kind: 'pan', start: p, tx: state.view.tx, ty: state.view.ty, moved: false };
  }
  renderList();
  draw();
});

canvas.addEventListener('pointermove', (e) => {
  if (!state.img) return;
  const p = local(e);
  state.mouse = toImage(p.x, p.y);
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
    state.constraints[drag.hit.i][drag.hit.which] = toImage(p.x, p.y);
    state.result = analyzeShadows(state.constraints, { x: state.w / 2, y: state.h / 2 });
    renderVerdict();
    markConflicts();
    draw();
    return;
  }
  const h = hitTest(p.x, p.y);
  const changed = JSON.stringify(h) !== JSON.stringify(state.hover);
  state.hover = h;
  canvas.classList.toggle('over-handle', !!h && !state.pending);
  if (changed || state.pending) draw();
});

canvas.addEventListener('pointerup', (e) => {
  if (!state.img || !drag) return;
  const p = local(e);
  const d = drag;
  drag = null;
  canvas.classList.remove('grab');
  if (d.kind === 'point') {
    if (d.moved) analyze();
    return;
  }
  if (d.kind === 'pan' && !d.moved) addPoint(toImage(p.x, p.y));
});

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
    setHint('Now click the matching point on the object that casts this shadow.');
    $('clear').disabled = false;
    draw();
    return;
  }
  if (Math.hypot(p.x - state.pending.x, p.y - state.pending.y) < 2 / state.view.scale) return;
  state.constraints.push({ s: state.pending, o: p, deg: 3 });
  state.pending = null;
  state.selected = state.constraints.length - 1;
  setHint(state.constraints.length < 3
    ? 'Good. Click a point on another shadow.'
    : null);
  analyze();
}

let hintTimer = 0;
function setHint(text) {
  const el = $('hint');
  clearTimeout(hintTimer);
  if (!text) { el.hidden = true; return; }
  el.textContent = text;
  el.hidden = false;
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === 'Escape' && state.pending) {
    state.pending = null;
    setHint(null);
    renderList();
    draw();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected >= 0 && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault();
    removeConstraint(state.selected);
  } else if (e.key === '+' || e.key === '=') {
    const r = stage.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, 1.25);
  } else if (e.key === '-') {
    const r = stage.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, 0.8);
  } else if (e.key === '0') {
    fit();
  }
});

// ---------- loading ----------

function loadImage(url, name, constraints = []) {
  const img = new Image();
  img.onload = () => {
    state.img = img;
    state.w = img.naturalWidth;
    state.h = img.naturalHeight;
    state.constraints = constraints.map((k) => ({ s: { ...k.s }, o: { ...k.o }, deg: k.deg }));
    state.pending = null;
    state.selected = -1;
    $('empty').hidden = true;
    document.title = `${name} – Photo Physics`;
    fit();
    analyze();
    setHint(constraints.length ? 'Demo: one post was pasted in from another photo. Can you see which?' : 'Click a sharp point on a shadow to start.');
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
  loadImage(d.url, d.name, d.constraints);
}
$('demo').addEventListener('click', demo);
$('demo2').addEventListener('click', demo);

$('clear').addEventListener('click', () => {
  state.constraints = [];
  state.pending = null;
  state.selected = -1;
  setHint(state.img ? 'Click a sharp point on a shadow to start.' : null);
  analyze();
});

$('zin').addEventListener('click', () => { const r = stage.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.25); });
$('zout').addEventListener('click', () => { const r = stage.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 0.8); });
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

new ResizeObserver(() => { resize(); }).observe(stage);
resize();
renderVerdict();

if (new URLSearchParams(location.search).has('demo')) demo();
