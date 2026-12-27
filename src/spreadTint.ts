import { TILE_HEIGHT, drawTile, type TileDesign } from './tileDesign.ts';

/** Pages whose average is at least this colourful get the whole tint; greyer ones get less, and blank ones none. */
const COLOURFUL = 0.02;
const SAMPLE_WIDTH = 48;

/** The average colour of some RGBA pixels as OKLab a and b: which way, and how far, it is from grey. White and grey add nothing to it. */
export function averageHue(pixels: Uint8ClampedArray): [number, number] {
  let a = 0, b = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [red, green, blue] = [pixels[i], pixels[i + 1], pixels[i + 2]].map(value => (value <= 10 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
    const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
    const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
    a += 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short;
    b += 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short;
  }
  const count = pixels.length / 4;
  return [a / count, b / count];
}

/** Per design, so turning back to a page costs nothing. A design is replaced, never changed, when it is edited. */
const hues = new WeakMap<TileDesign, [number, number]>();
let context: CanvasRenderingContext2D | undefined;

function hueOf(design: TileDesign) {
  let hue = hues.get(design);
  if (!hue) {
    if (!context) {
      const canvas = Object.assign(document.createElement('canvas'), { width: SAMPLE_WIDTH, height: Math.round(SAMPLE_WIDTH * TILE_HEIGHT) });
      context = canvas.getContext('2d', { willReadFrequently: true })!;
    }
    drawTile(context, design, SAMPLE_WIDTH);
    hue = averageHue(context.getImageData(0, 0, context.canvas.width, context.canvas.height).data);
    hues.set(design, hue);
  }
  return hue;
}

/** The app's background, leaning slightly towards the average colour of the given pages. How far is set by the tint tokens in styles.css, not by the pages, so text stays readable. */
export function tintedBackground(designs: TileDesign[]) {
  const [a, b] = [0, 1].map(axis => designs.reduce((sum, design) => sum + hueOf(design)[axis], 0) / designs.length);
  const strength = Math.max(Math.hypot(a, b), COLOURFUL);
  const shift = (value: number) => `var(--tint-intensity) * ${(value / strength).toFixed(3)}`;
  return `oklab(from var(--color-surface) calc(l + var(--tint-lightness)) calc(a + ${shift(a)}) calc(b + ${shift(b)}))`;
}
