// The "Make zine" animation as a timeline of clips, tuned in DialKit. Times are in seconds.
import type { AssemblyPose } from './PaperScene.ts';

/** How long the sheet takes to turn front side up before the timeline starts, when it lies back side up. */
export const TURN_TO_FRONT_SECONDS = 1;

/** CSS-style cubic-bezier control points: x1, y1, x2, y2. */
type Ease = [number, number, number, number];
type Clip = { at: number; duration: number; ease: Ease; from: number; to: number };

const TURN: Ease = [0.45, 0, 0.55, 1]; // A page turn eases in and out.
const CUT: Ease = [0.09, 0.51, 0.54, 2]; // Overshoots, so the strips spring apart past the gap and settle back.
const STACK: Ease = [0.08, 0.54, 0.36, 0.89]; // Quick slide that eases off before the strip lands.

const progressClip = (at: number, duration: number, ease: Ease): Clip => ({ at, duration, ease, from: 0, to: 1 });

const ASSEMBLY_CLIPS = {
  cut: { at: 0, duration: 0.8, ease: CUT, from: 0, to: 0.05 },
  stack: [
    progressClip(0.45, 0.5, STACK),
    progressClip(0.55, 0.5, STACK),
    progressClip(0.64, 0.5, STACK),
    progressClip(0.75, 0.5, STACK),
  ],
  zoom: progressClip(1.28, 0.9, [0.3, 0.76, 0.6, 1.06]),
  fold: progressClip(1.34, 0.7, [0.58, 0.9, 0.68, 0.86]),
  close: [
    progressClip(1.19, 1.05, TURN),
    progressClip(1.23, 1.05, TURN),
    progressClip(1.28, 1.05, TURN),
    progressClip(1.29, 1.05, TURN),
  ],
} satisfies Record<string, Clip | Clip[]>;

/** The book is finished, and can be paged through, once its last clip ends. */
export const ASSEMBLY_SECONDS = Math.max(...Object.values(ASSEMBLY_CLIPS).flat().map(clip => clip.at + clip.duration));

/** Same curve as CSS cubic-bezier(): solves x(s) = progress for s, then returns y(s). */
export function cubicBezier([x1, y1, x2, y2]: Ease, progress: number) {
  const coordinate = (s: number, p1: number, p2: number) => 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s ** 2 * p2 + s ** 3;
  // x(s) only rises (x1 and x2 lie within 0..1), so bisection always finds it.
  let low = 0, high = 1, s = progress;
  for (let step = 0; step < 30; step++) {
    if (coordinate(s, x1, x2) < progress) low = s; else high = s;
    s = (low + high) / 2;
  }
  return coordinate(s, y1, y2);
}

function valueAt(clip: Clip, seconds: number) {
  const progress = Math.min(Math.max((seconds - clip.at) / clip.duration, 0), 1);
  return clip.from + (clip.to - clip.from) * cubicBezier(clip.ease, progress);
}

export function assemblyPoseAt(seconds: number): AssemblyPose {
  const { cut, stack, zoom, fold, close } = ASSEMBLY_CLIPS;
  return {
    gap: valueAt(cut, seconds),
    stack: stack.map(clip => valueAt(clip, seconds)),
    zoom: valueAt(zoom, seconds),
    fold: valueAt(fold, seconds),
    close: close.map(clip => valueAt(clip, seconds)),
  };
}
