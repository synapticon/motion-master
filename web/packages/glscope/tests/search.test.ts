import { describe, expect, it } from 'vitest';
import type { RowSpan } from '../src/reduce.ts';
import { nearestRow, writeSearchX } from '../src/search.ts';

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
