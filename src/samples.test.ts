import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { googleFont } from './googleFonts.ts';
import { CELL_COUNT } from './imposition.ts';
import type { SamplePage } from './SaveSamplesButton.tsx';

test('the sample book has one design per page, using pictures and fonts that exist', () => {
  const folder = new URL('../public/samples/', import.meta.url);
  const pages: SamplePage[] = JSON.parse(readFileSync(new URL('pages.json', folder), 'utf8'));
  assert.equal(pages.length, CELL_COUNT);
  const used = new Set(pages.flatMap(({ image }) => (image ? [image.file] : [])));
  for (const file of used) assert.ok(existsSync(new URL(file, folder)), file);
  // Everything in public is shipped, so nothing unused (such as a full-size original) belongs there.
  assert.deepEqual(readdirSync(folder).filter(file => file !== 'pages.json' && !file.startsWith('.') && !used.has(file)), []);
  for (const text of pages.flatMap(({ texts }) => texts)) assert.ok(googleFont(text.fontFamily).weights.includes(text.fontWeight), text.fontFamily);
});
