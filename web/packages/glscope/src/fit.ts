// The fit of a scale to the data: the smallest and the largest value in the visible x, and a
// range with a margin around them. These are pure functions, so the rules are tested without a
// canvas.

import { lowerBound, type RowSpan } from './reduce.ts';

/**
 * Finds the smallest and the largest value of a column in the rows whose x lies in a range. A row
 * whose x or value is `NaN` is left out.
 *
 * @param x The storage of the x column.
 * @param search The storage of its search copy, from `writeSearchX`.
 * @param y The storage of the column.
 * @param rows Where the rows lie in the storages.
 * @param xMin The smallest x of the range.
 * @param xMax The largest x of the range.
 * @returns The smallest and the largest value, or `null` when no row has a value.
 */
export function visibleMinMax(
  x: Float64Array,
  search: Float64Array,
  y: Float64Array,
  rows: RowSpan,
  xMin: number,
  xMax: number,
): [number, number] | null {
  /** The smallest value so far. */
  let min = Infinity;
  /** The largest value so far. */
  let max = -Infinity;
  for (let row = lowerBound(search, rows, xMin); row < rows.count; row++) {
    /** The slot of the row. */
    const slot = (rows.start + row) % rows.capacity;
    if (search[slot] > xMax) {
      break;
    }
    /** The value of the row. */
    const value = y[slot];
    if (Number.isNaN(x[slot]) || Number.isNaN(value)) {
      continue;
    }
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return min <= max ? [min, max] : null;
}

/**
 * Gives a range with a margin around the smallest and the largest value, so a line at the edge
 * stays off the border. A flat line, with one value, gets a range of 1 around it, or a tenth of
 * the value when that is larger.
 *
 * @param min The smallest value.
 * @param max The largest value.
 * @param margin The margin on each side, as a share of the distance between the two values.
 * @returns The range, bottom and top.
 */
export function fitRange(min: number, max: number, margin: number): [number, number] {
  if (max > min) {
    /** The margin in the unit of the values. */
    const room = (max - min) * margin;
    return [min - room, max + room];
  }
  /** Half the width of the range around a flat line. */
  const half = Math.max(1, Math.abs(min) / 10) / 2;
  return [min - half, min + half];
}
