import { describe, expect, it } from 'vitest';
import { canvasSize, checkMaxPixelRatio } from '../src/pixel-ratio.ts';

describe('canvasSize', () => {
  it('keeps the device size when the screen is at or below the cap', () => {
    expect(canvasSize([2000, 1000], [1000, 500], 2, 1)).toEqual({
      width: 2000,
      height: 1000,
      ratio: 2,
    });
    expect(canvasSize([1000, 500], [1000, 500], Infinity, 1)).toEqual({
      width: 1000,
      height: 500,
      ratio: 1,
    });
  });

  it('draws at the cap on a screen above it', () => {
    // A phone at a ratio of 3.5.
    expect(canvasSize([1260, 700], [360, 200], 2, 1)).toEqual({
      width: 720,
      height: 400,
      ratio: 2,
    });
  });

  it('takes the ratio from the rounded width, so a mouse position hits the drawn pixel', () => {
    const size = canvasSize([1000, 1000], [333, 333], 1.5, 1);
    expect(size.width).toBe(500);
    expect(size.ratio).toBe(500 / 333);
  });

  it('uses the fallback ratio for a canvas of no width', () => {
    expect(canvasSize([0, 0], [0, 0], Infinity, 2)).toEqual({ width: 0, height: 0, ratio: 2 });
    expect(canvasSize([0, 0], [0, 0], 1, 2)).toEqual({ width: 0, height: 0, ratio: 1 });
  });

  it('draws below the CSS size with a cap under 1', () => {
    expect(canvasSize([1000, 500], [1000, 500], 0.5, 1)).toEqual({
      width: 500,
      height: 250,
      ratio: 0.5,
    });
  });
});

describe('checkMaxPixelRatio', () => {
  it('takes a ratio larger than 0, and Infinity', () => {
    expect(checkMaxPixelRatio(2)).toBe(2);
    expect(checkMaxPixelRatio(Infinity)).toBe(Infinity);
  });

  it('refuses 0, a negative ratio and NaN', () => {
    for (const ratio of [0, -1, NaN]) {
      expect(() => checkMaxPixelRatio(ratio)).toThrow();
    }
  });
});
