// How the printed sheet becomes the book.
// Cells are numbered as printed: front 1-8, back 9-16, two per row, left to right.
// The sheet is cut into four strips (one per row), stacked front side up with
// strip 0 (cells 1|2) at the bottom, then folded with the front side inward.

export const STRIP_COUNT = 4;
export const LEAF_COUNT = STRIP_COUNT * 2;
export const CELL_COUNT = LEAF_COUNT * 2;

/** One leaf of the book. frontCell is read first; backCell is on its reverse. */
export type Leaf = { frontCell: number; backCell: number };

function buildLeavesInReadingOrder(): Leaf[] {
  const leaves: Leaf[] = [];
  for (let stripIndex = 0; stripIndex < STRIP_COUNT; stripIndex++) {
    const frontLeftCell = stripIndex * 2 + 1;
    const frontRightCell = frontLeftCell + 1;
    // The sheet turns over about its vertical axis, so left and right swap on the back.
    const cellBehindFrontLeft = frontRightCell + 8;
    const cellBehindFrontRight = frontLeftCell + 8;
    leaves[stripIndex] = { frontCell: cellBehindFrontLeft, backCell: frontLeftCell };
    leaves[LEAF_COUNT - 1 - stripIndex] = { frontCell: frontRightCell, backCell: cellBehindFrontRight };
  }
  return leaves;
}

export const LEAVES_IN_READING_ORDER = buildLeavesInReadingOrder();

export const CELLS_IN_READING_ORDER = LEAVES_IN_READING_ORDER.flatMap(leaf => [leaf.frontCell, leaf.backCell]);

/** Leaves 0-3 are the left halves of strips 0-3; leaves 4-7 are the right halves of strips 3-0. */
export const stripIndexOfLeaf = (leafIndex: number) =>
  leafIndex < STRIP_COUNT ? leafIndex : LEAF_COUNT - 1 - leafIndex;

export function readingOrderLabelOfCell(cellNumber: number): string {
  const readingIndex = CELLS_IN_READING_ORDER.indexOf(cellNumber);
  if (readingIndex < 0) throw new Error(`No such cell: ${cellNumber}`);
  if (readingIndex === 0) return 'Front cover';
  if (readingIndex === CELL_COUNT - 1) return 'Back cover';
  return `Page ${readingIndex}`;
}

/** The eight cells visible on one side of the flat sheet, in on-screen order. */
export const cellNumbersOnSheetSide = (isBackSide: boolean) =>
  Array.from({ length: 8 }, (_, index) => index + 1 + (isBackSide ? 8 : 0));
