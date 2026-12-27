// What is printed on one tile (page) of the sheet, and how to paint it.
// Units: the tile is 1 wide and TILE_HEIGHT tall, so every length is a fraction of the tile's width.
import { googleFont, isFontBundled, loadFontStylesheet } from './googleFonts.ts';
import { PAGE_HEIGHT } from './paperMaterial.ts';

export const TILE_HEIGHT = PAGE_HEIGHT;

export type Frame = { x: number; y: number; width: number; height: number };
export type Sides = { top: number; right: number; bottom: number; left: number };

export type TileImage = {
  /** Object URL, shown by the editor's <img>-free canvas and kept so it can be revoked. */
  url: string;
  element: HTMLImageElement;
  frame: Frame;
  /** Which part of the photo the frame shows, like CSS object-position: 0 = left/top edge, 1 = right/bottom. */
  focusX: number;
  focusY: number;
};

export type TileText = {
  content: string;
  /** A Google Fonts family. */
  fontFamily: string;
  fontWeight: number;
  /** Em size, in tile widths. */
  fontSize: number;
  color: string;
  align: 'left' | 'center' | 'right';
  /** Extra space between letters, in ems. */
  letterSpacing: number;
  /** Line height as a multiple of the font size. */
  lineHeight: number;
  /** The text box. Its height follows the wrapped lines, so only x, y and width are stored. */
  x: number;
  /** The top edge, or a place on the page the box keeps as its height changes (see textTop). */
  y: number | TextPlacement;
  width: number;
};

/** How a text box looks, apart from what it says and where it is. */
export type Typography = Pick<TileText, 'fontFamily' | 'fontWeight' | 'fontSize' | 'color' | 'align' | 'letterSpacing' | 'lineHeight'>;

/** `radius` rounds the corners of the area inside the padding, in tile widths. */
export type TileDesign = { padding: Sides; radius: number; image: TileImage | null; texts: TileText[] };

export const EMPTY_TILE: TileDesign = { padding: { top: 0, right: 0, bottom: 0, left: 0 }, radius: 0, image: null, texts: [] };

export const isTileEmpty = (design: TileDesign) => !design.image && design.texts.length === 0;

/** The area inside the padding: everything printed is clipped to it. */
export function contentArea({ padding }: TileDesign): Frame {
  return { x: padding.left, y: padding.top, width: 1 - padding.left - padding.right, height: TILE_HEIGHT - padding.top - padding.bottom };
}

/** Where a text box `height` tall sits against the top, middle or bottom of the area inside the padding. */
export function textPlacements(design: TileDesign, height: number) {
  const area = contentArea(design);
  return { top: area.y, middle: area.y + (area.height - height) / 2, bottom: area.y + area.height - height };
}
export type TextPlacement = keyof ReturnType<typeof textPlacements>;

/** Which of those places a box is in, or null if it sits anywhere else. */
export function textPlacementAt(design: TileDesign, height: number, y: number) {
  const places = textPlacements(design, height);
  return (Object.keys(places) as TextPlacement[]).find(place => Math.abs(places[place] - y) < 1e-4) ?? null;
}

/** The top edge of a text box. */
export const textTop = (design: TileDesign, text: TileText) =>
  typeof text.y === 'number' ? text.y : textPlacements(design, layoutText(text).height)[text.y];

/** The line height shown as "Auto". */
export const AUTO_LINE_HEIGHT = 1.2;

/** Where each further new text box starts, in lines from the middle, so new boxes don't hide each other. */
const NEW_TEXT_OFFSETS = [0, 1, -1, 2, -2];

const DEFAULT_TYPOGRAPHY: Typography = {
  fontFamily: 'Inter', fontWeight: 500, fontSize: 0.09, color: '#1d1d20', align: 'center', letterSpacing: 0, lineHeight: AUTO_LINE_HEIGHT,
};

export const typographyOf = ({ fontFamily, fontWeight, fontSize, color, align, letterSpacing, lineHeight }: TileText): Typography =>
  ({ fontFamily, fontWeight, fontSize, color, align, letterSpacing, lineHeight });

