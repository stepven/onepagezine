# 002 — Make the view toggle spammable and interruptible

- **Status**: DONE (2026-12-22)
- **Commit**: n/a (not a git repository)
- **Severity**: HIGH
- **Category**: Interruptibility (4)
- **Scope**: `src/App.tsx`, `src/TileEditor.tsx`

## Problem

- Presses while the editor was closing were ignored: `leave()` returned early until the 520ms morph landed.
- A press while it was opening cancelled the morph first, so the page snapped to full size before heading back.
- The label only changed once the editor had gone, and opening moved keyboard focus off the toggle.

## What changed

- `App` owns the direction (`isEditorClosing`); the toggle, Esc and Make zine only set it. The label follows it at once.
- `morph()` reads every element's on-screen look before cancelling, and starts the new motion from there. Timing is
  unchanged: 520ms, `cubic-bezier(0.2, 0, 0, 1)`; 0ms with reduced motion.
- An interrupted morph resolves `false`, so only one that lands unmounts the editor.
- Turning back also calls off a pending Make zine. Focus stays on the toggle when it opened the editor.

## Feel check

Press the toggle quickly, and once mid-flight at 10% speed (DevTools, Animations): the page turns around where it is,
with no snap to either end, and the toggle's label always names the opposite of where the page is heading.
