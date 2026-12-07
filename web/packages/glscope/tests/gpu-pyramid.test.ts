import { describe, expect, it } from 'vitest';
import {
  changedBlocks,
  gpuPyramidLayout,
  INTS_PER_BLOCK,
  packBlocks,
  TEXTURE_WIDTH,
  texelRects,
  textureRows,
} from '../src/gpu-pyramid.ts';
import { buildPyramid, extendDirty, repairPyramid, type DirtyRun } from '../src/pyramid.ts';

/** A small random number generator with a seed, so that a failing case fails every time. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Reads the integer bits of `packBlocks` back as the float a shader gets from `intBitsToFloat`. */
function bitsToFloat(bits: number): number {
  return new Float32Array(new Int32Array([bits]).buffer)[0];
}

describe('textureRows', () => {
  it('rounds up to whole rows', () => {
    expect(textureRows(0)).toBe(0);
    expect(textureRows(1)).toBe(1);
    expect(textureRows(TEXTURE_WIDTH)).toBe(1);
    expect(textureRows(TEXTURE_WIDTH + 1)).toBe(2);
  });
});

describe('gpuPyramidLayout', () => {
  it('starts each level at a row of its own, the finest first', () => {
    // 120 000 slots: levels of 15 000, 1875, 235, 30, 4 and 1 blocks.
    const pyramid = buildPyramid(new Float64Array(120000), 120000);
    expect(gpuPyramidLayout(pyramid)).toEqual({
      levelRows: [0, 8, 9, 10, 11, 12],
      rows: 13,
    });
  });
});

describe('packBlocks', () => {
  it('stores the values relative to the origin as float bits, and the slots', () => {
    const y = new Float64Array([1005, 1003, 1009, 1001, 1004, 1002, 1008, 1006, 1007]);
    const pyramid = buildPyramid(y, y.length);
    const packed = packBlocks(pyramid, y, 1000, 0, 0, 2);
    expect(packed.length).toBe(2 * INTS_PER_BLOCK);
    expect([bitsToFloat(packed[0]), bitsToFloat(packed[1]), packed[2], packed[3]]).toEqual([
      1, 9, 3, 2,
    ]);
    expect([bitsToFloat(packed[4]), bitsToFloat(packed[5]), packed[6], packed[7]]).toEqual([
      7, 7, 8, 8,
    ]);
  });

  it('rounds the value after the subtraction, as the uploaded values are', () => {
    const y = new Float64Array([1e12 + 0.25, 1e12 + 0.75]);
    const packed = packBlocks(buildPyramid(y, 2), y, 1e12, 0, 0, 1);
    expect(bitsToFloat(packed[0])).toBe(0.25);
    expect(bitsToFloat(packed[1])).toBe(0.75);
  });

  it('marks a block that holds NaN with -1 as its slot of the smallest value', () => {
    const y = new Float64Array([1, 2, NaN, 4, 5, 6, 7, 8, 9]);
    const packed = packBlocks(buildPyramid(y, y.length), y, 0, 0, 0, 2);
    expect(packed[2]).toBe(-1);
    expect(packed[6]).toBe(8);
  });

  it('packs a part of a level', () => {
    const y = Float64Array.from({ length: 100 }, (_, i) => i);
    const pyramid = buildPyramid(y, y.length);
    const part = packBlocks(pyramid, y, 0, 0, 3, 5);
    expect(Array.from(part)).toEqual(Array.from(packBlocks(pyramid, y, 0, 0, 0, 13).slice(12, 20)));
  });
});

