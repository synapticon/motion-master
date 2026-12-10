import {
  createDataTexture,
  dataTextureBytes,
  type SharedPyramidLayout,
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
 * - A `NaN` is a gap, not a value, so the walk skips it. A run of `NaN` only answers -1, -1. The
 *   shader tests for `NaN` with `isnan`, because GLSL does not promise how a comparison with `NaN`
 *   behaves.
 * - A run that passes the end of the ring is walked in two parts, the part up to the end first, so
 *   that the parts stay in row order.
 *
 * The values are 32-bit floats relative to the column's origin. Two values that differ only past
 * that precision compare equal here, so the earlier slot wins where the CPU can pick the other one.
 * The two points then lie at the same height.
 *
 * - `u_values` holds the column, slot by slot. `u_blocks` holds the pyramids of several columns
 *   in the form of `packBlocks`, laid out by `sharedPyramidLayout`: level after level from the
 *   texture row in `u_levelRow`, and inside a level the `u_columns` columns interleaved row by
 *   row. `u_place` is the place of this column. The address is the one `sharedBlockTexel` gives.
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
uniform int u_columns;
uniform int u_place;
uniform int u_slots;
uniform int u_runCount;
uniform int u_firstRow;
out ivec2 o_slots;

// The answer so far: the two values and their slots.
float lo;
float hi;
int loSlot;
int hiSlot;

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
      block = texelFetch(u_blocks, ivec2(index & ${TEXTURE_WIDTH - 1}, u_levelRow[level] + (index >> ${TEXTURE_SHIFT}) * u_columns + u_place), 0);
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
    if (level < 0) {
      partLo = texelFetch(u_values, ivec2(slot & ${TEXTURE_WIDTH - 1}, slot >> ${TEXTURE_SHIFT}), 0).r;
      partHi = partLo;
      partLoSlot = slot;
      partHiSlot = slot;
    } else {
      partLo = intBitsToFloat(block.x);
      partHi = intBitsToFloat(block.y);
      partLoSlot = block.z;
      partHiSlot = block.w;
    }
    slot = min(slot + (1 << shift), u_slots);
    // A part of one slot can be NaN. A block never is, because a block that holds NaN is not used.
    if (level < 0 && isnan(partLo)) {
      continue;
    }
    if (loSlot < 0) {
      lo = partLo;
      hi = partHi;
      loSlot = partLoSlot;
      hiSlot = partHiSlot;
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
  int end = firstAndCount.x + firstAndCount.y;
  walk(firstAndCount.x, min(end, u_slots));
  if (end > u_slots) {
    walk(0, end - u_slots);
  }
  o_slots = ivec2(loSlot, hiSlot);
}
`;

/**
 * The source of the vertex shader of the points pass, in GLSL ES 3.00. Transform feedback catches
 * its output in a buffer, and the GPU draws nothing.
 *
 * It runs twice per run of rows, once per point. Point 0 of a run is the earlier of its two answer
 * slots, and point 1 the later, by row, as `reduceRuns` orders them. The slot of row 0 is
 * `u_start`, so a slot before it holds a later row. A run whose values are all `NaN` answers -1,
 * and both its points get `NaN`, which is a gap in the line.
 *
 * - `u_answers` holds the two slots of each run, from texture row `u_firstRow` on.
 * - `u_x` holds x as two floats per slot, the large part and the rest. `u_xMin` is the left edge
 *   of the view relative to the origin of x, split the same way. Each part is subtracted from its
 *   own, so x relative to the left edge keeps its small steps also far from the origin of x.
 * - `u_y` holds y, relative to the origin of the column.
 * - `v_point` is the output: x relative to the left edge of the view, and y.
 */
export const POINTS_VERTEX_SHADER_SOURCE = `#version 300 es
precision highp float;
precision highp int;
uniform highp isampler2D u_answers;
uniform highp sampler2D u_x;
uniform highp sampler2D u_y;
uniform int u_firstRow;
uniform int u_start;
uniform int u_slots;
uniform vec2 u_xMin;
out vec2 v_point;
void main() {
  int run = gl_VertexID >> 1;
  ivec2 slots = texelFetch(u_answers, ivec2(run & ${TEXTURE_WIDTH - 1}, u_firstRow + (run >> ${TEXTURE_SHIFT})), 0).xy;
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
  if (slots.x < 0) {
    // 0x7fc00000 is the bits of a quiet NaN. GLSL has no NaN literal.
    float gap = intBitsToFloat(0x7fc00000);
    v_point = vec2(gap, gap);
    return;
  }
  int minRow = (slots.x - u_start + u_slots) % u_slots;
  int maxRow = (slots.y - u_start + u_slots) % u_slots;
  int earlier = minRow <= maxRow ? slots.x : slots.y;
  int later = minRow <= maxRow ? slots.y : slots.x;
  int slot = (gl_VertexID & 1) == 0 ? earlier : later;
  ivec2 texel = ivec2(slot & ${TEXTURE_WIDTH - 1}, slot >> ${TEXTURE_SHIFT});
  vec2 x = texelFetch(u_x, texel, 0).xy;
  v_point = vec2((x.x - u_xMin.x) + (x.y - u_xMin.y), texelFetch(u_y, texel, 0).r);
}
`;

/**
 * The source of the fragment shader of the points pass. WebGL2 needs one to link a program, but the
 * pass turns rasterisation off, so it never runs.
 */
export const POINTS_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
out vec4 o_color;
void main() {
  o_color = vec4(0.0);
}
`;

/** The output of the points pass that transform feedback catches. */
export const POINTS_FEEDBACK_VARYINGS = ['v_point'];

/** The float that `splitFloat` rounds to. */
const ROUNDED = new Float32Array(1);

/**
 * Splits a value into two 32-bit floats: the value rounded, and the rest rounded. Their sum is the
 * value to about 14 digits instead of 7. The GPU subtracts two split values part by part, so the
 * difference of two large values close to each other keeps its small steps.
 *
 * @param value The value.
 * @returns The large part and the rest.
 */
export function splitFloat(value: number): [number, number] {
  ROUNDED[0] = value;
  /** The large part. */
  const high = ROUNDED[0];
  ROUNDED[0] = value - high;
  return [high, ROUNDED[0]];
}

/**
 * Splits part of a column, relative to an origin, into pairs of floats with `splitFloat`, the form
 * of the GPU copy of x. The subtraction happens in full precision, before the split.
 *
 * @param column The column.
 * @param from The index of the first row.
 * @param to The index after the last row.
 * @param origin The value to subtract.
 * @returns Two floats per row.
 */
export function splitFloats(
  column: ArrayLike<number>,
  from: number,
  to: number,
  origin: number,
): Float32Array {
  /** The pairs. */
  const out = new Float32Array(2 * (to - from));
  for (let i = from; i < to; i++) {
    /** The value, split. */
    const [high, low] = splitFloat(column[i] - origin);
    out[2 * (i - from)] = high;
    out[2 * (i - from) + 1] = low;
  }
  return out;
}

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
  /** The place of the column's pyramid in the shared pyramid texture. */
  place: number;
}

