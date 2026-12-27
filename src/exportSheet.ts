// Exports the sheet as a print-ready US Letter PDF: page 1 is the front, page 2 the back, both at 600 dpi.
import { CELL_COUNT, cellNumbersOnSheetSide } from './imposition.ts';
import { TILE_HEIGHT, drawTile, loadTextFonts, type TileDesign } from './tileDesign.ts';

const LETTER_POINTS = { width: 612, height: 792 };
/** 4.25 in at 600 dpi, as fine as most printers go, so small text stays sharp. */
const TILE_PIXELS = 2550;

type PdfImage = { jpeg: Uint8Array; width: number; height: number };

/**
 * A minimal PDF: one page per side of the sheet, its tiles laid edge to edge, two per row. Pure, so it can be tested without a browser.
 * Objects: 1 catalog, 2 page tree, then for each side its page, its content stream and its tiles' images.
 */
export function buildPdf(sides: PdfImage[][], page = LETTER_POINTS): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: string, stream?: Uint8Array) => {
    offsets[id] = length;
    write(`${id} 0 obj\n${body}\n`);
    if (stream) { write('stream\n'); write(stream); write('\nendstream\n'); }
    write('endobj\n');
  };

  write('%PDF-1.4\n');
  const pageIds: number[] = [];
  let objectCount = 3; // Object 0 is the free one, then the catalog and the page tree.
  for (const side of sides) {
    pageIds.push(objectCount);
    objectCount += 2 + side.length;
  }
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${sides.length} >>`);
  sides.forEach((tiles, index) => {
    const pageId = pageIds[index], contentId = pageId + 1, firstImageId = pageId + 2;
    const width = page.width / 2, height = page.height / 4;
    const names = tiles.map((_, tile) => `/Im${tile} ${firstImageId + tile} 0 R`).join(' ');
    object(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /XObject << ${names} >> >> /Contents ${contentId} 0 R >>`);
    // PDF measures up from the bottom of the page.
    const content = encoder.encode(tiles.map((_, tile) => `q ${width} 0 0 ${height} ${(tile % 2) * width} ${page.height - (Math.floor(tile / 2) + 1) * height} cm /Im${tile} Do Q`).join('\n'));
    object(contentId, `<< /Length ${content.length} >>`, content);
    tiles.forEach((image, tile) => {
      object(firstImageId + tile, `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.jpeg.length} >>`, image.jpeg);
    });
  });

  const xref = length;
  write(`xref\n0 ${objectCount}\n0000000000 65535 f \n`);
  for (let id = 1; id < objectCount; id++) write(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  write(`trailer\n<< /Size ${objectCount} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const pdf = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { pdf.set(chunk, at); at += chunk.length; }
  return pdf;
}

/** Paints one side of the sheet tile by tile: phones can't make a canvas as large as a whole side. */
async function renderSide(designs: TileDesign[], isBackSide: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = TILE_PIXELS;
  canvas.height = Math.round(TILE_PIXELS * TILE_HEIGHT);
  const context = canvas.getContext('2d')!;
  const tiles: PdfImage[] = [];
  for (const cellNumber of cellNumbersOnSheetSide(isBackSide)) {
    drawTile(context, designs[cellNumber - 1], TILE_PIXELS);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => (result ? resolve(result) : reject(new Error('Could not encode the sheet'))), 'image/jpeg', 0.92));
    tiles.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
  }
  return tiles;
}

/** Builds the PDF and hands it to the browser as a download. */
export async function downloadSheetPdf(designs: TileDesign[]) {
  if (designs.length !== CELL_COUNT) throw new Error(`Expected ${CELL_COUNT} tiles`);
  // Text must be painted in its own font, not a fallback.
  await Promise.all(designs.map(loadTextFonts));
  const pdf = buildPdf([await renderSide(designs, false), await renderSide(designs, true)]);
  const url = URL.createObjectURL(new Blob([pdf], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'mini-zine.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
