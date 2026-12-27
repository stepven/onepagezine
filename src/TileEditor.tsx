import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { AlignCenter, AlignLeft, AlignRight, ArrowDownToLine, ArrowUpToLine, Check, ChevronDown, CopyCheck, FoldVertical, ImagePlus, Redo2, RefreshCw, RotateCcw, SquareRoundCorner, SquareSquare, Trash2, Undo2 } from 'lucide-react';
import {
  AUTO_LINE_HEIGHT, TILE_HEIGHT, contentArea, drawTile, layoutText, loadTextFonts, newText, parseHexColor, pastedText, snap, snapGuides, textPlacementAt, textTop, typographyOf,
  type Sides, type TextPlacement, type TileDesign, type TileText, type Typography,
} from './tileDesign.ts';
import { googleFont, searchFonts, type GoogleFont } from './googleFonts.ts';
import { PAGE_WIDTH_INCHES } from './paperMaterial.ts';
import { TextPlusIcon } from './TextPlusIcon.tsx';

/** The open menu, if any (the text panel isn't one). Browsers without the popover API throw on the selector. */
export function openPopover() {
  try {
    return document.querySelector<HTMLElement>(':popover-open:not(.text-panel)');
  } catch {
    return null;
  }
}

/**
 * Opens a popover below the control that opened it, lined up with its left edge,
 * or above it when there is more room there (the bar is at the bottom of the view).
 * It grows out of the corner by the control; styles.css keeps it on screen sideways.
 */
export function placeBelow(popover: HTMLElement, trigger: HTMLElement | null) {
  if (!trigger) return;
  const rect = trigger.getBoundingClientRect();
  popover.style.setProperty('--anchor-left', `${rect.left}px`);
  const isAbove = rect.top > innerHeight - rect.bottom;
  popover.dataset.side = isAbove ? 'above' : 'below';
  popover.style.setProperty('--anchor-top', isAbove ? 'auto' : `${rect.bottom + 8}px`);
  popover.style.setProperty('--anchor-bottom', isAbove ? `${innerHeight - rect.top + 16}px` : 'auto');
}

/** The text panel shows text size in points, as it will print; the design keeps it in tile widths. */
const MM_PER_POINT = 25.4 / 72;
const MIN_FONT_SIZE = 0.03;
const MAX_FONT_SIZE = 0.3;
const FONT_SIZE_PRESETS = [10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80];
const WEIGHT_NAMES: Record<number, string> = { 400: 'Regular', 500: 'Medium', 700: 'Bold' };

/** The photo, or a text box by its index in `texts`. */
type ElementName = 'image' | number;
const kindOf = (element: ElementName) => (element === 'image' ? 'image' : 'text');
type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'w' | 'e';
type Gesture = {
  kind: 'move' | 'pan' | 'resize';
  element: ElementName;
  handle?: Handle;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startDesign: TileDesign;
  hasMoved: boolean;
};
type Guides = { vertical: number | null; horizontal: number | null };

const SNAP_PIXELS = 6;
const STRIP_GAP = 48;
const MORPH_MILLISECONDS = 520;
const IS_APPLE = /Mac|iPhone|iPad/.test(navigator.platform);
const ELEMENT_KEYS = {
  image: 'Arrow keys move it, Alt with arrow keys resizes it, Enter slides the photo inside its frame. Hold Shift while dragging a corner to keep its proportions.',
  text: `Arrow keys move it, Alt with Left or Right changes its width, Enter types. ${IS_APPLE ? 'Command' : 'Control'} C copies it.`,
};

/** The look of the text box last selected or changed, for the next new one. Out here so it outlives closing the editor. */
let lastTypography: Typography | undefined;
/** The text box last copied. The clipboard itself only carries its words. */
let copiedText: TileText | null = null;
/** Fields where copy and paste keep their usual meaning. */
const isTextField = (target: EventTarget | null) => target instanceof Element && target.closest('textarea, input:not([type="color"])') !== null;
const MIN_SIZE = 0.05;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** Padding and corner rounding are shown in millimetres. */
const TILE_WIDTH_MM = PAGE_WIDTH_INCHES * 25.4;
const toPoints = (fontSize: number) => Math.round((fontSize * TILE_WIDTH_MM) / MM_PER_POINT);
const fromPoints = (points: number) => clamp((points * MM_PER_POINT) / TILE_WIDTH_MM, MIN_FONT_SIZE, MAX_FONT_SIZE);
const toMillimetres = (fraction: number) => Math.round(fraction * TILE_WIDTH_MM * 10) / 10;

/** Padding in CSS order (top, right, bottom, left). Always all four, so the bar doesn't jump as values change. */
const paddingSummary = (padding: Sides) => [padding.top, padding.right, padding.bottom, padding.left].map(toMillimetres).join(', ');
const MAX_PADDING_MM = 30;
const MAX_RADIUS_MM = 20;
/** Inside its 32px bands the 166px padding box is 102px wide for the whole tile, so its inner corners round at that scale (must match styles.css). */
const PADDING_BOX_PIXELS_PER_MM = 102 / TILE_WIDTH_MM;
const PADDING_MM_PER_PIXEL = 0.2;
const PERCENT_PER_PIXEL = 0.5;
/** Which side band of the padding box a point is over: the box splits along its diagonals, minus a middle area. */
function paddingSideAt(box: HTMLElement, x: number, y: number): keyof Sides | null {
  const rect = box.getBoundingClientRect();
  const across = ((x - rect.left) / rect.width) * 2 - 1, down = ((y - rect.top) / rect.height) * 2 - 1;
  if (Math.max(Math.abs(across), Math.abs(down)) < 0.5) return null;
  return Math.abs(across) > Math.abs(down) ? (across < 0 ? 'left' : 'right') : (down < 0 ? 'top' : 'bottom');
}

const ALL_SIDES = ['top', 'right', 'bottom', 'left'] as const;
const OPPOSITE_SIDE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;

/** Moves some sides by the same amount, limited so they all stay in range, in half millimetres. */
function shiftPadding(padding: Sides, sides: readonly (keyof Sides)[], millimetres: number): Sides {
  const from = sides.map(side => padding[side] * TILE_WIDTH_MM);
  const shift = Math.round(clamp(millimetres, -Math.min(...from), MAX_PADDING_MM - Math.max(...from)) * 2) / 2;
  return { ...padding, ...Object.fromEntries(sides.map((side, index) => [side, clamp(from[index] + shift, 0, MAX_PADDING_MM) / TILE_WIDTH_MM])) };
}

export type EditorPage = { cellNumber: number; label: string; design: TileDesign };

