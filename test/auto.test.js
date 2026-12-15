import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSegments } from '../src/segments.js';
import { groupByVanishingPoint, autoHorizon, vpAngle } from '../src/vanish.js';
import { analyzeGrain } from '../src/grain.js';
import { shrinker } from '../src/auto.js';
import { readFileSync } from 'node:fs';

// Render anti-aliased-free test images directly into a grey buffer.
function canvas(w, h, bg = 128) {
  return { w, h, g: new Float32Array(w * h).fill(bg) };
}
function line(c, a, b, v = 20, width = 2) {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 2);
  for (let i = 0; i <= n; i++) {
    const x = a.x + ((b.x - a.x) * i) / n;
    const y = a.y + ((b.y - a.y) * i) / n;
    for (let dy = -width; dy <= width; dy++) {
      for (let dx = -width; dx <= width; dx++) {
        const px = Math.round(x + dx), py = Math.round(y + dy);
        if (px >= 0 && py >= 0 && px < c.w && py < c.h && dx * dx + dy * dy <= width * width) c.g[py * c.w + px] = v;
      }
    }
  }
}

test('a single straight edge is found with the right ends', () => {
  const c = canvas(400, 300);
  line(c, { x: 50, y: 60 }, { x: 350, y: 240 });
  const segs = detectSegments(c.g, c.w, c.h);
  assert.ok(segs.length >= 1);
  const long = segs.sort((p, q) => q.length - p.length)[0];
  const ang = Math.atan2(long.b.y - long.a.y, long.b.x - long.a.x);
  const want = Math.atan2(180, 300);
  const d = Math.abs(((ang - want + Math.PI * 1.5) % Math.PI) - Math.PI / 2);
  assert.ok(d < 0.02, `angle off by ${d}`);
  assert.ok(long.length > 300);
});

test('flat noise contains no segments', () => {
  const c = canvas(300, 200);
  let s = 1;
  for (let i = 0; i < c.g.length; i++) { s = (s * 16807) % 2147483647; c.g[i] = 128 + ((s / 2147483647) - 0.5) * 10; }
  assert.equal(detectSegments(c.g, c.w, c.h).length, 0);
});

// Lines towards three vanishing points: two on a horizon at y=150 and one
// far below (verticals).
function scene(extraVP) {
  const c = canvas(800, 600);
  const vps = [{ x: -600, y: 150 }, { x: 1500, y: 150 }, { x: 400, y: 9000 }];
  if (extraVP) vps.push(extraVP);
  vps.forEach((vp, k) => {
    for (let i = 0; i < 9; i++) {
      const p = { x: 120 + i * 70 + k * 9, y: 250 + ((i * 37 + k * 50) % 300) };
      const t = 0.18 + (k === 2 ? 0 : 0.05);
      const q = { x: p.x + (vp.x - p.x) * t, y: p.y + (vp.y - p.y) * t };
      line(c, p, { x: p.x + (q.x - p.x) * (k === 2 ? 0.012 : 0.35), y: p.y + (q.y - p.y) * (k === 2 ? 0.012 : 0.35) }, 20 + k * 30, 1);
    }
  });
  return c;
}

test('lines are grouped by their vanishing points', () => {
  const c = scene();
  const segs = detectSegments(c.g, c.w, c.h);
  const groups = groupByVanishingPoint(segs, c.w, c.h, { minSupport: 200 });
  assert.ok(groups.length >= 2, `found ${groups.length} groups`);
  for (const g of groups.filter((x) => !x.vertical && !x.vp.infinite)) {
    assert.ok(Math.abs(g.vp.y - 150) < 40, `vanishing point at y=${g.vp.y}`);
  }
});

test('vanishing points seen from the camera: same direction is 0 degrees', () => {
  assert.ok(vpAngle([1, 0, 1], [2, 0, 2]) < 1e-3);
  assert.ok(Math.abs(vpAngle([1, 0, 0], [0, 1, 0]) - 90) < 1e-6);
});

test('the horizon test stays silent without upright structure', () => {
  const g = (vph) => ({ vph, vertical: false, segments: [{ a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, length: 1 }] });
  const r = autoHorizon([g([1, 0, 0]), g([-1, 0.2, 1]), g([1, 0.2, 1])], 800, 600);
  assert.equal(r.status, 'no-test');
  assert.deepEqual(r.flagged, []);
});

function grainImage(w, h, sigma, patch) {
  const g = new Float32Array(w * h);
  let s = 7;
  const gauss = () => {
    s = (s * 16807) % 2147483647; const u = s / 2147483647 || 1e-9;
    s = (s * 16807) % 2147483647; const v = s / 2147483647;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inPatch = patch && x >= patch.x0 && x < patch.x1 && y >= patch.y0 && y < patch.y1;
      g[y * w + x] = 120 + gauss() * (inPatch ? patch.sigma : sigma);
    }
  }
  return g;
}

