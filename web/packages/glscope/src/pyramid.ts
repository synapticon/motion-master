/**
 * The number of slots in a block of the first level, and the number of blocks of one level in a
 * block of the next. 8 keeps the levels few and the reads per block few. It changes how fast a
 * query is, never its answer.
 */
export const PYRAMID_BLOCK = 8;

/**
 * One level of a pyramid: the smallest and the largest value of each block of slots.
 *
 * A block stores the slots of its two values, not the values. A point on the screen needs the x of
 * its row as well as its y, and the order of the two slots says which of the two happened first.
 */
export interface PyramidLevel {
  /** The number of slots one block of this level covers: 8 on the first level, 64 on the next. */
  blockSlots: number;
  /** The slot of the smallest value of each block. Of equal values, the first slot. */
  minSlot: Int32Array;
  /** The slot of the largest value of each block. Of equal values, the first slot. */
  maxSlot: Int32Array;
  /**
   * 1 when a slot of the block holds `NaN`. A query never uses such a block whole, because its two
   * slots cannot say how the `NaN` changes the answer.
   */
  nan: Uint8Array;
}

/**
 * The smallest and the largest value of every block of a column, on levels that get 8 times
 * coarser. A query for a run of slots then reads a few whole blocks instead of every slot.
 */
export interface Pyramid {
  /** The number of slots of the column that the pyramid covers. */
  slots: number;
  /** The levels, the finest first. The last level has one block, which covers every slot. */
  levels: PyramidLevel[];
}

/**
 * Builds the pyramid of a column.
 *
 * @param y The storage of the column, slot by slot.
 * @param slots The number of slots to cover, from slot 0: the capacity of a ring, or the length of
 *   fixed data.
 * @returns The pyramid. One with no slots has no levels.
 */
export function buildPyramid(y: Float64Array, slots: number): Pyramid {
  /** The levels built so far. */
  const levels: PyramidLevel[] = [];
  if (slots < 1) {
    return { slots, levels };
  }
  /** The first level, read from the slots. */
  const first = emptyLevel(Math.ceil(slots / PYRAMID_BLOCK), PYRAMID_BLOCK);
  for (let block = 0; block < first.minSlot.length; block++) {
    fillFromSlots(first, block, y, slots);
  }
  levels.push(first);
  /** The level the next one is read from. */
  let below = first;
  while (below.minSlot.length > 1) {
    /** The next level, read from the blocks of the level below. */
    const level = emptyLevel(
      Math.ceil(below.minSlot.length / PYRAMID_BLOCK),
      below.blockSlots * PYRAMID_BLOCK,
    );
    for (let block = 0; block < level.minSlot.length; block++) {
      fillFromBlocks(level, block, below, y);
    }
    levels.push(level);
    below = level;
  }
  return { slots, levels };
}

/**
 * Finds the slots of the smallest and the largest value in a run of slots.
 *
 * The answer is the one a walk through every slot of the run gives, from the first slot on: the
 * first slot is both, and a later slot replaces one of them only with a strictly smaller or larger
 * value. So of equal values the first wins, and a `NaN` in the first slot stays, because nothing
 * compares smaller or larger than `NaN`. That is the rule of `reduceMinMax`.
 *
 * The run must not wrap. A run of a ring that passes the end of the storage is two runs, as
 * `slotRuns` splits it, queried one after the other into the same `out`.
 *
 * @param pyramid The pyramid of the column.
 * @param y The storage of the column, the same the pyramid was built from.
 * @param first The first slot of the run.
 * @param end The slot after the last slot of the run, at most `pyramid.slots`.
 * @param out Where the answer goes: the slot of the smallest value, then the slot of the largest.
 *   Set it to `[-1, -1]` before the first run. A run continues the answer that is already in it,
 *   so the two runs of a wrapped ring give one answer. It is an argument, not a return value,
 *   because the chart queries once per pixel column per trace in every frame, and a new object for
 *   each would be garbage for the browser to collect.
 */
export function queryMinMax(
  pyramid: Pyramid,
  y: Float64Array,
  first: number,
  end: number,
  out: Int32Array,
): void {
  if (first >= end || pyramid.levels.length === 0) {
    return;
  }
  /** The level with one block, which covers every slot. */
  const top = pyramid.levels.length - 1;
  visit(pyramid, y, top, 0, first, end, out);
}

/**
 * Adds one block to the answer of a query: whole when it lies inside the run and holds no `NaN`,
 * otherwise through its blocks on the level below, or through its slots on the first level.
 *
 * @param pyramid The pyramid of the column.
 * @param y The storage of the column.
 * @param level The level of the block.
 * @param block The index of the block on its level.
 * @param first The first slot of the run.
 * @param end The slot after the last slot of the run.
 * @param out The answer so far, as `queryMinMax` describes it.
 */