type TileEditorProps = {
  cellNumber: number;
  label: string;
  /** Every tile of the sheet, in reading order: the editor lays them out in one line. */
  pages: EditorPage[];
  design: TileDesign;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onNavigate: (cellNumber: number) => void;
  /** On-screen width of the zoomed tile, from the scene. */
  tileWidthPixels: number;
  onChange: (design: TileDesign) => void;
  onPickImage: () => void;
  /** Copies this tile's padding and corner rounding to every tile. */
  onApplyFrameToAll: () => void;
  /** Where the bar of controls goes: the app's footer, at the bottom of the view. */
  barSlot: HTMLElement;
  /** The page a file is being dragged over, by cell number; 0 when none. */
  cellUnderDraggedFile: number;
  /** Where each tile sat on the sheet when the editor opened, so the tiles can fly between the sheet and the line. */
  sheetRects: Map<number, DOMRect> | null;
  /** The tiles are flying home. Can change back before they land, which turns them around mid-air. */
  isClosing: boolean;
  /** Esc: asks the app to start closing. */
  onRequestClose: () => void;
  /** The tiles are back on the sheet. */
  onClose: () => void;
};

/** Edits one tile in place: the tile sits in a line of every page, and a bar at the bottom of the view holds the controls. */
export function TileEditor({ cellNumber, label, pages, design, canUndo, canRedo, onUndo, onRedo, onNavigate, tileWidthPixels, onChange, onPickImage, onApplyFrameToAll, barSlot, cellUnderDraggedFile, sheetRects, isClosing, onRequestClose, onClose }: TileEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const morphAnimationsRef = useRef<Animation[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const paddingButtonRef = useRef<HTMLButtonElement>(null);
  const imageButtonRef = useRef<HTMLButtonElement>(null);
  const imageMenuRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const tileRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<ElementName | null>(null);
  const [editing, setEditing] = useState<'typing' | 'cropping' | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [isPaddingMenuOpen, setIsPaddingMenuOpen] = useState(false);
  const [isScrubbingPadding, setIsScrubbingPadding] = useState(false);
  const [guides, setGuides] = useState<Guides>({ vertical: null, horizontal: null });
  const [fontsReady, setFontsReady] = useState(0);
  const [hasAppliedToAll, setHasAppliedToAll] = useState(false);
  useEffect(() => {
    if (!hasAppliedToAll) return;
    const timer = setTimeout(() => setHasAppliedToAll(false), 1500);
    return () => clearTimeout(timer);
  }, [hasAppliedToAll]);
  const pageIndex = pages.findIndex(page => page.cellNumber === cellNumber);
  // Moving to another tile starts with nothing selected.
  const [shownCell, setShownCell] = useState(cellNumber);
  if (shownCell !== cellNumber) {
    setShownCell(cellNumber);
    setSelected(null);
    setEditing(null);
    setGesture(null);
  }
  const unit = (value: number) => value * tileWidthPixels;
  const { image, texts } = design;
  /** The text box the text panel changes: the selected one. */
  const text = typeof selected === 'number' ? texts[selected] ?? null : null;
  useEffect(() => { if (text) lastTypography = typographyOf(text); }, [text]);

  /**
   * One motion between the sheet and the editor: the page being edited flies between its place on the sheet and
   * the middle of the line. Everything else crossfades: the sheet behind fades under the editor's backdrop, the
   * other pages of the line fade in, and the bar eases in.
   * Called again mid-motion it turns around: everything carries on from where it is on screen.
   * Resolves true once it lands, or false if another morph took over.
   */
  function morph(direction: 'in' | 'out') {
    const root = rootRef.current!, bar = barRef.current!;
    const slots = [...root.querySelectorAll<HTMLElement>('.tile-strip-slot')];
    const fading = [...root.querySelectorAll<HTMLElement>('.tile-strip-label')];
    // Only a fresh opening starts from the sheet; anything else starts from what is on screen now.
    const isFresh = direction === 'in' && !('morphing' in root.dataset);
    const now = new Map([root, bar, ...slots, ...fading].map(element => {
      const { opacity, transform, backgroundColor, boxShadow } = getComputedStyle(element);
      return [element, { opacity, transform, backgroundColor, boxShadow, rect: element.getBoundingClientRect() }];
    }));
    // Then measure the line at rest, which a motion still running would skew.
    morphAnimationsRef.current.forEach(animation => animation.cancel());
    root.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : MORPH_MILLISECONDS;
    const options: KeyframeAnimationOptions = { duration, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: direction === 'out' ? 'forwards' : 'none' };
    const animations: Animation[] = [];
    /** Animates between an element's looks on the sheet and in the editor; `current` is its look on screen now. */
    const play = (element: HTMLElement, sheet: Keyframe, editor: Keyframe, current: Keyframe) =>
      animations.push(element.animate([isFresh ? sheet : current, direction === 'in' ? editor : sheet], options));
    play(root, { backgroundColor: 'transparent' }, { backgroundColor: getComputedStyle(root).backgroundColor }, { backgroundColor: now.get(root)!.backgroundColor });
    slots.map(slot => ({ slot, rest: slot.getBoundingClientRect(), style: getComputedStyle(slot) })).forEach(({ slot, rest, style }) => {
      const { opacity, boxShadow } = style;
      const placeAt = ({ left, top, width, height }: DOMRect) =>
        `translate(${left - rest.left}px, ${top - rest.top}px) scale(${width / rest.width}, ${height / rest.height})`;
      const before = now.get(slot)!;
      const current = { opacity: before.opacity, transform: placeAt(before.rect), boxShadow: before.boxShadow };
      const home = slot.dataset.current === 'true' && sheetRects?.get(Number(slot.dataset.cell));
      if (home) play(slot, { opacity, transform: placeAt(home), boxShadow: 'none' }, { opacity, transform: placeAt(rest), boxShadow }, current);
      else play(slot, { opacity: 0, transform: placeAt(rest), boxShadow }, { opacity, transform: placeAt(rest), boxShadow }, current);
    });
    fading.forEach(element => play(element, { opacity: 0 }, { opacity: 1 }, { opacity: now.get(element)!.opacity }));
    play(bar, { opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'none' }, { opacity: now.get(bar)!.opacity, transform: now.get(bar)!.transform });
    morphAnimationsRef.current = animations;
    root.dataset.morphing = ''; // Tiles may fly outside the workspace while they travel.
    return Promise.all(animations.map(animation => animation.finished)).then(() => {
      delete root.dataset.morphing;
      return true;
    }, () => false); // Cancelled by the next morph, which now owns the flag.
  }

  // The other pages are painted a frame after opening, so the first frame of the motion stays light.
  const [isShowingOtherPages, setIsShowingOtherPages] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setIsShowingOtherPages(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  useLayoutEffect(() => {
    if (!isClosing) {
      morph('in');
      return;
    }
    openPopover()?.hidePopover();
    setSelected(null);
    setEditing(null);
    morph('out').then(hasLanded => { if (hasLanded) onClose(); });
  }, [isClosing]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    // Opened with the view toggle: focus stays there, so pressing it again toggles back.
    if (!document.activeElement?.closest('.app-actions')) barRef.current?.focus({ preventScroll: true });
  }, []);

  const typingIndex = editing === 'typing' && typeof selected === 'number' ? selected : undefined;
  useLayoutEffect(() => paintTile(canvasRef.current!, design, tileWidthPixels, typingIndex), [design, tileWidthPixels, typingIndex, fontsReady]);

  useEffect(() => {
    loadTextFonts(design).then(() => setFontsReady(count => count + 1), () => {}); // App reports a font that won't load.
    // On every text change: fonts come in pieces, and a new script or symbol can need another one.
  }, [texts]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (editing === 'typing') { textareaRef.current?.focus(); textareaRef.current?.select(); }
  }, [editing, selected]); // A new text box can start typing while another one was.

  const replaceText = (index: number, box: TileText) => onChange({ ...design, texts: texts.map((other, otherIndex) => (otherIndex === index ? box : other)) });
  const restyleText = (index: number, changes: Partial<TileText>) => replaceText(index, { ...texts[index], ...changes });

  function removeElement(element: ElementName) {
    onChange(element === 'image' ? { ...design, image: null } : { ...design, texts: texts.filter((_, index) => index !== element) });
    barRef.current?.focus(); // The removed element had focus; keep the keyboard inside the editor.
    setSelected(null);
    setEditing(null);
  }

  // Esc steps back one level at a time: stop typing or cropping, then deselect, then leave the tile.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isInField = event.target instanceof HTMLElement && event.target.closest('input, select, textarea');
      if ((event.metaKey || event.ctrlKey) && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
        if (event.target instanceof HTMLTextAreaElement) return; // Typing keeps the textarea's own undo.
        event.preventDefault();
        if (event.key.toLowerCase() === 'y' || event.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if (event.key === 'Escape') {
        if (openPopover()) return; // The browser closes the popover.
        event.preventDefault();
        if (editing) {
          setEditing(null);
          tileRef.current?.querySelector<HTMLElement>(`[data-element="${selected}"]`)?.focus();
        } else if (selected !== null) {
          if (document.activeElement?.closest('.text-panel')) barRef.current?.focus(); // The panel goes with the selection.
          setSelected(null);
        } else onRequestClose();
        return;
      }
      if (isInField) return;
      if (selected === null) {
        // With nothing selected the arrows step through the pages; otherwise they move the selection.
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        const page = step && pages[pageIndex + step];
        if (!page || isClosing || openPopover() || event.metaKey || event.ctrlKey || event.altKey) return;
        event.preventDefault();
        onNavigate(page.cellNumber);
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        removeElement(selected);
      }
      const nudge = event.shiftKey ? 0.05 : 0.01;
      const offsets: Record<string, [number, number]> = { ArrowLeft: [-nudge, 0], ArrowRight: [nudge, 0], ArrowUp: [0, -nudge], ArrowDown: [0, nudge] };
      const offset = offsets[event.key];
      if (!offset) return;
      event.preventDefault();
      const [dx, dy] = offset;
      if (selected === 'image' && image) {
        const { frame } = image;
        if (editing === 'cropping') onChange({ ...design, image: { ...image, focusX: clamp(image.focusX + dx * 2, 0, 1), focusY: clamp(image.focusY + dy * 2, 0, 1) } });
        else if (event.altKey) onChange({ ...design, image: { ...image, frame: { ...frame, width: Math.max(frame.width + dx, MIN_SIZE), height: Math.max(frame.height + dy, MIN_SIZE) } } });
        else onChange({ ...design, image: { ...image, frame: { ...frame, x: frame.x + dx, y: frame.y + dy } } });
      }
      if (typeof selected === 'number' && text) {
        if (event.altKey) replaceText(selected, { ...text, width: Math.max(text.width + dx, MIN_SIZE) });
        else replaceText(selected, { ...text, x: text.x + dx, y: dy ? textTop(design, text) + dy : text.y });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function addText(box: TileText) {
    onChange({ ...design, texts: [...texts, box] });
    setSelected(texts.length);
  }
  /** What a new text box looks like: the last one worked on, or else the newest on this page. */
  const nextTypography = () => lastTypography ?? (texts.length ? typographyOf(texts[texts.length - 1]) : undefined);

  // Copies the selected text box, and pastes it (or words copied elsewhere) as a new one on whichever page is open.
  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (!text || isTextField(event.target)) return;
      event.preventDefault();
      copiedText = text;
      event.clipboardData!.setData('text/plain', text.content);
    };
    const onPaste = (event: ClipboardEvent) => {
      if (isClosing || isTextField(event.target)) return;
      const content = event.clipboardData!.getData('text/plain').replace(/\r\n?/g, '\n');
      if (!content.trim()) return;
      event.preventDefault();
      addText(copiedText?.content === content ? pastedText(design, copiedText) : { ...newText(design, nextTypography()), content: content.trim() });
      setEditing(null);
      requestAnimationFrame(() => tileRef.current?.querySelector<HTMLElement>(`[data-element="${texts.length}"]`)?.focus());
    };
    window.addEventListener('copy', onCopy);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('paste', onPaste);
    };
  });

  function startGesture(event: ReactPointerEvent, element: ElementName, kind: Gesture['kind'], handle?: Handle) {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (element !== selected && editing) setEditing(null);
    setSelected(element);
    setGesture({ kind, element, handle, pointerId: event.pointerId, startClientX: event.clientX, startClientY: event.clientY, startDesign: design, hasMoved: false });
  }

  /**
   * Dragging a side of the padding box inward grows that side and its opposite equally.
   * A press without movement still focuses the number field for typing.
   */
  function startPaddingDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const box = event.currentTarget;
    const { clientX: startX, clientY: startY, pointerId } = event;
    const side = paddingSideAt(box, startX, startY);
    if (!side) return;
    const startPadding = design.padding;
    let isDragging = false;
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== pointerId) return;
      // Every side grows when dragged inward, towards the middle of the box.
      const inward = { top: move.clientY - startY, bottom: startY - move.clientY, left: move.clientX - startX, right: startX - move.clientX }[side];
      if (!isDragging) {
        if (Math.abs(inward) < 3) return;
        isDragging = true;
        box.setPointerCapture(pointerId);
        box.dataset.dragging = side;
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      }
      onChange({ ...design, padding: shiftPadding(startPadding, [side, OPPOSITE_SIDE[side]], inward * PADDING_MM_PER_PIXEL) });
    };
    const onEnd = (end: PointerEvent) => {
      if (end.pointerId !== pointerId) return;
      delete box.dataset.dragging;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function moveGesture(event: ReactPointerEvent) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const dx = (event.clientX - gesture.startClientX) / tileWidthPixels;
    const dy = (event.clientY - gesture.startClientY) / tileWidthPixels;
    if (!gesture.hasMoved && (dx || dy)) setGesture({ ...gesture, hasMoved: true });
    const threshold = SNAP_PIXELS / tileWidthPixels;
    const lines = snapGuides(gesture.startDesign);
    const start = gesture.startDesign;
    const nextGuides: Guides = { vertical: null, horizontal: null };
    // Snaps the given edges (positions along one axis) and returns how far to shift.
    const snapAxis = (anchors: number[], axis: 'vertical' | 'horizontal') => {
      const hit = snap(anchors, lines[axis], threshold);
      nextGuides[axis] = hit?.guide ?? null;
      return hit?.shift ?? 0;
    };

    if (gesture.element === 'image' && start.image) {
      const frame = start.image.frame;
      if (gesture.kind === 'pan') {
        // Dragging the photo inside its frame: shift the focus by how far the photo can travel.
        const { naturalWidth, naturalHeight } = start.image.element;
        const fit = Math.max(frame.width / naturalWidth, frame.height / naturalHeight);
        const spareWidth = naturalWidth * fit - frame.width, spareHeight = naturalHeight * fit - frame.height;
        onChange({ ...design, image: {
          ...start.image,
          focusX: spareWidth > 0.0001 ? clamp(start.image.focusX - dx / spareWidth, 0, 1) : 0.5,
          focusY: spareHeight > 0.0001 ? clamp(start.image.focusY - dy / spareHeight, 0, 1) : 0.5,
        } });
      } else if (gesture.kind === 'move') {
        const x = frame.x + dx, y = frame.y + dy;
        const shiftX = snapAxis([x, x + frame.width / 2, x + frame.width], 'vertical');
        const shiftY = snapAxis([y, y + frame.height / 2, y + frame.height], 'horizontal');
        onChange({ ...design, image: { ...start.image, frame: { ...frame, x: x + shiftX, y: y + shiftY } } });
      } else {
        const handle = gesture.handle!;
        let left = frame.x, top = frame.y, right = frame.x + frame.width, bottom = frame.y + frame.height;
        if (event.shiftKey) {
          // Shift keeps the frame's proportions: it scales from the opposite corner by whichever side the pointer has changed more. No snapping, which would bend the ratio.
          const scaleX = (handle.includes('w') ? frame.width - dx : frame.width + dx) / frame.width;
          const scaleY = (handle.includes('n') ? frame.height - dy : frame.height + dy) / frame.height;
          const scale = Math.max(Math.abs(scaleX - 1) > Math.abs(scaleY - 1) ? scaleX : scaleY, MIN_SIZE / Math.min(frame.width, frame.height));
          if (handle.includes('w')) left = right - frame.width * scale; else right = left + frame.width * scale;
          if (handle.includes('n')) top = bottom - frame.height * scale; else bottom = top + frame.height * scale;
          onChange({ ...design, image: { ...start.image, frame: { x: left, y: top, width: right - left, height: bottom - top } } });
          setGuides({ vertical: null, horizontal: null });
          return;
        }
        if (handle.includes('w')) left = Math.min(left + dx, right - MIN_SIZE), left += snapAxis([left], 'vertical');
        if (handle.includes('e')) right = Math.max(right + dx, left + MIN_SIZE), right += snapAxis([right], 'vertical');
        if (handle.includes('n')) top = Math.min(top + dy, bottom - MIN_SIZE), top += snapAxis([top], 'horizontal');
        if (handle.includes('s')) bottom = Math.max(bottom + dy, top + MIN_SIZE), bottom += snapAxis([bottom], 'horizontal');
        onChange({ ...design, image: { ...start.image, frame: { x: left, y: top, width: right - left, height: bottom - top } } });
      }
    }

    const textIndex = gesture.element;
    if (typeof textIndex === 'number' && start.texts[textIndex]) {
      const box = start.texts[textIndex];
      const replace = (next: TileText) => onChange({ ...design, texts: start.texts.map((other, index) => (index === textIndex ? next : other)) });
      if (gesture.kind === 'move') {
        const height = layoutText(box).height;
        const x = box.x + dx, y = textTop(start, box) + dy;
        const shiftX = snapAxis([x, x + box.width / 2, x + box.width], 'vertical');
        const shiftY = snapAxis([y, y + height / 2, y + height], 'horizontal');
        // Dropped at the top, middle or bottom, it keeps that place as its height changes.
        replace({ ...box, x: x + shiftX, y: textPlacementAt(start, height, y + shiftY) ?? y + shiftY });
      } else {
        let left = box.x, right = box.x + box.width;
        if (gesture.handle === 'w') left = Math.min(left + dx, right - MIN_SIZE), left += snapAxis([left], 'vertical');
        if (gesture.handle === 'e') right = Math.max(right + dx, left + MIN_SIZE), right += snapAxis([right], 'vertical');
        replace({ ...box, x: left, width: right - left });
      }
    }
    setGuides(nextGuides);
  }

  function endGesture() {
    setGesture(null);
    setGuides({ vertical: null, horizontal: null });
  }

  const area = contentArea(design);
  const hasPadding = Object.values(design.padding).some(value => value > 0);
  /** The padding's outline only shows while it matters: placing something against it, or changing it. */
  const isPaddingGuideShown = isPaddingMenuOpen || isScrubbingPadding || (gesture !== null && gesture.hasMoved && gesture.kind !== 'pan');
  /** Keyboard path to what the pointer does: focus selects, Enter or Space crops the photo or types the text. */
  const elementProps = (element: ElementName) => ({
    'data-element': element,
    // While typing it only holds the text field, and a button can't hold a field. Esc still moves focus here.
    ...(typingIndex === element ? { tabIndex: -1 } : {
      tabIndex: 0,
      role: 'button',
      'aria-label': element === 'image' ? 'Photo' : `Text: ${texts[element]?.content ?? ''}`,
      'aria-describedby': `${cellNumber}-${kindOf(element)}-keys`,
      'aria-pressed': editing !== null && selected === element,
    }),
    onFocus: () => { if (selected !== element) { setSelected(element); if (editing) setEditing(null); } },
    onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      if (element === 'image') setEditing(editing === 'cropping' ? null : 'cropping');
      else setEditing('typing');
    },
  });
  const fieldScale = (box: TileText) => Math.max(1, 16 / unit(box.fontSize));
  const handles = (element: ElementName, names: Handle[]) => names.map(handle => (
    <span key={handle} className="tile-handle" data-handle={handle} onPointerDown={event => startGesture(event, element, 'resize', handle)} />
  ));

  const editableTile = (
    <div ref={tileRef} className="tile-editor-tile" style={{ width: tileWidthPixels, height: unit(TILE_HEIGHT), '--page-height': `${unit(TILE_HEIGHT)}px` } as CSSProperties} onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={endGesture}>
      <canvas ref={canvasRef} aria-hidden />
      {isPaddingGuideShown && (hasPadding || design.radius > 0) && (
        <div className="tile-padding-guide" style={{ left: unit(area.x), top: unit(area.y), width: unit(area.width), height: unit(area.height), borderRadius: unit(design.radius) }} />
      )}
      {guides.vertical !== null && <div className="tile-snap-guide" data-axis="vertical" style={{ left: unit(guides.vertical) }} />}
      {guides.horizontal !== null && <div className="tile-snap-guide" data-axis="horizontal" style={{ top: unit(guides.horizontal) }} />}

      {(['image', 'text'] as const).map(element => (
        <p key={element} id={`${cellNumber}-${element}-keys`} className="visually-hidden">{ELEMENT_KEYS[element]}</p>
      ))}
      {image && (
        <div
          {...elementProps('image')}
          className="tile-element"
          data-selected={selected === 'image'}
          data-cropping={editing === 'cropping'}
          style={{ left: unit(image.frame.x), top: unit(image.frame.y), width: unit(image.frame.width), height: unit(image.frame.height) }}
          onPointerDown={event => startGesture(event, 'image', editing === 'cropping' ? 'pan' : 'move')}
          onDoubleClick={() => setEditing(editing === 'cropping' ? null : 'cropping')}
        >
          {selected === 'image' && editing !== 'cropping' && handles('image', ['nw', 'ne', 'sw', 'se'])}
        </div>
      )}

      {texts.map((box, index) => (
        <Fragment key={index}>
          <div
            {...elementProps(index)}
            className="tile-element"
            data-selected={selected === index}
            style={{ left: unit(box.x), top: unit(textTop(design, box)), width: unit(box.width), height: unit(layoutText(box).height) }}
            onPointerDown={event => { if (editing !== 'typing' || selected !== index) startGesture(event, index, 'move'); else event.stopPropagation(); }}
            onDoubleClick={() => { setSelected(index); setEditing('typing'); }}
          >
            {editing === 'typing' && selected === index ? (
              <textarea
                ref={textareaRef}
                className="tile-text-input"
                aria-label="Text"
                value={box.content}
                spellCheck={false}
                onChange={event => restyleText(index, { content: event.target.value })}
                onBlur={() => setEditing(null)}
                style={{
                  // At least 16px, scaled back down to size: iPhones zoom the whole page into smaller fields.
                  font: `${box.fontWeight} ${unit(box.fontSize) * fieldScale(box)}px/${box.lineHeight} "${box.fontFamily}"`,
                  width: `${100 * fieldScale(box)}%`, height: `${100 * fieldScale(box)}%`, scale: 1 / fieldScale(box),
                  letterSpacing: `${box.letterSpacing}em`,
                  textAlign: box.align, color: box.color,
                }}
              />
            ) : selected === index && handles(index, ['w', 'e'])}
          </div>
          {selected === index && !isClosing && (
            <TextPanel
              key={`${cellNumber}-${index}`}
              text={box}
              placement={typeof box.y === 'number' ? null : box.y}
              onChange={changes => restyleText(index, changes)}
              onPlace={placement => restyleText(index, { y: placement })}
              onRemove={() => removeElement(index)}
            />
          )}
        </Fragment>
      ))}
    </div>
  );

  return (
    <div ref={rootRef} className="tile-editor" role="dialog" aria-label={`Edit ${label}`} inert={isClosing}>
      <div className="tile-editor-workspace" onPointerDown={() => { setSelected(null); setEditing(null); }}>
        {/* Every page in one line; the strip slides so the page being edited sits in the middle. */}
        <div className="tile-strip-track" style={{ width: tileWidthPixels, height: unit(TILE_HEIGHT) }}>
          <div className="tile-strip" style={{ gap: STRIP_GAP, translate: `${-pageIndex * (tileWidthPixels + STRIP_GAP)}px 0` }}>
            {pages.map((page, index) => (
              <div key={page.cellNumber} className="tile-strip-slot" data-cell={page.cellNumber} data-current={index === pageIndex} data-file-over={cellUnderDraggedFile === page.cellNumber} style={{ width: tileWidthPixels, height: unit(TILE_HEIGHT) }}>
                <span className="tile-strip-label" aria-hidden>{page.label}</span>
                {index === pageIndex ? editableTile : isShowingOtherPages && Math.abs(index - pageIndex) <= 2 && (
                  <button type="button" className="tile-strip-neighbour" aria-label={`Edit ${page.label}`} tabIndex={-1} onClick={() => onNavigate(page.cellNumber)}>
                    <TilePreview design={page.design} width={tileWidthPixels} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
        <p className="visually-hidden" aria-live="polite">{label}, {pageIndex + 1} of {pages.length}</p>
      </div>

      {createPortal(
        <>
          <div className="tile-bar" ref={barRef} tabIndex={-1} inert={isClosing} role="group" aria-label={`${label} settings`}>
            {/* With no image there is nothing to choose between, so it goes straight to picking a file. */}
            <button
              ref={imageButtonRef}
              type="button"
              className="tile-bar-image"
              data-empty={!image}
              aria-label={image ? 'Image options' : 'Add image'}
              title={image ? 'Image options' : 'Add image'}
              popoverTarget={image ? `${popoverId}-image` : undefined}
              onClick={image ? undefined : onPickImage}
            >
              {image ? <img src={image.url} alt="" /> : <ImagePlus aria-hidden size={16} />}
            </button>
            <button
              ref={paddingButtonRef}
              type="button"
              className="tile-bar-chip"
              popoverTarget={`${popoverId}-padding`}
              aria-label={`Padding: ${paddingSummary(design.padding)} mm`}
              title="Padding (mm): drag sideways to change every side, or click to set each one"
              onPointerDown={event => startScrub(event, {
                onScrub: dx => {
                  setIsScrubbingPadding(true);
                  onChange({ ...design, padding: shiftPadding(design.padding, ALL_SIDES, dx * PADDING_MM_PER_PIXEL) });
                },
                onEnd: () => setIsScrubbingPadding(false),
              })}
            >
              <SquareSquare aria-hidden size={16} />
              <span data-empty={!hasPadding}>{paddingSummary(design.padding)}</span>
            </button>
            <ScrubNumber
              icon={<SquareRoundCorner aria-hidden size={16} />}
              label="Corner rounding, millimetres"
              title="Corner rounding, mm: drag sideways or type a value"
              value={Math.round(design.radius * TILE_WIDTH_MM * 2) / 2}
              max={MAX_RADIUS_MM}
              step={0.5}
              perPixel={PADDING_MM_PER_PIXEL}
              unit="mm"
              onChange={millimetres => onChange({ ...design, radius: millimetres / TILE_WIDTH_MM })}
            />
            <button
              type="button"
              className="button button-icon"
              aria-label={hasAppliedToAll ? 'Applied to all pages' : 'Apply padding and corners to all pages'}
              title="Apply padding and corners to all pages"
              onClick={() => { onApplyFrameToAll(); setHasAppliedToAll(true); }}
            >
              {hasAppliedToAll ? <Check aria-hidden size={16} /> : <CopyCheck aria-hidden size={16} />}
            </button>
            <span className="tile-bar-divider" aria-hidden />
            <button
              type="button"
              className="button button-icon"
              aria-label="Add text"
              title="Add text"
              onClick={() => {
                addText(newText(design, nextTypography()));
                setEditing('typing');
              }}
            >
              <TextPlusIcon size={16} />
            </button>
            <span className="tile-bar-divider" aria-hidden />
            <button type="button" className="button button-icon" aria-label="Undo" title={`Undo (${IS_APPLE ? '⌘Z' : 'Ctrl+Z'})`} disabled={!canUndo} onClick={onUndo}><Undo2 aria-hidden size={16} /></button>
            <button type="button" className="button button-icon" aria-label="Redo" title={`Redo (${IS_APPLE ? '⇧⌘Z' : 'Ctrl+Shift+Z'})`} disabled={!canRedo} onClick={onRedo}><Redo2 aria-hidden size={16} /></button>
          </div>

          <div
            id={`${popoverId}-padding`}
            data-menu="padding"
            popover="auto"
            className="tile-popover"
            aria-label="Padding"
            onBeforeToggle={event => {
              setIsPaddingMenuOpen(event.newState === 'open');
              if (event.newState === 'open') placeBelow(event.currentTarget, paddingButtonRef.current);
            }}
          >
            <div className="tile-panel-row">
              <h2>Padding (mm)</h2>
              <button
                type="button"
                className="panel-icon-button"
                aria-label="Reset padding"
                title="Reset padding"
                disabled={!hasPadding}
                onClick={() => onChange({ ...design, padding: { top: 0, right: 0, bottom: 0, left: 0 } })}
              >
                <RotateCcw aria-hidden size={14} />
              </button>
            </div>
            <div
                className="padding-box"
                style={{ '--inner-radius': `${design.radius * TILE_WIDTH_MM * PADDING_BOX_PIXELS_PER_MM}px` } as CSSProperties}
                onPointerDown={startPaddingDrag}
                onPointerMove={event => {
                  if (event.target instanceof HTMLButtonElement) event.currentTarget.dataset.hoverSide = '';
                  else event.currentTarget.dataset.hoverSide = paddingSideAt(event.currentTarget, event.clientX, event.clientY) ?? '';
                }}
                onPointerLeave={event => { event.currentTarget.dataset.hoverSide = ''; }}
                title="Drag a side to change it and the opposite side together, or type a value"
              >
                {ALL_SIDES.map(side => (
                  <input
                    key={side}
                    type="number"
                    data-side={side}
                    aria-label={`${side[0].toUpperCase() + side.slice(1)} padding, millimetres`}
                    min={0}
                    max={MAX_PADDING_MM}
                    step={1}
                    value={Math.round(design.padding[side] * TILE_WIDTH_MM * 10) / 10}
                    onChange={event => {
                      const millimetres = clamp(Number(event.target.value) || 0, 0, MAX_PADDING_MM);
                      onChange({ ...design, padding: { ...design.padding, [side]: millimetres / TILE_WIDTH_MM } as Sides });
                    }}
                  />
                ))}
                <span className="padding-box-summary" aria-hidden>
                  {new Set(Object.values(design.padding)).size === 1 ? Math.round(design.padding.top * TILE_WIDTH_MM * 10) / 10 : 'Mixed'}
                </span>
              </div>
          </div>

          <div
            id={`${popoverId}-image`}
            ref={imageMenuRef}
            data-menu="image"
            popover="auto"
            className="tile-popover"
            role="group"
            aria-label="Image options"
            onBeforeToggle={event => { if (event.newState === 'open') placeBelow(event.currentTarget, imageButtonRef.current); }}
          >
            <button type="button" className="tile-menu-item" onClick={() => { imageMenuRef.current!.hidePopover(); onPickImage(); }}><RefreshCw aria-hidden size={16} />Replace image</button>
            <button type="button" className="tile-menu-item" data-danger onClick={() => { imageMenuRef.current!.hidePopover(); removeElement('image'); }}><Trash2 aria-hidden size={16} />Delete image</button>
          </div>
        </>,
        barSlot,
      )}
    </div>
  );
}

/** Paints a tile with the same code as the printed page, so the editor always matches the book. */
function paintTile(canvas: HTMLCanvasElement, design: TileDesign, width: number, hideText?: number, maxPixelRatio = 2) {
  const pixelRatio = Math.min(devicePixelRatio, maxPixelRatio);
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(width * TILE_HEIGHT * pixelRatio);
  const context = canvas.getContext('2d')!;
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  drawTile(context, design, width, { hideText });
}

/** A neighbouring page in the strip: just its picture, repainted once its font has loaded. */
function TilePreview({ design, width }: { design: TileDesign; width: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fontsReady, setFontsReady] = useState(0);
  useEffect(() => {
    loadTextFonts(design).then(() => setFontsReady(count => count + 1), () => {}); // App reports a font that won't load.
  }, [design.texts]);
  // Faded and small, so one pixel per CSS pixel is plenty; it keeps all sixteen canvases light.
  useLayoutEffect(() => paintTile(canvasRef.current!, design, width, undefined, 1), [design, width, fontsReady]);
  return <canvas ref={canvasRef} aria-hidden />;
}

/**
 * The settings of the selected text box, in a panel under the app's actions (above the bar on upright phones).
 * It comes right after its text box, so Tab goes there next; being a popover lets it sit outside the sliding strip.
 */
function TextPanel({ text, placement, onChange, onPlace, onRemove }: {
  text: TileText;
  placement: TextPlacement | null;
  onChange: (changes: Partial<TileText>) => void;
  onPlace: (placement: TextPlacement) => void;
  onRemove: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => { panelRef.current!.togglePopover(true); }, []);
  return (
    <section ref={panelRef} popover="manual" className="text-panel" aria-label="Typography" onPointerDown={event => event.stopPropagation() /* The strip behind it deselects. */}>
      <div className="tile-panel-row">
        <h2>Typography</h2>
        <button type="button" className="panel-icon-button" aria-label="Remove text" title="Remove text" onClick={onRemove}><Trash2 aria-hidden size={14} /></button>
      </div>
      <FontPicker
        family={text.fontFamily}
        onChange={({ family, weights }) => onChange({ fontFamily: family, fontWeight: weights.includes(text.fontWeight) ? text.fontWeight : weights[0] })}
      />
      <div className="text-panel-pair">
        <span className="weight-select">
          <select className="panel-select" aria-label="Weight" title="Weight" value={text.fontWeight} onChange={event => onChange({ fontWeight: Number(event.target.value) })}>
            {googleFont(text.fontFamily).weights.map(weight => <option key={weight} value={weight}>{WEIGHT_NAMES[weight]}</option>)}
          </select>
          <ChevronDown aria-hidden size={14} />
        </span>
        <FontSizeField points={toPoints(text.fontSize)} onChange={points => onChange({ fontSize: fromPoints(points) })} />
      </div>
      <div className="text-panel-pair">
        <div className="text-panel-field">
          <span aria-hidden>Line height</span>
          <ScrubNumber
            icon={<LetterGapIcon />}
            label="Line height, percent"
            title="Line height: drag sideways or type a value. Clear it for Auto."
            value={Math.round(text.lineHeight * 100)}
            min={80}
            max={200}
            emptyValue={AUTO_LINE_HEIGHT * 100}
            perPixel={PERCENT_PER_PIXEL}
            format={value => (value === AUTO_LINE_HEIGHT * 100 ? 'Auto' : `${value}%`)}
            onChange={percent => onChange({ lineHeight: percent / 100 })}
          />
        </div>
        <div className="text-panel-field">
          <span aria-hidden>Letter spacing</span>
          <ScrubNumber
            icon={<LetterGapIcon isSideways />}
            label="Letter spacing, percent"
            title="Letter spacing: drag sideways or type a value"
            value={Math.round(text.letterSpacing * 100)}
            min={-10}
            max={40}
            perPixel={PERCENT_PER_PIXEL}
            format={value => `${value}%`}
            onChange={percent => onChange({ letterSpacing: percent / 100 })}
          />
        </div>
      </div>
      <div className="text-panel-field">
        <span aria-hidden>Alignment</span>
        <div className="text-panel-pair">
          <Segmented
            label="Text alignment"
            value={text.align}
            options={[
              { value: 'left', name: 'Align left', icon: <AlignLeft aria-hidden size={16} /> },
              { value: 'center', name: 'Align centre', icon: <AlignCenter aria-hidden size={16} /> },
              { value: 'right', name: 'Align right', icon: <AlignRight aria-hidden size={16} /> },
            ]}
            onChange={align => onChange({ align })}
          />
          <Segmented
            label="Position on the page"
            value={placement}
            options={[
              { value: 'top', name: 'Top of the page', icon: <ArrowUpToLine aria-hidden size={16} /> },
              { value: 'middle', name: 'Middle of the page', icon: <FoldVertical aria-hidden size={16} /> },
              { value: 'bottom', name: 'Bottom of the page', icon: <ArrowDownToLine aria-hidden size={16} /> },
            ]}
            onChange={onPlace}
          />
        </div>
      </div>
      <div className="text-panel-field">
        <span aria-hidden>Colour</span>
        <ColorField color={text.color} onChange={color => onChange({ color })} />
      </div>
    </section>
  );
}

/** A swatch that opens the colour picker, and its hex code to type or paste over. */
function ColorField({ color, onChange }: { color: string; onChange: (color: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const apply = (value: string) => {
    const typed = parseHexColor(value);
    if (typed && typed !== color) onChange(typed);
  };
  const commit = () => {
    if (draft !== null) apply(draft);
    setDraft(null); // Anything that isn't a colour goes back to the current one.
  };
  return (
    <div className="tile-color">
      <input type="color" aria-label="Text colour" title="Pick a colour" value={color} onChange={event => { setDraft(null); onChange(event.target.value); }} />
      <input
        type="text"
        aria-label="Text colour, hex code"
        title="Hex code"
        autoComplete="off"
        spellCheck={false}
        value={draft ?? color.slice(1).toUpperCase()}
        onFocus={event => event.currentTarget.select()}
        onChange={event => {
          setDraft(event.target.value);
          // Six digits are complete, so they show at once; three could still be on their way to six.
          if (event.target.value.trim().replace('#', '').length === 6) apply(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape' && draft !== null) { event.stopPropagation(); setDraft(null); }
        }}
      />
    </div>
  );
}

/** A letter between two lines: above and below for line height, either side for letter spacing. */
function LetterGapIcon({ isSideways = false }: { isSideways?: boolean }) {
  return (
    <svg aria-hidden width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round">
      <path d={isSideways ? 'M2 2.5v11M14 2.5v11' : 'M2.5 2h11M2.5 14h11'} />
      <path d="M5.5 11 8 5l2.5 6M6.3 9.2h3.4" />
    </svg>
  );
}

/** How many fonts the picker lists at once; searching narrows it down. */
const FONT_LIST_LIMIT = 50;

/** The font button and its searchable menu of Google Fonts. */
function FontPicker({ family, onChange }: { family: string; onChange: (font: GoogleFont) => void }) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const fonts = searchFonts(query, FONT_LIST_LIMIT);

  function choose(font: GoogleFont | undefined) {
    if (!font) return;
    onChange(font);
    popoverRef.current!.hidePopover();
  }

  function moveTo(index: number) {
    setActiveIndex(index);
    listRef.current!.children[index]?.scrollIntoView({ block: 'nearest' });
  }

  return (
    <>
      <button ref={triggerRef} type="button" className="panel-select" aria-label={`Font: ${family}`} title="Font" popoverTarget={id}>
        <span>{family}</span><ChevronDown aria-hidden size={14} />
      </button>
      <div
        id={id}
        ref={popoverRef}
        data-menu="fonts"
        popover="auto"
        className="tile-popover"
        aria-label="Fonts"
        onBeforeToggle={event => {
          if (event.newState !== 'open') return;
          placeBelow(event.currentTarget, triggerRef.current);
          setQuery('');
          setActiveIndex(Math.max(0, searchFonts('', FONT_LIST_LIMIT).findIndex(font => font.family === family)));
        }}
        onToggle={event => {
          if (event.newState !== 'open') return;
          inputRef.current!.focus();
          moveTo(activeIndex);
        }}
      >
        <input
          ref={inputRef}
          className="font-search"
          type="text"
          role="combobox"
          aria-label="Search Google Fonts"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={fonts[activeIndex] && `${id}-${activeIndex}`}
          placeholder="Search Google Fonts"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={event => { setQuery(event.target.value); setActiveIndex(0); listRef.current!.scrollTop = 0; }}
          onKeyDown={event => {
            event.stopPropagation(); // The field keeps its own undo, and the page its shortcuts.
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (fonts.length) moveTo((activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + fonts.length) % fonts.length);
            } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              choose(fonts[activeIndex]);
            }
          }}
        />
        <div ref={listRef} id={`${id}-list`} className="font-list" role="listbox" aria-label="Fonts">
          {fonts.map((font, index) => (
            <div
              key={font.family}
              id={`${id}-${index}`}
              className="font-option"
              role="option"
              aria-selected={font.family === family}
              data-active={index === activeIndex}
              onPointerMove={() => setActiveIndex(index)}
              onClick={() => choose(font)}
            >
              {font.family}{font.family === family && <Check aria-hidden size={14} />}
            </div>
          ))}
        </div>
        {fonts.length === 0 && <p className="tile-panel-hint" role="status">No fonts match “{query}”.</p>}
      </div>
    </>
  );
}

/**
 * Follows a sideways drag that starts with this press, reporting how far it has gone.
 * A press that doesn't move is a click, and gets `onPress`; a drag never also clicks.
 */
function startScrub(event: ReactPointerEvent<HTMLElement>, { onScrub, onEnd, onPress }: { onScrub: (dx: number) => void; onEnd?: () => void; onPress?: () => void }) {
  if (event.button !== 0) return;
  const field = event.currentTarget;
  const { clientX: startX, pointerId } = event;
  let isScrubbing = false;
  const onMove = (move: PointerEvent) => {
    if (move.pointerId !== pointerId) return;
    const dx = move.clientX - startX;
    if (!isScrubbing) {
      if (Math.abs(dx) < 3) return;
      isScrubbing = true;
      field.setPointerCapture(pointerId);
      field.dataset.scrubbing = 'true';
    }
    onScrub(dx);
  };
  const onRelease = (end: PointerEvent) => {
    if (end.pointerId !== pointerId) return;
    delete field.dataset.scrubbing;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onRelease);
    window.removeEventListener('pointercancel', onRelease);
    if (!isScrubbing) return onPress?.();
    onEnd?.();
    const cancelClick = (click: Event) => click.preventDefault();
    field.addEventListener('click', cancelClick);
    setTimeout(() => field.removeEventListener('click', cancelClick)); // Only the click this release itself makes.
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onRelease);
  window.addEventListener('pointercancel', onRelease);
}

/**
 * A number field that also scrubs: drag sideways to change it, or click to type (Enter or leaving the field commits).
 * A press that doesn't move focuses the field; once focused, clicks place the caret as usual.
 */
function ScrubNumber({ icon, label, title, value, min = 0, max, step = 1, emptyValue = 0, perPixel, unit, format = String, onChange }: {
  icon: ReactNode; label: string; title: string; value: number; min?: number; max: number; step?: number;
  /** What clearing the field, or typing something that isn't a number, sets. */
  emptyValue?: number;
  perPixel: number; unit?: string; format?: (value: number) => string; onChange: (value: number) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const set = (next: number) => onChange(clamp(Math.round(next / step) * step, min, max));
  const commit = () => {
    if (draft === null) return;
    const typed = parseFloat(draft.replace(',', '.'));
    set(Number.isNaN(typed) ? emptyValue : typed);
    setDraft(null);
  };
  function onPointerDown(event: ReactPointerEvent<HTMLSpanElement>) {
    const input = inputRef.current!;
    if (event.button !== 0 || document.activeElement === input) return;
    event.preventDefault();
    startScrub(event, { onScrub: dx => set(value + dx * perPixel), onPress: () => { input.focus(); input.select(); } });
  }
  return (
    <span className="scrub-number" onPointerDown={onPointerDown} title={title}>
      {icon}
      <input
        ref={inputRef}
        aria-label={label}
        type="text"
        autoComplete="off"
        value={draft ?? format(value)}
        onChange={event => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape' && draft !== null) { event.stopPropagation(); setDraft(null); }
          const direction = { ArrowUp: 1, ArrowDown: -1 }[event.key];
          if (direction) { event.preventDefault(); setDraft(null); set(value + direction * step); }
        }}
      />
      {unit && <span aria-hidden>{unit}</span>}
    </span>
  );
}

/** Icon choices, one at a time; `value` is null when none applies. */
function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T | null; options: { value: T; name: string; icon: ReactNode }[]; onChange: (value: T) => void;
}) {
  const checkedIndex = options.findIndex(option => option.value === value);
  return (
    // A radio group is one tab stop; arrow keys move the choice.
    <div
      className="tile-segmented"
      role="radiogroup"
      aria-label={label}
      onKeyDown={event => {
        const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        const index = (Math.max(checkedIndex, 0) + step + options.length) % options.length;
        onChange(options[index].value);
        (event.currentTarget.children[index] as HTMLElement).focus();
      }}
    >
      {options.map((option, index) => (
        <button key={option.value} type="button" role="radio" aria-label={option.name} title={option.name} aria-checked={index === checkedIndex} tabIndex={index === Math.max(checkedIndex, 0) ? 0 : -1} onClick={() => onChange(option.value)}>
          {option.icon}
        </button>
      ))}
    </div>
  );
}

/** Text size in points: type a number, step with the arrow keys, or pick a common size. Typing commits on Enter or leaving the field. */
function FontSizeField({ points, onChange }: { points: number; onChange: (points: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft) onChange(Number(draft));
    setDraft(null);
  };
  return (
    <div className="tile-size" title="Text size, pt">
      <input
        type="text"
        inputMode="numeric"
        aria-label="Text size, points"
        value={draft ?? points}
        onChange={event => setDraft(event.target.value.replace(/\D/g, ''))}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape' && draft !== null) { event.stopPropagation(); setDraft(null); }
          const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
          if (step) { event.preventDefault(); setDraft(null); onChange(points + step); }
        }}
      />
      {/* The native menu lies unseen over the chevron. */}
      <span className="tile-size-presets">
        <ChevronDown aria-hidden size={14} />
        <select aria-label="Common text sizes" value={points} onChange={event => onChange(Number(event.target.value))}>
          {!FONT_SIZE_PRESETS.includes(points) && <option value={points} hidden>{points}</option>}
          {FONT_SIZE_PRESETS.map(preset => <option key={preset} value={preset}>{preset}</option>)}
        </select>
      </span>
    </div>
  );
}
