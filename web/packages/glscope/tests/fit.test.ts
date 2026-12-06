import { describe, expect, it } from 'vitest';
import { fitRange, visibleMinMax } from '../src/fit.ts';

describe('visibleMinMax', () => {
  /** A column of rows at x 0 to 5, its own search copy, and a span over all of them. */
  const x = new Float64Array([0, 1, 2, 3, 4, 5]);
  const span = { start: 0, count: 6, capacity: 6 };

  it('takes only the rows inside the x range, both ends included', () => {
    const y = new Float64Array([100, 5, -2, 7, 3, -100]);
    expect(visibleMinMax(x, x, y, span, 1, 4)).toEqual([-2, 7]);
  });

  it('leaves out a NaN value', () => {
    const y = new Float64Array([0, NaN, 4, NaN, 2, 0]);
    expect(visibleMinMax(x, x, y, span, 1, 4)).toEqual([2, 4]);
  });

  it('leaves out a gap row', () => {
    const gappy = new Float64Array([0, 1, NaN, 3, 4, 5]);
    const search = new Float64Array([0, 1, 1, 3, 4, 5]);
    const y = new Float64Array([0, 1, 50, 3, 4, 5]);
    expect(visibleMinMax(gappy, search, y, span, 1, 3)).toEqual([1, 3]);
  });

  it('reads the rows of a ring in order', () => {
    const ring = new Float64Array([4, 5, 0, 1, 2, 3]);
    const y = new Float64Array([40, 50, 0, 10, 20, 30]);
    expect(visibleMinMax(ring, ring, y, { start: 2, count: 6, capacity: 6 }, 3, 4)).toEqual([
      30, 40,
    ]);
  });

  it('gives null when no row is in the range', () => {
    expect(visibleMinMax(x, x, new Float64Array(6), span, 10, 20)).toBeNull();
  });
});

describe('fitRange', () => {
  it('adds the margin on both sides', () => {
    expect(fitRange(0, 100, 0.05)).toEqual([-5, 105]);
  });

  it('gives a flat line a range of 1', () => {
    expect(fitRange(3, 3, 0.05)).toEqual([2.5, 3.5]);
  });

  it('gives a large flat line a range of a tenth of its value', () => {
    expect(fitRange(-500, -500, 0.05)).toEqual([-525, -475]);
  });
});