/** The texture that holds the pyramids of every column the min/max pass reads. */
export interface GpuPyramids {
  /** The texture. */
  texture: WebGLTexture;
  /** Where each level and each column lies in it. */
  layout: SharedPyramidLayout;
}

/** Where the answers of the last min/max pass lie in the answer texture. */
export interface GpuAnswers {
  /** The answer texture: two slots per run, as `RG32I`. */
  texture: WebGLTexture;
  /** The slot of row 0, for the order of the two points of a run. */
  start: number;
  /** The number of slots of the storage. */
  slots: number;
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
    columns: WebGLUniformLocation | null;
    place: WebGLUniformLocation | null;
    slots: WebGLUniformLocation | null;
    runCount: WebGLUniformLocation | null;
    firstRow: WebGLUniformLocation | null;
  };
  /** The framebuffer the pass draws into, with the answer texture attached. */
  private readonly framebuffer: WebGLFramebuffer;
  /** The program of the points pass. */
  private readonly pointsProgram: WebGLProgram;
  /** Where each uniform of the points program lives. */
  private readonly pointsUniforms: {
    firstRow: WebGLUniformLocation | null;
    start: WebGLUniformLocation | null;
    slots: WebGLUniformLocation | null;
    xMin: WebGLUniformLocation | null;
  };
  /** The transform feedback object of the points pass: which buffer catches the output. */
  private readonly feedback: WebGLTransformFeedback;
  /**
   * An empty vertex array for the points pass, which reads no attribute. A buffer that transform
   * feedback writes must not be an attribute of the bound vertex array.
   */
  private readonly emptyVertexArray: WebGLVertexArrayObject;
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

  /** The bytes of the runs texture and of the answer texture. Both hold `RG32I`, 8 bytes a texel. */
  get bytes(): number {
    /** The bytes of one texel of `RG32I`. */
    const texel = 8;
    return (
      (this.runsTexture === null ? 0 : dataTextureBytes(this.runsRows, texel)) +
      (this.answerTexture === null ? 0 : dataTextureBytes(this.answerRows, texel))
    );
  }

  /**
   * Prepares the pass.
   *
   * @param gl The context.
   * @param program The linked program of `MINMAX_VERTEX_SHADER_SOURCE` and
   *   `MINMAX_FRAGMENT_SHADER_SOURCE`.
   * @param pointsProgram The linked program of `POINTS_VERTEX_SHADER_SOURCE` and
   *   `POINTS_FRAGMENT_SHADER_SOURCE`, with `POINTS_FEEDBACK_VARYINGS` caught.
   */
  constructor(gl: WebGL2RenderingContext, program: WebGLProgram, pointsProgram: WebGLProgram) {
    this.program = program;
    this.uniforms = {
      levels: gl.getUniformLocation(program, 'u_levels'),
      levelRow: gl.getUniformLocation(program, 'u_levelRow'),
      columns: gl.getUniformLocation(program, 'u_columns'),
      place: gl.getUniformLocation(program, 'u_place'),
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
    this.pointsProgram = pointsProgram;
    this.pointsUniforms = {
      firstRow: gl.getUniformLocation(pointsProgram, 'u_firstRow'),
      start: gl.getUniformLocation(pointsProgram, 'u_start'),
      slots: gl.getUniformLocation(pointsProgram, 'u_slots'),
      xMin: gl.getUniformLocation(pointsProgram, 'u_xMin'),
    };
    gl.useProgram(pointsProgram);
    gl.uniform1i(gl.getUniformLocation(pointsProgram, 'u_answers'), 0);
    gl.uniform1i(gl.getUniformLocation(pointsProgram, 'u_x'), 1);
    gl.uniform1i(gl.getUniformLocation(pointsProgram, 'u_y'), 2);
    this.feedback = gl.createTransformFeedback();
    this.emptyVertexArray = gl.createVertexArray();
  }

  /**
   * Answers every run of every trace.
   *
   * @param gl The context.
   * @param runs The runs, as pairs of the first slot and the number of rows (see `runSlots`).
   * @param start The slot of row 0.
   * @param slots The number of slots of the storage.
   * @param traces The GPU copies of each trace's column.
   * @param pyramids The texture of the pyramids of every column in `traces`.
   * @param maxTextureSize The largest texture size of the GPU.
   * @returns Whether the pass ran. It does not run when the answers need a texture larger than the
   *   GPU allows.
   */
  run(
    gl: WebGL2RenderingContext,
    runs: Int32Array,
    start: number,
    slots: number,
    traces: GpuTraceInput[],
    pyramids: GpuPyramids,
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
    /** The levels of the pyramids. */
    const levelRows = pyramids.layout.levelRows;
    levelRow.set(levelRows.slice(0, MAX_PYRAMID_LEVELS));
    // Every trace reads the same pyramid texture, so its layout is set once.
    gl.uniform1i(this.uniforms.levels, Math.min(levelRows.length, MAX_PYRAMID_LEVELS));
    gl.uniform1iv(this.uniforms.levelRow, levelRow);
    gl.uniform1i(this.uniforms.columns, pyramids.layout.columns);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pyramids.texture);
    traces.forEach((input, index) => {
      /** The first texture row of this trace's answers. */
      const row = index * rowsPerTrace;
      firstRow.set(input.trace, row);
      gl.uniform1i(this.uniforms.firstRow, row);
      gl.uniform1i(this.uniforms.place, input.place);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input.values);
      // The viewport covers this trace's answer rows only, so the triangle fills exactly them.
      gl.viewport(0, row, TEXTURE_WIDTH, rowsPerTrace);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.answers = {
      texture: this.answerTexture!,
      start,
      slots,
      runs: runCount,
      rowsPerTrace,
      firstRow,
    };
    return true;
  }

  /**
   * Writes the points of one trace from the answers of the last pass into a buffer: two points per
   * run, x relative to the left edge of the view and y relative to the origin of the column, in the
   * form of `reduceRuns`. When min and max are one slot, the two points are the same.
   *
   * @param gl The context.
   * @param trace The index of the trace.
   * @param buffer The buffer that takes the points. It must hold 8 bytes per point.
   * @param x The GPU copy of x, split with `splitFloats`.
   * @param y The GPU copy of the trace's column.
   * @param xMin The left edge of the view relative to the origin of x, split with `splitFloat`.
   * @returns The number of points, or `null` when the last pass has no answers for the trace.
   */
  writePoints(
    gl: WebGL2RenderingContext,
    trace: number,
    buffer: WebGLBuffer,
    x: WebGLTexture,
    y: WebGLTexture,
    xMin: [number, number],
  ): number | null {
    /** The answers of the last pass. */
    const answers = this.answers;
    /** The first texture row of the trace's answers. */
    const firstRow = answers?.firstRow.get(trace);
    if (answers === null || firstRow === undefined) {
      return null;
    }
    /** The number of points. */
    const points = 2 * answers.runs;
    gl.useProgram(this.pointsProgram);
    gl.uniform1i(this.pointsUniforms.firstRow, firstRow);
    gl.uniform1i(this.pointsUniforms.start, answers.start);
    gl.uniform1i(this.pointsUniforms.slots, answers.slots);
    gl.uniform2f(this.pointsUniforms.xMin, xMin[0], xMin[1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, answers.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, x);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, y);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.emptyVertexArray);
    // WebGL refuses a draw while the buffer that transform feedback writes is also bound for
    // drawing, and the drawing of the trace before leaves it bound as ARRAY_BUFFER.
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.feedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
    // Rasterisation off: the points go into the buffer, not onto the canvas.
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, points);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    // The buffer leaves transform feedback, so the drawing can read it as points.
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindVertexArray(null);
    return points;
  }

  /**
   * Deletes the runs texture and the answer texture, and forgets the answers. The next `prepare`
   * makes the textures again at the size it needs.
   *
   * @param gl The context.
   */
  releaseTextures(gl: WebGL2RenderingContext): void {
    if (this.answerTexture !== null) {
      // A texture stays alive while a framebuffer that is not bound holds it, so detach it first.
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteTexture(this.answerTexture);
    }
    if (this.runsTexture !== null) {
      gl.deleteTexture(this.runsTexture);
    }
    this.runsTexture = null;
    this.runsRows = 0;
    this.answerTexture = null;
    this.answerRows = 0;
    this.answers = null;
  }

  /**
   * Deletes the programs, the textures, the framebuffer and the transform feedback object.
   *
   * @param gl The context.
   */
  destroy(gl: WebGL2RenderingContext): void {
    gl.deleteProgram(this.program);
    gl.deleteFramebuffer(this.framebuffer);
    gl.deleteProgram(this.pointsProgram);
    gl.deleteTransformFeedback(this.feedback);
    gl.deleteVertexArray(this.emptyVertexArray);
    for (const texture of [this.runsTexture, this.answerTexture]) {
      if (texture !== null) {
        gl.deleteTexture(texture);
      }
    }
  }
}
