// Splits an ONNX model into two parts under GitHub's 100 MB file limit and
// records them in MODEL (or, with SECOND as the third argument, in SECOND) in
// src/detector.js (parts, sizes, bytes, sha256).
//
//   node scripts/split-model.js <model.onnx> <folder under models/> [MODEL|SECOND]
//   e.g. node scripts/split-model.js ../research/ship/commfor-384-probe.onnx commfor-384-probe
//        node scripts/split-model.js ../research/models_r9/onnx/siglip2-b16-r9.int8w.onnx siglip2-b16-probe SECOND
//
// The first part is always PART_A bytes, the rest goes into the second, as
// for models/commfor-384/. The app joins the parts into one buffer and checks
// the SHA-256 of the whole. Copy the model's LICENSE into the folder by hand.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const PART_A = 44_000_000;
const root = new URL('../', import.meta.url);

const [src, folder, name = 'MODEL'] = process.argv.slice(2);
if (!src || !folder || folder.includes('/') || !['MODEL', 'SECOND'].includes(name)) {
  console.error('usage: node scripts/split-model.js <model.onnx> <folder under models/> [MODEL|SECOND]');
  process.exit(1);
}
const buf = readFileSync(src);
if (buf.length <= PART_A) throw new Error('the model is small enough for one file');
const parts = [`models/${folder}/model.onnx.part-a`, `models/${folder}/model.onnx.part-b`];
const pieces = [buf.subarray(0, PART_A), buf.subarray(PART_A)];
mkdirSync(new URL(`models/${folder}/`, root), { recursive: true });
pieces.forEach((p, i) => writeFileSync(new URL(parts[i], root), p));
const sha256 = createHash('sha256').update(buf).digest('hex');

const path = new URL('src/detector.js', root);
let det = readFileSync(path, 'utf8');
const fields = {
  parts: `[${parts.map((p) => `'${p}'`).join(', ')}]`,
  sizes: `[${pieces.map((p) => p.length).join(', ')}]`,
  bytes: String(buf.length),
  sha256: `'${sha256}'`,
};
const block = det.match(new RegExp(`export const ${name} = \\{[\\s\\S]*?\\n\\};`));
if (!block) throw new Error(`src/detector.js has no ${name} block`);
let model = block[0];
for (const [k, v] of Object.entries(fields)) {
  const re = new RegExp(`\\n  ${k}: [^\\n]*,\\n`);
  if (!re.test(model)) throw new Error(`${name} has no ${k} line`);
  model = model.replace(re, `\n  ${k}: ${v},\n`);
}
det = det.replace(block[0], model);
writeFileSync(path, det);
console.log(`${parts.join(' + ')}: ${pieces.map((p) => p.length).join(' + ')} = ${buf.length} bytes, sha256 ${sha256}`);
console.log(`${name} in src/detector.js updated.`);
