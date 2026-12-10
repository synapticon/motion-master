import { PYRAMID_BLOCK, type DirtyRun, type Pyramid } from './pyramid.ts';

/**
 * The width of every data texture, in texels. A texture holds a long run of values row by row:
 * texel `i` lies at x `i % TEXTURE_WIDTH` and y `i / TEXTURE_WIDTH`. 2048 is the smallest
 * `MAX_TEXTURE_SIZE` that WebGL2 allows, so the width fits on every GPU.
 */
export const TEXTURE_WIDTH = 2048;

/** `TEXTURE_WIDTH` as a power of 2, so a shader finds the texture row with a shift. */
export const TEXTURE_SHIFT = 11;

/** The 32-bit integers per block in the pyramid texture: min, max, slot of min, slot of max. */
export const INTS_PER_BLOCK = 4;

/**
 * The texture rows that a number of texels needs.
 *
 * @param texels The number of texels.
 * @returns The rows.
 */
export function textureRows(texels: number): number {
  return Math.ceil(texels / TEXTURE_WIDTH);
}

/** The float that `FLOAT_BITS` reads as an integer. */
const FLOAT_VALUE = new Float32Array(1);

/** The bits of `FLOAT_VALUE`, which a shader turns back into the float with `intBitsToFloat`. */
const FLOAT_BITS = new Int32Array(FLOAT_VALUE.buffer);

/**
 * The bits of a value as a 32-bit float relative to an origin. The subtraction happens in full
 * precision, before the rounding, as for the values the GPU draws.
 *
 * @param value The value.
 * @param origin The value to subtract.
 * @returns The bits, as an integer.
 */
function floatBits(value: number, origin: number): number {
  FLOAT_VALUE[0] = value - origin;
  return FLOAT_BITS[0];
}

/**
 * Writes blocks of one level of a pyramid in the form of the pyramid texture: 4 integers per
 * block. The first two are the bits of the smallest and the largest value as 32-bit floats
 * relative to the origin, so the shader compares values without a read of the data texture. The
 * other two are the slots of those values, which give the rows of the two points.
 *
 * A block that holds `NaN` gets -1 as the slot of its smallest value. The shader never uses such a
 * block whole, as on the CPU, so its values do not matter.
 *
 * The values are stored as integer bits, not as floats, because a slot above 2^24 has no exact
 * float.
 *
 * @param pyramid The pyramid.
 * @param values The column the pyramid is built on.
 * @param origin The value the GPU values are relative to.
 * @param level The index of the level.
 * @param first The first block.
 * @param end The block after the last block.
 * @returns 4 integers per block.
 */
export function packBlocks(
  pyramid: Pyramid,
  values: Float64Array,
  origin: number,
  level: number,
  first: number,
  end: number,
): Int32Array {
  /** The level. */
  const { minSlot, maxSlot, nan } = pyramid.levels[level];
  /** The packed blocks. */
  const out = new Int32Array((end - first) * INTS_PER_BLOCK);
  for (let block = first; block < end; block++) {
    /** The index in `out` of the first integer of the block. */
    const at = (block - first) * INTS_PER_BLOCK;
    out[at] = floatBits(values[minSlot[block]], origin);
    out[at + 1] = floatBits(values[maxSlot[block]], origin);
    out[at + 2] = nan[block] === 1 ? -1 : minSlot[block];
    out[at + 3] = maxSlot[block];
  }
  return out;
}

/** A run of blocks of one level. */
export interface BlockRun {
  /** The index of the level. */
  level: number;
  /** The first block. */
  first: number;
  /** The block after the last block. */
  end: number;
}

/**
 * The blocks that a repair of a pyramid over a dirty run changes, level by level: the blocks over
 * the slots of the run. A run that passes the end of the ring gives the blocks over each of its two
 * parts. A run that covers every slot gives every block.
 *
 * @param pyramid The pyramid.
 * @param run The slots that changed.
 * @returns The runs of blocks, in no particular order. Runs of one level do not overlap.
 */
export function changedBlocks(pyramid: Pyramid, run: DirtyRun): BlockRun[] {
  /** The number of slots of the ring. */
  const capacity = pyramid.slots;
  /** The runs of slots that changed, each before the end of the ring. */
  const slotRuns: [number, number][] = [];
  if (run.count >= capacity) {
    slotRuns.push([0, capacity]);
  } else if (run.count > 0) {
    /** The slot after the last slot of the run, before a wrap. */
    const end = run.start + run.count;
    slotRuns.push([run.start, Math.min(end, capacity)]);
    if (end > capacity) {
      slotRuns.push([0, end - capacity]);
    }
  }
  /** The runs of blocks so far. */
  const blocks: BlockRun[] = [];
  for (const [firstSlot, endSlot] of slotRuns) {
    /** The first block of the current level over the slots. */
    let low = Math.floor(firstSlot / PYRAMID_BLOCK);
    /** The last block of the current level over the slots. */
    let high = Math.floor((endSlot - 1) / PYRAMID_BLOCK);
    pyramid.levels.forEach((_, level) => {
      if (level > 0) {
        low = Math.floor(low / PYRAMID_BLOCK);
        high = Math.floor(high / PYRAMID_BLOCK);
      }
      blocks.push({ level, first: low, end: high + 1 });
    });
  }
  return blocks;
}

