# 001 — Make the sheet flip spammable and interruptible

- **Status**: DONE (2026-12-21)
- **Commit**: n/a (not a git repository; written 2026-12-21 against the working tree)
- **Severity**: HIGH
- **Category**: Interruptibility (4), Purpose & frequency (1)
- **Estimated scope**: 3 files, ~20 lines changed

## Problem

The flip itself is already a critically damped spring that retargets mid-flight and carries its velocity, so the
*engine* is interruptible. What breaks it is the button, and one detail of the drag:

1. **The flip button disappears and goes dead for the whole flip.** It is rendered *inside* the sheet overlay, and
   that overlay is faded out, made click-through and made `inert` whenever the sheet is not at rest:

   ```tsx
   /* src/App.tsx:295 — current */
   <div className="sheet-overlay" hidden={mode !== 'sheet'} data-at-rest={isSheetAtRest} inert={!isSheetAtRest || editingCell !== null}>
   ```
   ```tsx
   /* src/App.tsx:331-339 — current (last child of .sheet-overlay) */
             <button
               type="button"
               className="button button-icon sheet-flip"
               aria-label={`Flip to ${isShowingBackOfSheet ? 'front' : 'back'}`}
               title={`Flip to ${isShowingBackOfSheet ? 'front' : 'back'} (F)`}
               onClick={() => sceneRef.current?.flipSheet()}
             >
               <RefreshCw aria-hidden size={16} />
             </button>
           </div>
   ```
   ```css
   /* src/styles.css:149-150 — current */
   .sheet-flip { position: absolute; top: calc(100% + var(--space-4)); left: 50%; translate: -50% 0; }
   .sheet-overlay[data-at-rest='false'] { opacity: 0; pointer-events: none; transition-duration: 60ms; }
   ```
   Result: a second click during a flip is impossible, and `inert` also throws keyboard focus off the button, so
   pressing Space/Enter repeatedly stops working after the first press.

2. **Pressing the button can start a sheet drag.** The stage listens for `pointerdown` in the capture phase and starts
   a sheet drag for *any* press in sheet mode, including presses on the flip button. A click with a few pixels of
   mouse jitter (likely when spamming) becomes a drag, which rounds the angle instead of flipping and swallows the click:

   ```ts
   /* src/PaperScene.ts:443-449 — current */
   listen('pointerdown', event => {
     if (event.button !== 0 || this.focus) return;
     this.suppressClickAfterDrag = false;
     if (this.mode === 'sheet') {
       this.sheetDrag = { pointerId: event.pointerId, startX: event.clientX, baseAngle: this.flipAngleTarget, moved: false };
       return;
     }
   ```

3. **Grabbing the sheet mid-flip snaps it to where it was going.** The drag's `baseAngle` is the flip *target*, not
   where the sheet visually is, so catching a spinning sheet jumps it to the destination instead of stopping it under
   the pointer (same line as above: `baseAngle: this.flipAngleTarget`).

4. **Spamming has no ceiling.** Each press adds half a turn to the target (`src/PaperScene.ts:247-250`), so ten quick
   presses queue five full spins that the spring then whips through:

   ```ts
   /* src/PaperScene.ts:247-250 — current */
   flipSheet() {
     if (this.mode !== 'sheet' || this.focus) return;
     this.flipAngleTarget = (Math.round(this.flipAngleTarget / Math.PI) + 1) * Math.PI;
   }
   ```

## Target

- The flip button stays visible, clickable and focused throughout a flip. Every press (click, Space, Enter, or the
  F key) counts.
- Each press changes which side the sheet will land on (odd number of presses → other side), and the spin never runs
  more than one full turn ahead of the sheet.
- Pressing the button never starts a sheet drag.
- Grabbing the sheet mid-flip catches it where it is; releasing settles to the nearest side as today.
- The page labels and cell targets (the rest of `.sheet-overlay`) still hide during a flip: they describe one side
  and are only correct at rest. Leave that behaviour alone.
- The spring itself is unchanged: `flipSpringStiffness: 70`, critically damped (`src/PaperScene.ts:29`, `:586-591`).

## Repo conventions to follow

- Plain CSS in `src/styles.css` with tokens (`--space-*`); the sheet's on-screen size comes from
  `--pixels-per-sheet-unit`, set by `PaperScene` on the stage. The sheet is 2 units wide and 2.828571 units tall,
  exemplar `src/styles.css:141-147` (`.sheet-overlay`).
