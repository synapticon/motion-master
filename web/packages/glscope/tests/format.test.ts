import { describe, expect, it } from 'vitest';
import { formatTime, fullTickFormat, siPrefix, siTickFormat, timeDecimals } from '../src/format.ts';
import { ticks } from '../src/ticks.ts';

/** The labels of an axis from min to max with about n ticks, in English. */
function labels(format: typeof siTickFormat, min: number, max: number, n: number): string[] {
  const axis = ticks(min, max, n);
  return axis.values.map((value) => format(value, axis, 'en-US'));
}

describe('siPrefix', () => {
  it.each([
    [2_000_000_000, 'G'],
    [1e9, 'G'],
    [999_999_999, 'M'],
    [1_500_000, 'M'],
    [1000, 'k'],
    [999, ''],
    [1, ''],
    [0.5, 'm'],
    [0.001, 'm'],
    [0.0002, 'µ'],
    [3e-8, 'n'],
    [1e-12, 'n'],
  ])('gives %d the prefix %j', (largest, symbol) => {
    expect(siPrefix(largest).symbol).toBe(symbol);
  });

  it.each([0, -5, NaN, Infinity])('gives %d no prefix', (largest) => {
    expect(siPrefix(largest).symbol).toBe('');
  });
});

describe('siTickFormat', () => {
  it('gives every tick of an axis the prefix of its largest tick', () => {
    expect(labels(siTickFormat, 0, 2_000_000, 4)).toEqual(['0', '0.5M', '1.0M', '1.5M', '2.0M']);
  });

  it('takes the decimals from the step after the prefix', () => {
    expect(labels(siTickFormat, 0, 4_000_000, 4)).toEqual(['0', '1M', '2M', '3M', '4M']);
    expect(labels(siTickFormat, 0, 3000, 6)).toEqual([
      '0',
      '0.5k',
      '1.0k',
      '1.5k',
      '2.0k',
      '2.5k',
      '3.0k',
    ]);
  });

  it('writes no prefix for values below 1000', () => {
    expect(labels(siTickFormat, -1.2, 1.2, 5)).toEqual(['-1.0', '-0.5', '0', '0.5', '1.0']);
    expect(labels(siTickFormat, 0, 400, 4)).toEqual(['0', '100', '200', '300', '400']);
  });

  it('writes small values with m and µ', () => {
    expect(labels(siTickFormat, 0, 0.004, 4)).toEqual(['0', '1m', '2m', '3m', '4m']);
    expect(labels(siTickFormat, 0, 0.000002, 2)).toEqual(['0', '1µ', '2µ']);
  });

  it('keeps the sign of a negative value', () => {
    expect(labels(siTickFormat, -2_000_000, 0, 2)).toEqual(['-2M', '-1M', '0']);
  });

  it('writes a position of 2,000,000,000 counts in a few characters', () => {
    expect(labels(siTickFormat, 0, 2_000_000_000, 4)).toEqual([
      '0',
      '0.5G',
      '1.0G',
      '1.5G',
      '2.0G',
    ]);
  });
});

describe('fullTickFormat', () => {
  it('writes the full number with the decimals of the step', () => {
    expect(labels(fullTickFormat, 0, 2_000_000, 4)).toEqual([
      '0',
      '500,000',
      '1,000,000',
      '1,500,000',
      '2,000,000',
    ]);
    expect(labels(fullTickFormat, -1.2, 1.2, 5)).toEqual(['-1.0', '-0.5', '0.0', '0.5', '1.0']);
  });
});

describe('timeDecimals', () => {
  it.each([
    [10_000, 0],
    [1000, 0],
    [500, 1],
    [100, 1],
    [20, 2],
    [1, 3],
    [0.5, 4],
  ])('gives a step of %f ms %i decimals of a second', (step, decimals) => {
    expect(timeDecimals(step)).toBe(decimals);
  });
});

describe('formatTime', () => {
  it('writes seconds with the decimals given', () => {
    expect(formatTime(15_400, 1, 'en-US')).toBe('15.4 s');
    expect(formatTime(15_000, 1, 'en-US')).toBe('15.0 s');
    expect(formatTime(1_234_500, 0, 'en-US')).toBe('1,235 s');
    expect(formatTime(15_437, 3, 'de-DE')).toBe('15,437 s');
  });

  it('never writes -0', () => {
    expect(formatTime(-0, 1, 'en-US')).toBe('0.0 s');
  });
});