test('grain level is measured in smooth areas', () => {
  const r = analyzeGrain(grainImage(640, 480, 2), 640, 480);
  assert.equal(r.level, 'grainy');
  assert.ok(Math.abs(r.median - 2) < 0.3, `sigma ${r.median}`);
  const clean = analyzeGrain(grainImage(640, 480, 0.2), 640, 480);
  assert.equal(clean.level, 'clean');
});

test('a smooth patch with far less grain than the rest is outlined', () => {
  const patch = { x0: 200, x1: 360, y0: 160, y1: 320, sigma: 0.2 };
  const r = analyzeGrain(grainImage(640, 480, 2, patch), 640, 480);
  assert.ok(r.patches.length >= 1);
  const p = r.patches[0];
  assert.ok(p.x0 * 32 >= 190 && p.x1 * 32 <= 370, JSON.stringify(p));
  const none = analyzeGrain(grainImage(640, 480, 2), 640, 480);
  assert.equal(none.patches.length, 0);
});

test('upright edges seen from above count as vertical even where they lean', () => {
  // A camera looking down: upright edges converge far below the frame, and
  // near the sides they lean by 30 degrees or more.
  const vp = { x: 400, y: 2200 };
  const segs = [-500, -300, 300, 500, -420, 420].map((dx) => {
    const a = { x: 400 + dx, y: 100 };
    const t = 0.15;
    return { a, b: { x: a.x + (vp.x - a.x) * t, y: a.y + (vp.y - a.y) * t }, length: 300 };
  });
  const lean = Math.atan2(500 * 0.15, 2100 * 0.15) * (180 / Math.PI);
  assert.ok(lean > 10);
  const wide = [-1400, -1200, 1200, 1400].map((dx) => {
    const a = { x: 400 + dx * 0.25, y: 80 };
    return { a, b: { x: a.x + (vp.x - a.x) * 0.2, y: a.y + (vp.y - a.y) * 0.2 }, length: 400 };
  });
  const groups = groupByVanishingPoint([...segs, ...wide], 800, 600, { minSupport: 100, minCount: 3 });
  assert.ok(groups.length >= 1);
  assert.equal(groups[0].vertical, true);
});

// The app shrinks images itself before line detection, as Pillow's LANCZOS
// does, because the checks were tuned on images shrunk that way.
test('the working-size grey image matches Pillow LANCZOS to the bit, fed in strips', () => {
  const fixture = JSON.parse(readFileSync(new URL('fixtures/pil-lanczos.json', import.meta.url)));
  for (const c of fixture.cases) {
    const rgba = new Uint8Array(c.w * c.h * 4);
    for (let i = 0; i < c.w * c.h; i++) {
      rgba.set(c.rgb.slice(i * 3, i * 3 + 3), i * 4);
      rgba[i * 4 + 3] = 255;
    }
    for (const strip of [1, 5, c.h]) {
      const s = shrinker(c.w, c.h, c.ow, c.oh);
      for (let y = 0; y < c.h; y += strip) {
        const n = Math.min(strip, c.h - y);
        s.rows(rgba.subarray(y * c.w * 4, (y + n) * c.w * 4), y, n);
      }
      assert.deepEqual([...s.result()], c.gray, `${c.w}x${c.h} -> ${c.ow}x${c.oh}, strips of ${strip}`);
    }
  }
});

// Rows on a 4-byte boundary are read a pixel per 32-bit word; others (and
// plain arrays) a byte at a time. Both must give Pillow's numbers exactly.
test('the shrink reads word-aligned, unaligned and plain-array rows to the same bits', () => {
  const fixture = JSON.parse(readFileSync(new URL('fixtures/pil-lanczos.json', import.meta.url)));
  for (const c of fixture.cases) {
    const n = c.w * c.h * 4;
    const backing = new Uint8Array(n + 1);
    const odd = backing.subarray(1); // byteOffset 1: not word-aligned
    for (let i = 0; i < c.w * c.h; i++) {
      odd.set(c.rgb.slice(i * 3, i * 3 + 3), i * 4);
      odd[i * 4 + 3] = 255;
    }
    const aligned = Uint8ClampedArray.from(odd);
    const plain = Array.from(odd);
    for (const rgba of [aligned, odd, plain]) {
      const s = shrinker(c.w, c.h, c.ow, c.oh);
      for (let y = 0; y < c.h; y += 3) {
        const k = Math.min(3, c.h - y);
        s.rows(rgba.subarray ? rgba.subarray(y * c.w * 4, (y + k) * c.w * 4) : rgba.slice(y * c.w * 4, (y + k) * c.w * 4), y, k);
      }
      assert.deepEqual([...s.result()], c.gray, `${c.w}x${c.h} from ${rgba.constructor.name} at offset ${rgba.byteOffset ?? '-'}`);
    }
  }
});
