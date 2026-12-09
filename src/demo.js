// A synthetic test scene drawn on the fly, so the demo needs no photo and has
// no rights issues. It contains three planted fakes:
//   - a post lit from the wrong side (caught by the shadow check),
//   - a crate drawn with another camera's perspective (caught by the
//     horizon check: its edges meet at a point well above the horizon), and
//   - a reed whose reflection in the pond is shifted sideways (caught by the
//     reflection check).

const W = 1600;
const H = 1000;
const HORIZON = 430;

// Projected light position (off the top right of the frame) and the point
// on the ground directly below it. Vertical lines stay vertical in this
// camera, so the foot shares the light's x.
const LIGHT = { x: 1900, y: -1800 };
const FOOT = { x: 1900, y: HORIZON + 20 };

// The pasted post was lit from the upper left.
const FAKE_LIGHT = { x: -900, y: -1600 };
const FAKE_FOOT = { x: -900, y: HORIZON + 20 };

// Vanishing points of the paving joints, both on the horizon.
const VP1 = { x: -1400, y: HORIZON };
const VP2 = { x: 3000, y: HORIZON };
// Painted guide lines on the plaza run straight ahead, towards a third point
// on the horizon.
const VP3 = { x: 1250, y: HORIZON };
const STRIPES = [1020, 1250, 1480];

// The crate's own vanishing points: from a camera tilted differently, so they
// sit well above this scene's horizon.
const CRATE_VP_R = { x: 2400, y: 200 };
const CRATE_VP_L = { x: -1500, y: 260 };

function intersect(p1, p2, p3, p4) {
  const d = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
  const a = p1.x * p2.y - p1.y * p2.x;
  const b = p3.x * p4.y - p3.y * p4.x;
  return {
    x: (a * (p3.x - p4.x) - (p1.x - p2.x) * b) / d,
    y: (a * (p3.y - p4.y) - (p1.y - p2.y) * b) / d,
  };
}

const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });

// Where the line from vp through p crosses the horizontal line y.
function atY(vp, p, y) {
  const t = (y - vp.y) / (p.y - vp.y);
  return { x: vp.x + (p.x - vp.x) * t, y };
}

// Reeds standing at the back of a still pond. Reflections in still water are
// straight below their objects, so every object-to-reflection line points the
// same way. The fake reed's reflection was shifted sideways.
const POND = { x: 310, y: 512, rx: 230, ry: 34 };
const REEDS = [
  { x: 140, y: 500, h: 30 },
  { x: 215, y: 494, h: 34 },
  { x: 270, y: 497, h: 27 },
  { x: 395, y: 495, h: 31, fake: 15 },
  { x: 470, y: 501, h: 28 },
];

// base x, base y, height, width, colour
const POSTS = [
  { x: 330, y: 760, h: 300, w: 26, c: '#6d5843' },
  { x: 560, y: 640, h: 190, w: 18, c: '#5d6670' },
  { x: 860, y: 860, h: 360, w: 32, c: '#7a4f3a' },
  { x: 1180, y: 700, h: 230, w: 22, c: '#4f5f52', fake: true },
  { x: 1420, y: 820, h: 280, w: 28, c: '#6a6450' },
];

function shadowTip(p) {
  const top = { x: p.x, y: p.y - p.h };
  const base = { x: p.x, y: p.y };
  const L = p.fake ? FAKE_LIGHT : LIGHT;
  const F = p.fake ? FAKE_FOOT : FOOT;
  return { top, base, tip: intersect(L, top, F, base) };
}

function crateGeometry() {
  const F0 = { x: 560, y: 930 }; // front bottom corner
  const R = lerp(F0, CRATE_VP_R, 0.1); // right bottom corner
  const Lc = lerp(F0, CRATE_VP_L, 0.09); // left bottom corner
  const T0 = { x: F0.x, y: F0.y - 110 }; // front top corner
  // Top corners: on the lines from T0 to each vanishing point, straight
  // above the bottom corners.
  const Rt = intersect(T0, CRATE_VP_R, R, { x: R.x, y: R.y - 100 });
  const Lt = intersect(T0, CRATE_VP_L, Lc, { x: Lc.x, y: Lc.y - 100 });
  const Back = intersect(Rt, CRATE_VP_L, Lt, CRATE_VP_R);
  return { F0, R, Lc, T0, Rt, Lt, Back };
}

export function renderDemo() {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const scene = drawScene(cv.getContext('2d'));
  return { url: cv.toDataURL('image/png'), width: W, height: H, ...scene, name: 'Demo scene' };
}

// Gallery thumbnail: the same scene drawn straight at card size (16:10, like
// the photo thumbnails) as a small JPEG, made once and kept. The full-size
// PNG is close to 1 MB as a data URL and decodes too late for the first open.
const THUMB_W = 480;
let thumbUrl = null;
export function demoThumbUrl() {
  if (thumbUrl) return thumbUrl;
  const cv = document.createElement('canvas');
  cv.width = THUMB_W;
  cv.height = Math.round((THUMB_W * H) / W);
  const g = cv.getContext('2d');
  g.scale(cv.width / W, cv.height / H);
  drawScene(g);
  thumbUrl = cv.toDataURL('image/jpeg', 0.85);
  return thumbUrl;
}

