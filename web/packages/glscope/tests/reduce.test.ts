import { describe, expect, it } from 'vitest';
import { lowerBound, reduceMinMax, type RowSpan } from '../src/reduce.ts';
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

/** Runs reduceMinMax and returns the points as [x, y] pairs. */
function reduce(
  x: Float64Array,
  y: Float64Array,
  rows: RowSpan,
  xMin: number,
  xMax: number,
  columns: number,
  origin: [number, number] = [0, 0],
): number[][] {
  const out = new Float32Array(4 * columns + 8);
  const count = reduceMinMax(x, searchOf(x, rows), y, rows, xMin, xMax, columns, origin, out);
  return Array.from({ length: count }, (_, i) => [out[i * 2], out[i * 2 + 1]]);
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

describe('reduceMinMax', () => {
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

  it('gives no point for a gap row, and finds the visible rows across gaps', () => {
    const x = new Float64Array([0, 1, NaN, NaN, 4, 5]);
    const y = new Float64Array([10, 11, 99, 99, 14, 15]);
    expect(reduce(x, y, linear(x), 0, 6, 6)).toEqual([
      [0, 10],
      [1, 11],
      [4, 14],
      [5, 15],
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
