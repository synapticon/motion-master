import { describe, expect, it } from 'vitest';
import { COVER_CHANNELS, coverSteps } from '../src/cover.ts';

describe('coverSteps', () => {
  it('gives a lane without traces no steps', () => {
    expect(coverSteps([])).toEqual([]);
  });

  it('draws plain lines onto the canvas', () => {
    expect(coverSteps([false, false])).toEqual([
      { channel: null, composite: false },
      { channel: null, composite: false },
    ]);
  });

  it('lays a single wide trace onto the canvas after it', () => {
    expect(coverSteps([true])).toEqual([{ channel: 0, composite: true }]);
  });

  it('groups wide traces that follow each other, up to one per channel', () => {
    /** Six wide traces: a full group, then a group of two. */
    const steps = coverSteps([true, true, true, true, true, true]);
    expect(steps.map((step) => step.channel)).toEqual([0, 1, 2, 3, 0, 1]);
    expect(steps.map((step) => step.composite)).toEqual([false, false, false, true, false, true]);
    expect(COVER_CHANNELS).toBe(4);
  });

  it('ends a group before a plain line, so the line lies above the traces before it', () => {
    const steps = coverSteps([true, true, false, true]);
    expect(steps).toEqual([
      { channel: 0, composite: false },
      { channel: 1, composite: true },
      { channel: null, composite: false },
      { channel: 0, composite: true },
    ]);
  });

  it('lays every wide trace onto the canvas exactly once', () => {
    for (let mask = 0; mask < 1 << 10; mask++) {
      /** Ten traces, wide where the bit is set. */
      const wide = Array.from({ length: 10 }, (_, bit) => (mask & (1 << bit)) !== 0);
      /** The steps. */
      const steps = coverSteps(wide);
      /** The channels of the open group, which a composite empties. */
      let open: number[] = [];
      for (let index = 0; index < wide.length; index++) {
        const step = steps[index];
        expect(step.channel === null).toBe(!wide[index]);
        if (step.channel === null) {
          // A plain line is drawn onto the canvas, so no wide trace may wait in front of it.
          expect(open).toEqual([]);
          continue;
        }
        expect(step.channel).toBe(open.length);
        open.push(step.channel);
        if (step.composite) {
          open = [];
        }
      }
      expect(open).toEqual([]);
    }
  });
});
