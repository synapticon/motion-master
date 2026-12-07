import { describe, expect, it } from 'vitest';
import { gridShown } from '../src/grid.ts';

describe('gridShown', () => {
  it('always shows the grid of a lane with one scale', () => {
    expect(gridShown(['velocity'], 'velocity', undefined)).toBe(true);
    expect(gridShown(['velocity'], 'velocity', false)).toBe(true);
  });

  it('shows only the first scale of a lane with several scales when no scale sets grid', () => {
    const lane = ['position', 'velocity', 'torque'];
    expect(lane.map((name) => gridShown(lane, name, undefined))).toEqual([true, false, false]);
  });

  it('follows the grid a scale sets in a lane with several scales', () => {
    const lane = ['position', 'velocity'];
    expect(gridShown(lane, 'position', false)).toBe(false);
    expect(gridShown(lane, 'velocity', true)).toBe(true);
  });
});
