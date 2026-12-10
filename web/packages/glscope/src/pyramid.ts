/**
 * The number of slots in a block of the first level, and the number of blocks of one level in a
 * block of the next. 8 keeps the levels few and the reads per block few. It changes how fast a
 * query is, never its answer.
 */
export const PYRAMID_BLOCK = 8;

/** The power of 2 that `PYRAMID_BLOCK` is: a block of level n covers `1 << (3 * (n + 1))` slots. */
const PYRAMID_SHIFT = 3;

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
 * first slot that is not `NaN` is both, and a later slot replaces one of them only with a strictly
 * smaller or larger value. So of equal values the first wins. A `NaN` is a gap, not a value, so the
 * walk skips it, and a run of `NaN` only leaves the answer as it was.
 *
 * The query walks the run from left to right. At each slot it takes the largest block that starts
 * there, lies inside the run and holds no `NaN`, or the slot alone. So a run of 120 slots costs
 * about 20 reads instead of 120, and the answer keeps the order of the walk.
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
  /** The levels, the finest first. */
  const levels = pyramid.levels;
  /** The number of slots the pyramid covers. */
  const slots = pyramid.slots;
  // The answer so far stays in local variables, with its two values, so each part reads only its
  // own two values. The work per part is a few operations, and it runs about 15 times per pixel
  // column per trace in every frame.
  /** The slot of the smallest value so far, or -1 before the first part. */
  let minSlot = out[0];
  /** The slot of the largest value so far, or -1 before the first part. */
  let maxSlot = out[1];
  /** The smallest value so far. */
  let min = minSlot < 0 ? 0 : y[minSlot];
  /** The largest value so far. */
  let max = maxSlot < 0 ? 0 : y[maxSlot];
  /** The slot the next part of the run starts at. */
  let slot = first;
  while (slot < end) {
    // The largest block that starts at this slot and lies inside the run. A block of a level
    // starts at a slot that is a whole number of its blocks from slot 0, so a block that does not
    // start here, or does not fit, means that no larger block does either. -1 means one slot.
    // Block sizes are powers of 2, so a shift and a mask replace a division and a remainder.
    /** The level of that block. */
    let level = -1;
    /** The number of slots of a block of that level, as a power of 2: 0 for one slot. */
    let shift = 0;
    while (level + 1 < levels.length) {
      /** The power of 2 of a block of the next level. */
      const next = shift + PYRAMID_SHIFT;
      if ((slot & ((1 << next) - 1)) !== 0) {
        // The block of the next level does not start at this slot.
        break;
      }
      if (slot + (1 << next) > end && end < slots) {
        // It reaches past the run. The short last block of a level fits a run to the last slot.
        break;
      }
      level++;
      shift = next;
    }
    // A block that holds NaN cannot be taken whole, so the smaller block at the same slot is tried.
    while (level >= 0 && levels[level].nan[slot >>> shift] === 1) {
      level--;
      shift -= PYRAMID_SHIFT;
    }
    /** The slot of the smallest value of this part. */
    let low = slot;
    /** The slot of the largest value of this part. */
    let high = slot;
    if (level >= 0) {
      /** The index of the block on its level. */
      const block = slot >>> shift;
      low = levels[level].minSlot[block];
      high = levels[level].maxSlot[block];
    }
    slot = Math.min(slot + (1 << shift), slots);
    // A part of one slot can be NaN. A block never is, because a block that holds NaN is not used.
    if (level < 0 && Number.isNaN(y[low])) {
      continue;
    }
    if (minSlot < 0) {
      minSlot = low;
      maxSlot = high;
      min = y[low];
      max = y[high];
      continue;
    }
    // Strict comparisons: of equal values the earlier part wins.
    if (y[low] < min) {
      min = y[low];
      minSlot = low;
    }
    if (y[high] > max) {
      max = y[high];
      maxSlot = high;
    }
  }
  out[0] = minSlot;
  out[1] = maxSlot;
}

/**
 * Finds the first slot that holds `NaN` in a run of slots. It skips each block whose `nan` flag
 * says it holds none, with the walk of `queryMinMax`, so a run without `NaN` costs about as much as
 * a query of it.
 *
 * @param pyramid The pyramid of the column.
 * @param values The storage of the column, the same the pyramid was built from.
 * @param first The first slot of the run.
 * @param end The slot after the last slot of the run, at most `pyramid.slots`. The run must not
 *   wrap.
 * @returns The slot, or `end` when no slot of the run holds `NaN`.
 */
export function firstNaN(
  pyramid: Pyramid,
  values: Float64Array,
  first: number,
  end: number,
): number {
  /** The levels, the finest first. */
  const levels = pyramid.levels;
  /** The slot the next part of the run starts at. */
  let slot = first;
  while (slot < end) {
    /** The level of the largest block that starts at this slot and lies inside the run. */
    let level = -1;
    while (level + 1 < levels.length) {
      /** The number of slots a block of the next level covers. */
      const size = levels[level + 1].blockSlots;
      if (slot % size !== 0 || Math.min(slot + size, pyramid.slots) > end) {
        break;
      }
      level++;
    }
    // A block that holds NaN is looked into through the smaller block at the same slot.
    while (level >= 0 && levels[level].nan[slot / levels[level].blockSlots] === 1) {
      level--;
    }
    if (level >= 0) {
      // The whole block holds no NaN.
      slot = Math.min(slot + levels[level].blockSlots, pyramid.slots);
      continue;
    }
    // Even the block of 8 at this slot holds NaN, or no block fits: the slot is read alone.
    if (Number.isNaN(values[slot])) {
      return slot;
    }
    slot++;
  }
  return end;
}