// Paints the scene in W x H coordinates and returns the planted geometry.
function drawScene(g) {

  // Sky.
  const sky = g.createLinearGradient(0, 0, 0, HORIZON);
  sky.addColorStop(0, '#8fb3d9');
  sky.addColorStop(1, '#dfe7ea');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, HORIZON);

  // Distant hills.
  g.fillStyle = '#a7b49a';
  g.beginPath();
  g.moveTo(0, HORIZON);
  for (let x = 0; x <= W; x += 40) {
    g.lineTo(x, HORIZON - 30 - 22 * Math.sin(x / 170) - 12 * Math.sin(x / 61));
  }
  g.lineTo(W, HORIZON);
  g.closePath();
  g.fill();

  // Ground.
  const ground = g.createLinearGradient(0, HORIZON, 0, H);
  ground.addColorStop(0, '#c9bb93');
  ground.addColorStop(1, '#b49c6e');
  g.fillStyle = ground;
  g.fillRect(0, HORIZON, W, H - HORIZON);

  // A little ground texture, deterministic so the demo always looks the same.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = 'rgba(90, 70, 40, 0.10)';
  for (let i = 0; i < 900; i++) {
    const y = HORIZON + Math.pow(rnd(), 0.7) * (H - HORIZON);
    const s = 1 + ((y - HORIZON) / (H - HORIZON)) * 3;
    g.fillRect(rnd() * W, y, s * 3, s * 0.8);
  }

  // Paved plaza: joints running towards two vanishing points on the horizon.
  const PLAZA_TOP = 560;
  g.save();
  g.beginPath();
  g.rect(0, PLAZA_TOP, W, H - PLAZA_TOP);
  g.clip();
  g.fillStyle = 'rgba(150, 140, 125, 0.35)';
  g.fillRect(0, PLAZA_TOP, W, H - PLAZA_TOP);
  g.strokeStyle = 'rgba(70, 60, 45, 0.45)';
  g.lineWidth = 2;
  const joints = { a: [], b: [] };
  for (let x = -2400; x <= 4000; x += 230) {
    for (const [vp, key] of [[VP1, 'a'], [VP2, 'b']]) {
      const bottom = { x, y: H };
      const top = atY(vp, bottom, PLAZA_TOP);
      g.beginPath();
      g.moveTo(top.x, top.y);
      g.lineTo(bottom.x, bottom.y);
      g.stroke();
      joints[key].push({ top, bottom });
    }
  }
  g.restore();
  // Soft edge where the plaza meets the sand.
  const fade = g.createLinearGradient(0, PLAZA_TOP - 14, 0, PLAZA_TOP + 14);
  fade.addColorStop(0, 'rgba(201, 187, 147, 0)');
  fade.addColorStop(0.5, 'rgba(201, 187, 147, 0.85)');
  fade.addColorStop(1, 'rgba(201, 187, 147, 0)');
  g.fillStyle = fade;
  g.fillRect(0, PLAZA_TOP - 14, W, 28);

  // Painted guide lines.
  const stripes = STRIPES.map((x) => ({ top: atY(VP3, { x, y: H }, PLAZA_TOP + 10), bottom: { x, y: H } }));
  g.strokeStyle = 'rgba(245, 240, 225, 0.85)';
  for (const s of stripes) {
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(s.top.x, s.top.y);
    g.lineTo(s.bottom.x, s.bottom.y);
    g.stroke();
  }

  // Pond with reeds and their reflections.
  g.save();
  g.beginPath();
  g.ellipse(POND.x, POND.y, POND.rx, POND.ry, 0, 0, Math.PI * 2);
  const water = g.createLinearGradient(0, POND.y - POND.ry, 0, POND.y + POND.ry);
  water.addColorStop(0, '#9fb9c9');
  water.addColorStop(1, '#6f8fa3');
  g.fillStyle = water;
  g.fill();
  g.clip();
  for (const r of REEDS) {
    const dx = r.fake || 0;
    g.strokeStyle = 'rgba(40, 60, 35, 0.55)';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(r.x, r.y);
    g.lineTo(r.x + dx, r.y + r.h);
    g.stroke();
    g.fillStyle = 'rgba(70, 45, 25, 0.55)';
    g.beginPath();
    g.ellipse(r.x + dx * 0.85, r.y + r.h * 0.85, 3, 6, Math.atan2(dx, r.h), 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
  g.strokeStyle = 'rgba(80, 70, 50, 0.5)';
  g.lineWidth = 2;
  g.beginPath();
  g.ellipse(POND.x, POND.y, POND.rx, POND.ry, 0, 0, Math.PI * 2);
  g.stroke();
  for (const r of REEDS) {
    g.strokeStyle = '#3c5a30';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(r.x, r.y);
    g.lineTo(r.x, r.y - r.h);
    g.stroke();
    g.fillStyle = '#6b4526';
    g.beginPath();
    g.ellipse(r.x, r.y - r.h * 0.85, 3, 6, 0, 0, Math.PI * 2);
    g.fill();
  }

  // Shadows of the posts.
  const order = [...POSTS].sort((a, b) => a.y - b.y);
  for (const p of order) {
    const { tip } = shadowTip(p);
    const dx = tip.x - p.x;
    const dy = tip.y - p.y;
    const len = Math.hypot(dx, dy);
    const nx = -dy / len;
    const ny = dx / len;
    const half = p.w / 2;
    g.fillStyle = 'rgba(40, 30, 20, 0.42)';
    g.beginPath();
    g.moveTo(p.x + nx * half, p.y + ny * half * 0.4);
    g.lineTo(tip.x + nx * half * 0.8, tip.y + ny * half * 0.3);
    g.lineTo(tip.x - nx * half * 0.8, tip.y - ny * half * 0.3);
    g.lineTo(p.x - nx * half, p.y - ny * half * 0.4);
    g.closePath();
    g.fill();
  }

  // Posts, back to front.
  for (const p of order) {
    const lit = p.fake ? -1 : 1; // which side faces the light
    const x0 = p.x - p.w / 2;
    const grad = g.createLinearGradient(x0, 0, x0 + p.w, 0);
    const light = shade(p.c, 1.35);
    const dark = shade(p.c, 0.7);
    grad.addColorStop(0, lit > 0 ? dark : light);
    grad.addColorStop(1, lit > 0 ? light : dark);
    g.fillStyle = grad;
    g.fillRect(x0, p.y - p.h, p.w, p.h);
    g.fillStyle = shade(p.c, 1.15);
    g.beginPath();
    g.ellipse(p.x, p.y - p.h, p.w / 2, p.w / 6, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(30, 20, 10, 0.35)';
    g.beginPath();
    g.ellipse(p.x, p.y, p.w / 2 + 2, p.w / 7, 0, 0, Math.PI * 2);
    g.fill();
  }

  // The crate, in front of everything.
  const c = crateGeometry();
  const face = (pts, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(50, 30, 10, 0.7)';
    g.lineWidth = 2;
    g.stroke();
  };
  face([c.F0, c.R, c.Rt, c.T0], '#b07a3f');
  face([c.F0, c.Lc, c.Lt, c.T0], '#8a5a2b');
  face([c.T0, c.Rt, c.Back, c.Lt], '#c99456');
  // Planks.
  g.strokeStyle = 'rgba(60, 35, 10, 0.45)';
  g.lineWidth = 1.5;
  for (const t of [0.33, 0.66]) {
    const a = lerp(c.F0, c.T0, t);
    const b = lerp(c.R, c.Rt, t);
    const d = lerp(c.Lc, c.Lt, t);
    g.beginPath();
    g.moveTo(d.x, d.y);
    g.lineTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.stroke();
  }

  // Preset analysis, in the order a person would add it.
  const shadows = POSTS.map((p) => {
    const { top, tip } = shadowTip(p);
    return { s: tip, o: top, deg: 2 };
  });
  // The visible stretch of each joint: from where it enters the frame (or a
  // little below the plaza edge) down to near the bottom of the picture.
  const visibleSegment = (j) => {
    if (j.bottom.x < 60 || j.bottom.x > W - 60) return null;
    let t = 0.15;
    const dx = j.bottom.x - j.top.x;
    if (j.top.x < 20) t = Math.max(t, (20 - j.top.x) / dx + 0.05);
    if (j.top.x > W - 20) t = Math.max(t, (W - 20 - j.top.x) / dx + 0.05);
    if (t > 0.6) return null;
    return { a: lerp(j.top, j.bottom, t), b: lerp(j.top, j.bottom, 0.9) };
  };
  const spreadSegments = (list) => {
    const segs = list.map(visibleSegment).filter(Boolean);
    return [segs[0], segs[Math.floor(segs.length / 2)], segs[segs.length - 1]];
  };
  const groups = [
    { flat: true, segments: spreadSegments(joints.a) },
    { flat: true, segments: spreadSegments(joints.b) },
    {
      flat: true,
      segments: [
        { a: c.F0, b: c.R },
        { a: c.T0, b: c.Rt },
        { a: c.Lt, b: c.Back },
      ],
    },
    { flat: true, segments: stripes.map((s) => ({ a: lerp(s.top, s.bottom, 0.1), b: lerp(s.top, s.bottom, 0.95) })) },
  ];

  const reflections = REEDS.map((r) => ({
    a: { x: r.x, y: r.y - r.h },
    b: { x: r.x + (r.fake || 0), y: r.y + r.h },
  }));

  return { shadows, groups, reflections };
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const gg = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  return `rgb(${r}, ${gg}, ${b})`;
}
