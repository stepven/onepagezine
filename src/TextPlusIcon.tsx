import { useId, type SVGProps } from 'react';
import type { TextPlusIconSettings } from './textPlusIconSchema.ts';
import { TEXT_PLUS_ICON } from './textPlusIconSettings.ts';

/** Lucide's Type icon, smaller and lower left, with a small plus at the top right: "add text". */
export function TextPlusIcon({ size = 24, settings = TEXT_PLUS_ICON, ...props }: { size?: number; settings?: TextPlusIconSettings } & SVGProps<SVGSVGElement>) {
  const maskId = useId();
  const { typeScale, typeX, typeY, strokeWidth, plusX, plusY, plusSize, plusStrokeWidth, cutout } = settings;
  const arm = plusSize / 2;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...props}>
      {cutout > 0 && (
        // Clears a ring round the plus, so the two shapes read apart where they meet. No stroke inside: the icon's stroke would otherwise leave a half-hidden ring at the edge of the gap.
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24" stroke="none">
          <rect width="24" height="24" fill="white" />
          <circle cx={plusX} cy={plusY} r={arm + plusStrokeWidth / 2 + cutout} fill="black" />
        </mask>
      )}
      <g mask={cutout > 0 ? `url(#${maskId})` : undefined}>
        {/* Scaled about the origin; the stroke is divided back so it stays the set width. */}
        <g transform={`translate(${typeX} ${typeY}) scale(${typeScale})`} strokeWidth={strokeWidth / typeScale}>
          <path d="M12 4v16" />
          <path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2" />
          <path d="M9 20h6" />
        </g>
      </g>
      <path d={`M${plusX - arm} ${plusY}h${plusSize}M${plusX} ${plusY - arm}v${plusSize}`} strokeWidth={plusStrokeWidth} />
    </svg>
  );
}
