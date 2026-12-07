import { describe, expect, it } from 'vitest';
import { columnsToRows, rowsToColumns } from '../src/rows.ts';

describe('rowsToColumns', () => {
  it('gives no columns for no rows', () => {
    expect(rowsToColumns([])).toEqual([]);
  });

  it('puts value n of each row into column n, x first', () => {
    const columns = rowsToColumns([
      [0, 39, 1200],
      [1000, 40, 1201],
    ]);
    expect(columns).toEqual([
      Float64Array.from([0, 1000]),
      Float64Array.from([39, 40]),
      Float64Array.from([1200, 1201]),
    ]);
  });

  it('makes a null value and a null x a gap, as NaN', () => {
    const columns = rowsToColumns([
      [0, null],
      [null, 5],
    ]);
    expect(Number.isNaN(columns[1][0])).toBe(true);
    expect(Number.isNaN(columns[0][1])).toBe(true);
    expect(columns[1][1]).toBe(5);
  });

  it('keeps the full precision of a time in epoch microseconds', () => {
    const time = 1_735_821_000_123_456;
    expect(rowsToColumns([[time, 1]])[0][0]).toBe(time);
  });

  it('takes a row of x alone', () => {
    expect(rowsToColumns([[3], [4]])).toEqual([Float64Array.from([3, 4])]);
  });

  it('refuses rows of different lengths, and names the row', () => {
    expect(() =>
      rowsToColumns([
        [0, 1],
        [1, 2, 3],
      ]),
    ).toThrow('glscope needs rows of one length, not 2 and 3 (row 1)');
  });

  it('refuses an empty row', () => {
    expect(() => rowsToColumns([[]])).toThrow('glscope needs at least the x value in a row');
  });

  it('gives the same columns as a transpose, for random rows', () => {
    let seed = 3;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 50; round++) {
      const width = 1 + Math.floor(random() * 8);
      const count = Math.floor(random() * 40);
      const rows = Array.from({ length: count }, () =>
        Array.from({ length: width }, () => (random() < 0.1 ? null : random() * 1000 - 500)),
      );
      const columns = rowsToColumns(rows);
      if (count === 0) {
        expect(columns).toEqual([]);
        continue;
      }
      expect(columns).toHaveLength(width);
      for (let row = 0; row < count; row++) {
        for (let column = 0; column < width; column++) {
          const value = rows[row][column];
          expect(columns[column][row]).toBe(value === null ? NaN : value);
        }
      }
    }
  });
});

describe('columnsToRows', () => {
  it('gives no rows for no column', () => {
    expect(columnsToRows([])).toEqual([]);
  });

  it('turns columns into rows, NaN into null', () => {
    expect(columnsToRows([Float64Array.of(0, 1), Float64Array.of(5, NaN)])).toEqual([
      [0, 5],
      [1, null],
    ]);
  });

  it('gives back the rows that went into rowsToColumns', () => {
    const rows = [
      [1_735_821_000_123_456, 1, null],
      [1_735_821_000_124_456, null, -2.5],
    ];
    expect(columnsToRows(rowsToColumns(rows))).toEqual(rows);
  });
});
