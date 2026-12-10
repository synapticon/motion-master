// The memory estimate of a chart before it holds the data: the same sizes that `dataInfo.memory`
// adds up after the draws, computed from the settings alone.
import type { GlscopeMemory } from './glscope.ts';
import { dataTextureBytes, sharedPyramidLayout, textureRows } from './gpu-pyramid.ts';
import { pyramidLevelBlocks } from './pyramid.ts';

/** What `estimateMemory` needs to know about a chart. */
export interface GlscopeMemorySettings {
  /** The rows: the capacity for live data, or the length of fixed data. */
  rows: number;
  /** The number of traces, one data column each. x is one more column, shared by every trace. */
  traces: number;
  /** Whether the data is live, in a ring, or fixed, from `setData`. */
  live: boolean;
  /** Whether the reduction runs. It holds its part only while a draw reduces. */
  reduction: boolean;
  /** The width of the canvas in device pixels. */
  canvasWidth: number;
  /** The height of the canvas in device pixels. */
  canvasHeight: number;
  /**
   * Whether a trace has a width other than 1. Only then does the chart hold the cover images, 16
   * bytes per pixel of the canvas.
   */
  wideTraces: boolean;
}

/** The bytes of one value of a column on the CPU, a 64-bit float. */
const CPU_VALUE = 8;
/** The bytes of one value of a column on the GPU, a 32-bit float. */
const GPU_VALUE = 4;
/** The bytes of one block of a pyramid on the CPU: the slots of the min and the max, and a flag. */
const CPU_BLOCK = 4 + 4 + 1;
/** The number of cover images, each `RGBA8`, 4 bytes a pixel. */
const COVER_BYTES_PER_PIXEL = 4 * 4;

/**
 * Estimates the memory that a chart holds with some settings, as `dataInfo.memory` reports it
 * after a draw. It assumes one data column per trace and no gaps in the data, and it takes the
 * canvas width as the plot width, so the min/max pass is the largest that the canvas allows.
 *
 * @param settings The settings of the chart.
 * @returns The bytes.
 */
export function estimateMemory(settings: GlscopeMemorySettings): GlscopeMemory {
  const { rows, traces, live, reduction, canvasWidth, canvasHeight, wideTraces } = settings;
  /** The columns, x first. */
  const columns = traces + 1;
  /** The bytes of the cover images. */
  const cover = wideTraces ? canvasWidth * canvasHeight * COVER_BYTES_PER_PIXEL : 0;
  if (rows < 1) {
    return { cpu: 0, gpu: cover, reductionCpu: 0, reductionGpu: 0 };
  }
  // The ring and the search copy of x cover every slot, and the GPU ring holds one more slot.
  /** The bytes of the columns and of the search copy of x on the CPU. */
  const cpuData = columns * rows * CPU_VALUE + rows * CPU_VALUE;
  /** The bytes of the buffers of the columns. */
  const gpuData = columns * (live ? rows + 1 : rows) * GPU_VALUE;
  if (!reduction) {
    return { cpu: cpuData, gpu: gpuData + cover, reductionCpu: 0, reductionGpu: 0 };
  }
  /** The blocks of each level of one pyramid. */
  const levelBlocks = pyramidLevelBlocks(rows);
  /** The bytes of the pyramids on the CPU: one per column, x included. */
  const reductionCpu = columns * levelBlocks.reduce((sum, blocks) => sum + blocks, 0) * CPU_BLOCK;
  /** The texture rows of a copy of one column. */
  const valueRows = textureRows(rows);
  /** The bytes of the copies of the columns: x as `RG32F`, the traces as `R32F`. */
  const values = dataTextureBytes(valueRows, 8) + traces * dataTextureBytes(valueRows, 4);
  /** The bytes of the copy of the pyramids of the traces, as `RGBA32I`. No trace makes no copy. */
  const pyramids =
    traces < 1 ? 0 : dataTextureBytes(sharedPyramidLayout(levelBlocks, traces).rows, 16);
  // One run per pixel column. The runs texture holds the runs once, the answer texture once per
  // trace, both as `RG32I`.
  /** The texture rows of the runs of one trace. */
  const runRows = textureRows(canvasWidth);
  /** The bytes of the textures of the min/max pass, which does not run without a trace. */
  const pass =
    traces < 1 ? 0 : dataTextureBytes(runRows, 8) + dataTextureBytes(runRows * traces, 8);
  /** The bytes of the buffer of the reduced points: two points per run, 8 bytes each. */
  const points = 2 * canvasWidth * 8;
  /** The bytes that the reduction holds on the GPU. */
  const reductionGpu = values + pyramids + pass + points;
  return {
    cpu: cpuData + reductionCpu,
    gpu: gpuData + cover + reductionGpu,
    reductionCpu,
    reductionGpu,
  };
}
