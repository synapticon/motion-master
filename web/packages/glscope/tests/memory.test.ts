import { describe, expect, it } from 'vitest';
import { estimateMemory } from '../src/memory.ts';

/**
 * The benchmark case: 2 minutes at 1 kHz, 64 traces, fixed data, a canvas of 2000 × 333, and wide
 * traces, so the cover images count.
 */
const CASE = {
  rows: 120_000,
  traces: 64,
  live: false,
  canvasWidth: 2000,
  canvasHeight: 333,
  wideTraces: true,
};

describe('estimateMemory', () => {
  it('counts the columns, the search copy of x and the cover images without the reduction', () => {
    expect(estimateMemory({ ...CASE, reduction: false })).toEqual({
      // 65 columns of 64-bit floats, and the search copy of x.
      cpu: 65 * 120_000 * 8 + 120_000 * 8,
      // 65 buffers of 32-bit floats, and 4 RGBA8 cover images.
      gpu: 65 * 120_000 * 4 + 2000 * 333 * 16,
      reductionCpu: 0,
      reductionGpu: 0,
    });
  });

  it('adds the pyramids, the copies and the min/max pass with the reduction', () => {
    const memory = estimateMemory({ ...CASE, reduction: true });
    // The levels hold 15000, 1875, 235, 30, 4 and 1 blocks, 9 bytes each, for 65 columns.
    expect(memory.reductionCpu).toBe(65 * 17_145 * 9);
    // The copies take 59 texture rows of 2048 texels: x 8 bytes a texel, a trace 4. The pyramids
    // take 8 rows for the first level and 1 row for each of the 5 others, for 64 traces, 16 bytes a
    // texel. The runs take 1 row, the answers 1 row per trace, 8 bytes a texel. The reduced points
    // are 2 per pixel column, 8 bytes each.
    expect(memory.reductionGpu).toBe(
      59 * 2048 * (8 + 64 * 4) + 13 * 64 * 2048 * 16 + 65 * 2048 * 8 + 2 * 2000 * 8,
    );
    expect(memory.cpu).toBe(65 * 120_000 * 8 + 120_000 * 8 + memory.reductionCpu);
    expect(memory.gpu).toBe(65 * 120_000 * 4 + 2000 * 333 * 16 + memory.reductionGpu);
  });

  it('gives live data one more slot on the GPU', () => {
    const fixed = estimateMemory({ ...CASE, reduction: false });
    const live = estimateMemory({ ...CASE, live: true, reduction: false });
    expect(live.gpu - fixed.gpu).toBe(65 * 4);
    expect(live.cpu).toBe(fixed.cpu);
  });

  it('counts no cover images without a wide trace', () => {
    const wide = estimateMemory({ ...CASE, reduction: false });
    const plain = estimateMemory({ ...CASE, reduction: false, wideTraces: false });
    expect(wide.gpu - plain.gpu).toBe(2000 * 333 * 16);
    expect(plain.cpu).toBe(wide.cpu);
  });

  it('counts only the cover images without rows', () => {
    expect(estimateMemory({ ...CASE, rows: 0, reduction: true })).toEqual({
      cpu: 0,
      gpu: 2000 * 333 * 16,
      reductionCpu: 0,
      reductionGpu: 0,
    });
  });
});
