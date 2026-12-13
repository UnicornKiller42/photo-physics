// The AI check's second model: SigLIP 2 ViT-B/16 at 224 pixels (Google,
// Apache-2.0, models/siglip2-b16-probe/), whose features are scored by a probe
// of their own and averaged with the Community Forensics probe's score.
// Only the AI check's worker runs this module. It is precached with the
// shell, so it belongs to the same release as src/detector.js, which also pins
// its size and SHA-256 and imports it from those checked bytes through a
// blob: URL. So it imports nothing: src/detector.js hands it the helpers it
// needs (secondModel below), and a failure here leaves the first model running.
//
// Pixels (research/ship/PREPROCESS_siglip2.md): the same 1024 Lanczos image
// as the first model's centre view (longImage in src/detector.js), then the
// same bit-exact Pillow BILINEAR port to a 256 short side (never below 224),
// a 224 centre crop with floor offsets, and (v/255 - 0.5) / 0.5 on each RGB
// channel, NCHW float32. A plain canvas downscale is not used on purpose: it
// skips the antialiasing, which moved up to six images in the research test.
//
// Scores (probe_r9_candidate.json): each probe gives
// s = coef · ((x - mean) / scale) + intercept; each score is standardised by
// the mean and SD it had on 1,570 validation photos, and the fused score is
// the mean of the two, flagged at or above the combined threshold. Every
// number comes from models/siglip2-b16-probe/probe.json
// (scripts/probe-weights.js).
//
// Memory: on a device short of memory (iPhone, iPad, or at most 4 GB reported;
// memoryTight in src/detector.js) the two models never hold memory at once:
// the first runs and is released before the second is started, run and
// released, and each is read back from the cache for the next photo. Elsewhere
// both stay started between photos, which is much faster. When the second
// cannot start, the first model's score is kept, judged by its own threshold,
// and the card says only one model ran.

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

/**
 * The parts that need src/detector.js's helpers, given as `d`: BILINEAR,
 * resizeCropRGB, roundHalfEven, unpack, probeScore, scoreViews, isOutOfMemory
 * and SECOND_NOTES (the wording when only the first model ran).
 */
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
   * Both models on one photo. `s` is the worker's shared load (loadSession in
   * src/detector.js) and is updated as sessions are released and started;
   * `rgbViews` are the first model's five views, `sg` the 224 crop. Resolves to
   * {score, threshold, flagged, logit, parts}, or, when only the first model
   * ran, to its own {score, threshold, flagged, logit} with `onlyFirst` (why),
   * `note`, and `restart` when the failure happened in this worker. `onSecond`
   * gets the first model's result just before the second starts, so the page
   * can keep it if the second takes the whole worker down.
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
    // Short of memory and kept on this device: free the first model before the
    // second starts, and read both back for the next photo.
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
