// The "How it works" animation: one sheet of paper becomes a zine, seen flat from above.
// After editing, rebuild the picture the app shows with `npm run animation`.
import { writeFileSync } from 'node:fs';
import {
  ANIMATION_DOCUMENT_VERSION, assertValidAnimationDocument, base, constant, fill, hex, keyed, marker, pen, stroke, withComputedRevision,
  type Ease, type Key, type SceneNode, type Vec3,
} from '@clayzo/animation/authoring';
import { LOOP_SECONDS, STEP_STARTS } from '../src/howItWorksTimeline.ts';

const CANVAS = { width: 680, height: 500 };
const PAGE = { width: 136, height: 88 }; // 4.25 × 2.75 in
const STRIPS = 4;
const LEAVES = STRIPS * 2;
const SHEET = { width: PAGE.width * 2, height: PAGE.height * STRIPS };
const CENTER = { x: CANVAS.width / 2, y: CANVAS.height / 2 };
/** Far enough to leave the canvas from the middle. */
const OFFSTAGE = 480;
/** How far up the sheet travels to be just inside the printer. */
const INSIDE_PRINTER = 385;

const BACKGROUND = hex('#f6f6f6'); // --color-surface
const PAPER = hex('#ffffff');
const PAPER_EDGE = hex('#d3d4d8');
const PHOTO = hex('#a9c1ea'); // The one colour every photo gets.
const PRINTER = hex('#dfe0e4');
const INK = hex('#1b1b1e'); // --color-ink
const MUTED = hex('#55585e'); // --color-muted

const OUT: Ease = { x1: 0.23, y1: 1, x2: 0.32, y2: 1 };
const IN_OUT: Ease = { x1: 0.65, y1: 0, x2: 0.35, y2: 1 };
// A turning page seen from above: it narrows slowly, passes edge-on fastest, then settles.
const TURN_AWAY: Ease = { x1: 0.5, y1: 0, x2: 0.85, y2: 0.6 };
const TURN_IN: Ease = { x1: 0.15, y1: 0.4, x2: 0.5, y2: 1 };

const TICKS_PER_SECOND = 240, TICKS_PER_FRAME = 4;
const at = (seconds: number) => Math.round(seconds * TICKS_PER_SECOND / TICKS_PER_FRAME) * TICKS_PER_FRAME;
const END = at(LOOP_SECONDS);

const { fillBack, print, cutAndStack, foldAndFlip } = STEP_STARTS;
const flipMiddle = fillBack + 0.35;
const printed = print + 1.05; // The sheet is inside the printer here.
const stackStart = cutAndStack + 1.5;
const foldMiddle = foldAndFlip + 0.45;
const exit = LOOP_SECONDS - 0.8;
const TURN_SECONDS = 0.6;
/** When each leaf of the finished book starts to turn: the cover takes its time, the rest riffle past. */
const turnStarts = Array.from({ length: LEAVES }, (_, leaf) => foldAndFlip + 1.6 + (leaf === 0 ? 0 : 0.5 + leaf * 0.24));

const nodes: Record<string, SceneNode> = {};
function add(node: SceneNode) { nodes[node.id] = node; return node.id; }

type Move<T> = [from: number, to: number, value: T, ease?: Ease];
/** A track that holds each value until the next move starts. Times are in seconds; a move that takes no time is a jump. */
function track<T>(id: string, start: T, moves: Move<T>[]) {
  const keys: Key<T>[] = [[0, start, 'hold']];
  for (const [from, to, value, ease = OUT] of moves) {
    const [lastTick, held] = keys[keys.length - 1];
    if (from !== to) {
      if (at(from) === lastTick) keys.pop();
      keys.push([at(from), held, ease]);
    }
    keys.push([at(to), value, 'hold']);
  }
  return keyed(id, keys);
}
const point = (x: number, y: number): Vec3 => ({ x, y, z: 0 });
const scaled = (x: number, y = x): Vec3 => ({ x, y, z: 1 });

function rect(id: string, x: number, y: number, width: number, height: number, style: object, options: object = {}) {
  return add({ ...base(id, { outTick: END, x, y, ...options }), type: 'rect', size: constant({ width, height }), cornerRadius: constant(0), style } as SceneNode);
}
const paperStyle = { fill: fill(PAPER), stroke: stroke(PAPER_EDGE, 1.2) };

