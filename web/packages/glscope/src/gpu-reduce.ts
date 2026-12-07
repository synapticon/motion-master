import {
  createDataTexture,
  TEXTURE_SHIFT,
  TEXTURE_WIDTH,
  textureRows,
  writeTexels,
} from './gpu-pyramid.ts';
import type { RowSpan } from './reduce.ts';

/**
 * The most pyramid levels the min/max shader walks. Each level is 8 times coarser, so 12 levels
 * cover 8^12 slots, more than any texture holds.
 */
export const MAX_PYRAMID_LEVELS = 12;

/**
 * The source of the vertex shader of the min/max pass, in GLSL ES 3.00. It reads no attribute. Its
 * three vertices, numbered by `gl_VertexID`, make one triangle that covers the whole viewport, so
 * the fragment shader runs once for every texel of the answer rows.
 */
export const MINMAX_VERTEX_SHADER_SOURCE = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * The source of the fragment shader of the min/max pass, in GLSL ES 3.00.
 *
 * Each fragment answers one run of rows of one trace: the slots of the smallest and the largest
 * value. It walks the run from left to right and takes the largest pyramid block that starts at
 * the slot and lies inside the run, as `queryMinMax` does on the CPU, with the same rules:
 *
 * - The first part gives both answers. A later part replaces one only with a strictly smaller or
 *   larger value, so of equal values the earlier slot wins.
 * - A block that holds `NaN` is never used whole. The walk takes the smaller block at the same slot.
 * - A `NaN` in the first slot stays the answer, because no value compares smaller or larger than
 *   it. A later `NaN` changes nothing. The shader tests for `NaN` with `isnan`, because GLSL does
 *   not promise how a comparison with `NaN` behaves.
 * - A run that passes the end of the ring is walked in two parts, the part up to the end first, so
 *   that the parts stay in row order.
 *
 * The values are 32-bit floats relative to the column's origin. Two values that differ only past
 * that precision compare equal here, so the earlier slot wins where the CPU can pick the other one.
 * The two points then lie at the same height.
 *
 * - `u_values` holds the column, slot by slot. `u_blocks` holds the pyramid in the form of
 *   `packBlocks`, level after level from the texture row in `u_levelRow`.
 * - `u_runs` holds each run as its first slot and its number of rows.
 * - `u_firstRow` is the first texture row of this trace's answers. A run is numbered from there.
 * - The output is the two slots. A texel past the last run gets -1.
 */
export const MINMAX_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_values;
uniform highp isampler2D u_blocks;
uniform highp isampler2D u_runs;
uniform int u_levels;
uniform int u_levelRow[${MAX_PYRAMID_LEVELS}];
uniform int u_slots;
uniform int u_runCount;
uniform int u_firstRow;
out ivec2 o_slots;

// The answer so far: the two values, their slots, and whether the value of the first part is NaN.
float lo;
float hi;
int loSlot;
int hiSlot;
bool firstIsNaN;

// Walks the slots from first up to end, and adds them to the answer so far.
void walk(int first, int end) {
  int slot = first;
  while (slot < end) {
    // The largest block that starts at this slot and lies inside the run. -1 means one slot.
    int level = -1;
    int shift = 0;
    while (level + 1 < u_levels) {
      int next = shift + 3;
      if ((slot & ((1 << next) - 1)) != 0) {
        break;
      }
      // The short last block of a level fits a run that ends at the last slot.
      if (slot + (1 << next) > end && end < u_slots) {
        break;
      }
      level++;
      shift = next;
    }
    ivec4 block = ivec4(0);
    while (level >= 0) {
      int index = slot >> shift;
      block = texelFetch(u_blocks, ivec2(index & ${TEXTURE_WIDTH - 1}, u_levelRow[level] + (index >> ${TEXTURE_SHIFT})), 0);
      // -1 marks a block that holds NaN.
      if (block.z >= 0) {
        break;
      }
      level--;
      shift -= 3;
    }
    float partLo;
    float partHi;
    int partLoSlot;
    int partHiSlot;
    bool partIsNaN = false;
    if (level < 0) {
      partLo = texelFetch(u_values, ivec2(slot & ${TEXTURE_WIDTH - 1}, slot >> ${TEXTURE_SHIFT}), 0).r;
      partHi = partLo;
      partLoSlot = slot;
      partHiSlot = slot;
      partIsNaN = isnan(partLo);
    } else {
      partLo = intBitsToFloat(block.x);
      partHi = intBitsToFloat(block.y);
      partLoSlot = block.z;
      partHiSlot = block.w;
    }
    slot = min(slot + (1 << shift), u_slots);
    if (loSlot < 0) {
      lo = partLo;
      hi = partHi;
      loSlot = partLoSlot;
      hiSlot = partHiSlot;
      firstIsNaN = partIsNaN;
      continue;
    }
    if (firstIsNaN || partIsNaN) {
      continue;
    }
    if (partLo < lo) {
      lo = partLo;
      loSlot = partLoSlot;
    }
    if (partHi > hi) {
      hi = partHi;
      hiSlot = partHiSlot;
    }
  }
}

