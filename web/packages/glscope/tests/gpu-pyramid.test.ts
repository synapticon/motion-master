import { describe, expect, it } from 'vitest';
import {
  changedBlocks,
  dataTextureBytes,
  INTS_PER_BLOCK,
  levelUploads,
  packBlocks,
  packLevel,
  sharedBlockTexel,
  sharedPyramidLayout,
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

/** The number of blocks of each level of a pyramid over a number of slots. */
function levelBlocks(slots: number): number[] {
  return buildPyramid(new Float64Array(slots), slots).levels.map((level) => level.minSlot.length);
}

describe('sharedPyramidLayout', () => {
  it('starts each level at a row of its own, the finest first', () => {
    // 120 000 slots: levels of 15 000, 1875, 235, 30, 4 and 1 blocks.
    expect(sharedPyramidLayout(levelBlocks(120000), 1)).toEqual({
      columns: 1,
      levelRows: [0, 8, 9, 10, 11, 12],
      rows: 13,
    });
  });

  it('gives each level the rows of one pyramid times the number of columns', () => {
    // 300 000 slots, 5 minutes at 1 kHz: 27 rows per column.
    const shared = sharedPyramidLayout(levelBlocks(300000), 64);
    expect(shared.levelRows).toEqual([0, 19, 22, 23, 24, 25, 26].map((row) => row * 64));
    expect(shared.rows).toBe(27 * 64);
  });
});

describe('sharedBlockTexel', () => {
  it('lays out one column level after level, 2048 blocks per texture row', () => {
    const blocks = levelBlocks(40000);
    const layout = sharedPyramidLayout(blocks, 1);
    blocks.forEach((count, index) => {
      for (const block of [0, 1, 2047, 2048, count - 1]) {
        if (block < count) {
          expect(sharedBlockTexel(layout, index, block, 0)).toEqual({
            x: block % TEXTURE_WIDTH,
            y: layout.levelRows[index] + Math.floor(block / TEXTURE_WIDTH),
          });
        }
      }
    });
  });

  it('gives every block of every column its own texel inside the texture', () => {
    const blocks = levelBlocks(40000);
    const layout = sharedPyramidLayout(blocks, 5);
    /** The texels seen so far, as y * TEXTURE_WIDTH + x. */
    const seen = new Set<number>();
    blocks.forEach((count, level) => {
      for (let block = 0; block < count; block++) {
        for (let place = 0; place < layout.columns; place++) {
          const { x, y } = sharedBlockTexel(layout, level, block, place);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThan(TEXTURE_WIDTH);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThan(layout.rows);
          seen.add(y * TEXTURE_WIDTH + x);
        }
      }
    });
    expect(seen.size).toBe(blocks.reduce((sum, count) => sum + count, 0) * layout.columns);
  });
});

describe('levelUploads', () => {
  it('gives nothing for an empty run', () => {
    const layout = sharedPyramidLayout(levelBlocks(40000), 3);
    expect(levelUploads(layout, 0, 10, 10)).toEqual([]);
  });

  it('writes a run inside one texture row as one rectangle across every column', () => {
    const layout = sharedPyramidLayout(levelBlocks(40000), 3);
    expect(levelUploads(layout, 0, 2050, 2053)).toEqual([
      { x: 2, y: 3, width: 3, height: 3, first: 2050, offset: 0 },
    ]);
  });

  it('splits a run at the end of a texture row', () => {
    const layout = sharedPyramidLayout(levelBlocks(40000), 3);
    expect(levelUploads(layout, 0, 2046, 2050)).toEqual([
      { x: 2046, y: 0, width: 2, height: 3, first: 2046, offset: 0 },
      { x: 0, y: 3, width: 2, height: 3, first: 2048, offset: 6 },
    ]);
  });
});

describe('packLevel', () => {
  it('writes, through the rectangles, every block of the run at its own texel', () => {
    const next = random(7);
    for (let round = 0; round < 40; round++) {
      /** The slots of every column, so that level 0 has more than one texture row in some rounds. */
      const slots = 1 + Math.floor(next() * 40000);
      /** The number of columns. */
      const count = 1 + Math.floor(next() * 4);
      const columns = Array.from({ length: count }, () => {
        const values = Float64Array.from({ length: slots }, () => next() * 2000 - 1000);
        return { pyramid: buildPyramid(values, slots), values, origin: next() * 100 };
      });
      const layout = sharedPyramidLayout(
        columns[0].pyramid.levels.map((level) => level.minSlot.length),
        count,
      );
      /** The texture, as the GPU holds it. */
      const texture = new Int32Array(layout.rows * TEXTURE_WIDTH * INTS_PER_BLOCK).fill(-7);
      const level = Math.floor(next() * columns[0].pyramid.levels.length);
      const blocks = columns[0].pyramid.levels[level].minSlot.length;
      const first = Math.floor(next() * blocks);
      const end = first + 1 + Math.floor(next() * (blocks - first));
      const uploads = levelUploads(layout, level, first, end);
      const packed = packLevel(uploads, columns, level);
      // texSubImage2D: the data of a rectangle lies row by row, from its offset on.
      for (const upload of uploads) {
        for (let row = 0; row < upload.height; row++) {
          for (let column = 0; column < upload.width; column++) {
            const from = (upload.offset + row * upload.width + column) * INTS_PER_BLOCK;
            const to = ((upload.y + row) * TEXTURE_WIDTH + upload.x + column) * INTS_PER_BLOCK;
            texture.set(packed.subarray(from, from + INTS_PER_BLOCK), to);
          }
        }
      }
      expect(packed.length).toBe((end - first) * count * INTS_PER_BLOCK);
      columns.forEach((column, place) => {
        for (const block of [first, Math.floor((first + end) / 2), end - 1]) {
          const { x, y } = sharedBlockTexel(layout, level, block, place);
          const at = (y * TEXTURE_WIDTH + x) * INTS_PER_BLOCK;
          expect(Array.from(texture.subarray(at, at + INTS_PER_BLOCK))).toEqual(
            Array.from(
              packBlocks(column.pyramid, column.values, column.origin, level, block, block + 1),
            ),
          );
        }
      });
      // The rectangles write each packed integer once, and nothing else. No packed integer is -7:
      // a slot is at least -1, and -7 as float bits is a NaN, which no packed value is.
      const written = texture.reduce((sum, value) => sum + (value === -7 ? 0 : 1), 0);
      expect(written).toBe(packed.length);
    }
  });
});

describe('dataTextureBytes', () => {
  it('counts whole rows of the texture width', () => {
    expect(dataTextureBytes(3, 4)).toBe(3 * TEXTURE_WIDTH * 4);
  });

  it('counts one row for a texture of no rows, as createDataTexture makes it', () => {
    expect(dataTextureBytes(0, 16)).toBe(TEXTURE_WIDTH * 16);
  });
});
