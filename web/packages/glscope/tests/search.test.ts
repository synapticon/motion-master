import { describe, expect, it } from 'vitest';
import type { RowSpan } from '../src/reduce.ts';
import { nearestRow, rowsToDraw, slotRuns, writeSearchX } from '../src/search.ts';

/** A span of plain, unwrapped rows over the whole array. */
function linear(values: ArrayLike<number>): RowSpan {
  return { start: 0, count: values.length, capacity: values.length };
}

/** The search copy of plain rows. */
function searchOf(x: ArrayLike<number>): Float64Array {
  const search = new Float64Array(x.length);
  writeSearchX(x, 0, search, 0, x.length, -Infinity);
  return search;
}

/**
 * Stores rows in a ring whose row 0 is at slot `start`, with its search copy, as a full ring after
 * a wrap holds them.
 */
function wrapped(values: number[], start: number): [Float64Array, Float64Array, RowSpan] {
  const storage = new Float64Array(values.length);
  values.forEach((value, row) => {
    storage[(start + row) % values.length] = value;
  });
  const search = new Float64Array(values.length);
  writeSearchX(values, 0, search, start, values.length, -Infinity);
  return [storage, search, { start, count: values.length, capacity: values.length }];
}

describe('writeSearchX', () => {
  it('replaces each NaN by the last real x before it', () => {
    expect([...searchOf([0, 1, NaN, NaN, 4, NaN])]).toEqual([0, 1, 1, 1, 4, 4]);
  });

  it('gives -Infinity to a gap before any real x', () => {
    expect([...searchOf([NaN, NaN, 2])]).toEqual([-Infinity, -Infinity, 2]);
  });

  it('carries the last real x from one call to the next', () => {
    const out = new Float64Array(4);
    const last = writeSearchX([5, NaN], 0, out, 0, 4, -Infinity);
    expect(last).toBe(5);
    writeSearchX([NaN, 8], 0, out, 2, 4, last);
    expect([...out]).toEqual([5, 5, 5, 8]);
  });

  it('skips values without writing them, but counts them as the last real x', () => {
    const out = new Float64Array(2);
    expect(writeSearchX([1, 2, NaN, NaN], 2, out, 0, 2, -Infinity)).toBe(2);
    expect([...out]).toEqual([2, 2]);
  });

  it('wraps to slot 0 at the capacity', () => {
    const out = new Float64Array(3);
    writeSearchX([7, NaN, 9], 0, out, 2, 3, -Infinity);
    expect([...out]).toEqual([7, 9, 7]);
  });
});

describe('nearestRow', () => {
  const x = new Float64Array([10, 20, NaN, NaN, 50, 60]);
  const search = searchOf(x);

  it.each([
    [0, 0],
    [14, 0],
    [15, 0],
    [16, 1],
    [30, 1],
    [34, 1],
    [36, 4],
    [55, 4],
    [100, 5],
  ])('finds the nearest real row to %d: row %d', (value, row) => {
    expect(nearestRow(x, search, linear(x), value)).toBe(row);
  });

  it('returns undefined for no rows, for NaN, and when every x is a gap', () => {
    expect(nearestRow(x, search, { start: 0, count: 0, capacity: 6 }, 10)).toBeUndefined();
    expect(nearestRow(x, search, linear(x), NaN)).toBeUndefined();
    const gaps = new Float64Array([NaN, NaN]);
    expect(nearestRow(gaps, searchOf(gaps), linear(gaps), 5)).toBeUndefined();
  });

  it('skips gaps at the start, before any real x', () => {
    const start = new Float64Array([NaN, NaN, 30, 40]);
    expect(nearestRow(start, searchOf(start), linear(start), 0)).toBe(2);
  });

  it('skips gaps at the end', () => {
    const end = new Float64Array([10, 20, NaN, NaN]);
    expect(nearestRow(end, searchOf(end), linear(end), 100)).toBe(1);
  });

  it('takes the first real row after gaps whose real row before is gone from the ring', () => {
    // The copy holds 5 for the gaps: the x of a row the ring has replaced.
    const ringX = new Float64Array([NaN, NaN, 30]);
    const ringSearch = new Float64Array([5, 5, 30]);
    expect(nearestRow(ringX, ringSearch, linear(ringX), 0)).toBe(2);
  });

  it('searches a ring by row, not by slot, also across the seam', () => {
    const [storage, ringSearch, rows] = wrapped([10, 20, NaN, 40, 50], 3);
    expect(nearestRow(storage, ringSearch, rows, 24)).toBe(1);
    expect(nearestRow(storage, ringSearch, rows, 36)).toBe(3);
    expect(nearestRow(storage, ringSearch, rows, 49)).toBe(4);
  });

  it('takes the earlier of two rows that are equally near', () => {
    const even = new Float64Array([10, 20]);
    expect(nearestRow(even, searchOf(even), linear(even), 15)).toBe(0);
  });
});

describe('rowsToDraw', () => {
  /** x from 0 to 9, one row each, as fixed data. */
  const search = Float64Array.from({ length: 10 }, (_, row) => row);
  /** The rows of the fixed data. */
  const rows = { start: 0, count: 10, capacity: 10 };

  it('gives the visible rows and one more row on each side', () => {
    expect(rowsToDraw(search, rows, 3.5, 6.5)).toEqual({ first: 3, end: 8 });
  });

  it('keeps a row that lies on an edge', () => {
    expect(rowsToDraw(search, rows, 3, 6)).toEqual({ first: 2, end: 7 });
  });

  it('stops at the oldest and the newest row', () => {
    expect(rowsToDraw(search, rows, -5, 50)).toEqual({ first: 0, end: 10 });
  });

  it('gives the two rows around a view between two rows', () => {
    expect(rowsToDraw(search, rows, 4.2, 4.8)).toEqual({ first: 4, end: 6 });
  });

  it('finds the rows of a full ring whose oldest row is not in slot 0', () => {
    // Slots 0 to 9 hold x 7, 8, 9, 0, 1, ..., 6: the oldest row is in slot 3.
    const ring = Float64Array.from({ length: 10 }, (_, slot) => (slot + 7) % 10);
    expect(rowsToDraw(ring, { start: 3, count: 10, capacity: 10 }, 7.5, 8.5)).toEqual({
      first: 7,
      end: 10,
    });
  });
});

describe('slotRuns', () => {
  it('gives one run for rows that do not pass the end of the storage', () => {
    expect(slotRuns({ start: 0, count: 10, capacity: 10 }, 3, 8)).toEqual([{ slot: 3, count: 5 }]);
  });

  it('gives two runs for rows that pass the end, the first to the copy of slot 0', () => {
    // The oldest row is in slot 6, so rows 2 to 5 lie in slots 8, 9, 0 and 1.
    expect(slotRuns({ start: 6, count: 10, capacity: 10 }, 2, 6)).toEqual([
      { slot: 8, count: 3 },
      { slot: 0, count: 2 },
    ]);
  });

  it('gives the two runs of a whole full ring', () => {
    expect(slotRuns({ start: 6, count: 10, capacity: 10 }, 0, 10)).toEqual([
      { slot: 6, count: 5 },
      { slot: 0, count: 6 },
    ]);
  });

  it('gives one run for rows that end exactly at the end of the storage', () => {
    expect(slotRuns({ start: 6, count: 10, capacity: 10 }, 0, 4)).toEqual([{ slot: 6, count: 4 }]);
  });

  it('gives no run for no rows', () => {
    expect(slotRuns({ start: 0, count: 10, capacity: 10 }, 4, 4)).toEqual([]);
  });
});
