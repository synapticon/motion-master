import { describe, expect, it } from 'vitest';
import { fadeAlphas, placeLimitLabels } from '../src/limits.ts';

describe('fadeAlphas', () => {
  it('falls from the full strength to 0 along (1 - t)²', () => {
    expect(fadeAlphas(0.2, 4)).toEqual([0.2, 0.1125, 0.05, 0.0125, 0]);
  });

  it('falls faster near the line than a straight fade', () => {
    const [first, second] = fadeAlphas(1, 10);
    expect(first - second).toBeGreaterThan(0.1);
  });
});

describe('placeLimitLabels', () => {
  const sizes = { height: 10, gap: 2, margin: 5 };
  const room = { top: 0, bottom: 200, right: 500 };

  it('puts the label of an upper limit above its line', () => {
    expect(placeLimitLabels([{ y: 100, out: -1, thick: 2, width: 50 }], room, sizes)).toEqual([
      { top: 87, right: 500 },
    ]);
  });

  it('puts the label of a lower limit below its line', () => {
    expect(placeLimitLabels([{ y: 100, out: 1, thick: 2, width: 50 }], room, sizes)).toEqual([
      { top: 103, right: 500 },
    ]);
  });

  it('puts a label inside when the lane has no room outside', () => {
    expect(placeLimitLabels([{ y: 5, out: -1, thick: 2, width: 50 }], room, sizes)).toEqual([
      { top: 8, right: 500 },
    ]);
    expect(placeLimitLabels([{ y: 195, out: 1, thick: 2, width: 50 }], room, sizes)).toEqual([
      { top: 182, right: 500 },
    ]);
  });

  it('moves a label that would overlap another one left, past it', () => {
    const labels = [
      { y: 100, out: -1, thick: 2, width: 50 },
      { y: 104, out: -1, thick: 2, width: 30 },
    ] as const;
    expect(placeLimitLabels(labels, room, sizes)).toEqual([
      { top: 87, right: 500 },
      { top: 91, right: 445 },
    ]);
  });

  it('keeps moving left until the label overlaps none', () => {
    const labels = [
      { y: 100, out: -1, thick: 2, width: 50 },
      { y: 100, out: -1, thick: 2, width: 50 },
      { y: 100, out: -1, thick: 2, width: 50 },
    ] as const;
    expect(placeLimitLabels(labels, room, sizes).map((box) => box.right)).toEqual([500, 445, 390]);
  });

  it('leaves labels that do not overlap where they are', () => {
    const labels = [
      { y: 50, out: -1, thick: 2, width: 50 },
      { y: 150, out: 1, thick: 2, width: 50 },
    ] as const;
    expect(placeLimitLabels(labels, room, sizes).map((box) => box.right)).toEqual([500, 500]);
  });
});
