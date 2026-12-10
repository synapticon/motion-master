/** The capacity of a ring when the page sets none: 2 minutes of rows at 1 kHz. */
export const DEFAULT_RING_CAPACITY = 120_000;

/**
 * A table of number columns with a fixed number of rows. When the table is full, a new row
 * replaces the oldest row.
 *
 * A row is one sample: the value of every column at one x. A column is one quantity over all rows.
 * The table stores each column as its own `Float64Array`, because the chart reads one column at a
 * time: the GPU draws a trace from one column, and the search for a row reads the x column.
 *
 * The storage is allocated once, at full capacity. An append writes into it and allocates nothing,
 * so live data makes no garbage for the browser to collect.
 */
export class ColumnRing {
  /** The largest number of rows the ring holds. */
  readonly capacity: number;
  /** The storage of each column, `capacity` values long. Row slots wrap around at the end. */
  private readonly columns: Float64Array[];
  /** The slot of the oldest row. */
  private start = 0;
  /** The number of rows the ring holds, from 0 to `capacity`. */
  private count = 0;

  /**
   * Creates an empty ring.
   *
   * @param columnCount The number of columns, at least 1.
   * @param capacity The largest number of rows, at least 1.
   * @throws When a count is not a whole number of at least 1.
   */
  constructor(columnCount: number, capacity: number = DEFAULT_RING_CAPACITY) {
    if (!Number.isInteger(columnCount) || columnCount < 1) {
      throw new Error(`glscope needs at least 1 column, not ${columnCount}`);
    }
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new Error(`glscope needs a ring capacity of at least 1 row, not ${capacity}`);
    }
    this.capacity = capacity;
    this.columns = Array.from({ length: columnCount }, () => new Float64Array(capacity));
  }

  /** The bytes of the storage of every column. */
  get bytes(): number {
    return this.columns.reduce((sum, column) => sum + column.byteLength, 0);
  }

  /** The number of columns. */
  get columnCount(): number {
    return this.columns.length;
  }

  /** The number of rows the ring holds. */
  get length(): number {
    return this.count;
  }

  /**
   * The storage of one column, slot by slot, for a reader that walks many rows, such as the
   * reduction. Row 0 is in slot `oldestSlot`, and the rows wrap to slot 0 at `capacity`. The array
   * is the ring's own, not a copy: a reader must not write to it, and must not keep it past the
   * next append.
   *
   * @param column The index of the column.
   * @throws When the column does not exist.
   */
  storage(column: number): Float64Array {
    /** The storage, or `undefined` when the column does not exist. */
    const source = this.columns[column];
    if (source === undefined) {
      throw new Error(`glscope has no column ${column}`);
    }
    return source;
  }

  /** The slot of the oldest row: its index into the storage of each column. */
  get oldestSlot(): number {
    return this.start;
  }

  /**
   * Adds rows at the end. When the ring is full, each new row replaces the oldest row. When more
   * rows arrive than the ring holds, only the newest `capacity` rows stay.
   *
   * @param columns The new rows, given as one array per column, in the order of the columns. All
   *   arrays have the same length, which is the number of new rows.
   * @returns The slot of the first new row that stays in the ring, or `undefined` when there are
   *   no new rows. The rows after it follow in the next slots, and wrap to slot 0 at the end.
   * @throws When the number of arrays is not the number of columns, or when the arrays differ in
   *   length.
   */
  append(columns: readonly ArrayLike<number>[]): number | undefined {
    if (columns.length !== this.columns.length) {
      throw new Error(`glscope needs ${this.columns.length} columns, not ${columns.length}`);
    }
    /** The number of new rows. */
    const rows = columns[0].length;
    for (const column of columns) {
      if (column.length !== rows) {
        throw new Error(`glscope needs columns of one length, not ${rows} and ${column.length}`);
      }
    }
    // Rows that would be replaced in this same append are skipped, so each slot is written once.
    /** The index of the first new row that stays in the ring. */
    const first = Math.max(0, rows - this.capacity);
    /** The slot that the first kept row goes to. */
    const firstSlot = rows > 0 ? (this.start + this.count) % this.capacity : undefined;
    for (let row = first; row < rows; row++) {
      /**
       * The slot after the newest row: free while the ring is not full, the oldest row when it is.
       */
      const slot = (this.start + this.count) % this.capacity;
      for (let c = 0; c < this.columns.length; c++) {
        this.columns[c][slot] = columns[c][row];
      }
      if (this.count < this.capacity) {
        this.count++;
      } else {
        this.start = (this.start + 1) % this.capacity;
      }
    }
    return firstSlot;
  }

  /** Removes every row. The capacity and the number of columns stay. */
  clear(): void {
    this.start = 0;
    this.count = 0;
  }

  /**
   * Reads one value.
   *
   * @param column The index of the column.
   * @param row The index of the row, where 0 is the oldest row the ring holds.
   * @returns The value, or `undefined` when the row or the column does not exist.
   */
  value(column: number, row: number): number | undefined {
    if (row < 0 || row >= this.count || !Number.isInteger(row)) {
      return undefined;
    }
    return this.columns[column]?.[(this.start + row) % this.capacity];
  }

  /**
   * Copies one column, from the oldest row to the newest.
   *
   * @param column The index of the column.
   * @returns A new array of `length` values.
   * @throws When the column does not exist.
   */
  copyColumn(column: number): Float64Array {
    /** The storage of the column. */
    const source = this.columns[column];
    if (source === undefined) {
      throw new Error(`glscope has no column ${column}`);
    }
    /** The copy, in row order. */
    const copy = new Float64Array(this.count);
    /** The number of rows from the oldest row to the end of the storage. */
    const head = Math.min(this.count, this.capacity - this.start);
    copy.set(source.subarray(this.start, this.start + head), 0);
    copy.set(source.subarray(0, this.count - head), head);
    return copy;
  }
}