void main() {
  int run = (int(gl_FragCoord.y) - u_firstRow) * ${TEXTURE_WIDTH} + int(gl_FragCoord.x);
  if (run >= u_runCount) {
    o_slots = ivec2(-1);
    return;
  }
  ivec2 firstAndCount = texelFetch(u_runs, ivec2(run & ${TEXTURE_WIDTH - 1}, run >> ${TEXTURE_SHIFT}), 0).xy;
  lo = 0.0;
  hi = 0.0;
  loSlot = -1;
  hiSlot = -1;
  firstIsNaN = false;
  int end = firstAndCount.x + firstAndCount.y;
  walk(firstAndCount.x, min(end, u_slots));
  if (end > u_slots) {
    walk(0, end - u_slots);
  }
  o_slots = ivec2(loSlot, hiSlot);
}
`;

/**
 * Turns the runs of `columnRuns`, which are rows, into the form the min/max shader reads: the slot
 * of the first row and the number of rows of each run.
 *
 * @param runs The runs, as pairs of the first row and the row after the last.
 * @param span Where the rows lie in the storage.
 * @returns The slot and the count of each run, as pairs.
 */
export function runSlots(runs: Int32Array, span: RowSpan): Int32Array {
  /** The pairs. */
  const out = new Int32Array(runs.length);
  for (let run = 0; run < runs.length; run += 2) {
    out[run] = (span.start + runs[run]) % span.capacity;
    out[run + 1] = runs[run + 1] - runs[run];
  }
  return out;
}

/** The GPU copies of one trace's column that the min/max pass reads. */
export interface GpuTraceInput {
  /** The index of the trace in the list of traces. */
  trace: number;
  /** The texture of the column's values. */
  values: WebGLTexture;
  /** The texture of the column's pyramid. */
  blocks: WebGLTexture;
  /** The first texture row of each level of the pyramid. */
  levelRows: number[];
}

/** Where the answers of the last min/max pass lie in the answer texture. */
export interface GpuAnswers {
  /** The answer texture: two slots per run, as `RG32I`. */
  texture: WebGLTexture;
  /** The number of runs. */
  runs: number;
  /** The texture rows of the answers of one trace. */
  rowsPerTrace: number;
  /** The first texture row of each trace's answers, by the index of the trace. */
  firstRow: Map<number, number>;
}

/**
 * The min/max pass on the GPU: it answers every run of every trace in one draw call per trace,
 * into an answer texture of two slots per run. It owns its program, its textures and its
 * framebuffer. A lost context makes them invalid, so the chart makes a new one after a restore.
 */
export class GpuReduction {
  /** The program of the pass. */
  private readonly program: WebGLProgram;
  /** Where each uniform of the program lives. */
  private readonly uniforms: {
    levels: WebGLUniformLocation | null;
    levelRow: WebGLUniformLocation | null;
    slots: WebGLUniformLocation | null;
    runCount: WebGLUniformLocation | null;
    firstRow: WebGLUniformLocation | null;
  };
  /** The framebuffer the pass draws into, with the answer texture attached. */
  private readonly framebuffer: WebGLFramebuffer;
  /** The texture of the runs. It grows when the runs need more rows. */
  private runsTexture: WebGLTexture | null = null;
  /** The texture rows of `runsTexture`. */
  private runsRows = 0;
  /** The answer texture: two slots per run, the runs of each trace on rows of their own. */
  private answerTexture: WebGLTexture | null = null;
  /** The texture rows of `answerTexture`. */
  private answerRows = 0;
  /** Where the answers of the last pass lie, or `null` before the first pass. */
  answers: GpuAnswers | null = null;

  /**
   * Prepares the pass.
   *
   * @param gl The context.
   * @param program The linked program of `MINMAX_VERTEX_SHADER_SOURCE` and
   *   `MINMAX_FRAGMENT_SHADER_SOURCE`.
   */
  constructor(gl: WebGL2RenderingContext, program: WebGLProgram) {
    this.program = program;
    this.uniforms = {
      levels: gl.getUniformLocation(program, 'u_levels'),
      levelRow: gl.getUniformLocation(program, 'u_levelRow'),
      slots: gl.getUniformLocation(program, 'u_slots'),
      runCount: gl.getUniformLocation(program, 'u_runCount'),
      firstRow: gl.getUniformLocation(program, 'u_firstRow'),
    };
    // The texture units never change, so they are set once.
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'u_values'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'u_blocks'), 1);
    gl.uniform1i(gl.getUniformLocation(program, 'u_runs'), 2);
    this.framebuffer = gl.createFramebuffer();
  }

  /**
   * Answers every run of every trace.
   *
   * @param gl The context.
   * @param runs The runs, as pairs of the first slot and the number of rows (see `runSlots`).
   * @param slots The number of slots of the storage.
   * @param traces The GPU copies of each trace's column.
   * @param maxTextureSize The largest texture size of the GPU.
   * @returns Whether the pass ran. It does not run when the answers need a texture larger than the
   *   GPU allows.
   */
  run(
    gl: WebGL2RenderingContext,
    runs: Int32Array,
    slots: number,
    traces: GpuTraceInput[],
    maxTextureSize: number,
  ): boolean {
    /** The number of runs. */
    const runCount = runs.length / 2;
    /** The texture rows of the answers of one trace. */
    const rowsPerTrace = Math.max(1, textureRows(runCount));
    /** The texture rows of all answers. */
    const answerRows = rowsPerTrace * traces.length;
    if (answerRows > maxTextureSize || traces.length === 0) {
      this.answers = null;
      return false;
    }
    if (this.runsRows < rowsPerTrace) {
      if (this.runsTexture !== null) {
        gl.deleteTexture(this.runsTexture);
      }
      this.runsTexture = createDataTexture(gl, gl.RG32I, rowsPerTrace);
      this.runsRows = rowsPerTrace;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.runsTexture);
    writeTexels(gl, 0, runs, 2, gl.RG_INTEGER, gl.INT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
    if (this.answerRows < answerRows) {
      if (this.answerTexture !== null) {
        gl.deleteTexture(this.answerTexture);
      }
      this.answerTexture = createDataTexture(gl, gl.RG32I, answerRows);
      this.answerRows = answerRows;
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        this.answerTexture,
        0,
      );
    }
    gl.useProgram(this.program);
    // An integer target is never blended, and the trace drawing turns blending on again.
    gl.disable(gl.BLEND);
    gl.uniform1i(this.uniforms.slots, slots);
    gl.uniform1i(this.uniforms.runCount, runCount);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.runsTexture);
    /** Where the answers of each trace lie. */
    const firstRow = new Map<number, number>();
    /** The first texture row of each level, padded to the length of the uniform array. */
    const levelRow = new Int32Array(MAX_PYRAMID_LEVELS);
    traces.forEach((input, index) => {
      /** The first texture row of this trace's answers. */
      const row = index * rowsPerTrace;
      firstRow.set(input.trace, row);
      levelRow.fill(0);
      levelRow.set(input.levelRows.slice(0, MAX_PYRAMID_LEVELS));
      gl.uniform1i(this.uniforms.levels, Math.min(input.levelRows.length, MAX_PYRAMID_LEVELS));
      gl.uniform1iv(this.uniforms.levelRow, levelRow);
      gl.uniform1i(this.uniforms.firstRow, row);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input.values);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, input.blocks);
      // The viewport covers this trace's answer rows only, so the triangle fills exactly them.
      gl.viewport(0, row, TEXTURE_WIDTH, rowsPerTrace);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.answers = { texture: this.answerTexture!, runs: runCount, rowsPerTrace, firstRow };
    return true;
  }

  /**
   * Deletes the program, the textures and the framebuffer.
   *
   * @param gl The context.
   */
  destroy(gl: WebGL2RenderingContext): void {
    gl.deleteProgram(this.program);
    gl.deleteFramebuffer(this.framebuffer);
    for (const texture of [this.runsTexture, this.answerTexture]) {
      if (texture !== null) {
        gl.deleteTexture(texture);
      }
    }
  }
}