/** A new text box in the middle of the padding, or a line or two above or below it if there is already text. */
export function newText(design: TileDesign, typography = DEFAULT_TYPOGRAPHY): TileText {
  const area = contentArea(design);
  const { fontSize } = typography, height = fontSize * typography.lineHeight;
  const offset = NEW_TEXT_OFFSETS[design.texts.length % NEW_TEXT_OFFSETS.length] * fontSize * 1.3;
  const y = area.y + area.height / 2 - height / 2 + offset;
  return {
    ...typography, content: 'Your text',
    x: area.x + area.width * 0.1, y: offset === 0 ? 'middle' : Math.max(area.y, Math.min(y, area.y + area.height - height)), width: area.width * 0.8,
  };
}

/** A copy of a text box for this page: in the same place, or stepped down and right of any box already there. */
export function pastedText(design: TileDesign, copied: TileText): TileText {
  let { x } = copied, y = textTop(design, copied);
  const isTaken = () => design.texts.some(text => Math.abs(text.x - x) < 1e-4 && Math.abs(textTop(design, text) - y) < 1e-4);
  if (!isTaken()) return copied;
  while (isTaken()) x += PASTE_OFFSET, y += PASTE_OFFSET;
  return { ...copied, x, y };
}
const PASTE_OFFSET = 0.03;

/** Reads a hex colour as people type it (with or without #, three digits or six) into #rrggbb, or null if it isn't one. */
export function parseHexColor(value: string) {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())?.[1].toLowerCase();
  if (!digits) return null;
  return `#${digits.length === 3 ? [...digits].map(digit => digit + digit).join('') : digits}`;
}

export const cssFont = (text: TileText, pixelsPerUnit: number) =>
  `${text.fontWeight} ${text.fontSize * pixelsPerUnit}px "${text.fontFamily}"`;

const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3000-\\u303f\\uff00-\\uffef';
const NEVER_ENDS_A_LINE = '「『（【〈《［';
const NEVER_STARTS_A_LINE = '、。，．！？：；」』）】〉》］ー…々ぁぃぅぇぉっゃゅょァィゥェォッャュョ,.!?:;)\\]';
/** Where a line can break inside a word, as browsers do it: after a hyphen, and around Chinese, Japanese and Korean characters. */
const BREAK_INSIDE_WORD = new RegExp(
  `(?<=\\p{L}-)(?=\\p{L})|(?:(?<=[${CJK}])|(?=[${CJK}]))(?<![${NEVER_ENDS_A_LINE}])(?![${NEVER_STARTS_A_LINE}])`, 'u');
const graphemes = new Intl.Segmenter();

/** Greedy word wrap, breaking lines where the editor's text field does. `measure` gives a string's width in the same units as `maxWidth`. */
export function wrapText(content: string, maxWidth: number, measure: (text: string) => number) {
  return content.split('\n').flatMap(paragraph => {
    const lines: string[] = [];
    let line = '';
    for (const word of paragraph.split(' ')) {
      word.split(BREAK_INSIDE_WORD).forEach((piece, index) => {
        const candidate = line && index === 0 ? `${line} ${piece}` : line + piece;
        if (measure(candidate) <= maxWidth) {
          line = candidate;
          return;
        }
        if (line) lines.push(line);
        line = piece;
        if (measure(piece) <= maxWidth) return;
        // Wider than the whole box: it breaks wherever the box ends.
        line = '';
        for (const { segment } of graphemes.segment(piece)) {
          if (line && measure(line + segment) > maxWidth) {
            lines.push(line);
            line = '';
          }
          line += segment;
        }
      });
    }
    lines.push(line);
    return lines;
  });
}

function prepareTextContext(context: CanvasRenderingContext2D, text: TileText, pixelsPerUnit: number) {
  context.font = cssFont(text, pixelsPerUnit);
  context.letterSpacing = `${text.letterSpacing * text.fontSize * pixelsPerUnit}px`;
}

