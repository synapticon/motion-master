import { describe, expect, it } from 'vitest';
import { checkJoins, checkTraces, type GlscopeJoins } from '../src/glscope.ts';

/** A trace with every field it needs, and the width the test gives. */
function trace(width?: number) {
  return { column: 1, label: 'Position', color: '#1976d2', width };
}

describe('checkTraces', () => {
  it('takes a trace without a width, and a width larger than 0', () => {
    expect(() => checkTraces([trace(), trace(1), trace(0.5), trace(12)])).not.toThrow();
  });

  it('refuses a width of 0 or less, or one that is not a finite number', () => {
    for (const width of [0, -1, NaN, Infinity]) {
      expect(() => checkTraces([trace(), trace(width)])).toThrow(
        `glscope trace 1 needs a width larger than 0, not ${width}`,
      );
    }
  });

  it('copies the width', () => {
    expect(checkTraces([trace(3)]).traces[0].width).toBe(3);
  });
});

describe('checkJoins', () => {
  it('takes round and none', () => {
    expect(checkJoins('round')).toBe('round');
    expect(checkJoins('none')).toBe('none');
  });

  it('refuses any other kind', () => {
    expect(() => checkJoins('miter' as GlscopeJoins)).toThrow(
      'glscope has no joins miter, only none, round',
    );
  });
});
