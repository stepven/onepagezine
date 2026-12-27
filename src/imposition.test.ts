import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CELLS_IN_READING_ORDER, readingOrderLabelOfCell, stripIndexOfLeaf } from './imposition.ts';

test('cut, stack and fold gives the reading order from the brief', () => {
  assert.deepEqual(CELLS_IN_READING_ORDER, [10, 1, 12, 3, 14, 5, 16, 7, 8, 15, 6, 13, 4, 11, 2, 9]);
});

test('labels follow the reading order', () => {
  assert.equal(readingOrderLabelOfCell(10), 'Front cover');
  assert.equal(readingOrderLabelOfCell(1), 'Page 1');
  assert.equal(readingOrderLabelOfCell(7), 'Page 7');
  assert.equal(readingOrderLabelOfCell(8), 'Page 8');
  assert.equal(readingOrderLabelOfCell(2), 'Page 14');
  assert.equal(readingOrderLabelOfCell(9), 'Back cover');
});

test('each strip holds one leaf from each half of the book', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(stripIndexOfLeaf), [0, 1, 2, 3, 3, 2, 1, 0]);
});