/** A page's paper and photo, centred on (x, y). `photoAt` is when the photo is added; without it, it is there all along. */
function page(id: string, x: number, y: number, { photoAt, photoGoneAt, isCover }: { photoAt?: number; photoGoneAt?: number; isCover?: boolean } = {}) {
  const inset = isCover ? 0.6 : 11;
  const opacity: Move<number>[] = [], scale: Move<Vec3>[] = [];
  if (photoAt !== undefined) {
    opacity.push([photoAt, photoAt + 0.2, 1]);
    scale.push([photoAt, photoAt + 0.4, scaled(1)]);
  }
  if (photoGoneAt !== undefined) {
    opacity.push([photoGoneAt, photoGoneAt, 0]);
    scale.push([photoGoneAt, photoGoneAt, scaled(0.86)]);
  }
  return [
    rect(`${id}.paper`, x, y, PAGE.width, PAGE.height, paperStyle),
    rect(`${id}.photo`, x, y, PAGE.width - inset * 2, PAGE.height - inset * 2,
      { fill: fill(PHOTO, photoAt === undefined ? 1 : track(`${id}.photo.opacity`, 0, opacity)) },
      photoAt === undefined ? {} : { scale: track(`${id}.photo.scale`, scaled(0.86), scale) }),
  ];
}

function group(id: string, children: string[], options: object) {
  return add({ ...base(id, { outTick: END, ...options }), type: 'group', children } as SceneNode);
}

// Steps 1 and 2: a blank sheet gets its photos, turns over about its vertical axis, and gets the rest.
const sheetSide = (side: string, startAt: number, options: { photoGoneAt?: number; coverIndex?: number }) =>
  Array.from({ length: LEAVES }, (_, index) => page(`${side}.${index}`, (index % 2 - 0.5) * PAGE.width, (Math.floor(index / 2) - (STRIPS - 1) / 2) * PAGE.height,
    { photoAt: startAt + index * 0.12, photoGoneAt: options.photoGoneAt, isCover: index === options.coverIndex })).flat();
const front = group('front', sheetSide('front', 0.5, { photoGoneAt: flipMiddle }), {
  // Once turned over it waits offstage, blank again, to come in as the next loop's sheet.
  position: track('front.position', point(CENTER.x, CENTER.y), [
    [flipMiddle, flipMiddle, point(CENTER.x, CENTER.y + OFFSTAGE)],
    [exit + 0.1, LOOP_SECONDS, point(CENTER.x, CENTER.y), IN_OUT],
  ]),
  scale: track('front.scale', scaled(1), [[fillBack, flipMiddle, scaled(0.001, 1), TURN_AWAY], [flipMiddle + 0.1, flipMiddle + 0.1, scaled(1)]]),
});
// The cover is behind strip 1's left page, so on the back it is on the right.
const back = group('back', sheetSide('back', fillBack + 0.85, { coverIndex: 1 }), {
  inTick: at(flipMiddle), outTick: at(printed),
  position: track('back.position', point(CENTER.x, CENTER.y), [[print + 0.35, printed, point(CENTER.x, CENTER.y - INSIDE_PRINTER), IN_OUT]]),
  scale: track('back.scale', scaled(0.001, 1), [[flipMiddle, flipMiddle + 0.45, scaled(1), TURN_IN]]),
});

// From the printer on, the paper is the book's eight leaves. Leaf 0 is the cover. Strip 1 is leaves 0 (left) and 7 (right).
const isLeftLeaf = (leaf: number) => leaf < STRIPS;
const stripOf = (leaf: number) => isLeftLeaf(leaf) ? leaf : LEAVES - 1 - leaf;
const PILE_STEP = 3;
/** How far a leaf's edge shows below the top one, once `turned` leaves lie on the left. In pairs, so the edges stay separate lines. */
const bookOffset = (leaf: number, turned: number) => Math.floor((leaf < turned ? turned - 1 - leaf : leaf - turned) / 2) * PILE_STEP;

function leafPosition(id: string, leaf: number) {
  const strip = stripOf(leaf);
  const row = (spacing: number) => point(0, (strip - (STRIPS - 1) / 2) * spacing);
  return track(id, row(PAGE.height), [
    [cutAndStack + 0.9, cutAndStack + 1.3, row(PAGE.height + 14)],
    // Strip 1 goes to the bottom of the pile, strip 4 lands on top.
    [stackStart + strip * 0.14, stackStart + 0.55 + strip * 0.14, point(0, (STRIPS - 1 - strip) * PILE_STEP), IN_OUT],
    [foldAndFlip, foldMiddle + 0.45, point(0, bookOffset(leaf, 0)), IN_OUT],
    ...turnStarts.map((start, turn): Move<Vec3> => [start + TURN_SECONDS / 2 - 0.12, start + TURN_SECONDS / 2 + 0.12, point(0, bookOffset(leaf, turn + 1)), 'linear']),
  ]);
}

