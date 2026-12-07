import { firstNaN, queryMinMax, type Pyramid } from './pyramid.ts';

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

/**
 * The slots of the smallest and the largest value of a run, filled by each `queryMinMax` of
 * `reduceRuns`. One array for every call, so a frame allocates none.
 */
const QUERY_ANSWER = new Int32Array(2);

/**
 * Splits the visible rows into runs, one per pixel column, for `reduceRuns`. x is the same for
 * every trace, so the chart finds the runs once per draw and reduces every trace from them.
 *
 * The runs are the ones the walk through every row would find:
 *
 * - The pixel column of a row is `Math.floor((x - xMin) * columns / (xMax - xMin))`, and a binary
 *   search over the search copy finds where it changes. A row on the border of two columns so
 *   lands in the same column as in the walk.
 * - One row before the visible x and one row after it are in the runs too, each in a pixel column
 *   of its own outside the plot, so the line runs to both edges of the plot.
 * - A row with `NaN` as its x is a gap. It is in no run, and it ends the run before it. A pixel
 *   column with a gap gets one run before the gap and one after it. The pyramid of the x column
 *   finds the gaps without reading every row.
 *
 * @param x The storage of the x column.
 * @param search The storage of its search copy, from `writeSearchX`.
 * @param xPyramid The pyramid of the x column. Only its `nan` flags are read.
 * @param rows Where the rows lie in the storage.
 * @param xMin The x at the left edge of the plot.
 * @param xMax The x at the right edge of the plot.
 * @param columns The number of pixel columns of the plot.
 * @returns The runs as pairs of rows: the first row of a run, then the row after its last. Row 0
 *   is the oldest row. The runs follow each other in row order.
 */
export function columnRuns(
  x: Float64Array,
  search: Float64Array,
  xPyramid: Pyramid,
  rows: RowSpan,
  xMin: number,
  xMax: number,
  columns: number,
): Int32Array {
  if (rows.count === 0 || !(xMax > xMin) || columns < 1) {
    return new Int32Array(0);
  }
  /** The slot of a row. */
  const slot = (row: number) => (rows.start + row) % rows.capacity;
  /** The pixel columns per unit of x. */
  const scale = columns / (xMax - xMin);
  /** The pixel column of an x, by the formula of the walk. */
  const columnOf = (value: number) => Math.floor((value - xMin) * scale);
  /** The first row to read: one before the first visible row, so the line reaches the left edge. */
  const first = Math.max(0, lowerBound(search, rows, xMin) - 1);
  /** The row after the last row to read, which is the first row at or after the right edge. */
  const end = Math.min(rows.count - 1, lowerBound(search, rows, xMax)) + 1;
  /** The runs so far, as pairs. It grows when gaps make more runs than it has room for. */
  let runs = new Int32Array(2 * (columns + 4));
  /** The number of runs so far. */
  let count = 0;
  /** The row the next run starts at. */
  let row = first;
  while (row < end) {
    if (Number.isNaN(x[slot(row)])) {
      row++;
      continue;
    }
    /** The pixel column of the run. */
    const column = columnOf(x[slot(row)]);
    // The first row of a later column. In the search copy a gap row has the x of the real row
    // before it, so the copy stays sorted and the search can pass over gaps.
    /** The lowest row that may be in a later column. */
    let low = row + 1;
    /** The row after the highest row that may be in a later column. */
    let high = end;
    while (low < high) {
      /** The row in the middle. */
      const middle = (low + high) >>> 1;
      if (columnOf(search[slot(middle)]) > column) {
        high = middle;
      } else {
        low = middle + 1;
      }
    }
    /** The first gap row before that row, or that row when there is none. */
    const stop = firstGapRow(x, xPyramid, rows, row + 1, low);
    if (count * 2 === runs.length) {
      /** The runs with twice the room. */
      const larger = new Int32Array(runs.length * 2);
      larger.set(runs);
      runs = larger;
    }
    runs[count * 2] = row;
    runs[count * 2 + 1] = stop;
    count++;
    row = stop;
  }
  return runs.subarray(0, count * 2);
}

