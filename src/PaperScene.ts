// Page turning adapted from threejs-page-flip (MIT, see LICENSE-threejs-page-flip).
// Added: the flat sheet (the same eight leaves laid out as four strips), the
// sheet flip, and the cut / stack / fold sequence that turns it into the book.
import * as THREE from 'three';
import { CELL_COUNT, LEAF_COUNT, LEAVES_IN_READING_ORDER, STRIP_COUNT, stripIndexOfLeaf } from './imposition.ts';
import { ASSEMBLY_SECONDS, TURN_TO_FRONT_SECONDS, assemblyPoseAt } from './assemblyTimeline.ts';
import { createPaperMaterial, PAGE_HEIGHT, PAGE_WIDTH_INCHES, type PaperUniforms } from './paperMaterial.ts';

const { clamp, lerp } = THREE.MathUtils;
const smooth = (t: number) => (t = clamp(t, 0, 1), t * t * (3 - 2 * t));
const damp = (a: number, b: number, dt: number, seconds: number) => lerp(a, b, 1 - Math.exp(-dt / seconds));

const HALF_PAGE_HEIGHT = PAGE_HEIGHT / 2;
const SHEET_HEIGHT = PAGE_HEIGHT * STRIP_COUNT;
// The stacked strips are the book lying open at its centre spread.
const LEAVES_TURNED_WHEN_FLAT = STRIP_COUNT;
const CAMERA_FIELD_OF_VIEW_DEGREES = 31;
const GUIDE_LINE_SEGMENTS = 24; // Enough for the grid lines to follow the bending sheet.
/** How the paper feels, as tuned in DialKit. */
export const paperTuning = {
  // The sheet bends as it turns. Its edges trail while it speeds up (drag and inertia),
  // swing ahead as it slows down (inertia), then flutter out.
  bendPerTurnSpeed: 0.025,
  bendPerTurnAcceleration: 0.01,
  maxBend: 1,
  bendSpringStiffness: 110,
  bendSpringDamping: 6, // Underdamped, so the sheet flutters a little as it lands.
  // The turn itself is a critically damped spring: it eases in and out, which gives the bend time to show.
  flipSpringStiffness: 70,
  flipSpringStiffnessWhileDragging: 250,
  pageCurl: 0.83,
  pageTurnSpeed: 1,
  guideLineOpacity: 0.1,
  roughness: 0.48,
  skyLight: 1.8,
  sunLight: 2.6,
  shadowSoftness: 2,
  floorShadow: 0.1,
};
/** One moment of the "Make zine" animation (see assemblyTimeline.ts). Progress values run 0 → 1. */
export type AssemblyPose = {
  /** Gap between the cut strips, in sheet units. */
  gap: number;
  /** Per strip, top first: how far it has moved onto the stack. */
  stack: number[];
  /** Camera move from the sheet to the book framing. */
  zoom: number;
  /** Spine bulge and page ripple of the folded book. */
  fold: number;
  /** Per fold, in order: how far that page has turned to close the book on its front cover. */
  close: number[];
};
const CELL_TEXTURE_WIDTH = 1024;
const CELL_TEXTURE_HEIGHT = Math.round(CELL_TEXTURE_WIDTH * PAGE_HEIGHT);
const DAMPED_LEAF_FIELDS = [['angle', 'angleTarget', 0.09], ['arc', 'arcTarget', 0.1], ['direction', 'directionTarget', 0.13]] as const;

export type PaperSceneMode = 'sheet' | 'assembling' | 'book';
export type PaperSceneState = {
  mode: PaperSceneMode;
  isShowingBackOfSheet: boolean;
  isSheetAtRest: boolean;
  /** 0 = closed on the front cover, LEAF_COUNT = closed on the back cover. */
  leavesTurned: number;
  /** On-screen width of the tile the camera is zoomed onto, once it gets there. 0 when no tile is focused. */
  focusedTileWidthPixels: number;
};

type Leaf = {
  mesh: THREE.Mesh; uniforms: PaperUniforms; progress: number;
  angle: number; angleTarget: number; arc: number; arcTarget: number; direction: number; directionTarget: number;
};
type TurnGesture = {
  index: number; forward: boolean; startX: number; startY: number; base: number; target: number;
  moved: boolean; speed: number; held: boolean; pointerId: number;
};
type TurnAnimation = { from: number; to: number; start: number; duration: number; launch: number };
type SheetDrag = { pointerId: number; startX: number; baseAngle: number; moved: boolean };

/**
 * CSS pixels to a real inch. Browsers don't report it, so it is worked out from the screen's hardware pixels:
 * about 255 to the inch on a MacBook Pro, 96 on an ordinary monitor. Dividing by devicePixelRatio undoes browser zoom.
 * shortcut: other screens are up to a fifth off; add a "match this to a real card" setting when they matter.
 */
