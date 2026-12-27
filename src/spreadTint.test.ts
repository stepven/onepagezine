import assert from 'node:assert/strict';
import { test } from 'node:test';
import { averageHue } from './spreadTint.ts';

const pixels = (...colours: number[][]) => new Uint8ClampedArray(colours.flatMap(colour => [...colour, 255]));

test('white, grey and black pages have no hue', () => {
  for (const value of [averageHue(pixels([255, 255, 255], [128, 128, 128], [0, 0, 0]))].flat()) assert.ok(Math.abs(value) < 1e-4);
});

test('the average leans towards the colour, and white only weakens it', () => {
  const [a, b] = averageHue(pixels([0, 0, 255])); // Blue in OKLab: a −0.032, b −0.312.
  assert.ok(Math.abs(a + 0.0325) < 0.001 && Math.abs(b + 0.3115) < 0.001);
  const [halfA, halfB] = averageHue(pixels([0, 0, 255], [255, 255, 255]));
  assert.ok(Math.abs(halfA - a / 2) < 1e-4 && Math.abs(halfB - b / 2) < 1e-4);
});
