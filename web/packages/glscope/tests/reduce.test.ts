import { describe, expect, it } from 'vitest';
import { buildPyramid } from '../src/pyramid.ts';
import { columnRuns, lowerBound, reduceRuns, type RowSpan } from '../src/reduce.ts';
import { writeSearchX } from '../src/search.ts';

/** A span of plain, unwrapped rows over the whole array. */
function linear(values: ArrayLike<number>): RowSpan {
  return { start: 0, count: values.length, capacity: values.length };
}

/**
 * Stores rows in a ring whose row 0 is at slot `start`, as a full ring after a wrap holds them.
 * Returns the storage and the span.
 */
function wrapped(values: number[], start: number): [Float64Array, RowSpan] {
  const storage = new Float64Array(values.length);
  values.forEach((value, row) => {
    storage[(start + row) % values.length] = value;
  });
  return [storage, { start, count: values.length, capacity: values.length }];
}

/** The search copy of an x storage, slot by slot, as the chart keeps it. */
function searchOf(x: Float64Array, rows: RowSpan): Float64Array {
  const inRowOrder = Array.from(
    { length: rows.count },
    (_, row) => x[(rows.start + row) % rows.capacity],
  );
  const search = new Float64Array(rows.capacity);
  writeSearchX(inRowOrder, 0, search, rows.start, rows.capacity, -Infinity);
  return search;
}

/** Runs columnRuns and reduceRuns, as the chart does, and returns the points as [x, y] pairs. */
function reduce(
  x: Float64Array,
  y: Float64Array,
  rows: RowSpan,
  xMin: number,
  xMax: number,
  columns: number,
  origin: [number, number] = [0, 0],
): number[][] {
  const runs = columnRuns(
    x,
    searchOf(x, rows),
    buildPyramid(x, rows.capacity),
    rows,
    xMin,
    xMax,
    columns,
  );
  const out = new Float32Array(2 * runs.length);
  const count = reduceRuns(runs, x, y, buildPyramid(y, rows.capacity), rows, origin, out);
  return Array.from({ length: count }, (_, i) => [out[i * 2], out[i * 2 + 1]]);
}

/**
 * The reference for the reduction: a walk through every row. Each pixel column, split at each gap
 * row, keeps the row of its smallest and of its largest value, the first of equal values, in the
 * order they happened. It skips a NaN value, and a run of NaN values only gives one point with a
 * NaN value. A gap row between two pixel columns gives a point of NaN, which breaks the line. One row before the visible x and one after it are walked too.
 */
function walk(
  x: Float64Array,
  y: Float64Array,
  rows: RowSpan,
  xMin: number,
  xMax: number,
  columns: number,
  origin: [number, number] = [0, 0],
): number[][] {
  if (rows.count === 0 || !(xMax > xMin) || columns < 1) {
    return [];
  }
  const slot = (row: number) => (rows.start + row) % rows.capacity;
  const scale = columns / (xMax - xMin);
  const columnOf = (row: number) => Math.floor((x[slot(row)] - xMin) * scale);
  const search = searchOf(x, rows);
  const first = Math.max(0, lowerBound(search, rows, xMin) - 1);
  const last = Math.min(rows.count - 1, lowerBound(search, rows, xMax));
  const points: number[][] = [];
  const point = (row: number) => [
    Math.fround(x[slot(row)] - origin[0]),
    Math.fround(y[slot(row)] - origin[1]),
  ];
  let row = first;
  let lastColumn: number | null = null;
  let afterGap = false;
  while (row <= last) {
    if (Number.isNaN(x[slot(row)])) {
      afterGap = true;
      row++;
      continue;
    }
    const column = columnOf(row);
    if (afterGap && lastColumn !== null && column !== lastColumn) {
      // A gap between two pixel columns breaks the line.
      points.push([NaN, NaN]);
    }
    afterGap = false;
    lastColumn = column;
    const runFirst = row;
    let minRow = -1;
    let maxRow = -1;
    while (row <= last && columnOf(row) === column) {
      if (Number.isNaN(y[slot(row)])) {
        row++;
        continue;
      }
      if (minRow < 0) {
        minRow = row;
        maxRow = row;
        row++;
        continue;
      }
      if (y[slot(row)] < y[slot(minRow)]) {
        minRow = row;
      }
      if (y[slot(row)] > y[slot(maxRow)]) {
        maxRow = row;
      }
      row++;
    }
    if (minRow < 0) {
      // Every value of the run is NaN: one point with a NaN value, a gap in the line.
      points.push([Math.fround(x[slot(runFirst)] - origin[0]), NaN]);
      continue;
    }
    points.push(point(Math.min(minRow, maxRow)));
    if (minRow !== maxRow) {
      points.push(point(Math.max(minRow, maxRow)));
    }
  }
  return points;
}

