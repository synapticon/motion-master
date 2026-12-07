import { describe, expect, it } from 'vitest';
import { runSlots } from '../src/gpu-reduce.ts';

describe('runSlots', () => {
  it('turns rows into the slot of the first row and the number of rows', () => {
    const runs = new Int32Array([0, 3, 3, 10, 10, 12]);
    expect(Array.from(runSlots(runs, { start: 8, count: 12, capacity: 12 }))).toEqual([
      8, 3, 11, 7, 6, 2,
    ]);
  });
});
