// The tunable parts of the "add text" icon: shared by the icon editor (/icon-editor in dev) and the dev
// server's save endpoint (vite.config.ts), which writes them to textPlusIconSettings.ts.

/** Every setting, in viewBox units (the icon is drawn on Lucide's 24 × 24 grid) unless noted. */
export const TEXT_PLUS_ICON_FIELDS = {
  typeScale: { label: 'Text icon scale', min: 0.5, max: 1, step: 0.01 },
  typeX: { label: 'Text icon x', min: -6, max: 6, step: 0.1 },
  typeY: { label: 'Text icon y', min: -6, max: 8, step: 0.1 },
  strokeWidth: { label: 'Text icon stroke', min: 1, max: 3, step: 0.05 },
  plusX: { label: 'Plus centre x', min: 12, max: 24, step: 0.1 },
  plusY: { label: 'Plus centre y', min: 0, max: 12, step: 0.1 },
  plusSize: { label: 'Plus size', min: 2, max: 12, step: 0.1 },
  plusStrokeWidth: { label: 'Plus stroke', min: 1, max: 3, step: 0.05 },
  cutout: { label: 'Gap around plus', min: 0, max: 4, step: 0.1 },
} as const;

export type TextPlusIconSettings = Record<keyof typeof TEXT_PLUS_ICON_FIELDS, number>;

/** Reads settings from untrusted input (a request body): every field must be a number, and is clamped to its range. */
export function parseTextPlusIconSettings(input: unknown): TextPlusIconSettings {
  if (typeof input !== 'object' || input === null) throw new Error('Settings must be an object');
  return Object.fromEntries(Object.entries(TEXT_PLUS_ICON_FIELDS).map(([key, { min, max }]) => {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${key} must be a number`);
    return [key, Math.round(Math.min(Math.max(value, min), max) * 100) / 100];
  })) as TextPlusIconSettings;
}

export function textPlusIconSettingsSource(settings: TextPlusIconSettings) {
  const lines = Object.entries(settings).map(([key, value]) => `  ${key}: ${value},`).join('\n');
  return `// Saved by the icon editor: run the dev server and open /icon-editor to tune these. Hand edits are fine too.
import type { TextPlusIconSettings } from './textPlusIconSchema.ts';

export const TEXT_PLUS_ICON: TextPlusIconSettings = {
${lines}
};
`;
}
