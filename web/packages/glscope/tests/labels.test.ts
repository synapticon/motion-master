import { describe, expect, it } from 'vitest';
import { labelSide, spreadLabels } from '../src/labels.ts';

describe('labelSide', () => {
  it('puts the labels on the right when the widest has room there', () => {
    expect(labelSide(100, 80, 8, 200)).toBe('right');
  });

  it('puts the labels on the right when the widest just fits', () => {
    expect(labelSide(100, 92, 8, 200)).toBe('right');
  });

  it('puts the labels on the left when the widest has no room on the right', () => {
    expect(labelSide(100, 93, 8, 200)).toBe('left');
  });
});

/** Checks that labels of a height do not overlap and stay inside the room. */
function expectSpread(ys: number[], height: number, top: number, bottom: number): void {
  const sorted = [...ys].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) {
    expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(height - 1e-9);
  }
  expect(sorted[0]).toBeGreaterThanOrEqual(top + height / 2);
  expect(sorted.at(-1)).toBeLessThanOrEqual(bottom - height / 2);
}

describe('spreadLabels', () => {
  it('leaves labels that do not overlap at their points', () => {
    expect(spreadLabels([20, 50, 80], 16, 0, 100)).toEqual([20, 50, 80]);
  });

  it('returns nothing for no labels', () => {
    expect(spreadLabels([], 16, 0, 100)).toEqual([]);
  });

  it('pushes overlapping labels apart, the lower one down', () => {
    expect(spreadLabels([40, 45], 16, 0, 100)).toEqual([40, 56]);
  });

  it('keeps the order from top to bottom, and returns the ys in the order given', () => {
    const result = spreadLabels([45, 40], 16, 0, 100);
    expect(result).toEqual([56, 40]);
  });

  it('pushes the column back up when it leaves the bottom of the lane', () => {
    const result = spreadLabels([90, 92, 95], 16, 0, 100);
    expect(result).toEqual([60, 76, 92]);
    expectSpread(result, 16, 0, 100);
  });

  it('moves a label at the top edge inside the lane', () => {
    expect(spreadLabels([2], 16, 0, 100)).toEqual([8]);
  });

  it('moves a label at the bottom edge inside the lane', () => {
    expect(spreadLabels([99], 16, 0, 100)).toEqual([92]);
  });

  it('keeps many crowded labels apart and inside the lane', () => {
    const result = spreadLabels([50, 51, 52, 53, 54], 16, 0, 100);
    expectSpread(result, 16, 0, 100);
  });

  it('shares the height evenly when more labels arrive than the lane holds', () => {
    const result = spreadLabels([10, 20, 30, 40], 16, 0, 40);
    expect(result).toEqual([8, 16, 24, 32]);
  });
});