/**
 * One rectangle of a texture upload, in texels, and where its data starts in the source.
 */
export interface TexelRect {
  /** The first column. */
  x: number;
  /** The first row. */
  y: number;
  /** The columns. */
  width: number;
  /** The rows. */
  height: number;
  /** The index in the source of the first texel. */
  offset: number;
}

/**
 * Splits a run of texels into the rectangles a texture upload takes: the end of the first row, the
 * full rows, and the start of the last row. An upload writes a rectangle, and the run is a line
 * that wraps from row to row.
 *
 * @param first The index of the first texel.
 * @param count The number of texels.
 * @returns At most 3 rectangles, in order.
 */
export function texelRects(first: number, count: number): TexelRect[] {
  /** The rectangles so far. */
  const rects: TexelRect[] = [];
  /** The texel the next rectangle starts at. */
  let texel = first;
  /** The texels left. */
  let left = count;
  /** The index in the source of the next texel. */
  let offset = 0;
  /** Adds a rectangle and moves on past it. */
  const add = (width: number, height: number) => {
    rects.push({
      x: texel % TEXTURE_WIDTH,
      y: Math.floor(texel / TEXTURE_WIDTH),
      width,
      height,
      offset,
    });
    texel += width * height;
    left -= width * height;
    offset += width * height;
  };
  if (left > 0 && texel % TEXTURE_WIDTH !== 0) {
    add(Math.min(left, TEXTURE_WIDTH - (texel % TEXTURE_WIDTH)), 1);
  }
  if (left >= TEXTURE_WIDTH) {
    add(TEXTURE_WIDTH, Math.floor(left / TEXTURE_WIDTH));
  }
  if (left > 0) {
    add(left, 1);
  }
  return rects;
}

/**
 * Where the levels of the pyramids of several columns lie in one shared texture.
 *
 * Every column of the texture has a pyramid of the same size, because every column has the same
 * number of slots. The levels lie one after the other, the finest first. Inside a level, the
 * columns are interleaved row by row: texture row r of the level holds row r of the first column,
 * then row r of the second, and so on. So block b of a level lies at the same x in every column,
 * in neighbouring texture rows, and a run of blocks of one level is one rectangle across every
 * column. One upload then writes that run for every column.
 */
export interface SharedPyramidLayout {
  /** The number of columns in the texture. */
  columns: number;
  /** The first texture row of each level. */
  levelRows: number[];
  /** The texture rows the whole texture needs. */
  rows: number;
}

/**
 * Lays out the pyramids of several columns in one shared texture.
 *
 * @param levelBlocks The number of blocks of each level of one pyramid, the finest first.
 * @param columns The number of columns.
 * @returns The layout.
 */
export function sharedPyramidLayout(levelBlocks: number[], columns: number): SharedPyramidLayout {
  /** The first texture row of each level. */
  const levelRows: number[] = [];
  /** The texture rows so far. */
  let rows = 0;
  for (const blocks of levelBlocks) {
    levelRows.push(rows);
    rows += textureRows(blocks) * columns;
  }
  return { columns, levelRows, rows };
}

/**
 * Finds the texel of one block in the shared texture. The min/max shader computes the same
 * address.
 *
 * @param layout The layout of the texture.
 * @param level The level of the block.
 * @param block The block, counted from the start of its level.
 * @param place The place of the column in the texture.
 * @returns The x and the y of the texel.
 */
export function sharedBlockTexel(
  layout: SharedPyramidLayout,
  level: number,
  block: number,
  place: number,
): { x: number; y: number } {
  return {
    x: block & (TEXTURE_WIDTH - 1),
    y: layout.levelRows[level] + (block >> TEXTURE_SHIFT) * layout.columns + place,
  };
}

/** One rectangle of an upload of a run of blocks of one level, for every column of the texture. */
export interface LevelUpload {
  /** The texel column of the left edge. */
  x: number;
  /** The texture row of the top edge: the row of the first column. */
  y: number;
  /** The number of blocks across. */
  width: number;
  /** The number of texture rows: one per column. */
  height: number;
  /** The first block of the rectangle, counted from the start of its level. */
  first: number;
  /** The texel in the packed data where the rectangle starts. */
  offset: number;
}

/**
 * Splits a run of blocks of one level into the rectangles that write it for every column. A run
 * inside one texture row is one rectangle. A run over several texture rows is one rectangle per
 * texture row, because the rows of the other columns lie between them.
 *
 * @param layout The layout of the texture.
 * @param level The level.
 * @param first The first block of the run.
 * @param end The block after the last one.
 * @returns The rectangles in order. Their data lies one after the other, each row by row: the
 *   blocks of the first column, then those of the second, and so on.
 */
