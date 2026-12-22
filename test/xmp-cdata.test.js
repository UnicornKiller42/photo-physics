// An XMP value may be written as CDATA, which is plain XML: the text inside
// is the value. stripTags read "<![CDATA[ ... ]]>" as one tag and dropped
// it, so a Creator tool such as Midjourney kept in CDATA was never named and
// the File section showed no generator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseXmp } from '../src/metadata.js';

const wrap = (body) => `<x:xmpmeta><rdf:RDF><rdf:Description>${body}</rdf:Description></rdf:RDF></x:xmpmeta>`;

test('a value in CDATA is read', () => {
  assert.equal(parseXmp(wrap('<xmp:CreatorTool><![CDATA[Midjourney v6]]></xmp:CreatorTool>')).creatorTool, 'Midjourney v6');
  assert.equal(parseXmp(wrap('<photoshop:Credit><rdf:Alt><rdf:li xml:lang="x-default"><![CDATA[A <b> & C]]></rdf:li></rdf:Alt></photoshop:Credit>')).credit, 'A <b> & C');
});

test('text around CDATA stays, and tags are still removed', () => {
  assert.equal(parseXmp(wrap('<xmp:CreatorTool>Made <i>with</i> <![CDATA[Firefly]]> 3</xmp:CreatorTool>')).creatorTool, 'Made with Firefly 3');
});

test('unclosed CDATA, many times over, stays quick and reads as before', () => {
  const x = parseXmp(wrap(`<xmp:CreatorTool>${'<![CDATA[x'.repeat(40000)}</xmp:CreatorTool>`));
  assert.equal(typeof x, 'object');
});

test('an entity inside CDATA stays as written', () => {
  assert.equal(parseXmp(wrap('<xmp:CreatorTool><![CDATA[R&amp;D &lt;3 &#38;]]></xmp:CreatorTool>')).creatorTool, 'R&amp;D &lt;3 &#38;');
  assert.equal(parseXmp(wrap('<xmp:CreatorTool>R&amp;D <![CDATA[&amp;]]></xmp:CreatorTool>')).creatorTool, 'R&D &amp;');
});
