/**
 * Where a run of rows lies in the storage of a column. The storage can be a ring: row 0 is in slot
 * `start`, and the rows after it follow in the next slots, wrapping to slot 0 at `capacity`. Fixed
 * data is the same with `start` 0 and `capacity` equal to its length.
 */
export interface RowSpan {
  /** The slot of row 0. */
  start: number;
  /** The number of rows. */
  count: number;
  /** The length of the storage, after which the slots wrap to 0. */
  capacity: number;
}

/**
 * Finds the first row whose x is equal to or larger than a value, with a binary search. The x
 * column must be sorted, so a column with gaps is searched in its search copy (see `search.ts`). Each step halves the rows left to search, so 120 000 rows take about 17
 * steps instead of a walk through all of them.
 *
 * @param x The storage of the x column.
 * @param rows Where the rows lie in the storage.
 * @param value The x to search for.
 * @returns The index of the row, from 0 to `rows.count`. `rows.count` means that every x is
 *   smaller than the value.
 */
export function lowerBound(x: Float64Array, rows: RowSpan, value: number): number {
  /** The first row that may still be the answer. */
  let low = 0;
  /** The row after the last row that may still be the answer. */
  let high = rows.count;
  while (low < high) {
    /** The row in the middle. `>>> 1` halves a whole number without a fraction. */
    const middle = (low + high) >>> 1;
    if (x[(rows.start + middle) % rows.capacity] < value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * Reduces the visible rows of a trace to at most 2 points per pixel column, and writes them as
 * points for the GPU.
 *
 * The visible x is split into one bucket per pixel column. Each bucket keeps only its smallest and
 * its largest value, in the order they happened. The line then runs from the one to the other
 * inside the column, which paints the same vertical extent as every row of the column would. So
 * nothing visible is lost, and a glitch of one row survives, because it is the smallest or the
 * largest value of its column.
 *
 * One row before the visible x and one row after it are kept too, so the line runs to both edges
 * of the plot.
 *
 * A row with `NaN` as its x is a gap and gives no point.
 *
 * @param x The storage of the x column.
 * @param search The storage of its search copy, from `writeSearchX`. It finds the visible rows.
 * @param y The storage of the trace column.
 * @param rows Where the rows lie in the storage.
 * @param xMin The x at the left edge of the plot.
 * @param xMax The x at the right edge of the plot.
 * @param columns The number of pixel columns of the plot.
 * @param origin The point the output is relative to, as x and y. Subtracting it in full precision
 *   before the conversion to 32-bit floats keeps the small steps of a large value.
 * @param out Where the points go, as x, y, x, y, … It needs room for `2 * columns + 4` points,
 *   which is `4 * columns + 8` floats.
 * @returns The number of points written.
 */
export function reduceMinMax(
  x: Float64Array,
  search: Float64Array,
  y: Float64Array,
  rows: RowSpan,
  xMin: number,
  xMax: number,
  columns: number,
  origin: [number, number],
  out: Float32Array,
): number {
  if (rows.count === 0 || !(xMax > xMin) || columns < 1) {
    return 0;
  }
  /** The slot of a row. */
  const slot = (row: number) => (rows.start + row) % rows.capacity;
  /** The pixel columns per unit of x. */
  const scale = columns / (xMax - xMin);
  /** The first row to read: one before the first visible row, so the line reaches the left edge. */
  const first = Math.max(0, lowerBound(search, rows, xMin) - 1);
  /** The last row to read: the first row at or after the right edge. */
  const last = Math.min(rows.count - 1, lowerBound(search, rows, xMax));
  /** The number of points written. */
  let points = 0;
  /** The row being read. */
  let row = first;
  while (row <= last) {
    if (Number.isNaN(x[slot(row)])) {
      // A gap row. It also ends the pixel column before it, in the loop below.
      row++;
      continue;
    }
    /** The pixel column of this row. A row left of the plot gets a negative column of its own. */
    const column = Math.floor((x[slot(row)] - xMin) * scale);
    /** The row with the smallest value in this column so far. */
    let minRow = row;
    /** The row with the largest value in this column so far. */
    let maxRow = row;
    // Read every row of this column.
    while (row <= last && Math.floor((x[slot(row)] - xMin) * scale) === column) {
      if (y[slot(row)] < y[slot(minRow)]) {
        minRow = row;
      }
      if (y[slot(row)] > y[slot(maxRow)]) {
        maxRow = row;
      }
      row++;
    }
    // The two points in the order they happened, so the line does not run backwards in time. A
    // column whose rows all have one value gives one point. No array is built here, because this
    // runs once per pixel column per trace in every frame.
    /** The earlier of the two rows. */
    const earlier = Math.min(minRow, maxRow);
    /** The later of the two rows. */
    const later = Math.max(minRow, maxRow);
    out[points * 2] = x[slot(earlier)] - origin[0];
    out[points * 2 + 1] = y[slot(earlier)] - origin[1];
    points++;
    if (later !== earlier) {
      out[points * 2] = x[slot(later)] - origin[0];
      out[points * 2 + 1] = y[slot(later)] - origin[1];
      points++;
    }
  }
  return points;
}
