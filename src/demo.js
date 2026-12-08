// A synthetic test scene: posts on flat ground, lit by one light source,
// plus one post that was "pasted in" from a scene lit from the other side.
// Everything is drawn here, so the demo needs no photo and has no rights
// issues.

const W = 1600;
const H = 1000;
const HORIZON = 430;

// Projected light position (off the top right of the frame) and the point
// on the ground plane directly below it. Vertical lines stay vertical in this
// camera, so the foot shares the light's x.
const LIGHT = { x: 1900, y: -1800 };
const FOOT = { x: 1900, y: HORIZON + 20 };

// The pasted post was lit from the upper left.
const FAKE_LIGHT = { x: -900, y: -1600 };
const FAKE_FOOT = { x: -900, y: HORIZON + 20 };

function intersect(p1, p2, p3, p4) {
  const d = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
  const a = p1.x * p2.y - p1.y * p2.x;
  const b = p3.x * p4.y - p3.y * p4.x;
  return {
    x: (a * (p3.x - p4.x) - (p1.x - p2.x) * b) / d,
    y: (a * (p3.y - p4.y) - (p1.y - p2.y) * b) / d,
  };
}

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

export function renderDemo() {
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');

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

  const constraints = [];
  // Draw shadows first, then posts on top, back to front.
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
    // Cap.
    g.fillStyle = shade(p.c, 1.15);
    g.beginPath();
    g.ellipse(p.x, p.y - p.h, p.w / 2, p.w / 6, 0, 0, Math.PI * 2);
    g.fill();
    // Foot.
    g.fillStyle = 'rgba(30, 20, 10, 0.35)';
    g.beginPath();
    g.ellipse(p.x, p.y, p.w / 2 + 2, p.w / 7, 0, 0, Math.PI * 2);
    g.fill();
  }

  // Constraints in left-to-right order, as a person would add them.
  for (const p of POSTS) {
    const { top, tip } = shadowTip(p);
    constraints.push({ s: tip, o: top, deg: 2 });
  }

  return {
    url: cv.toDataURL('image/png'),
    width: W,
    height: H,
    constraints,
    name: 'Demo scene',
  };
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * f));
  const gg = Math.min(255, Math.round(((n >> 8) & 255) * f));
  const b = Math.min(255, Math.round((n & 255) * f));
  return `rgb(${r}, ${gg}, ${b})`;
}
