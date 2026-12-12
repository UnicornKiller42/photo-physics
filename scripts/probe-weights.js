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
