// A small spring for UI motion (the sheet, zoom to a finding).
// Parameters follow Apple's designer-friendly pair: `response` (seconds,
// roughly how quickly it gets there) and `damping` (1 = no overshoot).
// Springs start from the current value and velocity, so they can be
// interrupted and retargeted at any moment without a jump.

export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/**
 * Animate one or more numbers towards targets.
 * @param {number[]} from current values
 * @param {number[]} to targets
 * @param {(v:number[])=>void} onFrame called every frame with the values
 * @param {{response?:number, damping?:number, velocity?:number[], precision?:number[], onDone?:()=>void}} [opts]
 * @returns {{stop:()=>number[], values:()=>number[], velocity:()=>number[]}}
 */
export function spring(from, to, onFrame, opts = {}) {
  const response = opts.response ?? 0.4;
  const damping = opts.damping ?? 1;
  const k = (2 * Math.PI / response) ** 2; // stiffness, mass 1
  const c = (4 * Math.PI * damping) / response; // damping coefficient
  const x = from.slice();
  // How close counts as arrived, per value (default: a quarter pixel).
  const prec = opts.precision || from.map(() => 0.25);
  const v = (opts.velocity || from.map(() => 0)).slice();
  let raf = 0;
  let last = 0;
  let stopped = false;

  const settle = () => {
    for (let i = 0; i < x.length; i++) { x[i] = to[i]; v[i] = 0; }
    onFrame(x.slice());
    stopped = true;
    opts.onDone?.();
  };

  if (reducedMotion.matches) {
    settle();
    return { stop: () => x.slice(), values: () => x.slice(), velocity: () => v.slice() };
  }

  const step = (t) => {
    if (stopped) return;
    const dt = Math.min(0.064, last ? (t - last) / 1000 : 1 / 60);
    last = t;
    // Semi-implicit Euler in small sub-steps stays stable for stiff springs.
    const n = Math.ceil(dt / 0.004);
    const h = dt / n;
    for (let s = 0; s < n; s++) {
      for (let i = 0; i < x.length; i++) {
        const a = -k * (x[i] - to[i]) - c * v[i];
        v[i] += a * h;
        x[i] += v[i] * h;
      }
    }
    // A bad input (NaN, Infinity, a response of 0) would otherwise keep a
    // frame loop running forever: jump to a usable target, or just stop.
    if (!x.every(Number.isFinite) || !v.every(Number.isFinite)) {
      if (to.every(Number.isFinite)) settle();
      else { stopped = true; for (let i = 0; i < v.length; i++) v[i] = 0; opts.onDone?.(); }
      return;
    }
    const rest = x.every((xi, i) => Math.abs(xi - to[i]) < prec[i] && Math.abs(v[i]) < prec[i] * 10);
    if (rest) { settle(); return; }
    onFrame(x.slice());
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return {
    stop: () => { stopped = true; cancelAnimationFrame(raf); return x.slice(); },
    values: () => x.slice(),
    velocity: () => v.slice(),
  };
}

/** Rubber-band resistance past a boundary (Apple's formula). */
export function rubberband(overshoot, dimension, constant = 0.55) {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/** Where a fling would come to rest (Apple's projection, deceleration per ms). */
export function project(velocity /* px/s */, rate = 0.998) {
  return ((velocity / 1000) * rate) / (1 - rate);
}
