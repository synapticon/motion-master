import { describe, expect, it } from 'vitest';
import {
  buildPyramid,
  extendDirty,
  firstNaN,
  PYRAMID_BLOCK,
  pyramidBytes,
  pyramidLevelBlocks,
  queryMinMax,
  repairPyramid,
  updatePyramid,
} from '../src/pyramid.ts';

/**
 * The answer of a walk through every slot of a run, with the rule of the reduction: the first
 * slot that is not `NaN` is both, and a later slot replaces one only with a strictly smaller or
 * larger value. A `NaN` is skipped, so a run of `NaN` only answers -1, -1.
 */
function walk(y: Float64Array, first: number, end: number): [number, number] {
  let minSlot = -1;
  let maxSlot = -1;
  for (let slot = first; slot < end; slot++) {
    if (Number.isNaN(y[slot])) {
      continue;
    }
    if (minSlot < 0) {
      minSlot = slot;
      maxSlot = slot;
      continue;
    }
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

  it('skips a NaN, also in the first slot', () => {
    const y = new Float64Array(64).fill(3);
    y[0] = NaN;
    y[20] = NaN;
    y[30] = 1;
    y[40] = 9;
    expect(query(y, 0, 64)).toEqual([30, 40]);
    expect(query(y, 0, 2)).toEqual([1, 1]);
  });

  it('answers -1, -1 for a run of NaN only', () => {
    const y = new Float64Array(16).fill(NaN);
    y[10] = 4;
    expect(query(y, 0, 10)).toEqual([-1, -1]);
    expect(query(y, 0, 16)).toEqual([10, 10]);
  });

  it('continues an answer over the two runs of a wrapped ring', () => {
    const y = new Float64Array([2, 8, 5, 5, 5, 5, 5, 5, 5, 5, 0, 9]);
    const pyramid = buildPyramid(y, y.length);
    const out = new Int32Array([-1, -1]);
    queryMinMax(pyramid, y, 9, 12, out);
    queryMinMax(pyramid, y, 0, 3, out);
    expect(Array.from(out)).toEqual([10, 11]);
  });

  it('takes at most 7 single slots and 7 blocks per level on each side of a run', () => {
    const next = random(120);
    const y = column(next, 120_000, 0);
    const pyramid = buildPyramid(y, y.length);
    /** The number of values the query reads. Each part after the first reads 4. */
    let reads = 0;
    const counted = new Proxy(y, {
      get(target, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) {
          reads++;
        }
        return Reflect.get(target, key) as unknown;
      },
    });
    for (let i = 0; i < 1000; i++) {
      const first = Math.floor(next() * (y.length - 120));
      reads = 0;
      queryMinMax(pyramid, counted, first, first + 120, new Int32Array([-1, -1]));
      // 120 slots reach the blocks of 64: 7 slots and 7 blocks of 8 on each side, and one block of
      // 64, are 29 parts at most. A walk through every slot reads each of the 120.
      expect(reads).toBeLessThanOrEqual(4 * 28);
    }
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

describe('extendDirty', () => {
  it('starts a run at the first new rows', () => {
    expect(extendDirty({ start: 0, count: 0 }, 5, 3, 10)).toEqual({ start: 5, count: 3 });
  });

  it('adds rows that continue the run, also past the end of the storage', () => {
    expect(extendDirty({ start: 5, count: 3 }, 8, 4, 10)).toEqual({ start: 5, count: 7 });
  });

  it('covers every slot once the rows reach the capacity', () => {
    expect(extendDirty({ start: 5, count: 7 }, 2, 6, 10)).toEqual({ start: 5, count: 10 });
    expect(extendDirty({ start: 0, count: 0 }, 4, 12, 10)).toEqual({ start: 4, count: 10 });
  });

  it('covers every slot for rows that do not continue the run', () => {
    expect(extendDirty({ start: 5, count: 3 }, 0, 1, 10)).toEqual({ start: 5, count: 10 });
  });

  it('ignores no rows', () => {
    const run = { start: 5, count: 3 };
    expect(extendDirty(run, 9, 0, 10)).toBe(run);
  });
});

describe('updatePyramid', () => {
  it('refills the blocks over the run on every level', () => {
    const y = new Float64Array(80).fill(1);
    const pyramid = buildPyramid(y, y.length);
    y[70] = 9;
    y[71] = NaN;
    updatePyramid(pyramid, y, 70, 72);
    expect(pyramid).toEqual(buildPyramid(y, y.length));
  });

  it('finds the new largest value when the old one is replaced', () => {
    const y = new Float64Array([1, 9, 1, 1, 1, 1, 1, 1, 1, 1]);
    const pyramid = buildPyramid(y, y.length);
    y[1] = 2;
    updatePyramid(pyramid, y, 1, 2);
    expect(pyramid).toEqual(buildPyramid(y, y.length));
  });
});

describe('repairPyramid', () => {
  it('equals a pyramid built from scratch after random appends into a ring', () => {
    const next = random(274);
    for (const capacity of [1, 7, 8, 9, 64, 65, 600]) {
      /** The storage of the ring. Slots that no row reached yet hold 0. */
      const y = new Float64Array(capacity);
      const pyramid = buildPyramid(y, capacity);
      /** The slot the next row goes to. */
      let write = 0;
      let run = { start: 0, count: 0 };
      for (let append = 0; append < 300; append++) {
        /** The number of new rows, now and then more than the ring holds. */
        const rows = 1 + Math.floor(next() * (next() < 0.05 ? 2 * capacity : 20));
        /** The rows the ring keeps: the newest, at most the capacity. */
        const kept = Math.min(rows, capacity);
        /** The slot of the first kept row. */
        const slot = (write + rows - kept) % capacity;
        for (let row = 0; row < kept; row++) {
          y[(slot + row) % capacity] = next() < 0.01 ? NaN : Math.floor(next() * 7) - 3;
        }
        write = (write + rows) % capacity;
        run = extendDirty(run, slot, kept, capacity);
        if (next() < 0.3) {
          repairPyramid(pyramid, y, run);
          run = { start: 0, count: 0 };
          expect(pyramid, `capacity ${capacity}, append ${append}`).toEqual(
            buildPyramid(y, capacity),
          );
        }
      }
    }
  });
});

describe('firstNaN', () => {
  it('finds the first NaN of a run, or the end', () => {
    const y = new Float64Array(100).fill(1);
    y[30] = NaN;
    y[70] = NaN;
    const pyramid = buildPyramid(y, y.length);
    expect(firstNaN(pyramid, y, 0, 100)).toBe(30);
    expect(firstNaN(pyramid, y, 31, 100)).toBe(70);
    expect(firstNaN(pyramid, y, 31, 70)).toBe(70);
    expect(firstNaN(pyramid, y, 71, 100)).toBe(100);
    expect(firstNaN(pyramid, y, 5, 5)).toBe(5);
  });

  it('gives the answer of a scan through every slot, for random runs', () => {
    const next = random(30);
    for (const length of [1, 9, 65, 1000]) {
      for (const nanShare of [0, 0.003, 0.1]) {
        const y = column(next, length, nanShare);
        const pyramid = buildPyramid(y, length);
        for (let i = 0; i < 200; i++) {
          const a = Math.floor(next() * (length + 1));
          const b = Math.floor(next() * (length + 1));
          const [first, end] = a <= b ? [a, b] : [b, a];
          let expected = first;
          while (expected < end && !Number.isNaN(y[expected])) {
            expected++;
          }
          expect(firstNaN(pyramid, y, first, end), `${length} slots, run ${first}..${end}`).toBe(
            expected,
          );
        }
      }
    }
  });
});

describe('pyramidBytes', () => {
  it('adds the two slot arrays and the gap flags of every level', () => {
    // 20 slots make 3 blocks on the first level and 1 on the last. A block holds two 4-byte slots
    // and one byte of gap flag, 9 bytes in all.
    const pyramid = buildPyramid(new Float64Array(20), 20);
    expect(pyramid.levels.map((level) => level.minSlot.length)).toEqual([3, 1]);
    expect(pyramidBytes(pyramid)).toBe(4 * 9);
  });

  it('is 0 for a pyramid of no slots', () => {
    expect(pyramidBytes(buildPyramid(new Float64Array(0), 0))).toBe(0);
  });
});

describe('pyramidLevelBlocks', () => {
  it('gives the blocks of each level that buildPyramid builds', () => {
    for (const slots of [1, 8, 9, 64, 65, 1000, 120_000]) {
      const levels = buildPyramid(new Float64Array(slots), slots).levels;
      expect(pyramidLevelBlocks(slots)).toEqual(levels.map((level) => level.minSlot.length));
    }
  });

  it('is empty for no slots', () => {
    expect(pyramidLevelBlocks(0)).toEqual([]);
  });
});