describe('lowerBound', () => {
  const x = new Float64Array([10, 20, 20, 30, 40]);

  it.each([
    [5, 0],
    [10, 0],
    [15, 1],
    [20, 1],
    [25, 3],
    [40, 4],
    [45, 5],
  ])('finds the first row at or after %d: row %d', (value, row) => {
    expect(lowerBound(x, linear(x), value)).toBe(row);
  });

  it('returns 0 for no rows', () => {
    expect(lowerBound(x, { start: 0, count: 0, capacity: 5 }, 25)).toBe(0);
  });

  it('searches a ring by row, not by slot', () => {
    const [storage, rows] = wrapped([10, 20, 30, 40, 50], 3);
    expect(lowerBound(storage, rows, 35)).toBe(3);
    expect(lowerBound(storage, rows, 10)).toBe(0);
    expect(lowerBound(storage, rows, 51)).toBe(5);
  });
});

describe('columnRuns and reduceRuns', () => {
  it('keeps every row when each pixel column holds at most one', () => {
    const x = new Float64Array([0, 1, 2, 3]);
    const y = new Float64Array([5, 6, 7, 8]);
    expect(reduce(x, y, linear(x), 0, 4, 4)).toEqual([
      [0, 5],
      [1, 6],
      [2, 7],
      [3, 8],
    ]);
  });

  it('keeps the smallest and the largest value of each column, in the order they happened', () => {
    // Two columns of 4 rows each. Column 0 has its maximum before its minimum.
    const x = new Float64Array([0, 1, 2, 3, 4, 5, 6, 7]);
    const y = new Float64Array([0, 9, 1, -3, 2, -5, 8, 3]);
    expect(reduce(x, y, linear(x), 0, 8, 2)).toEqual([
      [1, 9],
      [3, -3],
      [5, -5],
      [6, 8],
    ]);
  });

  it('keeps a spike of one row among many', () => {
    const count = 10_000;
    const x = new Float64Array(count).map((_, i) => i);
    const y = new Float64Array(count);
    y[4321] = 1000;
    const points = reduce(x, y, linear(x), 0, count, 100);
    expect(points).toContainEqual([4321, 1000]);
    expect(points.length).toBeLessThanOrEqual(2 * 100 + 2);
  });

  it('writes one point for a column whose rows all have one value', () => {
    const x = new Float64Array([0, 1, 2, 3]);
    const y = new Float64Array([7, 7, 7, 7]);
    expect(reduce(x, y, linear(x), 0, 4, 1)).toEqual([[0, 7]]);
  });

  it('keeps one row before and one row after the visible x', () => {
    const x = new Float64Array([0, 10, 20, 30, 40, 50]);
    const y = new Float64Array([1, 2, 3, 4, 5, 6]);
    expect(reduce(x, y, linear(x), 15, 35, 4)).toEqual([
      [10, 2],
      [20, 3],
      [30, 4],
      [40, 5],
    ]);
  });

  it('gives the same points from a ring as from plain rows', () => {
    const values = Array.from({ length: 500 }, (_, i) => Math.sin(i / 7) * 100 + (i % 13));
    const times = values.map((_, i) => i * 2);
    const plain = reduce(
      new Float64Array(times),
      new Float64Array(values),
      linear(times),
      100,
      800,
      50,
    );
    const [ringX, rows] = wrapped(times, 123);
    const [ringY] = wrapped(values, 123);
    expect(reduce(ringX, ringY, rows, 100, 800, 50)).toEqual(plain);
  });

  it('writes the points relative to the origin, so a large x keeps its steps', () => {
    const base = 1_735_821_000_000_000;
    const x = new Float64Array([base, base + 1, base + 2]);
    const y = new Float64Array([1_000_000, 1_000_001, 1_000_002]);
    expect(reduce(x, y, linear(x), base, base + 3, 3, [base, 1_000_000])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
  });

  it('breaks the line at a gap row between pixel columns, and finds the visible rows across gaps', () => {
    const x = new Float64Array([0, 1, NaN, NaN, 4, 5]);
    const y = new Float64Array([10, 11, 99, 99, 14, 15]);
    expect(reduce(x, y, linear(x), 0, 6, 6)).toEqual([
      [0, 10],
      [1, 11],
      [NaN, NaN],
      [4, 14],
      [5, 15],
    ]);
  });

  it('skips a NaN value, also at the first row of a pixel column', () => {
    const x = new Float64Array([0, 0.25, 0.5, 0.75, 1]);
    const y = new Float64Array([NaN, 3, 8, NaN, 5]);
    expect(reduce(x, y, linear(x), 0, 2, 2)).toEqual([
      [0.25, 3],
      [0.5, 8],
      [1, 5],
    ]);
  });

  it('gives a point with a NaN value for a pixel column of NaN values only', () => {
    const x = new Float64Array([0, 0.5, 1, 1.5, 2]);
    const y = new Float64Array([4, 6, NaN, NaN, 5]);
    expect(reduce(x, y, linear(x), 0, 3, 3)).toEqual([
      [0, 4],
      [0.5, 6],
      [1, NaN],
      [2, 5],
    ]);
  });

  it('finds no visible row when every x is a gap', () => {
    const x = new Float64Array([NaN, NaN, NaN]);
    expect(reduce(x, x, linear(x), 0, 10, 4)).toEqual([]);
  });

  it.each([
    ['no rows', 0, 10, 4, 0],
    ['an empty range', 5, 5, 4, 3],
    ['no columns', 0, 10, 0, 3],
  ])('writes nothing for %s', (_, xMin, xMax, columns, count) => {
    const x = new Float64Array([1, 2, 3]);
    const rows = { start: 0, count, capacity: 3 };
    expect(reduce(x, x, rows, xMin, xMax, columns)).toEqual([]);
  });
});

/** A small random number generator with a seed, so that a failing case fails every time. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

describe('columnRuns and reduceRuns against the walk', () => {
  it('give no points without rows or without a visible x', () => {
    const x = new Float64Array([1, 2, 3]);
    expect(reduce(x, x, { start: 0, count: 0, capacity: 3 }, 0, 10, 10)).toEqual([]);
    expect(reduce(x, x, linear(x), 5, 5, 10)).toEqual([]);
    expect(reduce(x, x, linear(x), 0, 10, 0)).toEqual([]);
  });

  it('split a pixel column at a gap, as the walk does', () => {
    const x = new Float64Array([0, 0.1, NaN, 0.2, 0.3, 1.5]);
    const y = new Float64Array([5, 9, 7, 1, 6, 3]);
    expect(reduce(x, y, linear(x), 0, 2, 2)).toEqual(walk(x, y, linear(x), 0, 2, 2));
    expect(reduce(x, y, linear(x), 0, 2, 2)).toHaveLength(5);
  });

  it('give the points of the walk through every row, for random data', () => {
    const next = random(266);
    for (let i = 0; i < 400; i++) {
      /** The number of slots of the storage. */
      const capacity = 1 + Math.floor(next() * (next() < 0.5 ? 40 : 3000));
      /** The number of rows, at most the capacity. */
      const count = next() < 0.3 ? capacity : Math.floor(next() * (capacity + 1));
      /** The slot of row 0. */
      const start = Math.floor(next() * capacity);
      const rows = { start, count, capacity };
      // Slots that hold no row get values that must not matter.
      const x = Float64Array.from({ length: capacity }, () => next() * 1e6);
      const y = Float64Array.from({ length: capacity }, () => next() * 1e6);
      const gapShare = [0, 0.01, 0.2][Math.floor(next() * 3)];
      let value = next() * 100;
      for (let row = 0; row < count; row++) {
        /** Steps of 0 make equal x, and long steps leave pixel columns empty. */
        const step = [0, 0.01, 0.1, 1, 30][Math.floor(next() * 5)];
        value += step;
        const slot = (start + row) % capacity;
        x[slot] = next() < gapShare ? NaN : value;
        y[slot] = next() < 0.02 ? NaN : Math.floor(next() * 7) - 3;
      }
      /** A view that may start before the data and end after it. */
      const xMin = 90 + next() * value;
      const xMax = xMin + 0.01 + next() * value;
      const columns = 1 + Math.floor(next() * 300);
      const origin: [number, number] = [xMin, 2];
      expect(
        reduce(x, y, rows, xMin, xMax, columns, origin),
        `case ${i}: ${count} of ${capacity} rows from slot ${start}, ${columns} columns`,
      ).toEqual(walk(x, y, rows, xMin, xMax, columns, origin));
    }
  });
});
