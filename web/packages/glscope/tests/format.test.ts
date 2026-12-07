import { describe, expect, it } from 'vitest';
import { formatX, fullTickFormat, siPrefix, siTickFormat, xValueDecimals } from '../src/format.ts';
import { checkXOrigin, checkXScale } from '../src/glscope.ts';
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

describe('formatX', () => {
  it('writes the number, a space and the unit', () => {
    expect(formatX(15.4, 1, 's', 'en-US')).toBe('15.4 s');
    expect(formatX(15, 1, 's', 'en-US')).toBe('15.0 s');
    expect(formatX(1234.5, 0, 'ms', 'en-US')).toBe('1,235 ms');
    expect(formatX(15.437, 3, 's', 'de-DE')).toBe('15,437 s');
  });

  it('writes the number alone for an empty unit', () => {
    expect(formatX(1200, 0, '', 'en-US')).toBe('1,200');
  });

  it('never writes a negative zero', () => {
    expect(formatX(-0, 1, 's', 'en-US')).toBe('0.0 s');
  });
});

describe('xValueDecimals', () => {
  it.each([
    // x in ms shown in seconds: at least the ms.
    [1, 0.001, 3],
    [0.1, 0.001, 3],
    [0.0001, 0.001, 4],
    // x in µs shown in seconds: at least the µs.
    [1, 0.000001, 6],
    // x shown as it is: the decimals of the step.
    [200, 1, 0],
    [0.5, 1, 1],
    // x in µs shown in ms.
    [10, 0.001, 3],
    // A large scale needs no decimals.
    [1000, 1000, 0],
  ])('step %s and scale %s give %s', (step, scale, decimals) => {
    expect(xValueDecimals(step, scale)).toBe(decimals);
  });

  it('gives at most 20', () => {
    expect(xValueDecimals(1, 1e-30)).toBe(20);
  });

  it('keeps the µs of an epoch time from the origin', () => {
    const origin = 1_735_821_000_123_456;
    const x = (origin + 2_000_001 - origin) * 0.000001;
    expect(formatX(x, xValueDecimals(1, 0.000001), 's', 'en-US')).toBe('2.000001 s');
  });
});

describe('checkXScale', () => {
  it('accepts a finite number larger than 0', () => {
    expect(checkXScale(0.001)).toBe(0.001);
    expect(checkXScale(1)).toBe(1);
  });

  it.each([0, -1, NaN, Infinity])('refuses %s', (scale) => {
    expect(() => checkXScale(scale)).toThrow('glscope needs an x scale');
  });
});

describe('checkXOrigin', () => {
  it('accepts a finite number and first', () => {
    expect(checkXOrigin(0)).toBe(0);
    expect(checkXOrigin(-12.5)).toBe(-12.5);
    expect(checkXOrigin('first')).toBe('first');
  });

  it.each([NaN, Infinity, -Infinity])('refuses %s', (origin) => {
    expect(() => checkXOrigin(origin)).toThrow('glscope needs an x origin');
  });

  it('refuses another string', () => {
    expect(() => checkXOrigin('last' as 'first')).toThrow('glscope needs an x origin');
  });
});
