// The AI check's second model: SigLIP 2 ViT-B/16 at 224 px (Apache-2.0),
// scored by its own probe and averaged with the first model's score.
// Precached and pinned by src/detector.js, which imports it from checked bytes
// through a blob: URL, so it imports nothing and gets its helpers passed in.
//
// Pixels: the first model's 1024 Lanczos image, the bit-exact Pillow BILINEAR
// port to a 256 short side, a 224 centre crop with floor offsets, then
// (v/255 - 0.5) / 0.5 per channel, NCHW. A plain canvas downscale skips the
// antialiasing, which changed up to six results in the research test.
//
// Scores: each probe score is standardised by its validation mean and SD and
// the fused score is their mean; all numbers come from probe.json.
//
// Memory: on a tight device the two models never hold memory at once.

export const SG_RESIZE = 256;
export const SG_CROP = 224;
export const SG_ORDER = ['sg2.pm6', 'sg2.pm9', 'sg2.pm12', 'sg2.pool'];
export const SG_DIM = 3072;

/** 224 × 224 RGB bytes → Float32Array [1, 3, 224, 224], (v/255 - 0.5) / 0.5, NCHW. */
export function siglipTensor(rgb) {
  const plane = SG_CROP * SG_CROP;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    // numpy: float32(v) / 255 stays float32; the rest is exact in float32.
    for (let c = 0; c < 3; c++) out[c * plane + i] = (Math.fround(rgb[i * 3 + c] / 255) - 0.5) / 0.5;
  }
  return out;
}

/** The fused score: the mean of both probes' scores, each standardised. */
export const fuse = (r4, sg2, f) => ((r4 - f.r4_mean) / f.r4_sd + (sg2 - f.sg2_mean) / f.sg2_sd) / 2;

const release = async (session) => { try { await session?.release?.(); } catch { /* already gone */ } };

/** The parts that need src/detector.js's helpers, passed in as `d`. */
export function secondModel(d) {
  const { BILINEAR, resizeCropRGB, roundHalfEven, unpack, probeScore, scoreViews, isOutOfMemory, SECOND_NOTES } = d;

  /** Geometry of the bilinear step and the 224 crop for the 1024 image of w × h. */
  function siglipBox(w, h) {
    const s = SG_RESIZE / Math.min(w, h);
    const ow = Math.max(SG_CROP, roundHalfEven(w * s));
    const oh = Math.max(SG_CROP, roundHalfEven(h * s));
    return { ow, oh, l: Math.floor((ow - SG_CROP) / 2), t: Math.floor((oh - SG_CROP) / 2) };
  }

  /** The 224 centre crop, as RGB bytes, from `L` = longImage(...) of src/detector.js. */
  function siglipRGB(L) {
    const b = siglipBox(L.w, L.h);
    return resizeCropRGB(L.img, L.w, L.h, b.ow, b.oh, b.l, b.t, SG_CROP, SG_CROP, L.bpp, BILINEAR);
  }

  /** The second weights file → {threshold, intercept, mean, scale, coef, fusion}. */
  function parseSecond(text) {
    const p = typeof text === 'string' ? JSON.parse(text) : text;
    if (p.dim !== SG_DIM || JSON.stringify(p.feature_order) !== JSON.stringify(SG_ORDER)) throw new Error('probe weights of another layout');
    const f = p.fusion || {};
    const nums = [p.threshold, p.intercept, f.r4_mean, f.r4_sd, f.sg2_mean, f.sg2_sd];
    if (!nums.every(Number.isFinite) || !(f.r4_sd > 0 && f.sg2_sd > 0)) throw new Error('probe weights without a threshold or fusion');
    return {
      version: p.version, threshold: p.threshold, intercept: p.intercept,
      mean: unpack(p.mean, p.dim), scale: unpack(p.scale, p.dim), coef: unpack(p.coef, p.dim),
      fusion: { r4_mean: f.r4_mean, r4_sd: f.r4_sd, sg2_mean: f.sg2_mean, sg2_sd: f.sg2_sd },
    };
  }

  /** Runs the second model once on the 224 crop and scores its 3,072 features with `probe`. */
  async function secondScore(ort, session, probe, rgb) {
    let input = new ort.Tensor('float32', siglipTensor(rgb), [1, 3, SG_CROP, SG_CROP]);
    const out = await session.run({ [session.inputNames[0]]: input });
    input.dispose?.();
    input = null;
    try {
      const x = out.features?.data;
      if (!x || x.length !== SG_DIM) throw new Error('the second model has no features output');
      return probeScore(x, probe);
    } finally {
      for (const k of Object.keys(out)) out[k].dispose?.();
    }
  }

  /**
   * Both models on one photo; `s` is the worker's shared load. When only the
   * first model ran, resolves to its result with `onlyFirst`, `note` and
   * `restart`. `onSecond` gets the first result before the second starts, so
   * the page keeps it if the second crashes the worker.
   */
  async function scoreBoth(s, rgbViews, sg, progress, onView = () => {}, onSecond = () => {}) {
    const S = s.second;
    if (!s.session) {
      s.session = await s.reopen('first', progress);
      onView(0);
    }
    const first = await scoreViews(s.ort, s.session, s.probe, rgbViews, onView);
    const alone = () => ({ ...first, onlyFirst: S.failed, note: SECOND_NOTES[S.failed] || SECOND_NOTES.runtime, restart: S.here });
    if (S.failed) return alone();
    onSecond(first);
    // Short of memory: free the first model before the second starts.
    const drop = s.saved && s.tight;
    if (drop) {
      await release(s.session);
      s.session = null;
    }
    let session = S.session;
    try {
      if (!session) {
        session = await s.reopen('second', progress);
        onView(5);
      }
      const second = await secondScore(s.ort, session, S.probe, sg);
      onView(6);
      const score = fuse(first.score, second, S.probe.fusion);
      return { score, threshold: S.probe.threshold, flagged: score >= S.probe.threshold, logit: first.logit, parts: { first: first.score, second } };
    } catch (err) {
      const code = err?.code || (isOutOfMemory(err) ? 'memory' : 'runtime');
      // A download that broke is an error like any other; a model that does not fit or start is not.
      if (code !== 'memory' && code !== 'runtime') throw err;
      S.failed = code;
      S.here = true;
      if (session && session === S.session) S.session = null;
      await release(session);
      session = null;
      return alone();
    } finally {
      if (session && drop) await release(session);
      else if (session) S.session = session;
    }
  }

  return { siglipBox, siglipRGB, parseSecond, secondScore, scoreBoth };
}