/**
 * Finds the first gap row in a run of rows: a row with `NaN` as its x.
 *
 * @param x The storage of the x column.
 * @param xPyramid The pyramid of the x column.
 * @param rows Where the rows lie in the storage.
 * @param first The first row of the run.
 * @param end The row after the last row of the run.
 * @returns The row, or `end` when the run has no gap.
 */
function firstGapRow(
  x: Float64Array,
  xPyramid: Pyramid,
  rows: RowSpan,
  first: number,
  end: number,
): number {
  if (first >= end) {
    return end;
  }
  /** The slot of the first row. */
  const slot = (rows.start + first) % rows.capacity;
  /** The number of rows of the run. */
  const count = end - first;
  /** The number of rows from the first slot to the end of the storage. */
  const beforeEnd = rows.capacity - slot;
  if (count <= beforeEnd) {
    return first + firstNaN(xPyramid, x, slot, slot + count) - slot;
  }
  /** The slot of the first gap before the end of the storage, or the end. */
  const gap = firstNaN(xPyramid, x, slot, rows.capacity);
  if (gap < rows.capacity) {
    return first + gap - slot;
  }
  return first + beforeEnd + firstNaN(xPyramid, x, 0, count - beforeEnd);
}

/**
 * Reduces one trace to the smallest and the largest value of each run from `columnRuns`, and writes
 * them as points for the GPU. It gives the points the walk through every row gives: per run, the
 * two in the order they happened, or one when they are the same row. The pyramid of the trace
 * finds them without reading every row.
 *
 * @param runs The runs, from `columnRuns`.
 * @param x The storage of the x column.
 * @param y The storage of the trace column.
 * @param yPyramid The pyramid of the trace column.
 * @param rows Where the rows lie in the storage.
 * @param origin The point the output is relative to, as x and y. Subtracting it in full precision
 *   before the conversion to 32-bit floats keeps the small steps of a large value.
 * @param out Where the points go, as x, y, x, y, … It needs room for 2 points per run, which is
 *   `2 * runs.length` floats.
 * @returns The number of points written.
 */
export function reduceRuns(
  runs: Int32Array,
  x: Float64Array,
  y: Float64Array,
  yPyramid: Pyramid,
  rows: RowSpan,
  origin: [number, number],
  out: Float32Array,
): number {
  /** The number of slots of the storage. */
  const capacity = rows.capacity;
  /** The number of points written. */
  let points = 0;
  for (let run = 0; run < runs.length; run += 2) {
    /** The first row of the run. */
    const first = runs[run];
    /** The number of rows of the run. */
    const count = runs[run + 1] - first;
    /** The slot of the first row. */
    const slot = (rows.start + first) % capacity;
    QUERY_ANSWER[0] = -1;
    QUERY_ANSWER[1] = -1;
    // A run that passes the end of the storage is queried in row order: its part up to the end,
    // then its part from slot 0, so that of equal values the earlier row wins.
    if (slot + count <= capacity) {
      queryMinMax(yPyramid, y, slot, slot + count, QUERY_ANSWER);
    } else {
      queryMinMax(yPyramid, y, slot, capacity, QUERY_ANSWER);
      queryMinMax(yPyramid, y, 0, slot + count - capacity, QUERY_ANSWER);
    }
    // In a run that passes the end of the storage, a smaller slot can be a later row, so the order
    // of the two points comes from their rows, not from their slots.
    /** The row of the smallest value. */
    const minRow = (QUERY_ANSWER[0] - rows.start + capacity) % capacity;
    /** The row of the largest value. */
    const maxRow = (QUERY_ANSWER[1] - rows.start + capacity) % capacity;
    /** The slot of the earlier of the two rows. */
    const earlier = minRow <= maxRow ? QUERY_ANSWER[0] : QUERY_ANSWER[1];
    /** The slot of the later of the two rows. */
    const later = minRow <= maxRow ? QUERY_ANSWER[1] : QUERY_ANSWER[0];
    out[points * 2] = x[earlier] - origin[0];
    out[points * 2 + 1] = y[earlier] - origin[1];
    points++;
    if (later !== earlier) {
      out[points * 2] = x[later] - origin[0];
      out[points * 2 + 1] = y[later] - origin[1];
      points++;
    }
  }
  return points;
}