export function levelUploads(
  layout: SharedPyramidLayout,
  level: number,
  first: number,
  end: number,
): LevelUpload[] {
  /** The rectangles so far. */
  const uploads: LevelUpload[] = [];
  /** The first block not yet in a rectangle. */
  let block = first;
  /** The texel in the packed data where the next rectangle starts. */
  let offset = 0;
  while (block < end) {
    /** The blocks up to the end of the run or of the texture row, whichever comes first. */
    const width = Math.min(end - block, TEXTURE_WIDTH - (block & (TEXTURE_WIDTH - 1)));
    /** Where the rectangle starts, in the first column. */
    const corner = sharedBlockTexel(layout, level, block, 0);
    uploads.push({
      x: corner.x,
      y: corner.y,
      width,
      height: layout.columns,
      first: block,
      offset,
    });
    offset += width * layout.columns;
    block += width;
  }
  return uploads;
}

/**
 * Writes a run of blocks of one level of every column into the shared texture, which must be
 * bound to `TEXTURE_2D`. One texture upload per rectangle.
 *
 * @param gl The context.
 * @param uploads The rectangles, from `levelUploads`.
 * @param data The blocks, from `packLevel`.
 */
export function writeLevel(
  gl: WebGL2RenderingContext,
  uploads: LevelUpload[],
  data: Int32Array,
): void {
  for (const upload of uploads) {
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      upload.x,
      upload.y,
      upload.width,
      upload.height,
      gl.RGBA_INTEGER,
      gl.INT,
      data,
      upload.offset * INTS_PER_BLOCK,
    );
  }
}

/**
 * Packs a run of blocks of one level of every column, in the order of `levelUploads`, so that one
 * texture upload per rectangle writes it.
 *
 * @param uploads The rectangles, from `levelUploads`.
 * @param columns The pyramid, the storage and the origin of each column, in the order of its
 *   place in the texture.
 * @param level The level.
 * @returns The blocks, `INTS_PER_BLOCK` integers each, in the form of `packBlocks`.
 */
export function packLevel(
  uploads: LevelUpload[],
  columns: { pyramid: Pyramid; values: Float64Array; origin: number }[],
  level: number,
): Int32Array {
  /** The number of texels in every rectangle together. */
  const texels = uploads.reduce((sum, upload) => sum + upload.width * upload.height, 0);
  /** The packed blocks. */
  const out = new Int32Array(texels * INTS_PER_BLOCK);
  for (const upload of uploads) {
    columns.forEach((column, place) => {
      out.set(
        packBlocks(
          column.pyramid,
          column.values,
          column.origin,
          level,
          upload.first,
          upload.first + upload.width,
        ),
        (upload.offset + place * upload.width) * INTS_PER_BLOCK,
      );
    });
  }
  return out;
}

/**
 * The bytes of a texture that `createDataTexture` makes. The texture holds whole rows of
 * `TEXTURE_WIDTH` texels, and at least one row.
 *
 * @param rows The texture rows.
 * @param bytesPerTexel The bytes of one texel of the format, such as 4 for `R32F`.
 * @returns The bytes.
 */
export function dataTextureBytes(rows: number, bytesPerTexel: number): number {
  return TEXTURE_WIDTH * Math.max(1, rows) * bytesPerTexel;
}

/**
 * Makes a texture for a run of values. Integer and float textures cannot be filtered, and a
 * texture with a filter it cannot use reads as 0, so both filters are `NEAREST`. The shaders read
 * single texels with `texelFetch` only.
 *
 * @param gl The context.
 * @param format The internal format, such as `R32F` or `RGBA32I`.
 * @param rows The texture rows.
 * @returns The texture, bound to `TEXTURE_2D`.
 */
export function createDataTexture(
  gl: WebGL2RenderingContext,
  format: number,
  rows: number,
): WebGLTexture {
  /** The texture. */
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  // texStorage2D fixes the size and the format once. One level: a data texture has no mipmaps.
  gl.texStorage2D(gl.TEXTURE_2D, 1, format, TEXTURE_WIDTH, Math.max(1, rows));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return texture;
}

/**
 * Writes a run of texels into the texture bound to `TEXTURE_2D`, starting at a texel.
 *
 * @param gl The context.
 * @param first The index of the first texel.
 * @param data The texels.
 * @param channels The numbers per texel in `data`: 1 for `R32F`, 4 for `RGBA32I`.
 * @param format The format of `data`, such as `RED` or `RGBA_INTEGER`.
 * @param type The type of `data`, such as `FLOAT` or `INT`.
 */
export function writeTexels(
  gl: WebGL2RenderingContext,
  first: number,
  data: Float32Array | Int32Array,
  channels: number,
  format: number,
  type: number,
): void {
  for (const rect of texelRects(first, data.length / channels)) {
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      format,
      type,
      data,
      rect.offset * channels,
    );
  }
}