- Scene behaviour lives in `src/PaperScene.ts`; the UI only calls `sceneRef.current?.flipSheet()`.
- Comments explain *why*, in one line.

## Steps

1. **Move the button out of the overlay.** In `src/App.tsx`, cut the `<button … className="button button-icon sheet-flip" …>`
   element (currently the last child of `.sheet-overlay`) and paste it directly *after* the overlay's closing `</div>`,
   as a sibling inside `.stage`. Give it its own visibility and a marker attribute so the scene ignores presses on it:

   ```tsx
   <button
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
   ```

2. **Position it under the sheet from the stage, not the overlay.** In `src/styles.css`, replace the `.sheet-flip`
   rule with (half the sheet height is 1.4142855 units):

   ```css
   /* Centred just under the sheet. Outside the overlay, so it stays usable while the sheet flips. */
   .sheet-flip {
     position: absolute; left: 50%; translate: -50% 0;
     top: calc(50% + var(--pixels-per-sheet-unit) * 1.4142855px + var(--space-4));
   }
   ```

3. **Don't start a sheet drag from the button.** In `src/PaperScene.ts`, in the `pointerdown` listener in
   `bindPointer()`, add one line right after `if (event.button !== 0 || this.focus) return;`:

   ```ts
   if (event.target instanceof Element && event.target.closest('[data-no-sheet-drag]')) return; // Buttons over the stage aren't drags.
   ```

4. **Catch the sheet where it is.** Same listener, change `baseAngle: this.flipAngleTarget` to
   `baseAngle: this.flipAngle`. Nothing else in the drag changes: on release `endSheetDrag()` already rounds the
   target to the nearest side (`src/PaperScene.ts:541-547`).

5. **Cap how far a spin can run ahead.** Replace `flipSheet()` in `src/PaperScene.ts` with:

   ```ts
   flipSheet() {
     if (this.mode !== 'sheet' || this.focus) return;
     let target = (Math.round(this.flipAngleTarget / Math.PI) + 1) * Math.PI;
     // Every press still changes the side it lands on, but the spin never runs more than a turn ahead of the sheet.
     const lead = target - this.flipAngle;
     if (Math.abs(lead) > 2 * Math.PI) target -= 2 * Math.PI * Math.sign(lead);
     this.flipAngleTarget = target;
   }
   ```

## Boundaries

- Do NOT change the spring constants (`flipSpringStiffness`, `flipSpringStiffnessWhileDragging`) or `updateSheetFlip`.
- Do NOT change `.sheet-overlay`'s at-rest fade or its `inert`; only the button leaves it.
- Do NOT touch `makeZine`, the book mode, the tile editor or `TileEditor.tsx`.
- Do NOT add dependencies or new tokens.
- If any quoted "current" code doesn't match what you find, STOP and report instead of improvising.

## Verification

- **Mechanical**: from `mini-flipbook/`, `npx tsc --noEmit -p .` (no output), `node --test src/*.test.ts`
  (all pass), `npx vite build` (builds; delete `dist/` afterwards).
- **Feel check** (`npm run dev`, desktop width):
  - Click the flip button 5 times as fast as you can: the button never fades or moves, every click is felt, the
    sheet speeds up rather than restarting, and it lands on the **back** (odd count). Repeat with 4 clicks: lands on
    the front.
  - Spam 20 clicks: the sheet never spins more than about one extra turn; it does not whip through many rotations.
  - Tab to the flip button and press Space repeatedly: focus stays on the button the whole time (the focus ring never
    disappears) and each press counts. Same with the F key.
  - Mid-flip, press and drag the sheet: it stops under the pointer instead of jumping to where it was heading;
    release and it settles to the nearest side.
  - Click the flip button with a slightly shaky press: it still flips (no drag).
  - The page labels still hide during the flip and reappear for the new side when it settles.
  - The flip is a JS spring, so the DevTools Animations panel can't slow it; to inspect it in slow motion,
    temporarily lower `flipSpringStiffness` to 8 in `paperTuning`, check, then restore 70.
  - With `prefers-reduced-motion: reduce` (DevTools → Rendering), the sheet still turns (the side change needs it)
    but without the bend; the button behaves identically.
- **Done when**: the button stays visible and focused through any number of presses, each press toggles the landing
  side, the lead never exceeds one turn, and catching the sheet mid-flip holds it under the pointer.
