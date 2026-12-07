import { describe, expect, it } from 'vitest';
import { nextStep, ticks, ticksWithStep } from '../src/ticks.ts';

describe('ticks', () => {
  it('takes a step of 1, 2 or 5 times a power of ten', () => {
    expect(ticks(0, 10, 10).step).toBe(1);
    expect(ticks(0, 10, 5).step).toBe(2);
    expect(ticks(0, 10, 2).step).toBe(5);
    expect(ticks(0, 1000, 5).step).toBe(200);
    expect(ticks(0, 1, 20).step).toBe(0.05);
  });

  it('includes both ends when they are multiples of the step', () => {
    expect(ticks(0, 1000, 5).values).toEqual([0, 200, 400, 600, 800, 1000]);
  });

  it('starts at the first multiple of the step inside the range', () => {
    expect(ticks(-1.2, 1.2, 5).values).toEqual([-1, -0.5, 0, 0.5, 1]);
  });

  it('gives round values with no rounding error', () => {
    const { values } = ticks(0, 1, 10);
    expect(values).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);
  });

  it('gives 0, not -0', () => {
    const zero = ticks(-1, 1, 4).values.find((value) => value === 0);
    expect(Object.is(zero, 0)).toBe(true);
  });

  it('reports the decimals of the step', () => {
    expect(ticks(0, 1000, 5).decimals).toBe(0);
    expect(ticks(0, 10, 10).decimals).toBe(0);
    expect(ticks(0, 1, 10).decimals).toBe(1);
    expect(ticks(0, 1, 20).decimals).toBe(2);
    expect(ticks(0, 0.001, 5).decimals).toBe(4);
  });

  it('keeps the small steps of a large value, such as a time in µs', () => {
    const { values, step } = ticks(1_735_821_000_000_000, 1_735_821_000_005_000, 5);
    expect(step).toBe(1000);
    expect(values).toEqual([
      1_735_821_000_000_000, 1_735_821_000_001_000, 1_735_821_000_002_000, 1_735_821_000_003_000,
      1_735_821_000_004_000, 1_735_821_000_005_000,
    ]);
  });

  it('gives about maxTicks ticks over many ranges', () => {
    for (const span of [0.003, 0.7, 1, 13, 250, 9999, 1e7]) {
      for (const maxTicks of [3, 5, 8, 12]) {
        const count = ticks(0, span, maxTicks).values.length;
        expect(count).toBeGreaterThanOrEqual(Math.floor(maxTicks / 2));
        expect(count).toBeLessThanOrEqual(maxTicks * 2 + 1);
      }
    }
  });

  it('counts a maxTicks below 1 as 1', () => {
    expect(ticks(0, 10, 0).step).toBe(10);
  });

  it.each([
    [1, 1],
    [2, 1],
    [NaN, 1],
    [0, Infinity],
  ])('gives no ticks for the range %d to %d', (min, max) => {
    expect(ticks(min, max, 5)).toEqual({ values: [], step: 0, decimals: 0 });
  });
});

describe('nextStep', () => {
  it.each([
    [1, 2],
    [2, 5],
    [5, 10],
    [10, 20],
    [0.1, 0.2],
    [0.2, 0.5],
    [0.5, 1],
    [500, 1000],
  ])('goes from %f to %f', (step, next) => {
    expect(nextStep(step)).toBeCloseTo(next, 12);
  });
});

describe('ticksWithStep', () => {
  it('gives every multiple of the step inside the range', () => {
    expect(ticksWithStep(15_250, 16_050, 200).values).toEqual([15_400, 15_600, 15_800, 16_000]);
  });

  it('gives no ticks for an empty range or a step that is not larger than 0', () => {
    expect(ticksWithStep(1, 1, 1).values).toEqual([]);
    expect(ticksWithStep(0, 1, 0).values).toEqual([]);
  });
});