const pixelsPerInch = () => (devicePixelRatio >= 1.5 ? 255 : 96) / devicePixelRatio;

export class PaperScene {
  private mode: PaperSceneMode = 'sheet';
  private leavesTurned = LEAVES_TURNED_WHEN_FLAT;
  private animations = new Map<number, TurnAnimation>();
  private abort = new AbortController();
  private dirty = true;
  private moving = false;
  private previousTime = 0;
  private hover: number | null = null;
  private turnGesture: TurnGesture | null = null;
  private sheetDrag: SheetDrag | null = null;
  private suppressClickAfterDrag = false;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private lastStateKey = '';

  private flipAngle = 0;
  private flipAngleTarget = 0;
  private flipAngularVelocity = 0;
  /** Curl angle at the sheet's side edges while it is being turned over. 0 = flat. */
  private sheetBend = 0;
  private sheetBendVelocity = 0;
  private guideLineBend = 0;
  private guideLineRestPositions: number[] = [];
  private prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private stripGap = 0;
  /** 0 = perfectly flat sheet, 1 = the book's spine bulge and page ripple. */
  private bookness = 0;
  /** Per strip: 1 = at its place in the sheet, 0 = on the stack. */
  private strips = Array.from({ length: STRIP_COUNT }, () => ({ spread: 1 }));
  private viewHeight = 1;
  /** performance.now() time at which the assembly timeline's 0:00 plays. */
  private assemblyStartTime = 0;
  private sky = new THREE.HemisphereLight(0xffffff, 0x9ca79b);
  private sun = new THREE.DirectionalLight(0xffffff);
  private floorMaterial = new THREE.ShadowMaterial();
  private stageHeight = 1;
  private stageWidth = 1;
  /** The tile being edited: the camera zooms onto it and the sheet ignores the pointer. */
  private focus: { cellNumber: number; tileWidthPixels: number } | null = null;
  private cameraDistance = 1;

  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(CAMERA_FIELD_OF_VIEW_DEGREES, 1, 0.5, 40);
  private renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private canvas = this.renderer.domElement;
  private group = new THREE.Group();
  private guideLines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private cells: { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture }[];
  private leaves: Leaf[];
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private hit = new THREE.Vector3();
  private pointerNdc = new THREE.Vector2();
  private resizeObserver: ResizeObserver;

