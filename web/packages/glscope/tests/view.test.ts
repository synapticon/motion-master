import { describe, expect, it } from 'vitest';
import { dragZoom, panRange, wheelNotches, zoomRange } from '../src/view.ts';

describe('zoomRange', () => {
  it('zooms in around the middle', () => {
    expect(zoomRange([0, 100], 0.8, 50, 1)).toEqual([10, 90]);
  });

  it('zooms out around the middle', () => {
    expect(zoomRange([10, 90], 1.25, 50, 1)).toEqual([0, 100]);
  });

  it('keeps the anchor at its place in the range', () => {
    const [min, max] = zoomRange([0, 100], 0.5, 20, 1);
    expect((20 - min) / (max - min)).toBeCloseTo(0.2);
    expect(max - min).toBe(50);
  });

  it('keeps an anchor outside the range at its place too', () => {
    expect(zoomRange([0, 100], 0.5, 200, 1)).toEqual([100, 150]);
  });

  it('stops a zoom in at the smallest width', () => {
    expect(zoomRange([0, 10], 0.1, 5, 4)).toEqual([3, 7]);
  });

  it('keeps the steps of a large x', () => {
    const base = 1_735_821_000_000;
    expect(zoomRange([base, base + 1000], 0.5, base + 500, 1)).toEqual([base + 250, base + 750]);
  });
});

describe('panRange', () => {
  it('moves toward larger values by a share of the width', () => {
    expect(panRange([0, 100], 0.1)).toEqual([10, 110]);
  });

  it('moves toward smaller values with a negative share', () => {
    expect(panRange([0, 100], -0.1)).toEqual([-10, 90]);
  });
});

describe('wheelNotches', () => {
  it('counts 100 pixels as one notch', () => {
    expect(wheelNotches(-100, 0)).toBe(-1);
  });

  it('counts 3 lines as one notch', () => {
    expect(wheelNotches(6, 1)).toBe(2);
  });

  it('counts a page as one notch', () => {
    expect(wheelNotches(1, 2)).toBe(1);
  });

  it('gives a fraction of a notch for a touchpad', () => {
    expect(wheelNotches(4, 0)).toBeCloseTo(0.04);
  });
});

describe('dragZoom', () => {
  it('gives 1 for no move', () => {
    expect(dragZoom(0, 400, 0.25)).toBe(1);
  });

  it('gives the factor over the whole plot toward larger values', () => {
    expect(dragZoom(400, 400, 0.25)).toBeCloseTo(0.25);
  });

  it('divides by the factor over the whole plot toward smaller values', () => {
    expect(dragZoom(-400, 400, 0.25)).toBeCloseTo(4);
  });

  it('undoes a zoom with a drag of the same distance back', () => {
    expect(dragZoom(150, 400, 0.25) * dragZoom(-150, 400, 0.25)).toBeCloseTo(1);
  });

  it('scales with the plot, so the same share of the plot gives the same zoom', () => {
    expect(dragZoom(100, 400, 0.5)).toBeCloseTo(dragZoom(200, 800, 0.5));
  });
});
