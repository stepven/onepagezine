import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTextPlusIconSettings, textPlusIconSettingsSource } from './textPlusIconSchema.ts';
import { TEXT_PLUS_ICON } from './textPlusIconSettings.ts';

test('icon settings from a request are checked and clamped before they are written', () => {
  assert.deepEqual(parseTextPlusIconSettings(TEXT_PLUS_ICON), TEXT_PLUS_ICON);
  assert.equal(parseTextPlusIconSettings({ ...TEXT_PLUS_ICON, typeScale: 9 }).typeScale, 1, 'clamped to its range');
  assert.throws(() => parseTextPlusIconSettings({ ...TEXT_PLUS_ICON, plusX: '1; process.exit()' }), /plusX/);
  assert.throws(() => parseTextPlusIconSettings({ typeScale: 0.8 }), /must be a number/);
  assert.throws(() => parseTextPlusIconSettings(null));
  // Only known keys reach the file, whatever else the body carried.
  assert.doesNotMatch(textPlusIconSettingsSource(parseTextPlusIconSettings({ ...TEXT_PLUS_ICON, evil: 1 })), /evil/);
});