function visit(
  pyramid: Pyramid,
  y: Float64Array,
  level: number,
  block: number,
  first: number,
  end: number,
  out: Int32Array,
): void {
  /** The level of the block. */
  const blocks = pyramid.levels[level];
  /** The first slot of the block. */
  const low = block * blocks.blockSlots;
  /** The slot after the last slot of the block. The last block of a level can be short. */
  const high = Math.min(low + blocks.blockSlots, pyramid.slots);
  if (high <= first || low >= end) {
    // The block lies outside the run.
    return;
  }
  if (low >= first && high <= end && blocks.nan[block] === 0) {
    take(y, blocks.minSlot[block], blocks.maxSlot[block], out);
    return;
  }
  if (level === 0) {
    /** The last slot of the block that is in the run, plus one. */
    const stop = Math.min(high, end);
    for (let slot = Math.max(low, first); slot < stop; slot++) {
      take(y, slot, slot, out);
    }
    return;
  }
  /** The first block on the level below that lies under this block. */
  const child = block * PYRAMID_BLOCK;
  /** The block after the last block below, which can be fewer than 8 at the end of a level. */
  const childEnd = Math.min(child + PYRAMID_BLOCK, pyramid.levels[level - 1].minSlot.length);
  for (let below = child; below < childEnd; below++) {
    visit(pyramid, y, level - 1, below, first, end, out);
  }
}

/**
 * Adds the next part of a run to an answer: a whole block, or one slot, which is both its own
 * smallest and largest value.
 *
 * @param y The storage of the column.
 * @param minSlot The slot of the smallest value of the part.
 * @param maxSlot The slot of the largest value of the part.
 * @param out The answer so far. `-1` means the part is the first.
 */
function take(y: Float64Array, minSlot: number, maxSlot: number, out: Int32Array): void {
  if (out[0] < 0) {
    out[0] = minSlot;
    out[1] = maxSlot;
    return;
  }
  if (y[minSlot] < y[out[0]]) {
    out[0] = minSlot;
  }
  if (y[maxSlot] > y[out[1]]) {
    out[1] = maxSlot;
  }
}

/**
 * Creates a level whose blocks are not filled yet.
 *
 * @param blocks The number of blocks.
 * @param blockSlots The number of slots one block covers.
 * @returns The level.
 */
function emptyLevel(blocks: number, blockSlots: number): PyramidLevel {
  return {
    blockSlots,
    minSlot: new Int32Array(blocks),
    maxSlot: new Int32Array(blocks),
    nan: new Uint8Array(blocks),
  };
}

/**
 * Fills one block of the first level from its slots.
 *
 * @param level The first level.
 * @param block The index of the block.
 * @param y The storage of the column.
 * @param slots The number of slots the pyramid covers.
 */
function fillFromSlots(level: PyramidLevel, block: number, y: Float64Array, slots: number): void {
  /** The first slot of the block. */
  const low = block * PYRAMID_BLOCK;
  /** The slot after the last slot of the block. */
  const high = Math.min(low + PYRAMID_BLOCK, slots);
  /** The slot of the smallest value so far. */
  let minSlot = low;
  /** The slot of the largest value so far. */
  let maxSlot = low;
  /** Whether a slot so far holds `NaN`. */
  let nan = Number.isNaN(y[low]);
  for (let slot = low + 1; slot < high; slot++) {
    if (Number.isNaN(y[slot])) {
      nan = true;
    }
    if (y[slot] < y[minSlot]) {
      minSlot = slot;
    }
    if (y[slot] > y[maxSlot]) {
      maxSlot = slot;
    }
  }
  level.minSlot[block] = minSlot;
  level.maxSlot[block] = maxSlot;
  level.nan[block] = nan ? 1 : 0;
}

/**
 * Fills one block of a level from the blocks of the level below it.
 *
 * @param level The level of the block.
 * @param block The index of the block.
 * @param below The level below.
 * @param y The storage of the column.
 */
function fillFromBlocks(
  level: PyramidLevel,
  block: number,
  below: PyramidLevel,
  y: Float64Array,
): void {
  /** The first block below. */
  const low = block * PYRAMID_BLOCK;
  /** The block after the last block below. */
  const high = Math.min(low + PYRAMID_BLOCK, below.minSlot.length);
  /** The slot of the smallest value so far. */
  let minSlot = below.minSlot[low];
  /** The slot of the largest value so far. */
  let maxSlot = below.maxSlot[low];
  /** Whether a block so far holds `NaN`. */
  let nan = below.nan[low];
  for (let child = low + 1; child < high; child++) {
    nan |= below.nan[child];
    if (y[below.minSlot[child]] < y[minSlot]) {
      minSlot = below.minSlot[child];
    }
    if (y[below.maxSlot[child]] > y[maxSlot]) {
      maxSlot = below.maxSlot[child];
    }
  }
  level.minSlot[block] = minSlot;
  level.maxSlot[block] = maxSlot;
  level.nan[block] = nan;
}
