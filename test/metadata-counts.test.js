// The File card counts places, not mentions, and says when a long XMP
// history was cut short instead of showing the cut as the full count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseXmp, fileFindings, fileRows } from '../src/metadata.js';

const base = { format: 'jpeg', exif: null, text: [], generators: [], editors: [], xmp: null, c2pa: null };
const ctx = { w: 4000, h: 3000 };
const gen = (where, i) => ({ where, name: `Gen ${i}`, text: `Gen ${i}` });
const genLead = (info) => fileFindings({ ...base, ...info }, ctx).find((x) => /image generator/.test(x.text)).text;

test('generators all in XMP history count as one place', () => {
  const t = genLead({ generators: Array.from({ length: 25 }, (_, i) => gen('XMP history', i)) });
  assert.match(t, /in XMP history[^(]*\. Generators/);
  assert.doesNotMatch(t, /more place/);
});

test('generators count the distinct other places', () => {
  const generators = [gen('XMP history', 0), gen('XMP history', 1), gen('EXIF Software', 2), gen('XMP history', 3), gen('XMP CreatorTool', 4)];
  assert.match(genLead({ generators }), /\(and 2 more places\)/);
  assert.match(genLead({ generators: [gen('EXIF Software', 0), gen('XMP CreatorTool', 1)] }), /\(and 1 more place\)/);
  assert.doesNotMatch(genLead({ generators: [gen('EXIF Software', 0)] }), /more place/);
});

const xmpWith = (n) => `<x:xmpmeta><rdf:RDF><rdf:Description><xmpMM:History><rdf:Seq>${
  Array.from({ length: n }, (_, i) => `<rdf:li stEvt:action="saved" stEvt:softwareAgent="Adobe Photoshop ${i}"/>`).join('')
}</rdf:Seq></xmpMM:History></rdf:Description></rdf:RDF></x:xmpmeta>`;

test('parseXmp marks a history cut at 50 steps, and only then', () => {
  const big = parseXmp(xmpWith(300));
  assert.equal(big.history.length, 50);
  assert.equal(big.historyMore, true);
  const exact = parseXmp(xmpWith(50));
  assert.equal(exact.history.length, 50);
  assert.equal(exact.historyMore, false);
  assert.equal(parseXmp(xmpWith(3)).historyMore, false);
});

test('a cut history reads as more than 50 steps in the row and the lead', () => {
  const xmp = parseXmp(xmpWith(300));
  const info = { ...base, xmp, editors: [{ where: 'XMP history', name: 'Photoshop', text: 'Adobe Photoshop 0' }] };
  const row = fileRows(info, ctx).find(([k]) => k === 'XMP history');
  assert.equal(row[1], 'more than 50 steps');
  const lead = fileFindings(info, ctx).find((x) => /names an editor/.test(x.text)).text;
  assert.match(lead, /The XMP history records more than 50 steps\./);
  // A full history keeps its plain count.
  const full = { ...info, xmp: parseXmp(xmpWith(50)) };
  assert.equal(fileRows(full, ctx).find(([k]) => k === 'XMP history')[1], '50 steps');
  assert.match(fileFindings(full, ctx).find((x) => /names an editor/.test(x.text)).text, /records 50 steps\./);
});
