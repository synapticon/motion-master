// The fit of a scale to the data: the smallest and the largest value in the visible x, and a
// range with a margin around them. These are pure functions, so the rules are tested without a
// canvas.

import { queryMinMax, type Pyramid } from './pyramid.ts';
import { firstGapRow, lowerBound, type RowSpan } from './reduce.ts';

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

/** The answer of the pyramid queries of `pyramidMinMax`, kept to make no array per call. */
const ANSWER = new Int32Array(2);

/**
 * Finds the same as `visibleMinMax` through the pyramids of x and of the column, so the cost grows
 * with the gaps in the view, not with its rows.
 *
 * The rows of the range are cut at each row whose x is `NaN`, and each part is one pyramid query.
 * The query keeps a `NaN` in its first slot as the answer, so each part starts after the rows whose
 * value is `NaN`. Those rows are walked one by one, so a long run of `NaN` values at the start of a
 * part costs a step per row.
 *
 * @param x The storage of the x column.
 * @param search The storage of its search copy, from `writeSearchX`.
 * @param xPyramid The pyramid of x, which finds the rows whose x is `NaN`.
 * @param y The storage of the column.
 * @param yPyramid The pyramid of the column, up to date with its rows.
 * @param rows Where the rows lie in the storages.
 * @param xMin The smallest x of the range.
 * @param xMax The largest x of the range.
 * @returns The smallest and the largest value, or `null` when no row has a value.
 */
export function pyramidMinMax(
  x: Float64Array,
  search: Float64Array,
  xPyramid: Pyramid,
  y: Float64Array,
  yPyramid: Pyramid,
  rows: RowSpan,
  xMin: number,
  xMax: number,
): [number, number] | null {
  /** The slot of a row. */
  const slot = (row: number) => (rows.start + row) % rows.capacity;
  /** The first row of the range. */
  let row = lowerBound(search, rows, xMin);
  // The row after the range: the first row whose x in the search copy is larger than xMax.
  /** The lowest row that may be after the range. */
  let low = row;
  /** The row after the highest row that may be after the range. */
  let high = rows.count;
  while (low < high) {
    /** The row in the middle. */
    const middle = (low + high) >>> 1;
    if (search[slot(middle)] > xMax) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  /** The row after the range. */
  const end = low;
  /** The smallest value so far. */
  let min = Infinity;
  /** The largest value so far. */
  let max = -Infinity;
  while (row < end) {
    if (Number.isNaN(x[slot(row)]) || Number.isNaN(y[slot(row)])) {
      row++;
      continue;
    }
    /** The row after the part: the next row whose x is `NaN`, or the end of the range. */
    const stop = firstGapRow(x, xPyramid, rows, row + 1, end);
    /** The slot of the first row of the part. */
    const first = slot(row);
    /** The number of rows of the part. */
    const count = stop - row;
    ANSWER[0] = -1;
    ANSWER[1] = -1;
    if (first + count <= rows.capacity) {
      queryMinMax(yPyramid, y, first, first + count, ANSWER);
    } else {
      queryMinMax(yPyramid, y, first, rows.capacity, ANSWER);
      queryMinMax(yPyramid, y, 0, first + count - rows.capacity, ANSWER);
    }
    min = Math.min(min, y[ANSWER[0]]);
    max = Math.max(max, y[ANSWER[1]]);
    row = stop;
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
