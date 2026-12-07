import { describe, expect, it } from 'vitest';
import { fitRange, pyramidMinMax, visibleMinMax } from '../src/fit.ts';
import { buildPyramid } from '../src/pyramid.ts';
import { writeSearchX } from '../src/search.ts';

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

describe('pyramidMinMax', () => {
  /** A small random number generator with a seed, so that a failing case fails every time. */
  function random(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  }

  it('equals visibleMinMax on random rings with gaps and NaN values', () => {
    const next = random(11);
    for (let round = 0; round < 400; round++) {
      const capacity = 1 + Math.floor(next() * 2000);
      const count = 1 + Math.floor(next() * capacity);
      const start = Math.floor(next() * capacity);
      const gapShare = next() < 0.5 ? 0 : next() * 0.05;
      const nanShare = next() < 0.3 ? 0 : next() < 0.2 ? 0.9 : next() * 0.1;
      const x = new Float64Array(capacity).fill(NaN);
      const y = new Float64Array(capacity).fill(NaN);
      let value = next() * 10;
      for (let row = 0; row < count; row++) {
        const slot = (start + row) % capacity;
        value += Math.floor(next() * 3);
        x[slot] = next() < gapShare ? NaN : value;
        y[slot] = next() < nanShare ? NaN : Math.floor(next() * 50) - 25;
      }
      const search = new Float64Array(capacity);
      const rows = { start, count, capacity };
      // The search copy of a ring, written in row order from the slot of row 0.
      const ordered = Float64Array.from({ length: count }, (_, row) => x[(start + row) % capacity]);
      const copy = new Float64Array(count);
      writeSearchX(ordered, 0, copy, 0, count, -Infinity);
      for (let row = 0; row < count; row++) {
        search[(start + row) % capacity] = copy[row];
      }
      const xMin = next() * value - 5;
      const xMax = xMin + next() * value;
      expect(
        pyramidMinMax(
          x,
          search,
          buildPyramid(x, capacity),
          y,
          buildPyramid(y, capacity),
          rows,
          xMin,
          xMax,
        ),
        `round ${round}`,
      ).toEqual(visibleMinMax(x, search, y, rows, xMin, xMax));
    }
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