describe('changedBlocks', () => {
  /** The blocks of every level whose slots differ between two pyramids. */
  function differing(
    before: ReturnType<typeof buildPyramid>,
    after: ReturnType<typeof buildPyramid>,
  ): [number, number][] {
    const found: [number, number][] = [];
    after.levels.forEach((level, index) => {
      for (let block = 0; block < level.minSlot.length; block++) {
        const old = before.levels[index];
        if (
          old.minSlot[block] !== level.minSlot[block] ||
          old.maxSlot[block] !== level.maxSlot[block] ||
          old.nan[block] !== level.nan[block]
        ) {
          found.push([index, block]);
        }
      }
    });
    return found;
  }

  it('gives nothing for an empty run', () => {
    expect(changedBlocks(buildPyramid(new Float64Array(100), 100), { start: 0, count: 0 })).toEqual(
      [],
    );
  });

  it('gives every block for a run that covers every slot', () => {
    const pyramid = buildPyramid(new Float64Array(100), 100);
    expect(changedBlocks(pyramid, { start: 40, count: 100 })).toEqual([
      { level: 0, first: 0, end: 13 },
      { level: 1, first: 0, end: 2 },
      { level: 2, first: 0, end: 1 },
    ]);
  });

  it('gives the blocks over both parts of a run that wraps', () => {
    const pyramid = buildPyramid(new Float64Array(100), 100);
    expect(changedBlocks(pyramid, { start: 95, count: 10 })).toEqual([
      { level: 0, first: 11, end: 13 },
      { level: 1, first: 1, end: 2 },
      { level: 2, first: 0, end: 1 },
      { level: 0, first: 0, end: 1 },
      { level: 1, first: 0, end: 1 },
      { level: 2, first: 0, end: 1 },
    ]);
  });

  it('covers every block that a repair changes, over random appends to a ring', () => {
    const next = random(7);
    for (let round = 0; round < 50; round++) {
      const capacity = 1 + Math.floor(next() * 3000);
      const y = Float64Array.from({ length: capacity }, () => next());
      const pyramid = buildPyramid(y, capacity);
      let slot = Math.floor(next() * capacity);
      let run: DirtyRun = { start: 0, count: 0 };
      for (let append = 0; append < 5; append++) {
        const rows = 1 + Math.floor(next() * capacity * 0.3);
        const kept = Math.min(rows, capacity);
        for (let i = 0; i < kept; i++) {
          y[(slot + i) % capacity] = next() < 0.02 ? NaN : next();
        }
        run = extendDirty(run, slot, kept, capacity);
        slot = (slot + kept) % capacity;
      }
      const before = buildPyramid(new Float64Array(0), 0);
      before.slots = pyramid.slots;
      before.levels = pyramid.levels.map((level) => ({
        blockSlots: level.blockSlots,
        minSlot: level.minSlot.slice(),
        maxSlot: level.maxSlot.slice(),
        nan: level.nan.slice(),
      }));
      repairPyramid(pyramid, y, run);
      const blocks = changedBlocks(pyramid, run);
      for (const [level, block] of differing(before, pyramid)) {
        expect(
          blocks.some((b) => b.level === level && b.first <= block && block < b.end),
          `level ${level} block ${block}`,
        ).toBe(true);
      }
    }
  });
});

describe('texelRects', () => {
  /** Every texel the rectangles write, in source order, as [index, source offset] pairs. */
  function texels(first: number, count: number): number[] {
    const out: number[] = [];
    for (const rect of texelRects(first, count)) {
      for (let row = 0; row < rect.height; row++) {
        for (let column = 0; column < rect.width; column++) {
          const index = (rect.y + row) * TEXTURE_WIDTH + rect.x + column;
          expect(rect.offset + row * rect.width + column).toBe(index - first);
          out.push(index);
        }
      }
    }
    return out;
  }

  it('writes exactly the run, in order', () => {
    for (const [first, count] of [
      [0, 0],
      [0, 1],
      [5, 10],
      [0, TEXTURE_WIDTH],
      [TEXTURE_WIDTH - 3, 6],
      [17, 3 * TEXTURE_WIDTH + 40],
      [2 * TEXTURE_WIDTH, 2 * TEXTURE_WIDTH],
    ]) {
      expect(texels(first, count)).toEqual(Array.from({ length: count }, (_, i) => first + i));
    }
  });

  it('needs at most 3 rectangles', () => {
    expect(texelRects(17, 3 * TEXTURE_WIDTH + 40)).toHaveLength(3);
    expect(texelRects(0, 2 * TEXTURE_WIDTH)).toHaveLength(1);
  });
});
