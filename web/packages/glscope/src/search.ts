// The search for rows by x in an x column with gaps. A row with `NaN` as its x is a gap: it has no
// point. A binary search needs a sorted column, and `NaN` is not sorted, because every comparison
// with `NaN` is false. So the chart keeps a search copy of the x column, in which each `NaN` is
// replaced by the last real x before it. The copy is sorted, and a gap row ties with the real row
// before it.

import { lowerBound, type RowSpan } from './reduce.ts';

/**
 * Writes new x values into the search copy of the x column, with each `NaN` replaced by the last
 * real x before it. A gap before any real x gets `-Infinity`, which keeps the copy sorted.
 *
 * @param x The new x values, in row order.
 * @param skip The number of values at the start of `x` that are not written, because a ring
 *   replaces them in the same append. They still count as the last real x.
 * @param out The storage of the search copy.
 * @param slot The slot that the first written value goes to. The slots wrap to 0 at `capacity`.
 * @param capacity The length of the storage.
 * @param last The last real x before `x[0]`, or `-Infinity` when there is none.
 * @returns The last real x after the new values, for the next call.
 */
export function writeSearchX(
  x: ArrayLike<number>,
  skip: number,
  out: Float64Array,
  slot: number,
  capacity: number,
  last: number,
): number {
  /** The last real x so far. */
  let real = last;
  for (let row = 0; row < x.length; row++) {
    if (!Number.isNaN(x[row])) {
      real = x[row];
    }
    if (row >= skip) {
      out[(slot + row - skip) % capacity] = real;
    }
  }
  return real;
}

/**
 * Finds the row whose x is nearest to a value. A gap row is never the answer. When two rows are
 * equally near, the earlier row wins.
 *
 * @param x The storage of the x column.
 * @param search The storage of its search copy, from `writeSearchX`.
 * @param rows Where the rows lie in both storages.
 * @param value The x to search for.
 * @returns The index of the row, where 0 is the oldest row, or `undefined` when no row has a real
 *   x or when `value` is not a number.
 */
export function nearestRow(
  x: Float64Array,
  search: Float64Array,
  rows: RowSpan,
  value: number,
): number | undefined {
  if (rows.count === 0 || Number.isNaN(value)) {
    return undefined;
  }
  /** The slot of a row. */
  const slot = (row: number) => (rows.start + row) % rows.capacity;
  /** Whether a row has a real x. */
  const real = (row: number) => !Number.isNaN(x[slot(row)]);
  /** The first row at or after the value. */
  const after = lowerBound(search, rows, value);
  /** The nearer of the rows on both sides of the value. */
  let row: number;
  if (after === 0) {
    row = 0;
  } else if (after === rows.count) {
    row = rows.count - 1;
  } else {
    row = value - search[slot(after - 1)] <= search[slot(after)] - value ? after - 1 : after;
  }
  if (real(row)) {
    return row;
  }
  // A gap row has the x of the last real row before it, and that row is the first of the rows
  // with this x in the search copy.
  /** The first row with the same x in the search copy. */
  const first = lowerBound(search, rows, search[slot(row)]);
  if (first < rows.count && real(first)) {
    return first;
  }
  // No real row before the gap is left, because the ring replaced it, or there never was one.
  // The first real row after the gap is then the nearest.
  for (let next = row + 1; next < rows.count; next++) {
    if (real(next)) {
      return next;
    }
  }
  return undefined;
}

/**
 * Finds the rows to draw for a visible x: every row inside it, and one more row on each side, so
 * the line reaches both edges. A row just outside both edges is drawn, and the GPU cuts its segment
 * at the edge.
 *
 * @param search The storage of the search copy of the x column, from `writeSearchX`.
 * @param rows Where the rows lie in the storage.
 * @param xMin The smallest visible x. A wide line passes a smaller x, so a segment that reaches
 *   into the view with its width is drawn too.
 * @param xMax The largest visible x, widened in the same way.
 * @returns The first row and the end row, which is one past the last. Row 0 is the oldest row.
 */
export function rowsToDraw(
  search: Float64Array,
  rows: RowSpan,
  xMin: number,
  xMax: number,
): { first: number; end: number } {
  return {
    first: Math.max(0, lowerBound(search, rows, xMin) - 1),
    end: Math.min(rows.count, lowerBound(search, rows, xMax) + 1),
  };
}

/**
 * Splits a run of rows into the runs of slots that one draw call each draws. The slots of a ring
 * wrap to 0 at the end, so a run that passes the end is two runs. The first of them goes one slot
 * past the end, to the copy of slot 0 that each GPU buffer of a ring keeps there, so that it ends
 * where the second starts and the line has no gap.
 *
 * @param rows Where the rows lie in the storage.
 * @param first The first row of the run. Row 0 is the oldest row.
 * @param end The row one past the last row of the run.
 * @returns The first slot and the number of points of each draw call. None when the run has no row.
 */
export function slotRuns(
  rows: RowSpan,
  first: number,
  end: number,
): { slot: number; count: number }[] {
  /** The number of rows of the run. */
  const count = end - first;
  if (count <= 0) {
    return [];
  }
  /** The slot of the first row. */
  const slot = (rows.start + first) % rows.capacity;
  /** The number of slots from the first slot to the end of the storage. */
  const beforeEnd = rows.capacity - slot;
  if (count <= beforeEnd) {
    return [{ slot, count }];
  }
  return [
    { slot, count: beforeEnd + 1 },
    { slot: 0, count: count - beforeEnd },
  ];
}
