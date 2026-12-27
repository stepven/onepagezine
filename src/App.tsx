import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { BookOpen, CircleAlert, Download, EllipsisVertical, GalleryHorizontal, Images, LayoutGrid, LoaderCircle, PencilLine, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { CELL_COUNT, CELLS_IN_READING_ORDER, LEAF_COUNT, cellNumbersOnSheetSide, readingOrderLabelOfCell } from './imposition.ts';
import { downloadSheetPdf } from './exportSheet.ts';
import { PaperScene, type PaperSceneState } from './PaperScene.ts';
import type { SamplePage } from './SaveSamplesButton.tsx';
import { tintedBackground } from './spreadTint.ts';
import { TileEditor, openPopover, placeBelow } from './TileEditor.tsx';
import { EMPTY_TILE, FontLoadError, contentArea, drawTile, isTileEmpty, loadTextFonts, type TileDesign } from './tileDesign.ts';

const FADE_MILLISECONDS = 240;
/** How long the front cover shows, once it and the first two pages are in, before the book opens by itself. */
const COVER_MILLISECONDS = 1000;
/** Quick enough for the pages to keep up with a finger dragged along the ticks. */
const SCRUB_MILLISECONDS_PER_LEAF = 40;
const FONT_ERROR = 'Couldn’t load a font. Check your connection, then pick it again.';
/** Changes to one tile closer together than this (a drag, a slider, typing) undo as one step. */
const UNDO_MERGE_MILLISECONDS = 500;
const UNDO_LIMIT = 100;

/** A tile's design with its own undo history; `past` and `future` are stacks with the nearest step last. */
type TileState = { design: TileDesign; past: TileDesign[]; future: TileDesign[] };

async function loadImage(url: string) {
  const element = new Image();
  element.src = url;
  await element.decode();
  return element;
}

/** The pages on view, left then right; just the one when the book is closed on a cover. */
const openCells = (leavesTurned: number) => CELLS_IN_READING_ORDER.slice(Math.max(0, leavesTurned * 2 - 1), leavesTurned * 2 + 1);
const describeOpenPages = (leavesTurned: number) => openCells(leavesTurned).map(readingOrderLabelOfCell).join(' and ');
/** The same with the words printed on them, which the 3D book can't give a screen reader. */
const readOpenPages = (leavesTurned: number, designs: TileDesign[]) =>
  openCells(leavesTurned).map(cell => [readingOrderLabelOfCell(cell), ...designs[cell - 1].texts.map(text => text.content)].join(': ')).join('. ');

/** The page a dragged file is over, on the sheet or in the editor's line of pages, by cell number; 0 when none. */
const cellUnder = (event: ReactDragEvent) => Number((event.target as Element).closest<HTMLElement>('[data-cell]')?.dataset.cell ?? 0);

/** One tick per place the book can be open at: the front cover, each spread, the back cover. Click one, or drag along them to riffle. */
function PageTicks({ leavesTurned, onGoTo }: { leavesTurned: number; onGoTo: (leavesTurned: number, millisecondsPerLeaf?: number) => void }) {
  const tickUnderPointerRef = useRef(0);

  function tickAt(event: ReactPointerEvent<HTMLElement>) {
    const firstTick = event.currentTarget.firstElementChild!.getBoundingClientRect();
    return Math.max(0, Math.min(LEAF_COUNT, Math.floor((event.clientX - firstTick.left) / firstTick.width)));
  }

  return (
    <nav
      className="page-ticks"
      aria-label="Pages"
      onPointerDown={event => { tickUnderPointerRef.current = tickAt(event); }}
      onPointerMove={event => {
        const index = tickAt(event);
        if (!(event.buttons & 1) || index === tickUnderPointerRef.current) return; // Still on the pressed tick: that's a click.
        event.currentTarget.setPointerCapture(event.pointerId); // So the drag goes on when the pointer strays off the row.
        tickUnderPointerRef.current = index;
        onGoTo(index, SCRUB_MILLISECONDS_PER_LEAF);
      }}
    >
      {Array.from({ length: LEAF_COUNT + 1 }, (_, index) => (
        <button
          key={index}
          type="button"
          aria-label={describeOpenPages(index)}
          title={describeOpenPages(index)}
          aria-current={index === leavesTurned ? 'page' : undefined}
          onClick={() => onGoTo(index)}
        />
      ))}
    </nav>
  );
}

export function App() {
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<PaperScene | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cellAwaitingFileRef = useRef(0);
  const [sceneState, setSceneState] = useState<PaperSceneState>({ mode: 'book', isShowingBackOfSheet: false, isSheetAtRest: false, leavesTurned: 0, focusedTileWidthPixels: 0 });
  const [tiles, setTiles] = useState<TileState[]>(() => Array.from({ length: CELL_COUNT }, () => ({ design: EMPTY_TILE, past: [], future: [] })));
  const designs = useMemo(() => tiles.map(tile => tile.design), [tiles]);
  const lastEditRef = useRef({ cellNumber: 0, time: 0 });
  const paintedDesignsRef = useRef<TileDesign[]>([]);
  /** The tile open in the editor, by cell number. */
  const [editingCell, setEditingCell] = useState<number | null>(null);
  /** The slot in the footer the editor fills with its bar of controls. */
  const [editorBarSlot, setEditorBarSlot] = useState<HTMLDivElement | null>(null);
  const [cellUnderDraggedFile, setCellUnderDraggedFile] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');
  const [isFillingSamples, setIsFillingSamples] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  /** The tiles just cleared (one from the sheet, or the whole book), offered back with Undo until the next edit. */
  const [clearedCells, setClearedCells] = useState<number[]>([]);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const primaryButtonRef = useRef<HTMLButtonElement>(null);
  const flipButtonRef = useRef<HTMLButtonElement>(null);
  const [isSceneUnavailable, setIsSceneUnavailable] = useState(false);
  const { mode, isShowingBackOfSheet, isSheetAtRest, leavesTurned, focusedTileWidthPixels } = sceneState;
  const isCellFilled = designs.map(design => !isTileEmpty(design));
  const hasAnyImage = isCellFilled.some(Boolean);
  const hasEdits = tiles.some(tile => tile.past.length > 0);
  // The labels keep describing the side they sit on until they have faded out for a flip.
  const [isOverlayForBackOfSheet, setIsOverlayForBackOfSheet] = useState(false);
  if (isSheetAtRest && isOverlayForBackOfSheet !== isShowingBackOfSheet) setIsOverlayForBackOfSheet(isShowingBackOfSheet);

  useEffect(() => {
    let scene: PaperScene;
    try {
      scene = new PaperScene(stageRef.current!, setSceneState);
    } catch { // No WebGL.
      setIsSceneUnavailable(true);
      return;
    }
    sceneRef.current = scene;
    if (mode === 'book') scene.snapTo('book'); // Where the app opens. After a hot reload it stays in the current view.
    paintedDesignsRef.current = []; // A new scene starts with blank paper, so every tile needs painting.
    return () => scene.dispose();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The app opens on the sample book, which then opens its cover. Once only: a hot reload must not refill pages that were cleared.
  const hasFilledRef = useRef(false);
  useEffect(() => {
    if (hasFilledRef.current) return;
    hasFilledRef.current = true;
    fillEmptyCellsWithSamples(() => setTimeout(() => sceneRef.current?.openCover(), COVER_MILLISECONDS));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Repaint the paper of every tile whose design changed, once more after its font has loaded.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    designs.forEach((design, index) => {
      if (paintedDesignsRef.current[index] === design) return;
      const paint = () => scene.paintCell(index + 1, (context, width) => drawTile(context, design, width));
      paint();
      if (design.texts.length) {
        loadTextFonts(design).then(
          () => {
            if (paintedDesignsRef.current[index] === design) paint();
            setErrorMessage(message => (message === FONT_ERROR ? '' : message));
          },
          () => setErrorMessage(FONT_ERROR),
        );
      }
    });
    paintedDesignsRef.current = designs;
  }, [designs]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // The editor has its own undo and redo; elsewhere the only thing to undo is clearing.
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && !editingCell && clearedCells.length > 0) {
        event.preventDefault();
        undoClear();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || editingCell) return;
      // Esc leaves the book (or the folding on its way to it) for the sheet, unless it is closing a popover.
      if (event.key === 'Escape') {
        if (mode !== 'sheet' && !openPopover()) editSheet();
        return;
      }
      if (event.key === 'ArrowRight') sceneRef.current?.turn(1);
      else if (event.key === 'ArrowLeft') sceneRef.current?.turn(-1);
      // Only from the sheet itself: a letter that works everywhere gets in the way of speech input.
      else if (event.key.toLowerCase() === 'f' && document.activeElement?.closest('.stage')) {
        flipButtonRef.current?.focus(); // The focused page is about to turn away.
        sceneRef.current?.flipSheet();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingCell, mode, clearedCells]); // eslint-disable-line react-hooks/exhaustive-deps

  // Edits live in memory only, so warn before they are lost.
  useEffect(() => {
    if (!hasEdits) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasEdits]);

  function updateDesign(cellNumber: number, update: (design: TileDesign) => TileDesign) {
    const now = performance.now();
    const isMerged = lastEditRef.current.cellNumber === cellNumber && now - lastEditRef.current.time < UNDO_MERGE_MILLISECONDS;
    lastEditRef.current = { cellNumber, time: now };
    setClearedCells([]);
    setTiles(previous => previous.map((tile, index) => (index !== cellNumber - 1 ? tile : {
      design: update(tile.design),
      past: isMerged ? tile.past : [...tile.past, tile.design].slice(-UNDO_LIMIT),
      future: [],
    })));
  }

  function stepHistory(cellNumber: number, direction: 'undo' | 'redo') {
    lastEditRef.current = { cellNumber: 0, time: 0 };
    setClearedCells([]);
    setTiles(previous => previous.map((tile, index) => {
      const from = direction === 'undo' ? tile.past : tile.future;
      if (index !== cellNumber - 1 || from.length === 0) return tile;
      const design = from[from.length - 1];
      const rest = from.slice(0, -1);
      return direction === 'undo'
        ? { design, past: rest, future: [...tile.future, tile.design] }
        : { design, past: [...tile.past, tile.design], future: rest };
    }));
  }

  /** Puts a photo on a tile: a new photo fills the area inside the padding, a replacement keeps its frame. */
  async function placeImage(cellNumber: number, source: Blob, sourceName: string) {
    setErrorMessage('');
    const url = URL.createObjectURL(source);
    let element: HTMLImageElement;
    try {
      element = await loadImage(url);
    } catch {
      URL.revokeObjectURL(url);
      setErrorMessage(`Couldn’t read “${sourceName}” as an image. Try a JPEG, PNG or WebP file.`);
      return;
    }
    // shortcut: replaced photos' object URLs are never revoked, since undo can bring them back; fine for a 16-photo session.
    updateDesign(cellNumber, design => ({ ...design, image: { url, element, frame: design.image?.frame ?? contentArea(design), focusX: 0.5, focusY: 0.5 } }));
  }

  /** Copies one tile's padding and corner rounding to every tile, each as its own undo step. */
  function applyFrameToAll(source: TileDesign) {
    lastEditRef.current = { cellNumber: 0, time: 0 };
    setTiles(previous => previous.map(tile => {
      const { padding, radius } = tile.design;
      const isSame = radius === source.radius && (Object.keys(padding) as (keyof typeof padding)[]).every(side => padding[side] === source.padding[side]);
      return isSame ? tile : { design: { ...tile.design, padding: source.padding, radius: source.radius }, past: [...tile.past, tile.design].slice(-UNDO_LIMIT), future: [] };
    }));
  }

  function clearCells(cellNumbers: number[]) {
    lastEditRef.current = { cellNumber: 0, time: 0 }; // Clearing is always its own undo step.
    cellNumbers.forEach(cellNumber => updateDesign(cellNumber, () => EMPTY_TILE));
    setClearedCells(cellNumbers);
  }

  function undoClear() {
    clearedCells.forEach(cellNumber => stepHistory(cellNumber, 'undo'));
  }

  /** The tile the camera zoomed onto when the editor opened; stepping between pages only slides the editor's strip. */
  const openedCellRef = useRef(0);
  const isEditing = editingCell !== null;
  /** Where each visible tile sits on the sheet, measured on opening; null once a resize makes it stale. */
  const sheetRectsRef = useRef<Map<number, DOMRect> | null>(null);
  // The editor keeps the zoomed tile size while the scene zooms back out under it.
  const [editorTileWidth, setEditorTileWidth] = useState(0);
  if (focusedTileWidthPixels > 0 && focusedTileWidthPixels !== editorTileWidth) setEditorTileWidth(focusedTileWidthPixels);

  /** Make zine from the editor: the editor closes as usual, and the folding starts once its pages are home. */
  const isMakingZineAfterEditorRef = useRef(false);
  /** The editor is on its way back to the sheet. It stays mounted until it lands, so the toggle can turn it around. */
  const [isEditorClosing, setIsEditorClosing] = useState(false);
  const isInFocusView = isEditing && !isEditorClosing;
  function toggleFocusView() {
    if (editingCell === null) return openEditor(CELLS_IN_READING_ORDER[1]); // Page 1; the front cover comes before it.
    isMakingZineAfterEditorRef.current = false; // Turning back also calls off a zine that was waiting.
    setIsEditorClosing(isInFocusView);
  }
  function makeZine() {
    if (editingCell === null) return sceneRef.current?.makeZine();
    isMakingZineAfterEditorRef.current = true;
    setIsEditorClosing(true);
  }

  function openEditor(cellNumber: number) {
    setClearedCells([]);
    // Mid-flip the pages aren't where their labels are, so the editor fades in instead of flying from there.
    sheetRectsRef.current = !isSheetAtRest ? null : new Map([...stageRef.current!.querySelectorAll<HTMLElement>('[data-cell]')]
      .map(cell => [Number(cell.dataset.cell), cell.getBoundingClientRect()]));
    openedCellRef.current = cellNumber;
    setEditingCell(cellNumber);
  }

  // Size the tile once the editor's layout has committed (the stage can change height with it), before the
  // first paint so the editor appears in the same frame as the click; again on resize, as the panel moves
  // between the side and the bottom with the window width.
  useLayoutEffect(() => {
    if (!isInFocusView) return;
    const refocus = () => sceneRef.current?.focusCell(openedCellRef.current);
    refocus();
    const onResize = () => { sheetRectsRef.current = null; refocus(); };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      sceneRef.current?.focusCell(null);
    };
  }, [isInFocusView]);

  function closeEditor() {
    const cellNumber = editingCell;
    // Committed at once: the sheet stays inert until then, and couldn't take focus back below.
    flushSync(() => {
      setEditingCell(null);
      setIsEditorClosing(false);
      setEditorTileWidth(0);
    });
    if (isMakingZineAfterEditorRef.current) {
      isMakingZineAfterEditorRef.current = false;
      return sceneRef.current?.makeZine(); // It turns the sheet front up itself.
    }
    if (cellNumber === null) return;
    // The strip reaches both sides of the sheet: show the side the last edited page is on.
    if (!cellNumbersOnSheetSide(isShowingBackOfSheet).includes(cellNumber)) sceneRef.current?.flipSheet();
    // Closed with the view toggle: focus stays there, ready to toggle back.
    else if (!document.activeElement?.closest('.app-actions')) focusCellTarget(cellNumber);
  }

  /**
   * Puts keyboard focus back on a page of the sheet, once the overlay is shown again.
   * The ring stays hidden until focus moves on, so leaving the editor doesn't outline the page.
   */
  function focusCellTarget(cellNumber: number) {
    requestAnimationFrame(() => {
      const target = stageRef.current?.querySelector<HTMLElement>(`[data-cell="${cellNumber}"] .cell-target`);
      if (!target) return;
      target.dataset.quietFocus = '';
      target.addEventListener('blur', () => delete target.dataset.quietFocus, { once: true });
      target.focus();
    });
  }

  function dropImage(event: ReactDragEvent) {
    event.preventDefault();
    setCellUnderDraggedFile(0);
    const file = event.dataTransfer.files[0];
    const cellNumber = cellUnder(event) || (isInFocusView ? editingCell : 0); // Beside the page being edited still means that page.
    if (file && cellNumber) placeImage(cellNumber, file, file.name);
  }

  function pickImage(cellNumber: number) {
    cellAwaitingFileRef.current = cellNumber;
    fileInputRef.current?.click();
  }

  /** Lays the matching page of the sample book on every empty tile. Not an undo step, so an untouched book has nothing to undo or lose. */
  async function fillEmptyCellsWithSamples(onOpeningPagesReady?: () => void) {
    setIsFillingSamples(true);
    setErrorMessage('');
    setClearedCells([]);
    const emptyCellNumbers = CELLS_IN_READING_ORDER.filter(cellNumber => !isCellFilled[cellNumber - 1]);
    const samplesUrl = `${import.meta.env.BASE_URL}samples/`;
    try {
      const pages: SamplePage[] = await (await fetch(`${samplesUrl}pages.json`)).json();
      const fill = (cellNumbers: number[]) => Promise.all(cellNumbers.map(async cellNumber => {
        const { image, ...page } = pages[CELLS_IN_READING_ORDER.indexOf(cellNumber)];
        // Held in memory, since saving new samples can remove the file.
        const url = image && URL.createObjectURL(await (await fetch(samplesUrl + image.file)).blob());
        const design: TileDesign = {
          ...page,
          image: image && url ? { url, element: await loadImage(url), frame: image.frame, focusX: image.focusX, focusY: image.focusY } : null,
        };
        await loadTextFonts(design).catch(() => {}); // So text doesn't appear in a stand-in font first. Painting reports the error.
        // It may have been filled by hand meanwhile.
        setTiles(previous => previous.map((tile, index) => (index === cellNumber - 1 && isTileEmpty(tile.design) ? { ...tile, design } : tile)));
      }));
      // The front cover and the pages it opens onto come first, so the rest don't slow them down.
      await fill(emptyCellNumbers.slice(0, 3));
      onOpeningPagesReady?.();
      await fill(emptyCellNumbers.slice(3));
    } catch {
      setErrorMessage('Couldn’t load the samples. Check your connection and try again.');
    }
    setIsFillingSamples(false);
  }

  async function exportPdf() {
    setIsExporting(true);
    setErrorMessage('');
    try {
      await downloadSheetPdf(designs);
    } catch (error) {
      setErrorMessage(error instanceof FontLoadError
        ? `Couldn’t load the font ${error.family}, so there’s no PDF yet. Check your connection and try again, or pick another font.`
        : 'Couldn’t make the PDF. Try again.');
    } finally {
      setIsExporting(false);
    }
  }

  /** The book fades away like an overlay: the sheet is already in place underneath, so it never fades in. */
  function editSheet() {
    const scene = sceneRef.current;
    if (!scene) return;
    if (document.activeElement?.closest('.page-ticks')) primaryButtonRef.current?.focus(); // The ticks go with the book.
    const still = scene.snapshot();
    still.className = 'stage-still';
    stageRef.current!.append(still);
    scene.editSheet();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : FADE_MILLISECONDS;
    still.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: 'ease-out' }).finished.finally(() => still.remove());
  }

  if (isSceneUnavailable) {
    return (
      <main className="unavailable">
        <h1>Mini Zine can’t start in this browser</h1>
        <p>It shows your pages in 3D, which needs WebGL. Turn on hardware acceleration in your browser’s settings and reload, or try another browser.</p>
      </main>
    );
  }

  return (
    <main
      className="app"
      style={{ backgroundColor: mode === 'book' ? tintedBackground(openCells(leavesTurned).map(cell => designs[cell - 1])) : undefined }}
      onDragOver={event => {
        event.preventDefault();
        if (event.dataTransfer.types.includes('Files')) setCellUnderDraggedFile(cellUnder(event) || (isInFocusView ? editingCell : 0));
      }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setCellUnderDraggedFile(0); }}
      onDrop={dropImage}
    >
      <header className="app-header">
        <h1 className="visually-hidden">Mini Zine</h1>
        <div className="app-actions">
          {mode === 'sheet' && (
            <button
              type="button"
              className="button view-toggle"
              aria-label={isInFocusView ? 'Sheet' : 'Focus'}
              title={isInFocusView ? 'See the whole sheet (Esc)' : 'Edit one page at a time'}
              onClick={toggleFocusView}
            >
              {isInFocusView ? <LayoutGrid aria-hidden size={16} /> : <GalleryHorizontal aria-hidden size={16} />}
              <span>{isInFocusView ? 'Sheet' : 'Focus'}</span>
            </button>
          )}
          {/* One button for both, so it keeps keyboard focus when it changes. */}
          <button ref={primaryButtonRef} type="button" className="button button-primary button-swap" title={mode === 'sheet' ? undefined : 'Back to the sheet (Esc)'} onClick={mode === 'sheet' ? makeZine : editSheet}>
            {/* Both labels, stacked: the button is always as wide as the longer one, and they crossfade. */}
            <span aria-hidden={mode !== 'sheet'}><BookOpen aria-hidden size={16} />Fold sheet</span>
            <span aria-hidden={mode === 'sheet'}><PencilLine aria-hidden size={16} />Edit sheet</span>
          </button>
          <button
            ref={menuButtonRef}
            type="button"
            className="button button-icon"
            aria-label={isExporting ? 'Exporting PDF' : isFillingSamples ? 'Filling with samples' : 'Book options'}
            title="Book options"
            popoverTarget="book-options"
          >
            {isExporting || isFillingSamples ? <LoaderCircle aria-hidden size={16} className="spin" /> : <EllipsisVertical aria-hidden size={16} />}
          </button>
        </div>
        <div
          id="book-options"
          ref={menuRef}
          data-menu="book"
          popover="auto"
          className="tile-popover"
          role="group"
          aria-label="Book options"
          onBeforeToggle={event => { if (event.newState === 'open') placeBelow(event.currentTarget, menuButtonRef.current); }}
        >
          <button
            type="button"
            className="tile-menu-item"
            title="A print-ready PDF (US Letter, front and back)"
            disabled={isExporting || !hasAnyImage}
            onClick={() => { menuRef.current!.hidePopover(); exportPdf(); }}
          >
            <Download aria-hidden size={16} />Download PDF
          </button>
          <button
            type="button"
            className="tile-menu-item"
            disabled={isFillingSamples || isCellFilled.every(Boolean)}
            onClick={() => { menuRef.current!.hidePopover(); fillEmptyCellsWithSamples(); }}
          >
            <Images aria-hidden size={16} />Fill with samples
          </button>
          <button
            type="button"
            className="tile-menu-item"
            data-danger
            disabled={isFillingSamples || !hasAnyImage}
            onClick={() => { menuRef.current!.hidePopover(); clearCells(isCellFilled.flatMap((isFilled, index) => (isFilled ? [index + 1] : []))); }}
          >
            <Trash2 aria-hidden size={16} />Clear book
          </button>
        </div>
      </header>

      <div className="stage" ref={stageRef} data-mode={mode}>
        <div className="sheet-overlay" hidden={mode !== 'sheet'} data-at-rest={isSheetAtRest} inert={!isSheetAtRest || editingCell !== null}>
          {cellNumbersOnSheetSide(isOverlayForBackOfSheet).map(cellNumber => {
            const label = readingOrderLabelOfCell(cellNumber);
            const isFilled = isCellFilled[cellNumber - 1];
            return (
              <div
                className="cell"
                key={cellNumber}
                data-cell={cellNumber}
                data-filled={isFilled}
                data-file-over={cellUnderDraggedFile === cellNumber}
              >
                <button
                  type="button"
                  className="cell-target"
                  aria-label={`Edit ${label}`}
                  onClick={() => openEditor(cellNumber)}
                >
                  {isFilled ? <span className="cell-chip">{label}</span> : <span className="cell-empty"><Plus aria-hidden size={18} />{label}</span>}
                </button>
                {isFilled && (
                  <button type="button" className="cell-remove" aria-label={`Clear ${label}`} onClick={() => { clearCells([cellNumber]); focusCellTarget(cellNumber); /* This button goes with the content. */ }}>
                    <X aria-hidden size={14} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <button
          ref={flipButtonRef}
          type="button"
          className="button button-icon sheet-flip"
          data-no-sheet-drag
          hidden={mode !== 'sheet' || editingCell !== null}
          aria-label={`Flip to ${isShowingBackOfSheet ? 'front' : 'back'}`}
          title={`Flip to ${isShowingBackOfSheet ? 'front' : 'back'} (F)`}
          onClick={() => sceneRef.current?.flipSheet()}
        >
          <RefreshCw aria-hidden size={16} />
        </button>
        {editingCell !== null && editorTileWidth > 0 && editorBarSlot && (
          <TileEditor
            cellNumber={editingCell}
            label={readingOrderLabelOfCell(editingCell)}
            pages={CELLS_IN_READING_ORDER.map(cellNumber => ({ cellNumber, label: readingOrderLabelOfCell(cellNumber), design: designs[cellNumber - 1] }))}
            design={designs[editingCell - 1]}
            canUndo={tiles[editingCell - 1].past.length > 0}
            canRedo={tiles[editingCell - 1].future.length > 0}
            onUndo={() => (clearedCells.length ? undoClear() : stepHistory(editingCell, 'undo'))}
            onRedo={() => stepHistory(editingCell, 'redo')}
            onNavigate={setEditingCell}
            tileWidthPixels={editorTileWidth}
            onChange={design => updateDesign(editingCell, () => design)}
            onPickImage={() => pickImage(editingCell)}
            onApplyFrameToAll={() => applyFrameToAll(designs[editingCell - 1])}
            barSlot={editorBarSlot}
            cellUnderDraggedFile={cellUnderDraggedFile}
            sheetRects={sheetRectsRef.current}
            isClosing={isEditorClosing}
            onRequestClose={() => setIsEditorClosing(true)}
            onClose={closeEditor}
          />
        )}
      </div>

      <footer className="toolbar" data-editing={editingCell !== null}>
        <div className="toolbar-editor" ref={setEditorBarSlot} />{/* Always rendered, so it exists before the editor opens. */}
        {mode === 'assembling' ? (
          <p className="hint">Cutting, stacking, folding…</p>
        ) : mode === 'book' && (
          <PageTicks leavesTurned={leavesTurned} onGoTo={(index, millisecondsPerLeaf) => sceneRef.current?.goTo(index, millisecondsPerLeaf)} />
        )}
        <p className="error notice" role="status">
          {clearedCells.length > 0 && !errorMessage && <>{clearedCells.length > 1 ? 'Book' : readingOrderLabelOfCell(clearedCells[0])} cleared<button type="button" className="button" onClick={undoClear}>Undo</button></>}
        </p>
        {errorMessage && <p className="error" role="alert"><CircleAlert aria-hidden size={16} />{errorMessage}</p>}
      </footer>

      {/* A new tab: layouts live only in this one. */}
      <a className="credit" href="https://stephenlines.me" target="_blank" rel="noopener">stephenlines.me</a>

      <p className="visually-hidden" aria-live="polite">{mode === 'book' ? readOpenPages(leavesTurned, designs) : ''}</p>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) placeImage(cellAwaitingFileRef.current, file, file.name);
          event.target.value = ''; // Lets the same file be chosen again.
        }}
      />
    </main>
  );
}
