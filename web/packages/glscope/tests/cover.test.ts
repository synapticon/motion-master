import { describe, expect, it } from 'vitest';
import { COVER_CHANNELS, COVER_GROUP, COVER_IMAGES, coverSteps } from '../src/cover.ts';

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

  it('groups wide traces that follow each other, up to one per channel of the cover images', () => {
    expect(COVER_GROUP).toBe(COVER_CHANNELS * COVER_IMAGES);
    /** Eighteen wide traces: a full group, then a group of two. */
    const steps = coverSteps(Array.from({ length: COVER_GROUP + 2 }, () => true));
    expect(steps.map((step) => step.channel)).toEqual([
      ...Array.from({ length: COVER_GROUP }, (_, channel) => channel),
      0,
      1,
    ]);
    expect(steps.map((step) => step.composite)).toEqual([
      ...Array.from({ length: COVER_GROUP }, (_, channel) => channel === COVER_GROUP - 1),
      false,
      true,
    ]);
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
    /** Every 97th mask of 20 bits, and the mask with every trace wide. */
    const masks = [
      ...Array.from({ length: Math.ceil((1 << 20) / 97) }, (_, index) => index * 97),
      (1 << 20) - 1,
    ];
    for (const mask of masks) {
      /** Twenty traces, wide where the bit is set. */
      const wide = Array.from({ length: 20 }, (_, bit) => (mask & (1 << bit)) !== 0);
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
        expect(open.length).toBeLessThanOrEqual(COVER_GROUP);
        if (step.composite) {
          open = [];
        }
      }
      expect(open).toEqual([]);
    }
  });
});
