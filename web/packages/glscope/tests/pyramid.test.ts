import { describe, expect, it } from 'vitest';
import { buildPyramid, PYRAMID_BLOCK, queryMinMax } from '../src/pyramid.ts';

/**
 * The answer of a walk through every slot of a run, with the rule of `reduceMinMax`: the first
 * slot is both, and a later slot replaces one only with a strictly smaller or larger value.
 */
function walk(y: Float64Array, first: number, end: number): [number, number] {
  let minSlot = first;
  let maxSlot = first;
  for (let slot = first + 1; slot < end; slot++) {
    if (y[slot] < y[minSlot]) {
      minSlot = slot;
    }
    if (y[slot] > y[maxSlot]) {
      maxSlot = slot;
    }
  }
  return [minSlot, maxSlot];
}

/** Queries one run and returns the two slots. */
function query(y: Float64Array, first: number, end: number): [number, number] {
  const out = new Int32Array([-1, -1]);
  queryMinMax(buildPyramid(y, y.length), y, first, end, out);
  return [out[0], out[1]];
}

/** A small random number generator with a seed, so that a failing case fails every time. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

/**
 * A column of random values. Values from a set of 5 make ties common, and `nanShare` of the slots
 * hold `NaN`.
 */
function column(next: () => number, length: number, nanShare: number): Float64Array {
  return Float64Array.from({ length }, () =>
    next() < nanShare ? NaN : Math.floor(next() * 5) - 2,
  );
}

describe('buildPyramid', () => {
  it('has no levels for no slots', () => {
    expect(buildPyramid(new Float64Array(0), 0).levels).toEqual([]);
  });

  it('gets 8 times coarser per level and ends with one block', () => {
    const counts = (slots: number) =>
      buildPyramid(new Float64Array(slots), slots).levels.map((level) => level.minSlot.length);
    expect(counts(1)).toEqual([1]);
    expect(counts(PYRAMID_BLOCK)).toEqual([1]);
    expect(counts(PYRAMID_BLOCK + 1)).toEqual([2, 1]);
    expect(counts(64)).toEqual([8, 1]);
    expect(counts(65)).toEqual([9, 2, 1]);
    expect(counts(120_000)).toEqual([15_000, 1875, 235, 30, 4, 1]);
  });

  it('stores the slots of the smallest and the largest value of each block', () => {
    const y = new Float64Array([5, 7, 2, 9, 4, 4, 6, 1, 3, 8, 5, 5, 2, 6, 7, 3]);
    const [first, second] = buildPyramid(y, y.length).levels;
    expect(Array.from(first.minSlot)).toEqual([7, 12]);
    expect(Array.from(first.maxSlot)).toEqual([3, 9]);
    expect(Array.from(second.minSlot)).toEqual([7]);
    expect(Array.from(second.maxSlot)).toEqual([3]);
  });

  it('keeps the first of equal values', () => {
    const y = new Float64Array([4, 1, 9, 1, 9, 4, 4, 4]);
    const [level] = buildPyramid(y, y.length).levels;
    expect(level.minSlot[0]).toBe(1);
    expect(level.maxSlot[0]).toBe(2);
  });

  it('marks a block that holds NaN, and each block above it', () => {
    const y = new Float64Array(80).fill(1);
    y[20] = NaN;
    const [first, second] = buildPyramid(y, y.length).levels;
    expect(Array.from(first.nan)).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(second.nan)).toEqual([1, 0]);
  });

  it('covers only the slots it is given', () => {
    const y = new Float64Array([3, 1, 2, -50, 99]);
    const [level] = buildPyramid(y, 3).levels;
    expect(level.minSlot[0]).toBe(1);
    expect(level.maxSlot[0]).toBe(0);
  });
});

describe('queryMinMax', () => {
  it('answers the example of 16 values', () => {
    const y = new Float64Array([5, 7, 2, 9, 4, 4, 6, 1, 3, 8, 5, 5, 2, 6, 7, 3]);
    expect(query(y, 3, 14)).toEqual([7, 3]);
    expect(query(y, 4, 12)).toEqual([7, 9]);
  });

  it('leaves the answer alone for an empty run', () => {
    const y = new Float64Array([1, 2, 3]);
    const out = new Int32Array([-1, -1]);
    queryMinMax(buildPyramid(y, y.length), y, 2, 2, out);
    expect(Array.from(out)).toEqual([-1, -1]);
  });

  it('keeps a NaN in the first slot, as the walk does', () => {
    const y = new Float64Array(64).fill(3);
    y[0] = NaN;
    y[40] = 9;
    expect(query(y, 0, 64)).toEqual([0, 0]);
    expect(query(y, 1, 64)).toEqual([1, 40]);
  });

  it('continues an answer over the two runs of a wrapped ring', () => {
    const y = new Float64Array([2, 8, 5, 5, 5, 5, 5, 5, 5, 5, 0, 9]);
    const pyramid = buildPyramid(y, y.length);
    const out = new Int32Array([-1, -1]);
    queryMinMax(pyramid, y, 9, 12, out);
    queryMinMax(pyramid, y, 0, 3, out);
    expect(Array.from(out)).toEqual([10, 11]);
  });

  it('gives the answer of a walk through every slot, for random runs', () => {
    const next = random(266);
    for (const length of [1, 7, 8, 9, 63, 64, 65, 511, 513, 1000, 5000]) {
      for (const nanShare of [0, 0.002, 0.05]) {
        const y = column(next, length, nanShare);
        const pyramid = buildPyramid(y, length);
        for (let i = 0; i < 200; i++) {
          const a = Math.floor(next() * (length + 1));
          const b = Math.floor(next() * (length + 1));
          const [first, end] = a <= b ? [a, b] : [b, a];
          if (first === end) {
            continue;
          }
          const out = new Int32Array([-1, -1]);
          queryMinMax(pyramid, y, first, end, out);
          expect([out[0], out[1]], `${length} slots, run ${first}..${end}`).toEqual(
            walk(y, first, end),
          );
        }
      }
    }
  });
});