  constructor(private stage: HTMLElement, private onStateChange: (state: PaperSceneState) => void) {
    const renderer = this.renderer;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // No tone mapping: blank paper stays white and uploaded photos keep their colours.
    this.canvas.setAttribute('aria-hidden', 'true'); // Controls and the live region carry the meaning.
    stage.prepend(this.canvas);

    this.scene.add(this.group);
    this.scene.add(this.sky);
    const light = this.sun;
    light.position.set(-3.5, 1.3, 4.1);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    // Wide enough for the whole sheet, including mid-flip when it stands on edge.
    Object.assign(light.shadow.camera, { left: -2.6, right: 2.6, top: 2, bottom: -2, near: 1, far: 10 });
    light.shadow.bias = -0.0015; // Flat paper must not speckle itself with its own shadow.
    // No normal bias: it pushes turned-over leaves into their own shadow and darkens half the sheet.
    this.scene.add(light);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), this.floorMaterial);
    floor.position.z = -0.015;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    this.cells = Array.from({ length: CELL_COUNT }, () => {
      const canvas = document.createElement('canvas');
      canvas.width = CELL_TEXTURE_WIDTH;
      canvas.height = CELL_TEXTURE_HEIGHT;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = maxAnisotropy;
      return { canvas, texture };
    });
    this.cells.forEach((_, index) => this.paintCell(index + 1, (context, width) => { context.fillStyle = '#fff'; context.fillRect(0, 0, width, CELL_TEXTURE_HEIGHT); }));

    this.leaves = LEAVES_IN_READING_ORDER.map(({ frontCell, backCell }, index) => {
      const { material, depth, uniforms } = createPaperMaterial(this.cells[frontCell - 1].texture, this.cells[backCell - 1].texture);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, PAGE_HEIGHT, 64, 44), material);
      mesh.customDepthMaterial = depth;
      mesh.frustumCulled = false; // Vertex shader moves the page across the spine.
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      return { mesh, uniforms, progress: index < LEAVES_TURNED_WHEN_FLAT ? 1 : 0, angle: 0, angleTarget: 0, arc: 0, arcTarget: 0, direction: 1, directionTarget: 1 };
    });

    // Grid lines sit just above each side of the sheet, so they are never printed on a page.
    const guidePoints = this.guideLineRestPositions;
    for (const z of [0.003, -0.003]) {
      guidePoints.push(0, -SHEET_HEIGHT / 2, z, 0, SHEET_HEIGHT / 2, z);
      for (let cut = 1; cut < STRIP_COUNT; cut++) {
        const y = SHEET_HEIGHT / 2 - cut * PAGE_HEIGHT;
        for (let segment = 0; segment < GUIDE_LINE_SEGMENTS; segment++) {
          guidePoints.push(-1 + 2 * segment / GUIDE_LINE_SEGMENTS, y, z, -1 + 2 * (segment + 1) / GUIDE_LINE_SEGMENTS, y, z);
        }
      }
    }
    this.guideLines = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(guidePoints, 3)),
      new THREE.LineBasicMaterial({ color: 0x1c1c1a, transparent: true, opacity: paperTuning.guideLineOpacity }),
    );
    this.group.add(this.guideLines);
    this.applyPaperTuning();

    this.bindPointer();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(stage);
    this.resize();
    document.addEventListener('visibilitychange', () => this.updateLoop(), { signal: this.abort.signal });
    this.canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      this.renderer.setAnimationLoop(null);
      this.stopHold();
      this.turnGesture = null;
    }, { signal: this.abort.signal });
    this.canvas.addEventListener('webglcontextrestored', () => this.updateLoop(), { signal: this.abort.signal });
    this.updateLoop();
    this.emitStateIfChanged();
  }

  // ---- Public API ----

  /** Repaints a tile's paper. `paint` draws onto a canvas `width` pixels wide (the tile's full width). */
  paintCell(cellNumber: number, paint: (context: CanvasRenderingContext2D, width: number) => void) {
    const { canvas, texture } = this.cells[cellNumber - 1];
    paint(canvas.getContext('2d')!, canvas.width);
    texture.needsUpdate = true;
    this.dirty = true;
  }

  /**
   * Zooms the camera onto one tile of the flat sheet so it can be edited, or back out with null.
   */
  focusCell(cellNumber: number | null) {
    if (cellNumber === null || this.mode !== 'sheet') this.focus = null;
    else {
      this.sheetDrag = null;
      this.focus = { cellNumber, tileWidthPixels: 0 };
      this.updateFocusTarget();
    }
    this.dirty = true;
    this.emitStateIfChanged();
  }

  flipSheet() {
    if (this.mode !== 'sheet' || this.focus) return;
    let target = (Math.round(this.flipAngleTarget / Math.PI) + 1) * Math.PI;
    // Every press still changes the side it lands on, but the spin never runs more than a turn ahead of the sheet.
    const lead = target - this.flipAngle;
    if (Math.abs(lead) > 2 * Math.PI) target -= 2 * Math.PI * Math.sign(lead);
    this.flipAngleTarget = target;
  }

  /** Cuts the sheet into strips, stacks them, and folds the stack into the book. */
  makeZine() {
    if (this.mode !== 'sheet' || this.focus) return;
    if (this.prefersReducedMotion) return this.snapTo('book');
    this.mode = 'assembling';
    this.sheetDrag = null;
    // The stack must be front side up, so turn the sheet over first if needed.
    this.assemblyStartTime = performance.now() + (this.isShowingBackOfSheet ? TURN_TO_FRONT_SECONDS * 1000 : 0);
    this.flipAngleTarget = Math.round(this.flipAngleTarget / (2 * Math.PI)) * 2 * Math.PI;
    this.dirty = true;
  }

  private applyPaperTuning() {
    this.sky.intensity = paperTuning.skyLight;
    this.sun.intensity = paperTuning.sunLight;
    this.sun.shadow.radius = paperTuning.shadowSoftness;
    this.floorMaterial.opacity = paperTuning.floorShadow;
    for (const leaf of this.leaves) (leaf.mesh.material as THREE.MeshStandardMaterial).roughness = paperTuning.roughness;
    this.dirty = true;
  }

  /** A still copy of what the stage shows right now, to fade out over whatever comes next. */
  snapshot() {
    // Draw in the same task as the render: the WebGL buffer is cleared once the frame is shown.
    this.renderer.render(this.scene, this.camera);
    const still = document.createElement('canvas');
    still.width = this.canvas.width;
    still.height = this.canvas.height;
    still.style.cssText = this.canvas.style.cssText; // The same place on the page.
    still.getContext('2d')!.drawImage(this.canvas, 0, 0);
    return still;
  }

  /** Back to the flat, uncut sheet with every image intact. No animation. */
  editSheet() {
    this.snapTo('sheet');
  }

  turn(direction: number, holding = false, grabPoint = { x: 0.9, y: -0.25 }) {
    if (this.mode === 'sheet' || (this.turnGesture && !holding)) return false;
    const forward = direction > 0;
    const index = forward ? this.leavesTurned : this.leavesTurned - 1;
    const leaf = this.leaves[index];
    if (!leaf) return false;
    this.hover = null;
    leaf.directionTarget = forward ? 1 : -1;
    if (!holding) this.curve(leaf, grabPoint);
    else this.curve(leaf, { x: 0.9, y: this.leaves[this.turnGesture!.index].angleTarget * -1.5 });
    this.leavesTurned += forward ? 1 : -1;
    this.animate(index, Number(forward));
    return true;
  }

  /** Riffles to a place in the book, one leaf after another. Choosing another place on the way changes course. */
  goTo(leavesTurned: number, millisecondsPerLeaf = 115): void {
    this.stopHold();
    if (this.leavesTurned !== leavesTurned && this.turn(leavesTurned - this.leavesTurned)) {
      if (this.prefersReducedMotion) return this.goTo(leavesTurned); // Straight there.
      this.holdTimer = setTimeout(() => this.goTo(leavesTurned, millisecondsPerLeaf), millisecondsPerLeaf);
    }
  }

  /** Opens the front cover by itself, unless the reader has already moved on or prefers less motion. */
  openCover() {
    if (this.mode === 'book' && this.leavesTurned === 0 && !this.prefersReducedMotion) this.turn(1);
  }

  dispose() {
    this.stopHold();
    this.abort.abort();
    this.resizeObserver.disconnect();
    this.renderer.setAnimationLoop(null);
    this.scene.traverse(object => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose();
      mesh.customDepthMaterial?.dispose();
    });
    this.cells.forEach(cell => cell.texture.dispose());
    this.renderer.dispose();
    this.canvas.remove();
  }

  // ---- State ----

  private get isShowingBackOfSheet() {
    return Math.abs(Math.round(this.flipAngleTarget / Math.PI)) % 2 === 1;
  }

  private get pixelsPerUnit() {
    return this.stageHeight / this.viewHeight;
  }

  private emitStateIfChanged() {
    const state: PaperSceneState = {
      mode: this.mode,
      isShowingBackOfSheet: this.isShowingBackOfSheet,
      isSheetAtRest: this.mode === 'sheet' && !this.sheetDrag?.moved && Math.abs(this.flipAngle - this.flipAngleTarget) < 0.02 && Math.abs(this.sheetBend) < 0.08,
      leavesTurned: this.leavesTurned,
      focusedTileWidthPixels: this.focus?.tileWidthPixels ?? 0,
    };
    const stateKey = Object.values(state).join('|');
    if (stateKey === this.lastStateKey) return;
    this.lastStateKey = stateKey;
    this.onStateChange(state);
  }

  snapTo(mode: 'sheet' | 'book') {
    const isBook = mode === 'book';
    this.stopHold();
    const pointerId = this.turnGesture?.pointerId ?? this.sheetDrag?.pointerId;
    if (pointerId !== undefined && this.stage.hasPointerCapture(pointerId)) this.stage.releasePointerCapture(pointerId);
    this.turnGesture = null;
    this.sheetDrag = null;
    this.hover = null;
    this.animations.clear();
    this.mode = mode;
    this.leavesTurned = isBook ? 0 : LEAVES_TURNED_WHEN_FLAT;
    this.leaves.forEach((leaf, index) => {
      leaf.progress = index < this.leavesTurned ? 1 : 0;
      leaf.arc = leaf.arcTarget = 0;
      leaf.angle = leaf.angleTarget = 0;
    });
    this.strips.forEach(strip => { strip.spread = isBook ? 0 : 1; });
    this.stripGap = 0;
    this.bookness = isBook ? 1 : 0;
    this.flipAngle = this.flipAngleTarget = 0;
    this.flipAngularVelocity = this.sheetBend = this.sheetBendVelocity = 0;
    this.guideLines.material.opacity = isBook ? 0 : paperTuning.guideLineOpacity;
    this.viewHeight = this.viewHeightFor(mode);
    this.applyCamera();
    this.dirty = true;
    this.emitStateIfChanged();
  }

  // ---- Camera ----

  /** How far the book is closed on its front and back cover, 0 → 1. Only upright screens move the camera for it. */
  private get closedOnCovers() {
    if (this.camera.aspect >= 1) return { front: 0, back: 0 };
    return { front: smooth(1 - this.leaves[0].progress), back: smooth(this.leaves[LEAF_COUNT - 1].progress) };
  }

  /** World height visible at the paper's plane. The camera dollies to match it. */
  private viewHeightFor(mode: 'sheet' | 'book') {
    if (mode === 'sheet') return Math.max(SHEET_HEIGHT / 0.8, 2 / 0.86 / this.camera.aspect);
    const { front, back } = this.closedOnCovers;
    return Math.max(PAGE_HEIGHT / 0.5, lerp(2.35, 1.3, front + back) / this.camera.aspect); // Closed, it is one page wide.
  }

  private applyCamera() {
    this.cameraDistance = this.viewHeight / (2 * Math.tan(THREE.MathUtils.degToRad(CAMERA_FIELD_OF_VIEW_DEGREES) / 2));
    this.camera.updateProjectionMatrix();
  }

  private resize() {
    const { width, height, top } = this.stage.getBoundingClientRect();
    if (!width || !height) return;
    this.stageHeight = height;
    this.stageWidth = width;
    // The picture runs on behind the header and footer, so a page lifted past the stage isn't cut off.
    // The camera still frames the stage alone (this sets its aspect too).
    const app = this.stage.parentElement!.getBoundingClientRect();
    const above = top - app.top, canvasHeight = app.height;
    this.camera.setViewOffset(width, height, 0, -above, width, canvasHeight);
    this.renderer.setSize(width, canvasHeight, false);
    Object.assign(this.canvas.style, { top: `${-above}px`, height: `${canvasHeight}px` });
    if (this.focus) this.updateFocusTarget();
    else if (this.mode !== 'assembling') this.viewHeight = this.viewHeightFor(this.mode);
    this.applyCamera();
    // The HTML cell overlay sizes itself from this to sit exactly on the flat sheet.
    this.stage.style.setProperty('--pixels-per-sheet-unit', String(height / this.viewHeightFor('sheet')));
    this.stage.style.setProperty('--sheet-height', String(SHEET_HEIGHT));
    this.dirty = true;
  }

  /**
   * How large the editor shows the focused tile: its printed size in real inches, or smaller if that doesn't fit.
   * The camera stays put; the editor draws the tile itself and animates it from its place on the sheet.
   */
  private updateFocusTarget() {
    const focus = this.focus!;
    const margin = Math.min(40, this.stageWidth * 0.05);
    // The text panel sits above the bar on upright phones and tablets, else beside the page (264px, see .text-panel in styles.css).
    const isPanelBesidePage = !matchMedia('(max-width: 860px) and (orientation: portrait)').matches;
    focus.tileWidthPixels = Math.round(Math.max(120, Math.min(
      isPanelBesidePage ? this.stageWidth - 320 : this.stageWidth - margin * 2,
      (this.stageHeight - margin * 2) / PAGE_HEIGHT,
      PAGE_WIDTH_INCHES * pixelsPerInch(),
    )));
    this.emitStateIfChanged();
  }

  private updateLoop() {
    this.previousTime = 0;
    this.dirty = true;
    this.renderer.setAnimationLoop(!document.hidden && !this.renderer.getContext().isContextLost() ? time => this.frame(time) : null);
  }

  // ---- Pointer ----

  private point(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    this.ray.setFromCamera(this.pointerNdc, this.camera);
    this.ray.ray.intersectPlane(this.plane, this.hit);
    return { x: this.hit.x, y: this.hit.y };
  }

  private curve(leaf: Leaf, point: { x: number; y: number }) {
    // Pulling the upper/lower corner changes the fold axis continuously.
    leaf.angleTarget = clamp(-Math.atan2(point.y, Math.abs(point.x) + 0.15) * 0.48, -0.68, 0.68);
    leaf.arcTarget = paperTuning.pageCurl * (0.94 + Math.abs(point.y) * 0.08);
  }

  private bindPointer() {
    const listen = <K extends keyof HTMLElementEventMap>(type: K, handler: (event: HTMLElementEventMap[K]) => void, capture = false) =>
      this.stage.addEventListener(type, handler, { capture, signal: this.abort.signal });

    listen('pointerdown', event => {
      if (event.button !== 0 || this.focus) return;
      if (event.target instanceof Element && event.target.closest('[data-no-sheet-drag]')) return; // Buttons over the stage aren't drags.
      this.suppressClickAfterDrag = false;
      if (this.mode === 'sheet') {
        this.sheetDrag = { pointerId: event.pointerId, startX: event.clientX, baseAngle: this.flipAngle, moved: false };
        return;
      }
      if (this.mode !== 'book' || this.turnGesture) return;
      const point = this.point(event);
      if (Math.abs(point.x) > 1.08 || Math.abs(point.y) > HALF_PAGE_HEIGHT + 0.06) return;
      const forward = point.x >= 0;
      const index = forward ? this.leavesTurned : this.leavesTurned - 1;
      const leaf = this.leaves[index];
      if (!leaf) return;
      this.hover = null;
      this.animations.delete(index);
      this.curve(leaf, point);
      leaf.directionTarget = forward ? 1 : -1;
      this.turnGesture = { index, forward, startX: event.clientX, startY: event.clientY, base: leaf.progress, target: leaf.progress, moved: false, speed: 0, held: false, pointerId: event.pointerId };
      this.stage.setPointerCapture(event.pointerId);
      this.holdTimer = setTimeout(() => this.repeatHold(), 230);
      this.dirty = true;
    });

    listen('pointermove', event => {
      if (this.mode === 'sheet') {
        const drag = this.sheetDrag;
        if (!drag || drag.pointerId !== event.pointerId) return;
        const dx = event.clientX - drag.startX;
        if (!drag.moved && Math.abs(dx) > 6) {
          drag.moved = true;
          this.stage.setPointerCapture(event.pointerId);
        }
        // Dragging across the sheet's full width is one half turn.
        if (drag.moved) this.flipAngleTarget = drag.baseAngle + dx / (2 * this.pixelsPerUnit) * Math.PI;
        return;
      }
      if (this.mode !== 'book') return;
      const gesture = this.turnGesture;
      if (!gesture) {
        const point = this.point(event);
        const index = point.x >= 0 ? this.leavesTurned : this.leavesTurned - 1;
        this.hover = Math.abs(point.x) < 1.04 && Math.abs(point.y) < HALF_PAGE_HEIGHT + 0.02 && !this.animations.has(index) ? index : null;
        if (this.hover !== null && this.leaves[index]) this.curve(this.leaves[index], point);
        return;
      }
      if (gesture.pointerId !== event.pointerId) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (Math.hypot(dx, dy) > 6) {
        gesture.moved = true;
        this.stopHold();
      }
      if (gesture.held) return;
      gesture.target = clamp(gesture.base - dx / (this.pixelsPerUnit * 1.4), 0, 1);
      this.curve(this.leaves[gesture.index], this.point(event));
      this.dirty = true;
    });

    const release = (event: PointerEvent) => {
      const drag = this.sheetDrag;
      if (drag && drag.pointerId === event.pointerId) {
        this.endSheetDrag();
        return;
      }
      const gesture = this.turnGesture;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      this.stopHold();
      this.turnGesture = null;
      this.hover = null;
      if (this.stage.hasPointerCapture(event.pointerId)) this.stage.releasePointerCapture(event.pointerId);
      if (gesture.held) return;
      const displacement = gesture.forward ? gesture.target - gesture.base : gesture.base - gesture.target;
      const launch = gesture.forward ? gesture.speed : -gesture.speed;
      const commit = event.type !== 'pointercancel' && (!gesture.moved || displacement > 0.18 || launch > 0.7);
      const target = commit ? Number(gesture.forward) : Number(!gesture.forward);
      if (commit) this.leavesTurned += gesture.forward ? 1 : -1;
      this.animate(gesture.index, target, gesture.speed);
    };
    listen('pointerup', release);
    listen('pointercancel', release);
    listen('pointerleave', () => { this.hover = null; });
    listen('lostpointercapture', () => {
      if (this.sheetDrag) this.endSheetDrag();
      if (!this.turnGesture) return;
      const gesture = this.turnGesture;
      this.turnGesture = null;
      this.stopHold();
      if (!gesture.held) this.animate(gesture.index, Number(!gesture.forward), 0);
    });
    // A drag that ends over a cell must not also open that cell's file picker.
    listen('click', event => {
      if (!this.suppressClickAfterDrag) return;
      this.suppressClickAfterDrag = false;
      event.stopPropagation();
      event.preventDefault();
    }, true);
  }

  private endSheetDrag() {
    if (this.sheetDrag?.moved) {
      this.flipAngleTarget = Math.round(this.flipAngleTarget / Math.PI) * Math.PI;
      this.suppressClickAfterDrag = true;
      // Only the click that this release itself produces; a later keyboard activation must go through.
      setTimeout(() => { this.suppressClickAfterDrag = false; });
    }
    this.sheetDrag = null;
  }

  private repeatHold() {
    const gesture = this.turnGesture;
    if (!gesture || gesture.moved) return;
    gesture.held = true;
    this.turn(gesture.forward ? 1 : -1, true);
    if ((gesture.forward && this.leavesTurned < LEAF_COUNT) || (!gesture.forward && this.leavesTurned > 0)) {
      this.holdTimer = setTimeout(() => this.repeatHold(), Math.max(115, 240 / paperTuning.pageTurnSpeed));
    }
  }

  private stopHold() { clearTimeout(this.holdTimer); }

  private animate(index: number, target: number, velocity = 0) {
    const leaf = this.leaves[index];
    this.dirty = true;
    if (this.prefersReducedMotion) {
      this.animations.delete(index);
      leaf.progress = target;
      return;
    }
    const distance = Math.abs(target - leaf.progress);
    const duration = Math.max(0.22, 1.05 * Math.sqrt(distance)) / paperTuning.pageTurnSpeed;
    // Cubic Hermite interpolation carries drag velocity into the release,
    // then reaches the exact landing position without an end-frame snap.
    const launch = distance < 0.001 ? 0 : clamp(velocity * duration / (target - leaf.progress), 0, 2.3);
    this.animations.set(index, { from: leaf.progress, to: target, start: performance.now(), duration: duration * 1000, launch });
  }

  // ---- Frame ----

  /** Eases a value toward its target and notes whether anything is still moving. */
  private approach(current: number, target: number, dt: number, seconds: number) {
    if (Math.abs(current - target) <= 0.00005) return target;
    this.moving = true;
    return damp(current, target, dt, seconds);
  }

  /** Turns the sheet, and bends it: a second spring pulls the bend toward "edges trail the turn". */
  private updateSheetFlip(dt: number) {
    if (this.prefersReducedMotion && !this.sheetDrag?.moved && this.flipAngle !== this.flipAngleTarget) {
      this.flipAngle = this.flipAngleTarget;
      this.flipAngularVelocity = 0;
      this.moving = true;
    }
    const stiffness = this.sheetDrag?.moved ? paperTuning.flipSpringStiffnessWhileDragging : paperTuning.flipSpringStiffness;
    const flipAngularAcceleration = (this.flipAngleTarget - this.flipAngle) * stiffness - this.flipAngularVelocity * 2 * Math.sqrt(stiffness);
    this.flipAngularVelocity += flipAngularAcceleration * dt;
    this.flipAngle += this.flipAngularVelocity * dt;
    if (Math.abs(this.flipAngleTarget - this.flipAngle) < 0.0005 && Math.abs(this.flipAngularVelocity) < 0.005) {
      this.flipAngle = this.flipAngleTarget;
      this.flipAngularVelocity = 0;
    } else this.moving = true;

    const bendTarget = this.prefersReducedMotion ? 0
      : clamp(-this.flipAngularVelocity * paperTuning.bendPerTurnSpeed - flipAngularAcceleration * paperTuning.bendPerTurnAcceleration, -paperTuning.maxBend, paperTuning.maxBend);
    this.sheetBendVelocity += ((bendTarget - this.sheetBend) * paperTuning.bendSpringStiffness - this.sheetBendVelocity * paperTuning.bendSpringDamping) * dt;
    this.sheetBend += this.sheetBendVelocity * dt;
    if (bendTarget === 0 && Math.abs(this.sheetBend) < 0.0005 && Math.abs(this.sheetBendVelocity) < 0.005) {
      this.sheetBend = this.sheetBendVelocity = 0;
    } else this.moving = true;
    if (this.sheetBend === this.guideLineBend) return;
    this.guideLineBend = this.sheetBend;
    // Same curve as the paper shader: each half curls about the centre fold, in opposite directions.
    const positions = this.guideLines.geometry.attributes.position;
    for (let index = 0; index < positions.count; index++) {
      const x = this.guideLineRestPositions[index * 3];
      const angle = Math.abs(x) * this.sheetBend;
      const isFlat = Math.abs(angle) < 0.0001;
      positions.setX(index, x * (isFlat ? 1 : Math.sin(angle) / angle));
      positions.setZ(index, this.guideLineRestPositions[index * 3 + 2] - x * (isFlat ? 0 : (1 - Math.cos(angle)) / angle));
    }
    positions.needsUpdate = true;
  }

  private frame(time: number) {
    const dt = this.previousTime ? Math.min((time - this.previousTime) / 1000, 0.05) : 1 / 60;
    this.previousTime = time;
    this.moving = this.animations.size > 0 || Boolean(this.turnGesture);
    const count = LEAF_COUNT;

    for (const [index, animation] of this.animations) {
      const t = clamp((time - animation.start) / animation.duration, 0, 1);
      const curve = (t ** 3 - 2 * t ** 2 + t) * animation.launch + smooth(t);
      this.leaves[index].progress = lerp(animation.from, animation.to, curve);
      if (t >= 1) { this.animations.delete(index); this.dirty = true; }
    }
    if (this.turnGesture && !this.turnGesture.held) {
      const leaf = this.leaves[this.turnGesture.index];
      const next = damp(leaf.progress, this.turnGesture.target, dt, 0.12);
      this.turnGesture.speed = (next - leaf.progress) / dt;
      leaf.progress = next;
    }

    this.updateSheetFlip(dt);
    const assemblySeconds = Math.max(0, (time - this.assemblyStartTime) / 1000);
    const pose = this.mode === 'assembling' ? assemblyPoseAt(assemblySeconds) : null;
    if (pose) {
      this.stripGap = pose.gap;
      this.bookness = pose.fold;
      this.strips.forEach((strip, index) => { strip.spread = 1 - pose.stack[index]; });
      this.leavesTurned = LEAVES_TURNED_WHEN_FLAT - pose.close.filter(turned => turned > 0).length;
    }
    const guideLineMaterial = this.guideLines.material;
    guideLineMaterial.opacity = this.approach(guideLineMaterial.opacity, this.mode === 'sheet' ? paperTuning.guideLineOpacity : 0, dt, 0.1);
    const previousViewHeight = this.viewHeight;
    if (pose) this.viewHeight = lerp(this.viewHeightFor('sheet'), this.viewHeightFor('book'), pose.zoom);
    else if (this.mode === 'sheet') this.viewHeight = this.approach(this.viewHeight, this.viewHeightFor('sheet'), dt, 0.1);
    else this.viewHeight = this.viewHeightFor('book');
    if (this.viewHeight !== previousViewHeight) this.applyCamera();
    // A closed book is all on one side of the spine; the camera follows it there.
    const { front, back } = this.closedOnCovers;
    this.camera.position.x = this.mode === 'sheet' ? 0 : (front - back) / 2;

    this.group.rotation.y = this.flipAngle;
    // Raise the sheet while it turns so its far edge clears the surface it lies on.
    // A bent edge dips by up to half the bend angle, so lift by that much more.
    this.group.position.z = Math.abs(Math.sin(this.flipAngle)) * 1.02 + Math.abs(this.sheetBend) * 0.5;
    // The camera rises with it, so the turning sheet stays inside the view.
    this.camera.position.z = this.cameraDistance + this.group.position.z;

    // While any strip is still out of the pile, each strip floats a layer above the one before it,
    // so strip 1 slides in at the bottom and strip 4 lands on top.
    const stackLayering = this.mode === 'assembling' ? Math.max(...this.strips.map(strip => strip.spread)) : 0;
    for (let i = 0; i < count; i++) {
      const leaf = this.leaves[i];
      const closing = pose && i < LEAVES_TURNED_WHEN_FLAT ? pose.close[LEAVES_TURNED_WHEN_FLAT - 1 - i] : undefined;
      if (closing !== undefined) {
        // Each fold turns a page back over the spine with a plain, centred curl.
        leaf.progress = 1 - closing;
        leaf.direction = leaf.directionTarget = closing > 0 ? -1 : 1;
        leaf.arc = leaf.arcTarget = paperTuning.pageCurl * 0.94;
        leaf.angle = leaf.angleTarget = 0;
      } else if (!this.animations.has(i) && this.turnGesture?.index !== i) {
        let rest = i < this.leavesTurned ? 1 : 0;
        if (i === this.hover) rest += (i < this.leavesTurned ? -1 : 1) * 0.025;
        // Keep resting sheets in their pile. Lifting the previous page while
        // its replacement lands lets the old print pierce the new surface.
        if (Math.abs(leaf.progress - rest) > 0.00005) { leaf.progress = damp(leaf.progress, rest, dt, 0.28); this.moving = true; }
        else leaf.progress = rest;
      }
      for (const [field, targetField, seconds] of DAMPED_LEAF_FIELDS) leaf[field] = this.approach(leaf[field], leaf[targetField], dt, seconds);
      const p = leaf.progress;
      const angle = leaf.angle;
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const curlLength = 1 - HALF_PAGE_HEIGHT * Math.sin(Math.abs(angle));
      const curlStart = 1 - curlLength;
      const bend = Math.sin(p * Math.PI) * Math.PI * leaf.arc;
      const edgeDistance = Math.max(0, cos + sin * (HALF_PAGE_HEIGHT * Math.sign(sin)) - curlStart);
      const cornerAngle = edgeDistance / curlLength * bend;
      const rotation = p * Math.PI + leaf.direction * edgeDistance * (Math.abs(cornerAngle) < 0.0001 ? 0 : (1 - Math.cos(cornerAngle)) / cornerAngle) * 0.5;
      const u = leaf.uniforms;
      u.uProgress.value = p;
      u.uDirection.value = leaf.direction;
      // The sign keeps both halves bending the same way round whichever way the leaf last turned.
      u.uBend.value = bend + this.sheetBend * (leaf.direction < 0 ? -1 : 1);
      u.uLift.value = this.bookness * (0.31 + 0.69 * lerp((count - 1 - i) / (count - 1), i / (count - 1), p));
      u.uCurl.value.set(curlStart, curlLength);
      u.uFold.value.set(cos, sin);
      u.uRotation.value.set(Math.cos(rotation), Math.sin(rotation));

      const stripIndex = stripIndexOfLeaf(i);
      const spread = this.strips[stripIndex].spread;
      leaf.mesh.position.y = (1.5 - stripIndex) * (PAGE_HEIGHT + this.stripGap) * spread;
      // A small hop stays under the next layer up, so a moving strip never passes over a later one.
      const hop = Math.sin(spread * Math.PI) * 0.015 + stripIndex * 0.03 * stackLayering;
      leaf.mesh.position.z = lerp(count - 1 - i, i, p) * 0.00015 + hop;
      const depth = i < this.leavesTurned ? this.leavesTurned - 1 - i : i - this.leavesTurned;
      leaf.mesh.castShadow = this.mode !== 'book' || depth < 3 || this.animations.has(i);
      leaf.mesh.renderOrder = depth;
    }

    if (pose) {
      this.moving = true;
      // The last pose is the closed book, so it hands over without a jump.
      if (assemblySeconds >= ASSEMBLY_SECONDS) this.mode = 'book';
    }

    this.emitStateIfChanged();
    if (this.moving || this.dirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
    }
  }
}