/**
 * The slots of a ring that new rows wrote since its pyramids were last repaired. Rows go into a
 * ring one after the other, so the slots form one run, which can wrap past the end of the storage.
 */
export interface DirtyRun {
  /** The first slot of the run. */
  start: number;
  /**
   * The number of slots of the run, from 0 to the capacity. The capacity means every slot, and a
   * repair then refills the whole pyramid.
   */
  count: number;
}

/**
 * Adds the slots of new rows to a dirty run.
 *
 * @param run The run so far.
 * @param slot The slot of the first new row.
 * @param count The number of new rows that the ring keeps.
 * @param capacity The number of slots of the ring.
 * @returns The new run. Rows that do not continue the run, which an append does not do, make it
 *   cover every slot, so that the next repair is correct in any case.
 */
export function extendDirty(
  run: DirtyRun,
  slot: number,
  count: number,
  capacity: number,
): DirtyRun {
  if (count <= 0) {
    return run;
  }
  if (run.count === 0) {
    return { start: slot, count: Math.min(count, capacity) };
  }
  if (slot !== (run.start + run.count) % capacity) {
    return { start: run.start, count: capacity };
  }
  return { start: run.start, count: Math.min(run.count + count, capacity) };
}

/**
 * Refills the blocks of a pyramid that lie over a run of slots, on every level, after new values
 * went into those slots. The rest of the pyramid stays as it is.
 *
 * A block is read again from its slots or its blocks below, not compared with the new values only:
 * a new value can replace the one that was the smallest or the largest of its block.
 *
 * @param pyramid The pyramid of the column.
 * @param y The storage of the column, with the new values in it.
 * @param first The first slot that changed.
 * @param end The slot after the last slot that changed, at most `pyramid.slots`. The run must not
 *   wrap.
 */
export function updatePyramid(pyramid: Pyramid, y: Float64Array, first: number, end: number): void {
  if (first >= end || pyramid.levels.length === 0) {
    return;
  }
  /** The first block of the current level that lies over the run. */
  let low = Math.floor(first / PYRAMID_BLOCK);
  /** The last block of the current level that lies over the run. */
  let high = Math.floor((end - 1) / PYRAMID_BLOCK);
  for (let block = low; block <= high; block++) {
    fillFromSlots(pyramid.levels[0], block, y, pyramid.slots);
  }
  for (let level = 1; level < pyramid.levels.length; level++) {
    low = Math.floor(low / PYRAMID_BLOCK);
    high = Math.floor(high / PYRAMID_BLOCK);
    for (let block = low; block <= high; block++) {
      fillFromBlocks(pyramid.levels[level], block, pyramid.levels[level - 1], y);
    }
  }
}

/**
 * Repairs a pyramid after the slots of a dirty run changed. A run that wraps is repaired in its two
 * parts, and a run of every slot refills the whole pyramid without allocating a new one.
 *
 * @param pyramid The pyramid of the column. It covers every slot of the ring.
 * @param y The storage of the column, with the new values in it.
 * @param run The slots that changed.
 */
export function repairPyramid(pyramid: Pyramid, y: Float64Array, run: DirtyRun): void {
  /** The number of slots of the ring. */
  const capacity = pyramid.slots;
  if (run.count >= capacity) {
    updatePyramid(pyramid, y, 0, capacity);
    return;
  }
  /** The slot after the last slot of the run, before a wrap. */
  const end = run.start + run.count;
  updatePyramid(pyramid, y, run.start, Math.min(end, capacity));
  if (end > capacity) {
    updatePyramid(pyramid, y, 0, end - capacity);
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

/**
 * The bytes that the levels of a pyramid hold.
 *
 * @param pyramid The pyramid.
 * @returns The bytes.
 */
export function pyramidBytes(pyramid: Pyramid): number {
  return pyramid.levels.reduce(
    (sum, level) =>
      sum + level.minSlot.byteLength + level.maxSlot.byteLength + level.nan.byteLength,
    0,
  );
}

/**
 * The number of blocks of each level of the pyramid that `buildPyramid` builds for a number of
 * slots, the finest first.
 *
 * @param slots The number of slots.
 * @returns The blocks of each level, or an empty array for no slots.
 */
export function pyramidLevelBlocks(slots: number): number[] {
  /** The blocks of each level so far. */
  const blocks: number[] = [];
  if (slots < 1) {
    return blocks;
  }
  /** The blocks of the current level. */
  let count = Math.ceil(slots / PYRAMID_BLOCK);
  blocks.push(count);
  while (count > 1) {
    count = Math.ceil(count / PYRAMID_BLOCK);
    blocks.push(count);
  }
  return blocks;
}
