import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASSEMBLY_SECONDS, assemblyPoseAt, cubicBezier } from './assemblyTimeline.ts';
import type { AssemblyPose } from './PaperScene.ts';

const near = (actual: number, expected: number) => Math.abs(actual - expected) < 1e-4;

test('cubicBezier matches the CSS curve at known points', () => {
  assert.ok(near(cubicBezier([0, 0, 1, 1], 0.3), 0.3)); // linear
  assert.ok(near(cubicBezier([0.42, 0, 0.58, 1], 0.5), 0.5)); // symmetric ease-in-out
  assert.ok(near(cubicBezier([0.215, 0.61, 0.355, 1], 0), 0));
  assert.ok(near(cubicBezier([0.215, 0.61, 0.355, 1], 1), 1));
});

test('the timeline starts as the flat sheet and ends as the closed book', () => {
  const flatten = (pose: AssemblyPose) => [pose.gap, ...pose.stack, pose.zoom, pose.fold, ...pose.close];
  const expectPose = (pose: AssemblyPose, expected: number[]) =>
    flatten(pose).forEach((value, index) => assert.ok(near(value, expected[index]), `value ${index}: ${value} ≠ ${expected[index]}`));
  expectPose(assemblyPoseAt(0), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  expectPose(assemblyPoseAt(ASSEMBLY_SECONDS), [0.05, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
});
