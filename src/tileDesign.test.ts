import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_TILE, TILE_HEIGHT, newText, parseHexColor, pastedText, snap, textPlacementAt, textPlacements, typographyOf, wrapText } from './tileDesign.ts';

const measureByCharacters = (text: string) => text.length;

test('wrapText fills each line greedily and keeps explicit line breaks', () => {
  assert.deepEqual(wrapText('one two three four', 9, measureByCharacters), ['one two', 'three', 'four']);
  assert.deepEqual(wrapText('a\nb c', 10, measureByCharacters), ['a', 'b c']);
  assert.deepEqual(wrapText('', 10, measureByCharacters), ['']);
});

test('wrapText breaks inside words where the text field does, so nothing runs out of the box', () => {
  assert.deepEqual(wrapText('hi enormousword ok', 5, measureByCharacters), ['hi', 'enorm', 'ouswo', 'rd ok']);
  assert.deepEqual(wrapText('a well-known', 7, measureByCharacters), ['a well-', 'known']);
  assert.deepEqual(wrapText('最高の一週間。東京', 6, measureByCharacters), ['最高の一週', '間。東京']); // 。never starts a line.
  assert.deepEqual(wrapText('👨‍👩‍👧👨‍👩‍👧', 8, measureByCharacters), ['👨‍👩‍👧', '👨‍👩‍👧']); // An emoji is never cut in half.
});

test('snap picks the closest guide within the threshold, from any anchor', () => {
  const toEdge = snap([0.12, 0.3], [0, 0.1, 0.5], 0.03)!;
  assert.equal(toEdge.guide, 0.1);
  assert.ok(Math.abs(toEdge.shift + 0.02) < 1e-9);
  const toCentre = snap([0.47, 0.6], [0, 0.5, 1], 0.05)!;
  assert.equal(toCentre.guide, 0.5);
  assert.ok(Math.abs(toCentre.shift - 0.03) < 1e-9);
  assert.equal(snap([0.2], [0, 0.5], 0.05), null);
});

test('newText places each further text box on a different line, inside the padding', () => {
  let design = { ...EMPTY_TILE, padding: { top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 } };
  const tops: (number | string)[] = [];
  for (let count = 0; count < 5; count++) {
    const box = newText(design);
    tops.push(box.y);
    if (typeof box.y === 'number') assert.ok(box.y >= 0.1 && box.y + box.fontSize * box.lineHeight <= TILE_HEIGHT - 0.1 + 1e-9, 'stays inside the padding');
    design = { ...design, texts: [...design.texts, box] };
  }
  assert.equal(new Set(tops).size, 5, 'no two new boxes start in the same place');
  assert.equal(newText(design).y, tops[0], 'the sixth starts the cycle over');
});

test('textPlacements lines a box up inside the padding, and textPlacementAt reads it back', () => {
  const design = { ...EMPTY_TILE, padding: { top: 0.1, right: 0, bottom: 0.2, left: 0 } };
  const places = textPlacements(design, 0.1);
  assert.equal(places.top, 0.1);
  assert.ok(Math.abs(places.bottom + 0.1 - (TILE_HEIGHT - 0.2)) < 1e-9);
  assert.ok(Math.abs(places.middle - (places.top + places.bottom) / 2) < 1e-9);
  for (const place of ['top', 'middle', 'bottom'] as const) assert.equal(textPlacementAt(design, 0.1, places[place]), place);
  assert.equal(textPlacementAt(design, 0.1, places.top + 0.01), null);
});

test('a new text box can take on the look of another, but not its words or place', () => {
  const typography = { fontFamily: 'Outfit', fontWeight: 700, fontSize: 0.05, color: '#ff0000', align: 'right', letterSpacing: 0.1, lineHeight: 1.5 } as const;
  const box = newText(EMPTY_TILE, typography);
  assert.deepEqual(typographyOf(box), typography);
  assert.equal(box.content, 'Your text');
});

test('a pasted text box keeps its place, or steps clear of boxes already there', () => {
  const copied = { ...newText(EMPTY_TILE), x: 0.2, y: 0.1 };
  assert.deepEqual(pastedText(EMPTY_TILE, copied), copied);
  const once = pastedText({ ...EMPTY_TILE, texts: [copied] }, copied);
  assert.ok(once.x > copied.x && Number(once.y) > copied.y);
  const twice = pastedText({ ...EMPTY_TILE, texts: [copied, once] }, copied);
  assert.ok(twice.x > once.x);
});

test('parseHexColor accepts hex codes as people type them and nothing else', () => {
  assert.equal(parseHexColor('1D1D20'), '#1d1d20');
  assert.equal(parseHexColor(' #FfF '), '#ffffff');
  for (const bad of ['', '#', '12', '12345', '1d1d2g', 'red', '#1234567']) assert.equal(parseHexColor(bad), null);
});