const measuringContext = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');

/** The wrapped lines and the box height, measured exactly as drawTile will paint them. */
export function layoutText(text: TileText) {
  const pixelsPerUnit = 1000;
  prepareTextContext(measuringContext!, text, pixelsPerUnit);
  const lines = wrapText(text.content, text.width, line => measuringContext!.measureText(line).width / pixelsPerUnit);
  return { lines, height: lines.length * text.fontSize * text.lineHeight };
}

/** Paints a tile onto a canvas `width` pixels wide. Used for both the 3D page and the editor preview. */
/** `hideText` leaves out the text box with that index (the editor types over it). */
export function drawTile(context: CanvasRenderingContext2D, design: TileDesign, width: number, options: { hideText?: number } = {}) {
  const scale = (value: number) => value * width;
  context.save();
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, scale(TILE_HEIGHT));
  const area = contentArea(design);
  context.beginPath();
  context.roundRect(scale(area.x), scale(area.y), scale(area.width), scale(area.height), scale(design.radius));
  context.clip();

  const { image, texts } = design;
  if (image && image.element.naturalWidth) {
    const { frame, element } = image;
    context.save();
    context.beginPath();
    context.rect(scale(frame.x), scale(frame.y), scale(frame.width), scale(frame.height));
    context.clip();
    // Cover the frame, positioned by the focus point.
    const fit = Math.max(frame.width / element.naturalWidth, frame.height / element.naturalHeight);
    const drawnWidth = element.naturalWidth * fit, drawnHeight = element.naturalHeight * fit;
    context.imageSmoothingQuality = 'high';
    context.drawImage(element,
      scale(frame.x + (frame.width - drawnWidth) * image.focusX), scale(frame.y + (frame.height - drawnHeight) * image.focusY),
      scale(drawnWidth), scale(drawnHeight));
    context.restore();
  }

  texts.forEach((text, textIndex) => {
    if (textIndex === options.hideText) return;
    prepareTextContext(context, text, width);
    context.fillStyle = text.color;
    context.textAlign = text.align;
    context.textBaseline = 'middle';
    const anchorX = text.align === 'left' ? text.x : text.align === 'right' ? text.x + text.width : text.x + text.width / 2;
    const lineHeight = text.fontSize * text.lineHeight;
    const top = textTop(design, text);
    layoutText(text).lines.forEach((line, index) => context.fillText(line, scale(anchorX), scale(top + (index + 0.5) * lineHeight)));
  });
  context.restore();
}

export class FontLoadError extends Error {
  family: string;
  constructor(family: string) {
    super(`Could not load ${family}`);
    this.family = family;
  }
}

/** Makes sure a text's font is loaded, so canvas painting doesn't fall back to another face. */
export async function loadTextFont(text: TileText) {
  try {
    if (!isFontBundled(text.fontFamily, text.content)) await loadFontStylesheet(googleFont(text.fontFamily));
    await document.fonts.load(cssFont(text, 32), text.content || 'a');
  } catch {
    throw new FontLoadError(text.fontFamily);
  }
}
export const loadTextFonts = (design: TileDesign) => Promise.all(design.texts.map(loadTextFont));

/**
 * Pulls a value onto the nearest guide within `threshold`, trying each of the element's anchor
 * offsets (for example its start, centre and end). Returns the shift to apply and the guide hit.
 */
export function snap(anchors: number[], guides: number[], threshold: number) {
  let best: { shift: number; guide: number } | null = null;
  for (const anchor of anchors) {
    for (const guide of guides) {
      const shift = guide - anchor;
      if (Math.abs(shift) <= threshold && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, guide };
    }
  }
  return best;
}

/** Guide lines an element snaps to: the tile edges, the padding edges and the centre lines. */
export function snapGuides(design: TileDesign) {
  const area = contentArea(design);
  return {
    vertical: [0, area.x, 0.5, area.x + area.width, 1],
    horizontal: [0, area.y, TILE_HEIGHT / 2, area.y + area.height, TILE_HEIGHT],
  };
}
