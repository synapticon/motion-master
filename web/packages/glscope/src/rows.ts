/**
 * One row of data: the x first, then the value of every other column, in column order. `null` is a
 * gap, as `NaN` is.
 */
export type GlscopeRow = readonly (number | null)[];

/**
 * Turns rows into the columns that the chart stores. Value `n` of each row goes to column `n`, so
 * column 0 is x. A `null` becomes `NaN`, which the chart reads as a gap.
 *
 * Data often arrives in rows, one per sample, as a data stream sends it. The chart stores columns,
 * because the GPU draws a trace from one column, and the search for a row reads the x column.
 *
 * @param rows The rows. Every row has the same length, at least 1.
 * @returns One column per value of a row, each as long as the number of rows.
 * @throws When the rows differ in length, or when a row is empty.
 */
export function rowsToColumns(rows: readonly GlscopeRow[]): Float64Array[] {
  if (rows.length === 0) {
    return [];
  }
  /** The number of columns. */
  const width = rows[0].length;
  if (width === 0) {
    throw new Error('glscope needs at least the x value in a row');
  }
  /** The columns. */
  const columns = Array.from({ length: width }, () => new Float64Array(rows.length));
  for (let index = 0; index < rows.length; index++) {
    /** The row. */
    const row = rows[index];
    if (row.length !== width) {
      throw new Error(
        `glscope needs rows of one length, not ${width} and ${row.length} (row ${index})`,
      );
    }
    for (let column = 0; column < width; column++) {
      /** The value. */
      const value = row[column];
      columns[column][index] = value === null ? NaN : value;
    }
  }
  return columns;
}

/**
 * Turns columns into rows, the reverse of `rowsToColumns`. Value `n` of each row comes from column
 * `n`. A `NaN` becomes `null`, so rows that went in with `null` come back the same.
 *
 * @param columns The columns, all of one length.
 * @returns One row per index of the columns, or no rows when there is no column.
 */
export function columnsToRows(columns: readonly Float64Array[]): (number | null)[][] {
  /** The number of rows. */
  const length = columns.length === 0 ? 0 : columns[0].length;
  return Array.from({ length }, (_, index) =>
    columns.map((column) => {
      /** The value. */
      const value = column[index];
      return Number.isNaN(value) ? null : value;
    }),
  );
}