/** One side of a leaf, hinged on the fold: the right side is an odd page of the book, the left side the page after it. */
function leafSide(leaf: number, side: 'left' | 'right') {
  const id = `leaf.${leaf}.${side}`;
  const turnStart = turnStarts[leaf], turnMiddle = turnStart + TURN_SECONDS / 2, turnEnd = turnStart + TURN_SECONDS;
  const edgeOn = scaled(0.001, 1), flat = scaled(1), shade = 0.12;
  const scale: Move<Vec3>[] = [], shading: Move<number>[] = [];
  if (isLeftLeaf(leaf)) { // Folding over moves the left leaves onto the right ones, face down.
    scale.push(side === 'left' ? [foldAndFlip, foldMiddle, edgeOn, TURN_AWAY] : [foldMiddle, foldMiddle + 0.45, flat, TURN_IN]);
    shading.push(side === 'left' ? [foldAndFlip, foldMiddle, shade, TURN_AWAY] : [foldMiddle, foldMiddle + 0.45, 0, TURN_IN]);
  }
  scale.push(side === 'right' ? [turnStart, turnMiddle, edgeOn, TURN_AWAY] : [turnMiddle, turnEnd, flat, TURN_IN]);
  shading.push(side === 'right' ? [turnStart, turnMiddle, shade, TURN_AWAY] : [turnMiddle, turnEnd, 0, TURN_IN]);
  // Sides that lie face down are left out until they turn up.
  const startsUp = (side === 'left') === isLeftLeaf(leaf);
  const opacity: Move<number>[] = [];
  if (isLeftLeaf(leaf)) opacity.push([foldMiddle, foldMiddle, side === 'left' ? 0 : 1]);
  opacity.push([turnMiddle, turnMiddle, side === 'left' ? 1 : 0]);

  const x = (side === 'left' ? -0.5 : 0.5) * PAGE.width;
  return group(id, [
    ...page(id, x, 0, { isCover: leaf === 0 && side === 'right' }),
    rect(`${id}.shade`, x, 0, PAGE.width, PAGE.height, { fill: fill(INK, track(`${id}.shade.opacity`, startsUp ? 0 : shade, shading)) }),
  ], {
    position: leafPosition(`${id}.position`, leaf),
    scale: track(`${id}.scale`, startsUp ? flat : edgeOn, scale),
    opacity: track(`${id}.opacity`, startsUp ? 1 : 0, opacity),
  });
}
const leaves = Array.from({ length: LEAVES }, (_, leaf) => leaf);
const lastTurn = turnStarts[LEAVES - 1];
const zine = group('zine', [...leaves.map(leaf => leafSide(leaf, 'left')), ...leaves.toReversed().map(leaf => leafSide(leaf, 'right'))], {
  inTick: at(printed),
  position: track('zine.position', point(CENTER.x, CENTER.y - INSIDE_PRINTER), [
    [printed, printed + 1.2, point(CENTER.x, CENTER.y), IN_OUT],
    // Closed, the book is all on one side of the fold, so it shifts to stay in the middle.
    [foldAndFlip + 0.1, foldAndFlip + 1.3, point(CENTER.x - PAGE.width * 0.85, CENTER.y), IN_OUT],
    [turnStarts[0], turnStarts[0] + TURN_SECONDS, point(CENTER.x, CENTER.y), IN_OUT],
    [lastTurn, lastTurn + TURN_SECONDS, point(CENTER.x + PAGE.width * 0.85, CENTER.y), IN_OUT],
    [exit, LOOP_SECONDS - 0.1, point(CENTER.x + PAGE.width * 0.85, CENTER.y - OFFSTAGE), IN_OUT],
  ]),
  scale: track('zine.scale', scaled(1), [[stackStart + 0.4, stackStart + 1.2, scaled(1.7), IN_OUT]]),
});

// Step 3: the printer drops in, and the paper's size appears once the sheet is out.
const printer = group('printer', [
  add({ ...base('printer.body', { outTick: END, y: -42 }), type: 'rect', size: constant({ width: 372, height: 96 }), cornerRadius: constant(18), style: { fill: fill(PRINTER) } }),
  add({ ...base('printer.slot', { outTick: END, y: 2 }), type: 'rect', size: constant({ width: SHEET.width + 24, height: 8 }), cornerRadius: constant(4), style: { fill: fill(INK) } }),
  add({ ...base('printer.light', { outTick: END, x: 158, y: -24 }), type: 'ellipse', size: constant({ width: 10, height: 10 }), style: { fill: fill(PHOTO) } }),
], {
  position: track('printer.position', point(CENTER.x, -20), [
    [print, print + 0.45, point(CENTER.x, 52)],
    [cutAndStack, cutAndStack + 0.4, point(CENTER.x, -20), IN_OUT],
  ]),
});

