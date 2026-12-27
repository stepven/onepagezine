import { QuestionMark } from 'lucide-react';
import { LOOP_SECONDS, STEP_STARTS } from './howItWorksTimeline.ts';
import picture from './how-it-works.svg?raw'; // Built by `npm run animation`.

const STEPS = [
  { at: STEP_STARTS.addPhotos, caption: 'Add a photo to each page' },
  { at: STEP_STARTS.fillBack, caption: 'Flip over, fill the back too' },
  { at: STEP_STARTS.print, caption: 'Print on US Letter paper', detail: '8.5 × 11 in, both sides, at 100% scale. Flip on the long edge.' },
  { at: STEP_STARTS.cutAndStack, caption: 'Cut 4 strips and stack them' },
  { at: STEP_STARTS.foldAndFlip, caption: 'Fold in half and flip through' },
];

/** Shows each caption only during its step. CSS like the picture's own, so the two start together whenever the popover opens. */
const captionKeyframes = STEPS.map(({ at }, index) => {
  const percent = (seconds: number) => `${(seconds / LOOP_SECONDS * 100).toFixed(3)}%`;
  const end = STEPS[index + 1]?.at ?? LOOP_SECONDS;
  return `@keyframes how-it-works-step-${index + 1} {
    0%, ${percent(at)} { opacity: 0; translate: 0 6px; }
    ${percent(at + 0.3)}, ${percent(end - 0.2)} { opacity: 1; translate: 0 0; }
    ${percent(end)}, 100% { opacity: 0; translate: 0 0; }
  }`;
}).join('\n');

/** The "?" button and the popover it opens: the zine steps, shown one at a time. */
export function HowItWorks() {
  return (
    <>
      <button type="button" className="help-button" popoverTarget="how-it-works" aria-label="How it works">
        <QuestionMark aria-hidden size={16} />
      </button>
      <div id="how-it-works" popover="auto" className="how-it-works" role="dialog" aria-labelledby="how-it-works-title">
        <style>{captionKeyframes}</style>
        <h2 id="how-it-works-title">How it works</h2>
        <div className="how-it-works-picture" aria-hidden dangerouslySetInnerHTML={{ __html: picture }} />
        <ol>
          {STEPS.map(({ caption, detail }, index) => (
            <li key={caption} style={{ animationName: `how-it-works-step-${index + 1}`, animationDuration: `${LOOP_SECONDS}s` }}>
              <span className="how-it-works-step">{index + 1}</span>
              <div>
                <strong>{caption}</strong>
                {detail && <p>{detail}</p>}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
