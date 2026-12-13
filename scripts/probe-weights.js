// Converts the research probe (probe.json: mean, scale, coef, intercept,
// threshold, test vectors) into the files the app and its tests use:
//
//   models/commfor-384-probe/probe.json   the weights the AI check's worker loads
//   test/fixtures/probe-vectors.json      the test vectors, for test/detector-probe.test.js
//
// and records the weights file's size and SHA-256 in MODEL.probe in
// src/detector.js, which the worker checks before using it. Swapping in a new
// probe is this one command:
//
//   node scripts/probe-weights.js <path to probe.json>
//
// A fused candidate (probe_r9_candidate.json, with `second_backbone` and
// `fusion` blocks) also writes
//
//   models/siglip2-b16-probe/probe.json   the second probe, the fusion and the combined threshold
//   test/fixtures/fusion-vectors.json     both feature vectors per test image, for test/siglip.test.js
//
// and records that file in SECOND.probe. Its first-model part must be the
// shipped probe unchanged: the script checks that and leaves the first
// weights file as it is, because that file's own threshold is the one used
// when only the first model can run.
//
// The threshold lives only in the weights file: the worker reads it from
// there and reports it with every result. Numbers go in as little-endian
// float32 in base64 (about 37 KB for 2,306 features, against 120 KB as JSON
// decimals); float32 moves a score by under 1e-6. The intercept and the
// threshold stay full doubles.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const ORDER = ['centre.cls6', 'centre.cls9', 'centre.cls12', 'centre.logit', 'tilemean.cls6', 'tilemean.cls9', 'tilemean.cls12', 'tilemean.logit'];

const f32 = (a) => {
  const b = Buffer.alloc(a.length * 4);
  a.forEach((v, i) => b.writeFloatLE(v, i * 4));
  return b.toString('base64');
};

const src = process.argv[2];
if (!src) {
  console.error('usage: node scripts/probe-weights.js <path to probe.json>');
  process.exit(1);
}
const p = JSON.parse(readFileSync(src, 'utf8'));
if (p.second_backbone && p.fusion) {
  fused(p);
  process.exit(0);
}
const dim = p.feature_dim;
if (JSON.stringify(p.feature_order) !== JSON.stringify(ORDER)) throw new Error(`unexpected feature_order ${p.feature_order}`);
if (dim !== 2306) throw new Error(`unexpected feature_dim ${dim}`);
for (const k of ['mean', 'scale', 'coef']) if (p[k].length !== dim) throw new Error(`${k} has ${p[k].length} values`);
if (p.scale.some((v) => !(v > 0))) throw new Error('scale must be positive');
const threshold = p.scoring?.threshold;
if (!Number.isFinite(threshold) || !Number.isFinite(p.intercept)) throw new Error('missing threshold or intercept');

const weights = {
  name: p.name,
  version: p.version,
  // Flag "signs of AI generation" when score >= threshold.
  threshold,
  intercept: p.intercept,
  dim,
  feature_order: ORDER,
  encoding: 'float32 little-endian, base64',
  mean: f32(p.mean),
  scale: f32(p.scale),
  coef: f32(p.coef),
};
const body = `${JSON.stringify(weights, null, 1)}\n`;
writeFileSync(new URL('models/commfor-384-probe/probe.json', root), body);
const bytes = Buffer.byteLength(body);
const sha256 = createHash('sha256').update(body).digest('hex');

const vectors = {
  source: `${p.name} ${p.version}`,
  encoding: 'features: float32 little-endian, base64',
  vectors: p.test_vectors.map((t) => ({ image: t.image, score: t.expected_score, features: f32(t.features) })),
};
writeFileSync(new URL('test/fixtures/probe-vectors.json', root), `${JSON.stringify(vectors)}\n`);

const det = new URL('src/detector.js', root);
const text = readFileSync(det, 'utf8');
const line = /(\n  probe: \{ path: 'models\/commfor-384-probe\/probe\.json', bytes: )\d+(, sha256: ')[0-9a-f]+(' \},\n)/;
if (!line.test(text)) throw new Error('src/detector.js has no MODEL.probe line');
writeFileSync(det, text.replace(line, `$1${bytes}$2${sha256}$3`));
console.log(`probe ${p.version}: threshold ${threshold}, ${bytes} bytes, sha256 ${sha256}`);
console.log(`wrote models/commfor-384-probe/probe.json, test/fixtures/probe-vectors.json (${vectors.vectors.length} vectors); MODEL.probe updated`);
console.log('Then run: node scripts/shell-version.js --write (src/detector.js is precached).');