const sizesAt = printed + 1.2;
const showSize = (id: string) => track(id, 0, [[sizesAt, sizesAt + 0.35, 1], [cutAndStack, cutAndStack + 0.25, 0]]);
const SIZE_GAP = 20, TICK = 6;
const left = CENTER.x - SHEET.width / 2 - SIZE_GAP, top = CENTER.y - SHEET.height / 2;
const bottom = CENTER.y + SHEET.height / 2 + SIZE_GAP, sheetLeft = CENTER.x - SHEET.width / 2;
const sizeLines = add({
  ...base('size.lines', { outTick: END }), type: 'path',
  path: constant({ contours: [
    [[left, top], [left, top + SHEET.height]], [[left - TICK, top], [left + TICK, top]], [[left - TICK, top + SHEET.height], [left + TICK, top + SHEET.height]],
    [[sheetLeft, bottom], [sheetLeft + SHEET.width, bottom]], [[sheetLeft, bottom - TICK], [sheetLeft, bottom + TICK]], [[sheetLeft + SHEET.width, bottom - TICK], [sheetLeft + SHEET.width, bottom + TICK]],
  ].map(([from, to]) => pen(from[0], from[1]).lineTo(to[0], to[1]).open()) }),
  style: { stroke: stroke(MUTED, 2, { opacity: showSize('size.lines.opacity') }) },
} as SceneNode);
function sizeLabel(id: string, text: string, x: number, y: number, align: 'left' | 'center' | 'right') {
  const width = 120, lineHeight = 30;
  return add({
    ...base(id, { outTick: END, x: x - (align === 'center' ? width / 2 : align === 'right' ? width : 0), y, opacity: showSize(`${id}.opacity`) }),
    type: 'text', box: { width, height: lineHeight }, wrap: 'none', align, verticalAlign: 'top',
    runs: constant([{ text, fontAssetId: 'open-runde', fontSize: 25, fontWeight: 500, letterSpacing: 0, lineHeight, color: INK }]),
  } as SceneNode);
}
const sizeLabels = [sizeLabel('size.height', '11 in', left - 16, CENTER.y - 22, 'right'), sizeLabel('size.width', '8.5 in', CENTER.x, bottom + 2, 'center')];

// Step 4: where to cut.
const cutLines = [1, 2, 3].map(cut => {
  const id = `cut.${cut}`, reach = SHEET.width / 2 + 18, y = CENTER.y - SHEET.height / 2 + cut * PAGE.height;
  const from = cutAndStack + 0.25 + (cut - 1) * 0.12;
  return add({
    ...base(id, { outTick: END }), type: 'path',
    path: constant({ contours: [pen(CENTER.x - reach, y).lineTo(CENTER.x + reach, y).open()] }),
    style: { stroke: stroke(INK, 2.5, { cap: 'butt', dash: [9, 7], opacity: track(`${id}.opacity`, 0, [[from, from + 0.2, 1], [cutAndStack + 0.95, cutAndStack + 1.15, 0]]) }) },
  } as SceneNode);
});

const background = rect('background', CENTER.x, CENTER.y, CANVAS.width, CANVAS.height, { fill: fill(BACKGROUND) });

const document = withComputedRevision({
  version: ANIMATION_DOCUMENT_VERSION, id: 'how-it-works', name: 'How it works',
  canvas: { ...CANVAS, pixelAspectRatio: 1, backgroundColor: BACKGROUND },
  timing: { ticksPerSecond: TICKS_PER_SECOND, frameRate: { numerator: 60, denominator: 1 }, durationTicks: END, displayStartTick: 0 },
  assets: { 'open-runde': { id: 'open-runde', type: 'font', uri: '../OpenRunde-1.0.1/desktop/OpenRunde-Medium.otf', family: 'Open Runde', style: 'normal', weight: 500 } },
  rootCompositionId: 'main', components: {},
  compositions: { main: { id: 'main', name: 'Main', ...CANVAS, durationTicks: END, nodes, rootNodeIds: [background, sizeLines, ...sizeLabels, back, zine, front, ...cutLines, printer] } },
  markers: Object.entries(STEP_STARTS).map(([step, seconds]) => marker(step, at(seconds))),
  design: { tokens: { looping: true } },
  capabilities: { required: [], optional: [], unsupportedPolicy: 'warn' },
});
assertValidAnimationDocument(document);
writeFileSync(new URL('how-it-works.json', import.meta.url), JSON.stringify(document));
