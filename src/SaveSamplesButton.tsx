import { useState } from 'react';
import { Check, LoaderCircle, Save } from 'lucide-react';
import { CELLS_IN_READING_ORDER } from './imposition.ts';
import { PAGE_WIDTH_INCHES } from './paperMaterial.ts';
import { isTileEmpty, type TileDesign, type TileImage } from './tileDesign.ts';

/** One page of public/samples/pages.json, which lists the sample book in reading order. `file` is a picture in the same folder. */
export type SamplePage = Omit<TileDesign, 'image'> & { image: (Omit<TileImage, 'url' | 'element'> & { file: string }) | null };

/** Sample pictures ship with the app, so each is scaled down to what its frame needs to print at 300 dpi. */
const PAGE_WIDTH_PIXELS = PAGE_WIDTH_INCHES * 300;

async function pictureToSave({ url, element, frame }: TileImage) {
  const blob = await (await fetch(url)).blob();
  const scale = Math.min(1, PAGE_WIDTH_PIXELS * Math.max(frame.width / element.naturalWidth, frame.height / element.naturalHeight));
  if (scale > 0.95 && blob.type === 'image/webp') return blob; // About the right size: left as it is, so saving again never wears it down.
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(element.naturalWidth * scale);
  canvas.height = Math.ceil(element.naturalHeight * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff'; // Paper, where a PNG is see-through.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(element, 0, 0, canvas.width, canvas.height);
  // A browser that can't write WebP (Safari) would hand back a huge PNG, so it's turned away.
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(result => (result?.type === 'image/webp' ? resolve(result) : reject(new Error('Couldn’t encode a picture'))), 'image/webp', 0.8));
}

/** Dev server only: makes the current layout the one “Fill with samples” lays out. The other half is samplesSave in vite.config.ts. */
export function SaveSamplesButton({ designs, onError }: { designs: TileDesign[]; onError: (message: string) => void }) {
  const [isSaving, setIsSaving] = useState(false);
  const [savedDesigns, setSavedDesigns] = useState<TileDesign[] | null>(null);
  const isSaved = savedDesigns === designs;

  async function save() {
    setIsSaving(true);
    onError('');
    try {
      const form = new FormData();
      const pages = await Promise.all(CELLS_IN_READING_ORDER.map(async (cellNumber, index) => {
        const { image, ...page } = designs[cellNumber - 1];
        if (!image) return { ...page, image };
        form.append(`picture-${index}`, await pictureToSave(image));
        return { ...page, image: { frame: image.frame, focusX: image.focusX, focusY: image.focusY } }; // The server names the file.
      }));
      form.append('pages', JSON.stringify(pages));
      const response = await fetch('/__samples/save', { method: 'POST', body: form });
      if (!response.ok) throw new Error(await response.text());
      setSavedDesigns(designs);
    } catch {
      onError('Couldn’t save the samples. Check that the dev server is running and you’re not in Safari, then try again.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <button
      type="button"
      className="button save-samples"
      title="Make this layout the one Fill with samples uses"
      disabled={isSaving || isSaved || designs.every(isTileEmpty)}
      onClick={save}
    >
      {isSaving ? <LoaderCircle aria-hidden size={16} className="spin" /> : isSaved ? <Check aria-hidden size={16} /> : <Save aria-hidden size={16} />}
      {isSaved ? 'Saved' : 'Save as samples'}
    </button>
  );
}
