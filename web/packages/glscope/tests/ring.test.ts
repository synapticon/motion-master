import { describe, expect, it } from 'vitest';
import { ColumnRing, DEFAULT_RING_CAPACITY } from '../src/ring.ts';

/** Returns every column of a ring, from the oldest row to the newest. */
function columnsOf(ring: ColumnRing): number[][] {
  return Array.from({ length: ring.columnCount }, (_, c) => [...ring.copyColumn(c)]);
}

describe('ColumnRing', () => {
  it('holds 2 minutes at 1 kHz when no capacity is given', () => {
    expect(DEFAULT_RING_CAPACITY).toBe(120_000);
    expect(new ColumnRing(2).capacity).toBe(120_000);
  });

  it('reports the bytes of its storage, full or not', () => {
    const ring = new ColumnRing(3, 5);
    expect(ring.bytes).toBe(3 * 5 * 8);
    ring.append([[1], [2], [3]]);
    expect(ring.bytes).toBe(3 * 5 * 8);
  });

  it('starts empty', () => {
    const ring = new ColumnRing(2, 4);
    expect(ring.length).toBe(0);
    expect(columnsOf(ring)).toEqual([[], []]);
  });

  it('keeps rows in the order they arrive while it is not full', () => {
    const ring = new ColumnRing(2, 4);
    ring.append([
      [0, 1],
      [10, 11],
    ]);
    ring.append([[2], [12]]);
    expect(ring.length).toBe(3);
    expect(columnsOf(ring)).toEqual([
      [0, 1, 2],
      [10, 11, 12],
    ]);
  });

  it('replaces the oldest rows when it is full', () => {
    const ring = new ColumnRing(2, 4);
    ring.append([
      [0, 1, 2, 3],
      [10, 11, 12, 13],
    ]);
    ring.append([
      [4, 5],
      [14, 15],
    ]);
    expect(ring.length).toBe(4);
    expect(columnsOf(ring)).toEqual([
      [2, 3, 4, 5],
      [12, 13, 14, 15],
    ]);
  });

  it('keeps only the newest rows of an append larger than the capacity', () => {
    const ring = new ColumnRing(1, 3);
    ring.append([[1]]);
    ring.append([[2, 3, 4, 5, 6]]);
    expect(columnsOf(ring)).toEqual([[4, 5, 6]]);
  });

  it('wraps around many times', () => {
    const ring = new ColumnRing(1, 3);
    for (let i = 0; i < 100; i++) {
      ring.append([[i]]);
    }
    expect(columnsOf(ring)).toEqual([[97, 98, 99]]);
  });

  it('reads a value by row, where row 0 is the oldest', () => {
    const ring = new ColumnRing(2, 3);
    ring.append([
      [1, 2, 3, 4],
      [11, 12, 13, 14],
    ]);
    expect(ring.value(0, 0)).toBe(2);
    expect(ring.value(1, 2)).toBe(14);
  });

  it.each([
    [0, -1],
    [0, 3],
    [0, 0.5],
    [2, 0],
  ])('reads no value at column %d, row %d', (column, row) => {
    const ring = new ColumnRing(2, 3);
    ring.append([
      [1, 2, 3],
      [11, 12, 13],
    ]);
    expect(ring.value(column, row)).toBeUndefined();
  });

  it('keeps NaN as a value', () => {
    const ring = new ColumnRing(1, 2);
    ring.append([[NaN, 1]]);
    expect(ring.value(0, 0)).toBeNaN();
  });

  it('is empty after clear, and takes new rows from the start', () => {
    const ring = new ColumnRing(1, 3);
    ring.append([[1, 2, 3, 4]]);
    ring.clear();
    expect(ring.length).toBe(0);
    ring.append([[5]]);
    expect(columnsOf(ring)).toEqual([[5]]);
    expect(ring.capacity).toBe(3);
  });

  it('refuses a wrong number of columns', () => {
    const ring = new ColumnRing(2, 3);
    expect(() => ring.append([[1]])).toThrow(/needs 2 columns, not 1/);
  });

  it('refuses columns of different lengths, and keeps its rows', () => {
    const ring = new ColumnRing(2, 3);
    ring.append([[1], [11]]);
    expect(() => ring.append([[2, 3], [12]])).toThrow(/one length/);
    expect(columnsOf(ring)).toEqual([[1], [11]]);
  });

  it('refuses to copy a column that does not exist', () => {
    expect(() => new ColumnRing(1, 3).copyColumn(1)).toThrow(/no column 1/);
  });

  it.each([0, -1, 1.5, NaN])('refuses a capacity of %d', (capacity) => {
    expect(() => new ColumnRing(1, capacity)).toThrow(/capacity of at least 1 row/);
  });

  it.each([0, -1, 1.5])('refuses %d columns', (columnCount) => {
    expect(() => new ColumnRing(columnCount, 3)).toThrow(/at least 1 column/);
  });

  it('returns the slot of the first kept row, and moves the oldest slot when full', () => {
    const ring = new ColumnRing(1, 4);
    expect(ring.append([[0, 1, 2]])).toBe(0);
    expect(ring.oldestSlot).toBe(0);
    expect(ring.append([[3, 4]])).toBe(3);
    expect(ring.oldestSlot).toBe(1);
    expect(ring.append([[5]])).toBe(1);
    expect(ring.oldestSlot).toBe(2);
  });

  it('returns the slot of the first kept row of an append larger than the capacity', () => {
    const ring = new ColumnRing(1, 3);
    ring.append([[1]]);
    // Rows 2 and 3 would be replaced in the same append, so they are skipped, and row 4 is the
    // first kept row. It goes to the slot after the newest row, slot 1. Row 6 then wraps to slot 0.
    expect(ring.append([[2, 3, 4, 5, 6]])).toBe(1);
    expect(ring.oldestSlot).toBe(1);
    expect(ring.value(0, 0)).toBe(4);
  });

  it('returns no slot for an append of no rows', () => {
    const ring = new ColumnRing(1, 3);
    expect(ring.append([[]])).toBeUndefined();
  });

  it('gives the storage of a column, with row 0 at the oldest slot', () => {
    // Two appends, so the ring wraps: row 1 goes to slot 0, rows 2 and 3 to slots 1 and 2, and
    // row 4 wraps to slot 0. Row 2 is then the oldest row, in slot 1.
    const ring = new ColumnRing(2, 3);
    ring.append([[1], [11]]);
    ring.append([
      [2, 3, 4],
      [12, 13, 14],
    ]);
    const storage = ring.storage(1);
    expect(storage[ring.oldestSlot]).toBe(12);
    expect([...storage]).toEqual([14, 12, 13]);
    expect(() => ring.storage(2)).toThrow(/no column 2/);
  });
});
