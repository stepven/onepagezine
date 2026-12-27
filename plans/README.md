# Animation plans

Written by `improve-animations`. Each plan is self-contained; run them in order.

| # | Plan | Severity | Status |
| --- | --- | --- | --- |
| 001 | [Make the sheet flip spammable and interruptible](001-spammable-sheet-flip.md) | HIGH | DONE |
| 002 | [Make the view toggle spammable and interruptible](002-spammable-view-toggle.md) | HIGH | DONE |

## Order and dependencies

1. **001**: no dependencies.
2. **002**: no dependencies.

## Missed opportunities (not yet planned)

- **Turn the flip icon with each press.** Rotate the `RefreshCw` icon 180° per press, cumulatively, with
  `transition: rotate 500ms cubic-bezier(0.2, 0, 0, 1)` so rapid presses retarget instead of restarting. It ties the
  press to the motion. Needs a press counter in `src/App.tsx`; apply after 001.