// ---------- the fused candidate ----------

function record(det, path, bytes, sha256) {
  const esc = path.replace(/[/.]/g, '\\$&');
  const line = new RegExp(`(\\n  probe: \\{ path: '${esc}', bytes: )\\d+(, sha256: ')[0-9a-f]*(' \\},\\n)`);
  if (!line.test(det)) throw new Error(`src/detector.js has no probe line for ${path}`);
  return det.replace(line, `$1${bytes}$2${sha256}$3`);
}

function fused(p) {
  const sb = p.second_backbone;
  const SG_ORDER = ['sg2.pm6', 'sg2.pm9', 'sg2.pm12', 'sg2.pool'];
  // The first model's part: the shipped weights, float32 for float32.
  const shipped = JSON.parse(readFileSync(new URL('models/commfor-384-probe/probe.json', root), 'utf8'));
  if (JSON.stringify(p.feature_order) !== JSON.stringify(ORDER) || p.feature_dim !== 2306) throw new Error('unexpected first-model layout');
  for (const k of ['mean', 'scale', 'coef']) if (f32(p[k]) !== shipped[k]) throw new Error(`the candidate's first-model ${k} differs from the shipped probe`);
  if (Math.fround(p.intercept) !== Math.fround(shipped.intercept)) throw new Error('the first-model intercept differs from the shipped probe');
  // The second model's probe.
  const dim = sb.feature_dim;
  if (JSON.stringify(sb.feature_order) !== JSON.stringify(SG_ORDER) || dim !== 3072) throw new Error(`unexpected second layout ${sb.feature_order}`);
  for (const k of ['mean', 'scale', 'coef']) if (sb[k].length !== dim) throw new Error(`second ${k} has ${sb[k].length} values`);
  if (sb.scale.some((v) => !(v > 0))) throw new Error('second scale must be positive');
  const f = p.fusion;
  const threshold = p.scoring?.threshold;
  const fusion = { r4_mean: f.r4_mean, r4_sd: f.r4_sd, sg2_mean: f.sg2_mean, sg2_sd: f.sg2_sd };
  if (![threshold, sb.intercept, ...Object.values(fusion)].every(Number.isFinite)) throw new Error('missing threshold, intercept or fusion numbers');
  const weights = {
    name: p.name,
    version: p.version,
    model: sb.model,
    model_onnx_sha256: sb.model_onnx_sha256,
    // Flag "signs of AI generation" when the fused score >= threshold.
    threshold,
    intercept: sb.intercept,
    dim,
    feature_order: SG_ORDER,
    // score = ((s_first - r4_mean) / r4_sd + (s_second - sg2_mean) / sg2_sd) / 2
    fusion,
    encoding: 'float32 little-endian, base64',
    mean: f32(sb.mean),
    scale: f32(sb.scale),
    coef: f32(sb.coef),
  };
  const body = `${JSON.stringify(weights, null, 1)}\n`;
  const out = 'models/siglip2-b16-probe/probe.json';
  writeFileSync(new URL(out, root), body);
  const bytes = Buffer.byteLength(body);
  const sha256 = createHash('sha256').update(body).digest('hex');

  const vectors = {
    source: `${p.name} ${p.version}`,
    encoding: 'features: float32 little-endian, base64',
    threshold,
    vectors: p.test_vectors.map((t) => ({
      image: t.image,
      first: t.expected_s_r4,
      second: t.expected_s_sg2,
      score: t.expected_score,
      features_first: f32(t.features_r4),
      features_second: f32(t.features_sg2),
      // What the shipped int8 model gives (only its first 8 features are known).
      int8w: { second: t.int8w_expected_s_sg2, score: t.int8w_expected_score, features_second_first8: t.int8w_features_sg2_first8 },
    })),
  };
  writeFileSync(new URL('test/fixtures/fusion-vectors.json', root), `${JSON.stringify(vectors)}\n`);

  const det = new URL('src/detector.js', root);
  writeFileSync(det, record(readFileSync(det, 'utf8'), out, bytes, sha256));
  console.log(`fused ${p.version}: threshold ${threshold}; ${out} ${bytes} bytes, sha256 ${sha256}`);
  console.log(`first-model weights unchanged; wrote test/fixtures/fusion-vectors.json (${vectors.vectors.length} vectors); SECOND.probe updated`);
  console.log('Then run: node scripts/shell-version.js --write (src/detector.js is precached).');
}
