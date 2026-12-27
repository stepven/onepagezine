import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GOOGLE_FONTS, searchFonts } from './googleFonts.ts';
import { EMPTY_TILE, newText } from './tileDesign.ts';

test('every font has a name and at least one weight, including the one new text starts with', () => {
  assert.ok(GOOGLE_FONTS.length > 1500);
  assert.ok(GOOGLE_FONTS.every(font => font.family && font.weights.length && font.weights.every(weight => [400, 500, 700].includes(weight))));
  const { fontFamily, fontWeight } = newText(EMPTY_TILE);
  assert.ok(GOOGLE_FONTS.find(font => font.family === fontFamily)?.weights.includes(fontWeight));
});

test('searchFonts ignores case and lists names starting with the query first', () => {
  const names = searchFonts(' MONO', 2000).map(font => font.family);
  const firstOther = names.findIndex(name => !name.startsWith('Mono'));
  assert.ok(firstOther > 0 && names.includes('Roboto Mono'));
  assert.ok(names.slice(firstOther).every(name => !name.startsWith('Mono')));
  assert.equal(searchFonts('', 50).length, 50);
  assert.equal(searchFonts('zzzz', 50).length, 0);
});
