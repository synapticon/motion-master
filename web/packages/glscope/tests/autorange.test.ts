import { describe, expect, it } from 'vitest';
import { nextAutoRange, snappedRange } from '../src/autorange.ts';

describe('snappedRange', () => {
  it('widens the range with its margin to the next tick', () => {
    // 0 to 100 with 5 % is -5 to 105, and the ticks of that range are 20 apart.
    expect(snappedRange(0, 100, 0.05, 6)).toEqual([-20, 120]);
  });

  it('keeps an end that is already a tick', () => {
    expect(snappedRange(-100, 100, 0, 4)).toEqual([-100, 100]);
  });

  it('gives round ends for small steps', () => {
    expect(snappedRange(0.11, 0.29, 0.05, 5)).toEqual([0.1, 0.3]);
  });

  it('gives a flat line a range around it', () => {
    expect(snappedRange(3, 3, 0.05, 5)).toEqual([2.4, 3.6]);
  });
});

describe('nextAutoRange', () => {
  const at = (range: [number, number], shrinkSince: number | null = null) => ({
    range,
    shrinkSince,
  });

  it('takes the range the data needs when it is the same', () => {
    expect(nextAutoRange(at([0, 10]), [0, 10], 0, 1000)).toEqual(at([0, 10]));
  });

  it('grows at once to hold both ranges', () => {
    expect(nextAutoRange(at([0, 10]), [5, 20], 100, 1000)).toEqual(at([0, 20], 100));
  });

  it('grows at once to the range the data needs when it holds the old range', () => {
    expect(nextAutoRange(at([0, 10]), [-5, 20], 100, 1000)).toEqual(at([-5, 20]));
  });

  it('waits before it shrinks', () => {
    expect(nextAutoRange(at([0, 20]), [0, 10], 100, 1000)).toEqual(at([0, 20], 100));
    expect(nextAutoRange(at([0, 20], 100), [0, 10], 1099, 1000)).toEqual(at([0, 20], 100));
  });

  it('shrinks after the delay', () => {
    expect(nextAutoRange(at([0, 20], 100), [2, 10], 1100, 1000)).toEqual(at([2, 10]));
  });

  it('starts the wait again after a growth', () => {
    expect(nextAutoRange(at([0, 20], 100), [0, 30], 900, 1000)).toEqual(at([0, 30]));
    expect(nextAutoRange(at([0, 20], 100), [-10, 10], 900, 1000)).toEqual(at([-10, 20], 900));
  });

  it('shrinks at once with no delay', () => {
    expect(nextAutoRange(at([0, 20]), [0, 10], 100, 0)).toEqual(at([0, 10]));
  });
});
