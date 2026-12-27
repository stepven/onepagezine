import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPdf } from './exportSheet.ts';
import { TILE_HEIGHT } from './tileDesign.ts';

test('buildPdf writes a cross-reference table whose offsets point at each object', () => {
  const fakeJpeg = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 2, height: 3 };
  const pdf = buildPdf([Array(8).fill(fakeJpeg), Array(8).fill(fakeJpeg)]);
  const text = new TextDecoder('latin1').decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4\n') && text.endsWith('%%EOF\n'));
  assert.match(text, /\/Count 2/);

  const startXref = Number(text.match(/startxref\n(\d+)\n/)![1]);
  assert.ok(text.startsWith('xref', startXref));
  const entries = [...text.slice(startXref).matchAll(/^(\d{10}) 00000 n $/gm)].map(match => Number(match[1]));
  assert.equal(entries.length, 2 + 2 * (2 + 8)); // Catalog, page tree, then a page, content stream and eight images per side.
  entries.forEach((offset, index) => assert.ok(text.startsWith(`${index + 1} 0 obj`, offset), `object ${index + 1}`));
});

test('the PDF pages are US Letter, and the tiles have its proportions', () => {
  const text = new TextDecoder('latin1').decode(buildPdf([Array(8).fill({ jpeg: new Uint8Array(4), width: 2, height: 3 })]));
  assert.match(text, /\/MediaBox \[0 0 612 792\]/);
  assert.match(text, /q 306 0 0 198 0 594 cm \/Im0 Do Q/); // The first tile is top left, the last bottom right.
  assert.match(text, /q 306 0 0 198 306 0 cm \/Im7 Do Q/);
  assert.ok(Math.abs((TILE_HEIGHT * 4) / 2 - 792 / 612) < 1e-9);
});
