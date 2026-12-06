import { describe, expect, it } from 'vitest';
import type { GlscopeOptions } from '../src/glscope.ts';
import {
  applyOptions,
  OPTION_SETTERS,
  SETTABLE_OPTIONS,
  type OptionTarget,
  type OptionValues,
  type SettableOption,
} from '../src/react-props.ts';

/** A value that the fake chart refuses. */
const BAD = -1;

/**
 * A fake chart. Each set method records its name and its value, and refuses `BAD` as the real
 * chart refuses a bad value.
 */
function fakeTarget(): { target: OptionTarget; calls: [string, unknown][] } {
  /** Every call, in order. */
  const calls: [string, unknown][] = [];
  /** The fake, which answers every method name with a recording setter. */
  const target = new Proxy(
    {},
    {
      get: (_, name) => (value: unknown) => {
        if (value === BAD) {
          throw new Error(`bad ${String(name)}`);
        }
        calls.push([String(name), value]);
      },
    },
  );
  return { target: target as OptionTarget, calls };
}

/** One applyOptions call with fresh maps, and what it did. */
function applyOnce(props: GlscopeOptions) {
  const { target, calls } = fakeTarget();
  const given: OptionValues = new Map();
  const held: OptionValues = new Map();
  const errors: [SettableOption, string][] = [];
  applyOptions(target, props, given, held, (option, error) => errors.push([option, error.message]));
  return { target, calls, given, held, errors };
}

describe('OPTION_SETTERS', () => {
  it('calls the set method with the name of its option', () => {
    for (const option of SETTABLE_OPTIONS) {
      const { target, calls } = fakeTarget();
      (OPTION_SETTERS[option] as (target: OptionTarget, value: unknown) => void)(target, 1);
      expect(calls).toEqual([[`set${option[0].toUpperCase()}${option.slice(1)}`, 1]]);
    }
  });
});

describe('applyOptions', () => {
  it('gives every prop that is set, and the locale also when it is undefined', () => {
    const { calls } = applyOnce({ laneGap: 4, window: 2000 });
    expect(calls).toEqual([
      ['setLaneGap', 4],
      ['setWindow', 2000],
      ['setLocale', undefined],
    ]);
  });

  it('gives nothing again while the props stay the same', () => {
    const traces = [{ column: 1, label: 'Position', color: '#1976d2' }];
    const { target, calls, given, held } = applyOnce({ traces, laneGap: 4 });
    calls.length = 0;
    applyOptions(target, { traces, laneGap: 4 }, given, held, () => {});
    expect(calls).toEqual([]);
  });

  it('gives only the prop that changed', () => {
    const { target, calls, given, held } = applyOnce({ laneGap: 4, window: 2000 });
    calls.length = 0;
    applyOptions(target, { laneGap: 8, window: 2000 }, given, held, () => {});
    expect(calls).toEqual([['setLaneGap', 8]]);
  });

  it('gives an array again when it is another array with the same items', () => {
    const { target, calls, given, held } = applyOnce({ hoverLineDash: [4, 3] });
    calls.length = 0;
    applyOptions(target, { hoverLineDash: [4, 3] }, given, held, () => {});
    expect(calls).toEqual([['setHoverLineDash', [4, 3]]]);
  });

  it('keeps the value of the chart when a prop goes back to undefined', () => {
    const { target, calls, given, held } = applyOnce({ laneGap: 4 });
    calls.length = 0;
    applyOptions(target, {}, given, held, () => {});
    expect(calls).toEqual([]);
    expect(held.get('laneGap')).toBe(4);
  });

  it('reports a refused value, keeps the held value, and does not give it again', () => {
    const { target, calls, given, held, errors } = applyOnce({ laneGap: 4 });
    applyOptions(target, { laneGap: BAD }, given, held, (option, error) =>
      errors.push([option, error.message]),
    );
    expect(errors).toEqual([['laneGap', 'bad setLaneGap']]);
    expect(held.get('laneGap')).toBe(4);
    calls.length = 0;
    applyOptions(target, { laneGap: BAD }, given, held, () => {});
    expect(calls).toEqual([]);
    applyOptions(target, { laneGap: 6 }, given, held, () => {});
    expect(calls).toEqual([['setLaneGap', 6]]);
    expect(held.get('laneGap')).toBe(6);
  });

  it('gives the other props when one is refused', () => {
    const { calls, held, errors } = applyOnce({ laneGap: BAD, window: 2000 });
    expect(errors.map(([option]) => option)).toEqual(['laneGap']);
    expect(calls).toContainEqual(['setWindow', 2000]);
    expect(held.has('laneGap')).toBe(false);
  });
});
