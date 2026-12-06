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
