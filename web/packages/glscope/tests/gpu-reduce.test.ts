import { describe, expect, it } from 'vitest';
import { runSlots, splitFloat, splitFloats } from '../src/gpu-reduce.ts';

describe('runSlots', () => {
  it('turns rows into the slot of the first row and the number of rows', () => {
    const runs = new Int32Array([0, 3, 3, 10, 10, 12]);
    expect(Array.from(runSlots(runs, { start: 8, count: 12, capacity: 12 }))).toEqual([
      8, 3, 11, 7, 6, 2,
    ]);
  });
});

describe('splitFloat', () => {
  it('keeps a value that a float holds exactly in the large part', () => {
    expect(splitFloat(1.5)).toEqual([1.5, 0]);
  });

  it('keeps the small steps of a large value in the rest', () => {
    // One day in µs, plus 1 µs: a float alone is off by up to 4096 µs.
    const value = 86_400_000_001;
    const [high, low] = splitFloat(value);
    expect(Math.fround(high)).toBe(high);
    expect(Math.fround(low)).toBe(low);
    expect(high + low).toBe(value);
  });

  it('gives the difference of two close large values part by part, to the µs', () => {
    const [aHigh, aLow] = splitFloat(86_400_000_001);
    const [bHigh, bLow] = splitFloat(86_399_999_000);
    // The GPU subtracts in floats, part by part, then adds.
    const difference = Math.fround(Math.fround(aHigh - bHigh) + Math.fround(aLow - bLow));
    expect(difference).toBe(1001);
  });
});

describe('splitFloats', () => {
  it('splits each value relative to the origin, as pairs', () => {
    expect(Array.from(splitFloats([10, 11.5, 12], 1, 3, 10))).toEqual([1.5, 0, 2, 0]);
  });
});
