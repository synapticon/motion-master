import { mixColor, parseHexColor, toCssColor, type Rgba } from './color.ts';
import { nextAutoRange, snappedRange } from './autorange.ts';
import { fitRange, pyramidMinMax, visibleMinMax } from './fit.ts';
import { gridShown } from './grid.ts';
import { actionOf, DEFAULT_KEYS, mergeKeys, type GlscopeKeys, type KeyMap } from './keys.ts';
import { labelSide, spreadLabels } from './labels.ts';
import {
  fadeAlphas,
  placeLimitLabels,
  type LimitLabel,
  LIMIT_GROUPS,
  limitLabelsNameGroups,
  limitLabelText,
  type GlscopeLimitGroups,
} from './limits.ts';
import { ColumnRing, DEFAULT_RING_CAPACITY } from './ring.ts';
import { DrawStats, formatStats, GpuTimer, STATS_WINDOW_MS } from './stats.ts';
import {
  siTickFormat,
  formatX,
  xValueDecimals,
  type TickFormat,
  type ValueFormat,
} from './format.ts';
import { columnRuns, lowerBound, reduceRuns, type RowSpan } from './reduce.ts';
import {
  COMPOSITE_FRAGMENT_SHADER_SOURCE,
  COMPOSITE_VERTEX_SHADER_SOURCE,
  COVER_CHANNELS,
  COVER_GROUP,
  COVER_IMAGES,
  coverSteps,
} from './cover.ts';
import {
  changedBlocks,
  createDataTexture,
  dataTextureBytes,
  levelUploads,
  packLevel,
  sharedPyramidLayout,
  textureRows,
  writeLevel,
  writeTexels,
} from './gpu-pyramid.ts';
import {
  GpuReduction,
  MINMAX_FRAGMENT_SHADER_SOURCE,
  MINMAX_VERTEX_SHADER_SOURCE,
  POINTS_FEEDBACK_VARYINGS,
  POINTS_FRAGMENT_SHADER_SOURCE,
  POINTS_VERTEX_SHADER_SOURCE,
  runSlots,
  splitFloat,
  splitFloats,
  type GpuPyramids,
  type GpuTraceInput,
} from './gpu-reduce.ts';
import {
  buildPyramid,
  extendDirty,
  pyramidBytes,
  repairPyramid,
  type DirtyRun,
  type Pyramid,
} from './pyramid.ts';
import { canvasSize, checkMaxPixelRatio } from './pixel-ratio.ts';
import { nearestRow, rowsToDraw, slotRuns, writeSearchX } from './search.ts';
import { dragZoom, panRange, wheelNotches, zoomRange } from './view.ts';
import { nextStep, ticks, ticksWithStep, type Ticks } from './ticks.ts';
import { boostColor, checkTheme, lightTheme, type GlscopeTheme } from './theme.ts';
import { columnsToRows, rowsToColumns, type GlscopeRow } from './rows.ts';

/** The settings of a chart, given once to the constructor. */
export interface GlscopeOptions {
  /**
   * Every colour that is not a trace, and the font. `lightTheme` when not set. `setTheme` changes
   * it later.
   */
  theme?: GlscopeTheme;
  /** The traces to draw. None when not set: the chart then draws only the axes. */
  traces?: GlscopeTrace[];
  /** The rule that gives each trace a lane. `'one'` when not set. `setLayout` changes it later. */
  layout?: GlscopeLayout;
  /**
   * The gap between two lanes, in CSS pixels. 12 when not set. With `axisUnits` on, a lane whose
   * axis shows its unit above it gets at least the room for that line of text. `setLaneGap`
   * changes it later.
   */
  laneGap?: number;
  /**
   * The scales, by name, in the order their axes stack. A trace names its scale. One scale `y`
   * from -1 to 1 on the left when not set. `setScales` and `setScaleRange` change them later.
   */
  scales?: Record<string, GlscopeScale>;
  /**
   * Writes the labels of the y axis. `siTickFormat` when not set, which gives the whole axis one
   * SI prefix, such as 0.5M, 1.0M. `fullTickFormat` writes the full number. A page can pass its
   * own function. `setYTickFormat` changes it later.
   */
  yTickFormat?: TickFormat;
  /**
   * How many of `xUnit` one x is. The labels of x show x times the scale. 0.001 when not set, so x
   * in ms reads in seconds. 0.000001 reads x in µs in seconds, and 1 shows x as it is. The data
   * does not change. `setXScale` changes it later.
   */
  xScale?: number;
  /**
   * The unit after each label of x, such as `s`, `ms` or `rev`. `s` when not set. An empty unit
   * writes the number alone, such as a sample number. `setXUnit` changes it later.
   */
  xUnit?: string;
  /**
   * The x that the labels of x count from. 0 when not set, so a label shows x itself. `'first'`
   * counts from the x of the first row of the data, so a time stamp reads as the time since the
   * data started. The ticks fall on round values from the origin. `setXOrigin` changes it later.
   */
  xOrigin?: number | 'first';
  /**
   * The number of rows the chart keeps for live data. 120 000, 2 minutes at 1 kHz, when not set.
   */
  capacity?: number;
  /**
   * The visible span of x for live data, in the unit of x, such as 5000 for 5 s when x is in ms.
   * The span ends at the newest row. 5000 when not set.
   */
  window?: number;
  /**
   * Whether to draw the min and max of each pixel column instead of every row, when more rows than
   * `reductionThreshold` fall on one pixel column. The picture stays the same and the GPU draws far
   * fewer points. On when not set. `setReduction` changes it later.
   */
  reduction?: boolean;
  /**
   * How many visible rows per pixel column the chart needs before it reduces, a number of 1 or
   * more. The reduction reads every visible row on the CPU, and saves the GPU every point past 2 per
   * pixel column. So with few rows per column it costs more than it saves. Where the two meet
   * depends on the computer and on the line width. 4 when not set. `setReductionThreshold` changes
   * it later.
   */
  reductionThreshold?: number;
  /**
   * How two segments of a wide trace meet. `'round'` gives each segment round ends, which closes
   * the notch where two segments meet at an angle. `'none'` draws plain rectangles. A trace of
   * width 1 has no joins. `'round'` when not set. `setJoins` changes it later.
   */
  joins?: GlscopeJoins;
  /**
   * Whether the edges of a wide trace are smoothed: the pixels at the edge get part of the colour,
   * as much as the line covers them. A trace of width 1 keeps the smoothing that the browser gives
   * the canvas. On when not set. `setAntialias` changes it later.
   */
  antialias?: boolean;
  /**
   * The largest pixel ratio that the chart draws at: device pixels per CSS pixel. A screen with a
   * higher ratio, such as a phone, gets a canvas of fewer pixels, which the browser scales up to its
   * size on the page. The GPU then fills fewer pixels, and lines and text turn a little softer.
   * Every size in CSS pixels stays the same. No cap when not set. `setMaxPixelRatio` changes it
   * later, and `Infinity` removes the cap.
   */
  maxPixelRatio?: number;
  /**
   * Whether the chart shows a grid toggle below each y axis of the last lane, when that lane has
   * more than one scale. A click on a toggle shows or hides the grid of its scale. On when not set.
   * `setGridToggles` changes it later.
   */
  gridToggles?: boolean;
  /**
   * Whether each y axis shows the unit of its traces above it, when they all have the same unit.
   * The lane then gets at least the room for that line of text above it. Off when not set.
   * `setAxisUnits` changes it later.
   */
  axisUnits?: boolean;
  /**
   * Called after a click on a grid toggle, with the name of the scale and whether its grid is now
   * shown. A page that keeps its own copy of the scales updates it here, so a later `setScales`
   * keeps the grid the user chose.
   */
  onGridChange?: (scale: string, shown: boolean) => void;
  /**
   * Called after the mouse changed the range of a scale, with the name of the scale and its new
   * range, bottom and top. A wheel over a y axis and a drag of a y axis or of the plot change it.
   * A page that keeps its own copy of the scales updates it here, so a later `setScales` keeps the
   * range the user chose.
   */
  onScaleRange?: (scale: string, range: [number, number]) => void;
  /**
   * Called after the chart turned the auto range of a scale on or off, with the name of the scale
   * and whether it is now on. A wheel, a drag, a selection or a fit of y turns it off, and a reset puts
   * back what the page set. A page that keeps its own copy of the scales updates it here.
   */
  onScaleAuto?: (scale: string, on: boolean) => void;
  /**
   * The width of the hover line, in CSS pixels. 1 when not set. `setHoverLineWidth` changes it
   * later.
   */
  hoverLineWidth?: number;
  /**
   * The dash pattern of the hover line, as lengths of dash and gap in CSS pixels, as in the
   * `setLineDash` of a 2D canvas. `[4, 3]` when not set. `[]` draws a solid line.
   * `setHoverLineDash` changes it later.
   */
  hoverLineDash?: number[];
  /**
   * The radius of the point where a trace crosses the hover line, in CSS pixels. 3.5 when not set.
   * 0 draws no points. `setHoverPointRadius` changes it later.
   */
  hoverPointRadius?: number;
  /**
   * Called when the row under the mouse changes, or its values: with the row, or with `null` when
   * no row is under the mouse. In live mode the data moves under a mouse that does not, so it is
   * called up to once per frame. The chart draws no legend; a page shows the values here.
   */
  onHover?: (hover: GlscopeHover | null) => void;
  /**
   * Whether to draw a label beside each hover point, with the label, the value and the unit of
   * its trace, and a label at the foot of the hover line with x and the row. On when not set.
   * `setHoverLabels` changes it later.
   */
  hoverLabels?: boolean;
  /** The space left and right of the text of a hover label, in CSS pixels. 4 when not set. */
  hoverLabelPadding?: number;
  /** The height of a hover label, in CSS pixels. 16 when not set. */
  hoverLabelHeight?: number;
  /** The gap between the hover line and its labels, in CSS pixels. 8 when not set. */
  hoverLabelGap?: number;
  /**
   * Writes the value in a hover label and in a limit label. When not set, the value is rounded to
   * 1 decimal and written with the separators of `locale`, such as 1,234.5.
   */
  hoverValueFormat?: ValueFormat;
  /**
   * The language of every number the chart writes, such as `de-DE`, which writes 1.234,5. A format
   * the page sets gets it too. The language of the browser when not set. `setLocale` changes it.
   */
  locale?: string;
  /**
   * Called each time a measurement cursor is placed, moved or cleared, with both cursors and the
   * values of every trace at them.
   */
  onCursors?: (cursors: GlscopeCursors) => void;
  /** The width of a cursor line, in CSS pixels. 1 when not set. `setCursorLineWidth` changes it. */
  cursorLineWidth?: number;
  /**
   * Whether the span between cursor A and cursor B is shaded, in the theme colour `cursorSpan`.
   * Shaded when not set. `setCursorShade` changes it.
   */
  cursorShade?: boolean;
  /**
   * How far the mouse may move between press and release for a click, in CSS pixels. A longer
   * move is a drag. 4 when not set. `setClickDistance` changes it.
   */
  clickDistance?: number;
  /**
   * How near the mouse must be to a placed cursor to grab it, in CSS pixels. A drag that starts
   * there moves the cursor. 5 when not set. `setCursorGrabDistance` changes it.
   */
  cursorGrabDistance?: number;
  /**
   * The gap before `B−A` in a hover label, in CSS pixels. While both cursors are placed, each
   * hover label also holds the difference of its trace between them. 12 when not set, about two
   * spaces. `setHoverDeltaGap` changes it.
   */
  hoverDeltaGap?: number;
  /**
   * The new width of the visible x after one zoom in, as a share of the old width. A zoom out
   * divides by it. 0.8 when not set. `setZoomStep` changes it.
   */
  zoomStep?: number;
  /**
   * How far one pan moves the visible x, as a share of its width. 0.1 when not set. `setPanStep`
   * changes it.
   */
  panStep?: number;
  /**
   * The smallest visible span of x, in the unit of x. A zoom in stops there. 1 when not set, such
   * as 1 ms or 1 sample. `setMinXSpan` changes it.
   */
  minXSpan?: number;
  /**
   * The new width after one notch of the mouse wheel toward the screen, as a share of the old
   * width. A notch away divides by it. 0.9 when not set. `setWheelZoomFactor` changes it.
   */
  wheelZoomFactor?: number;
  /**
   * The new width after a drag with Shift held over the whole height or width of the plot, on an
   * axis, as a share of the old width. A drag up or to the right zooms in by it, and the other way
   * divides by it. 0.25 when not set. `setDragZoomFactor` changes it.
   */
  dragZoomFactor?: number;
  /**
   * The room that Fit y and an auto range leave on each side of the data, as a share of the range
   * of the data, from 0 to 1. 0.05 when not set. `setFitMargin` changes it.
   */
  fitMargin?: number;
  /**
   * The keys of some actions, each a list of `KeyboardEvent.code` values, over the default keys.
   * A key written `Shift+` and a code needs Shift. An empty list turns an action off. The y actions
   * act on the lane under the mouse. The chart takes keys only while it has the focus, which a
   * click on it gives. `setKeys` changes them.
   */
  keys?: GlscopeKeys;
  /**
   * How long the data must fit a smaller range before an auto scale shrinks, in ms. 1000 when not
   * set. 0 shrinks at once. `setAutoShrinkDelay` changes it.
   */
  autoShrinkDelay?: number;
  /** The limits, drawn behind the traces. None when not set. `setLimits` changes them. */
  limits?: GlscopeLimit[];
  /** Whether the limits are drawn. They stay set while they are hidden. On when not set. */
  showLimits?: boolean;
  /**
   * When a limit label names the group of its limit, such as `Drive 2 · Software position limit`.
   * `'auto'` names it only in a lane that shows traces of more than one group, where a label could
   * belong to either. A limit without a group is never named. `'auto'` when not set.
   * `setLimitGroups` changes it.
   */
  limitGroups?: GlscopeLimitGroups;
  /**
   * How strong the grain in the gradient of a limit is, from 0 to 1. The grain breaks up the bands
   * that a smooth fade at low alpha shows. 0 turns it off. 0.6 when not set. `setLimitGrain`
   * changes it.
   */
  limitGrain?: number;
  /**
   * How far the gradient of a limit reaches outside its line, in CSS pixels. 48 when not set.
   * `setLimitFadeHeight` changes it.
   */
  limitFadeHeight?: number;
  /**
   * The strength of the gradient of a limit at its line, from 0 to 1. 0.15 when not set.
   * `setLimitFadeAlpha` changes it.
   */
  limitFadeAlpha?: number;
  /**
   * Whether the chart shows its draw statistics in the top right corner of the plot: the draws in
   * the last second, and the mean CPU and GPU time of a draw. The chart draws only after a change,
   * so an idle chart shows 0 draws/s. The GPU time needs `EXT_disjoint_timer_query_webgl2`, and
   * shows `–` without it. Off when not set. `setShowStats` changes it.
   */
  showStats?: boolean;
}

/**
 * A value of one scale that the data must not pass, such as a software position limit. The chart
 * draws a line at the value, a gradient that fades from the line to the outside, and a label at
 * the right end of the line. A lane draws a limit when it shows the limit's scale, and when it
 * holds a trace of the limit's group, if the limit has one.
 */
export interface GlscopeLimit {
  /** The name of the scale the value belongs to. */
  scale: string;
  /** The value. */
  value: number;
  /** Which way is outside: above an upper limit, below a lower one. */
  side: 'upper' | 'lower';
  /** The name in the label, before the value. No name when not set. */
  label?: string;
  /** The unit in the label, after the value. The unit of the traces on the scale when not set. */
  unit?: string;
  /** The group of the traces the limit belongs to. Every lane with the scale when not set. */
  group?: string;
  /** The colour, as a hex colour. The `limit` colour of the theme when not set. */
  color?: string;
  /** The thickness of the line, in CSS pixels. 2 when not set. */
  width?: number;
}

/** One line on the chart, drawn from one column of the data. */
export interface GlscopeTrace {
  /**
   * The index of the column the trace shows. Column 0 is x, so a trace shows column 1 or later. A
   * column the data does not have draws nothing.
   */
  column: number;
  /** The name of the trace, such as `Position actual`. */
  label: string;
  /** The unit of its values, such as `rpm`. A free string, not part of the label. */
  unit?: string;
  /** The colour of the line, as a CSS hex colour. */
  color: string;
  /**
   * The width of the line, in CSS pixels, larger than 0. 1 when not set. A width of 1 draws as a
   * plain line, the fastest way. Any other width draws as triangles, because WebGL draws a line
   * only 1 pixel wide.
   */
  width?: number;
  /**
   * The name of the scale the trace is drawn on. The first scale when not set. A scale that does
   * not exist draws nothing.
   */
  scale?: string;
  /**
   * A free name the trace belongs to, such as the name of a drive. The layout `'group'` gives each
   * group a lane. The chart gives it no other meaning.
   */
  group?: string;
  /** The lane of the trace in the layout `'manual'`. Traces with the same name share a lane. */
  lane?: string;
}

/**
 * The rule that gives each trace a lane. Lanes stack from top to bottom and share the x axis.
 *
 * - `'one'`: every trace in one lane.
 * - `'group'`: a lane per `group` of the traces.
 * - `'scale'`: a lane per scale.
 * - `'manual'`: a lane per `lane` of the traces, set by hand.
 */
export type GlscopeLayout = 'one' | 'group' | 'scale' | 'manual';

/** The layouts, for the check. */
const LAYOUTS: readonly GlscopeLayout[] = ['one', 'group', 'scale', 'manual'];

/**
 * Checks a layout.
 *
 * @throws When the layout is not one of the four.
 */
function checkLayout(layout: GlscopeLayout): GlscopeLayout {
  if (!LAYOUTS.includes(layout)) {
    throw new Error(`glscope has no layout ${String(layout)}, only ${LAYOUTS.join(', ')}`);
  }
  return layout;
}

/**
 * Checks when a limit label names its group.
 *
 * @param mode The mode.
 * @returns The same mode.
 * @throws When it is not one of the modes.
 */
function checkLimitGroups(mode: GlscopeLimitGroups): GlscopeLimitGroups {
  if (!LIMIT_GROUPS.includes(mode)) {
    throw new Error(`glscope has no limit groups ${String(mode)}, only ${LIMIT_GROUPS.join(', ')}`);
  }
  return mode;
}

/** How two segments of a wide trace meet. See `GlscopeOptions.joins`. */
export type GlscopeJoins = 'none' | 'round';

/** The kinds of joins, for the check. */
const JOINS: readonly GlscopeJoins[] = ['none', 'round'];

/**
 * Checks the kind of joins. Exported for the tests. `index.ts` does not export it.
 *
 * @param joins The kind of joins.
 * @returns The same kind.
 * @throws When it is not one of the kinds.
 */
export function checkJoins(joins: GlscopeJoins): GlscopeJoins {
  if (!JOINS.includes(joins)) {
    throw new Error(`glscope has no joins ${String(joins)}, only ${JOINS.join(', ')}`);
  }
  return joins;
}

/** A y range with its axis. Several traces can share one scale, and so one range. */
export interface GlscopeScale {
  /** The side of the plot its axis stands on. Axes on one side stack outward. */
  side: 'left' | 'right';
  /** The visible range, as the value at the bottom and the value at the top of the plot. */
  range: [number, number];
  /** Whether its axis is drawn. Drawn when not set. */
  axis?: boolean;
  /**
   * Whether its horizontal grid is drawn in a lane with several scales. When not set, only the
   * first scale of such a lane draws its grid. A lane with one scale always draws its grid.
   * `setScaleGrid` changes it later, and so does a click on its grid toggle.
   */
  grid?: boolean;
  /**
   * Whether the range follows the data in the visible x: from its smallest to its largest value,
   * with a margin, widened to a round step. It grows at once and shrinks after the chart option
   * `autoShrinkDelay`. `range` is the range before there is data. Off when not set.
   * `setScaleAuto` changes it.
   */
  auto?: boolean;
}

/**
 * A scale after the check: `axis` and `auto` filled in, `grid` still unset when the page did not
 * set it.
 */
type CheckedScale = Required<Omit<GlscopeScale, 'grid'>> & { grid: boolean | undefined };

/** The scales when the page sets none. */
const DEFAULT_SCALES: Record<string, GlscopeScale> = { y: { side: 'left', range: [-1, 1] } };

/**
 * Checks scales, so that a bad scale fails when the page sets it, not later in a draw.
 *
 * @param scales The scales the page gave, by name.
 * @returns A copy of each scale in a map, in the order of the page, with `axis` filled in.
 * @throws When there is no scale, when a side is not `left` or `right`, when a range is not valid,
 *   or when `grid` is set and not a boolean. The message names the scale.
 */
function checkScales(scales: Record<string, GlscopeScale>): Map<string, CheckedScale> {
  /** The checked scales. */
  const checked = new Map<string, CheckedScale>();
  for (const [name, scale] of Object.entries(scales)) {
    if (scale.side !== 'left' && scale.side !== 'right') {
      throw new Error(`glscope scale ${name} needs the side left or right, not ${scale.side}`);
    }
    if (scale.grid !== undefined && typeof scale.grid !== 'boolean') {
      throw new Error(`glscope scale ${name} needs a grid of true or false, not ${scale.grid}`);
    }
    if (scale.auto !== undefined && typeof scale.auto !== 'boolean') {
      throw new Error(`glscope scale ${name} needs an auto of true or false, not ${scale.auto}`);
    }
    try {
      checked.set(name, {
        side: scale.side,
        range: checkRange(scale.range),
        axis: scale.axis ?? true,
        grid: scale.grid,
        auto: scale.auto ?? false,
      });
    } catch (error) {
      throw new Error(`glscope scale ${name}: ${(error as Error).message}`, { cause: error });
    }
  }
  if (checked.size === 0) {
    throw new Error('glscope needs at least one scale');
  }
  return checked;
}

/**
 * Checks traces, so that a bad trace fails when the page sets it, not later in a draw. Exported for
 * the tests. `index.ts` does not export it.
 *
 * @param traces The traces the page gave.
 * @returns A copy of each trace, so a later change to the page's objects does not reach the chart,
 *   and the colour of each trace parsed into the form WebGL takes.
 * @throws When a column is not a whole number of at least 1, when a width is not larger than 0, or
 *   when a colour is not a hex colour. The message names the trace by its place in the list.
 */
export function checkTraces(traces: readonly GlscopeTrace[]): {
  traces: GlscopeTrace[];
  colors: Rgba[];
} {
  /** The parsed colour of each trace. */
  const colors = traces.map((trace, index) => {
    if (!Number.isInteger(trace.column) || trace.column < 1) {
      throw new Error(
        `glscope trace ${index} needs a column of 1 or more, because column 0 is x, ` +
          `not ${trace.column}`,
      );
    }
    if (trace.width !== undefined && !(trace.width > 0 && Number.isFinite(trace.width))) {
      throw new Error(`glscope trace ${index} needs a width larger than 0, not ${trace.width}`);
    }
    try {
      return parseHexColor(trace.color);
    } catch (error) {
      throw new Error(`glscope trace ${index}: ${(error as Error).message}`, { cause: error });
    }
  });
  return { traces: traces.map((trace) => ({ ...trace })), colors };
}

/** The two measurement cursors, as `onCursors` reports them. */
export interface GlscopeCursors {
  /** Cursor A, or `null` when it is not placed. */
  a: GlscopeCursorPlace | null;
  /** Cursor B, or `null` when it is not placed. */
  b: GlscopeCursorPlace | null;
  /** The x of B minus the x of A, or `null` unless both are placed. */
  dx: number | null;
  /** One entry per trace, in the order of the traces. */
  traces: {
    label: string;
    unit: string | undefined;
    /** The recorded value at cursor A, or `null` when A is not placed or the row has no value. */
    a: number | null;
    /** The recorded value at cursor B, or `null` when B is not placed or the row has no value. */
    b: number | null;
    /** The value at B minus the value at A, or `null` unless both exist. */
    delta: number | null;
  }[];
}

/** Where one cursor is. */
export interface GlscopeCursorPlace {
  /** The x of the cursor: the x of the row it snapped to. */
  x: number;
  /**
   * The index of its row, where 0 is the oldest row the chart holds, or `null` when the chart no
   * longer holds the row, such as after the ring of live data replaced it.
   */
  row: number | null;
}

/** The row under the mouse, as `onHover` reports it. */
export interface GlscopeHover {
  /** The x of the row. */
  x: number;
  /**
   * The index of the row, where 0 is the oldest row the chart holds. In live mode the same row
   * gets a lower index as new rows arrive and old rows leave.
   */
  row: number;
  /** One entry per trace, in the order of the traces. */
  traces: {
    label: string;
    unit: string | undefined;
    /**
     * The recorded value of the trace at the row, or `null` when the row has no value or the data
     * has no column for the trace.
     */
    value: number | null;
  }[];
}

/**
 * The memory that the chart holds, in bytes, as `GlscopeDataInfo.memory` reports it. It counts
 * every array, buffer and texture whose size follows the rows or the canvas. The columns of fixed
 * data are the arrays that the page gave to `setData`. The chart keeps them and does not copy them,
 * so `cpu` includes memory that the page owns. It leaves out the
 * canvases themselves, the overhead of the browser and the driver, and the padding that a driver
 * adds to a buffer or a texture. A browser does not report the memory of the GPU, so the GPU bytes
 * are the sizes that the chart asked for.
 */
export interface GlscopeMemory {
  /**
   * The bytes on the CPU: the columns, the search copy of x, the rows that a pause collected, and
   * `reductionCpu`.
   */
  cpu: number;
  /** The bytes on the GPU: the buffers of the columns, the cover images, and `reductionGpu`. */
  gpu: number;
  /** The part of `cpu` that the reduction holds: the pyramids and the reduced points. */
  reductionCpu: number;
  /**
   * The part of `gpu` that the reduction holds: the copies of the columns, the copy of the
   * pyramids, the textures of the min/max pass, and the buffer of the reduced points.
   */
  reductionGpu: number;
}

/** What the chart holds, as `Glscope.dataInfo` reports it. */
export interface GlscopeDataInfo {
  /** Whether the chart shows live data from `append`, or fixed data from `setData`. */
  live: boolean;
  /** The number of rows the chart holds. */
  rows: number;
  /** The largest number of live rows the chart holds. Fixed data is not limited by it. */
  capacity: number;
  /** The x of the oldest row, or `undefined` when the chart holds no rows. */
  firstX: number | undefined;
  /** The x of the newest row, or `undefined` when the chart holds no rows. */
  lastX: number | undefined;
  /** The number of rows inside the visible x, as the last draw counted them. */
  visibleRows: number;
  /** The number of points the GPU drew in the last draw. */
  drawnPoints: number;
  /** Whether the last draw drew the min and max of each pixel column. */
  reduced: boolean;
  /**
   * Whether the visible x follows the data: the newest rows for live data, every row for fixed
   * data. A zoom or a pan of x stops it, and `toggleLive` resumes it.
   */
  following: boolean;
  /**
   * Whether live data is paused. The chart then shows the rows it held at the pause, and collects
   * the new rows until the pause ends.
   */
  paused: boolean;
  /** The number of rows collected during the pause, at most the capacity. 0 without a pause. */
  pendingRows: number;
  /** The number of draws since the chart was made. */
  draws: number;
  /** The CPU time of the last draw, in ms. 0 before the first draw. */
  drawMs: number;
  /** The width of the canvas that WebGL draws on, in pixels of its drawing buffer. */
  canvasWidth: number;
  /** The height of the canvas that WebGL draws on, in pixels of its drawing buffer. */
  canvasHeight: number;
  /**
   * The pixels of the drawing buffer per CSS pixel: the device pixel ratio, or `maxPixelRatio` when
   * that is smaller.
   */
  pixelRatio: number;
  /**
   * The memory that the chart holds. The reduction builds its part at the first draw that
   * reduces, and frees it when `setReduction` turns the reduction off or the data is replaced.
   */
  memory: GlscopeMemory;
}

/**
 * Checks a visible range of a scale.
 *
 * @param range The smallest and the largest value.
 * @returns A copy of the range, so a later change to the page's array does not reach the chart.
 * @throws When a value is not finite, or when the largest is not larger than the smallest.
 */
function checkRange(range: [number, number]): [number, number] {
  /** The smallest and the largest value. */
  const [min, max] = range;
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) {
    throw new Error(`glscope needs a range whose max is larger than its min, not ${min} to ${max}`);
  }
  return [min, max];
}

/** The width of the hover line when the page sets none, in CSS pixels. */
const DEFAULT_HOVER_LINE_WIDTH = 1;

/** The dash pattern of the hover line when the page sets none, in CSS pixels. */
const DEFAULT_HOVER_LINE_DASH = [4, 3];

/** The width of a cursor line when the page sets none, in CSS pixels. */
const DEFAULT_CURSOR_LINE_WIDTH = 1;

/** How far the mouse may move for a click when the page sets nothing, in CSS pixels. */
const DEFAULT_CLICK_DISTANCE = 4;

/** How near the mouse must be to grab a cursor when the page sets nothing, in CSS pixels. */
const DEFAULT_CURSOR_GRAB_DISTANCE = 5;

/** The radius of a hover point when the page sets none, in CSS pixels. */
const DEFAULT_HOVER_POINT_RADIUS = 3.5;

/** The space beside the text of a hover label when the page sets none, in CSS pixels. */
const DEFAULT_HOVER_LABEL_PADDING = 4;

/** The height of a hover label when the page sets none, in CSS pixels. */
const DEFAULT_HOVER_LABEL_HEIGHT = 16;

/** The gap between the hover line and its labels when the page sets none, in CSS pixels. */
const DEFAULT_HOVER_LABEL_GAP = 8;

/** The share of the width that one zoom in keeps when the page sets none. */
const DEFAULT_ZOOM_STEP = 0.8;

/** The share of the width that one pan moves when the page sets none. */
const DEFAULT_PAN_STEP = 0.1;

/** The smallest visible span of x when the page sets none, in the unit of x. */
const DEFAULT_MIN_X_SPAN = 1;

/** The share of the width that one notch of the mouse wheel keeps when the page sets none. */
const DEFAULT_WHEEL_ZOOM_FACTOR = 0.9;

/** The share of the width that a drag with Shift held over the whole plot keeps, by default. */
const DEFAULT_DRAG_ZOOM_FACTOR = 0.25;

/** The room that a fit of y leaves on each side when the page sets none, as a share of the range. */
const DEFAULT_FIT_MARGIN = 0.05;

/** About how many round steps an auto range holds. It widens to the next step on each side. */
const AUTO_DIVISIONS = 20;

/** How long the data must fit a smaller range before an auto scale shrinks, in ms, by default. */
const DEFAULT_AUTO_SHRINK_DELAY = 1000;

/** The thickness of a limit line that sets none, in CSS pixels. */
const DEFAULT_LIMIT_WIDTH = 2;

/** The strength of the grain in the gradient of a limit when the page sets none. */
const DEFAULT_LIMIT_GRAIN = 0.6;

/** How far the gradient of a limit reaches outside its line, in CSS pixels, when the page sets none. */
const DEFAULT_LIMIT_FADE_HEIGHT = 48;

/** The strength of the gradient of a limit at its line when the page sets none. */
const DEFAULT_LIMIT_FADE_ALPHA = 0.15;

/** The number of steps of the gradient of a limit. The gradient takes one more colour stop. */
const LIMIT_FADE_STEPS = 20;

/** The side of the grain tile, in grains. One grain is one CSS pixel. */
const GRAIN_TILE = 128;

/** The height of a limit label, in CSS pixels at the base font size: one line of text with a little room. */
const LIMIT_LABEL_HEIGHT = 13;

/** The gap between a limit line and its label, in CSS pixels. */
const LIMIT_LABEL_GAP = 2;

/** The gap between two limit labels side by side, in CSS pixels. */
const LIMIT_LABEL_MARGIN = 12;

/** The gap between the right edge of the plot and a limit label, in CSS pixels. */
const LIMIT_LABEL_INSET = 4;

/** The reduced points of one trace, kept from the reduction to the draw of the same frame. */
interface Reduction {
  /** The points, as x, y, x, y, …, relative to the left edge of the view and to `originY`. */
  points: Float32Array;
  /** The number of points written. */
  count: number;
  /** The y the points are relative to. */
  originY: number;
}

/** The gap before `B−A` in a hover label when the page sets none, in CSS pixels. */
const DEFAULT_HOVER_DELTA_GAP = 12;

/**
 * How far a label must move from its point before a line joins them, in CSS pixels. Below this,
 * the reader sees which point the label belongs to without the line.
 */
const LEADER_THRESHOLD = 2;

/**
 * Writes a value in a hover label when the page sets no format: rounded to 1 decimal, with the
 * separators of the language. `+ 0` turns -0 into 0.
 *
 * @param value The value.
 * @param locale The language, or `undefined` for the language of the browser.
 */
function defaultHoverValueFormat(value: number, locale: string | undefined): string {
  return (Number(value.toFixed(1)) + 0).toLocaleString(locale);
}

/** How many of the x unit one x is when the page sets none: x in ms reads in seconds. */
const DEFAULT_X_SCALE = 0.001;

/** The unit after each label of x when the page sets none. */
const DEFAULT_X_UNIT = 's';

/**
 * Checks an x scale.
 *
 * @param scale A finite number larger than 0.
 * @returns The same scale.
 * @throws When the scale is not one.
 */
export function checkXScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`glscope needs an x scale that is a finite number larger than 0, not ${scale}`);
  }
  return scale;
}

/**
 * Checks an x origin.
 *
 * @param origin A finite number, or `'first'`.
 * @returns The same origin.
 * @throws When the origin is neither.
 */
export function checkXOrigin(origin: number | 'first'): number | 'first' {
  if (origin !== 'first' && !Number.isFinite(origin)) {
    throw new Error(`glscope needs an x origin that is a finite number or 'first', not ${origin}`);
  }
  return origin;
}

/**
 * The first x in a column that is a number, from a row on.
 *
 * @param x The x column.
 * @param from The first row to look at.
 * @returns The x, or `null` when every x from that row on is `NaN`.
 */
function firstRealX(x: ArrayLike<number>, from: number): number | null {
  for (let row = from; row < x.length; row++) {
    if (!Number.isNaN(x[row])) {
      return x[row];
    }
  }
  return null;
}

/**
 * Checks a language.
 *
 * @param locale The language, such as `de-DE`, or `undefined` for the language of the browser.
 * @returns The same language.
 * @throws When the browser does not take it as a language tag.
 */
function checkLocale(locale: string | undefined): string | undefined {
  if (locale === undefined) {
    return undefined;
  }
  try {
    new Intl.NumberFormat(locale);
  } catch (error) {
    throw new Error(`glscope needs a language tag such as en-US as its locale, not "${locale}"`, {
      cause: error,
    });
  }
  return locale;
}

/**
 * Checks a size in CSS pixels.
 *
 * @param size The size.
 * @param name What the size is, for the message.
 * @param smallest The smallest size allowed.
 * @returns The same size.
 * @throws When the size is not a finite number of at least `smallest`.
 */
function checkSize(size: number, name: string, smallest: number): number {
  if (!(size >= smallest) || !Number.isFinite(size)) {
    throw new Error(`glscope needs a ${name} of ${smallest} or more, not ${size}`);
  }
  return size;
}

/**
 * Checks a share, such as a zoom step.
 *
 * @param share The share.
 * @param name What the share is, for the message.
 * @returns The same share.
 * @throws When the share is not larger than 0 and smaller than 1.
 */
function checkShare(share: number, name: string): number {
  if (!(share > 0 && share < 1)) {
    throw new Error(`glscope needs a ${name} larger than 0 and smaller than 1, not ${share}`);
  }
  return share;
}

/**
 * Checks a number from 0 to 1, such as the strength of the grain.
 *
 * @param value The number.
 * @param name What the number is, for the message.
 * @returns The same number.
 * @throws When the number is not from 0 to 1.
 */
function checkUnit(value: number, name: string): number {
  if (!(value >= 0 && value <= 1)) {
    throw new Error(`glscope needs a ${name} from 0 to 1, not ${value}`);
  }
  return value;
}

/** A limit after `checkLimits`, with its colour parsed. */
interface CheckedLimit extends GlscopeLimit {
  /** The parsed colour, or `null` for the `limit` colour of the theme. */
  rgba: Rgba | null;
}

/**
 * Checks the limits, so that a bad limit fails when the page sets it, not later in a draw. A limit
 * whose scale does not exist is not an error: the page may set the scales later, and no lane
 * draws the limit until then.
 *
 * @param limits The limits.
 * @returns A copy of each limit, so a later change to the page's objects does not reach the chart.
 * @throws When a value is not finite, a side is not `upper` or `lower`, a colour is not a hex
 *   colour, or a width is not larger than 0. The message names the limit.
 */
function checkLimits(limits: readonly GlscopeLimit[]): CheckedLimit[] {
  return limits.map((limit, index) => {
    if (!Number.isFinite(limit.value)) {
      throw new Error(`glscope limit ${index} needs a finite value, not ${limit.value}`);
    }
    if (limit.side !== 'upper' && limit.side !== 'lower') {
      throw new Error(
        `glscope limit ${index} needs the side upper or lower, not ${String(limit.side)}`,
      );
    }
    if (limit.width !== undefined && !(limit.width > 0 && Number.isFinite(limit.width))) {
      throw new Error(`glscope limit ${index} needs a width larger than 0, not ${limit.width}`);
    }
    /** The parsed colour, or `null` for the theme's colour. */
    let rgba: Rgba | null = null;
    if (limit.color !== undefined) {
      try {
        rgba = parseHexColor(limit.color);
      } catch (error) {
        throw new Error(`glscope limit ${index}: ${(error as Error).message}`, { cause: error });
      }
    }
    return { ...limit, rgba };
  });
}

/**
 * Makes the grain tile: a canvas whose every pixel holds black with a random alpha. It removes
 * alpha from a gradient, so it never adds colour.
 *
 * @returns The tile.
 */
function makeGrainTile(): HTMLCanvasElement {
  /** The tile. */
  const tile = document.createElement('canvas');
  tile.width = tile.height = GRAIN_TILE;
  /** The 2D context of the tile. */
  const context = tile.getContext('2d');
  if (context !== null) {
    /** The pixels of the tile. */
    const image = context.createImageData(GRAIN_TILE, GRAIN_TILE);
    for (let i = 3; i < image.data.length; i += 4) {
      image.data[i] = Math.random() * 256;
    }
    context.putImageData(image, 0, 0);
  }
  return tile;
}

/**
 * Checks a number that must be larger than 0, such as a span of x.
 *
 * @param value The number.
 * @param name What the number is, for the message.
 * @returns The same number.
 * @throws When the number is not a finite number larger than 0.
 */
function checkPositive(value: number, name: string): number {
  if (!(value > 0) || !Number.isFinite(value)) {
    throw new Error(`glscope needs a ${name} larger than 0, not ${value}`);
  }
  return value;
}

/**
 * Checks a dash pattern.
 *
 * @param dash The lengths of dash and gap, in CSS pixels.
 * @returns A copy of the pattern, so a later change of the page's array changes nothing here.
 * @throws When a length is not a finite number of 0 or more.
 */
function checkDash(dash: readonly number[]): number[] {
  for (const length of dash) {
    checkSize(length, 'dash length', 0);
  }
  return [...dash];
}

/**
 * Checks the gap between two lanes.
 *
 * @param gap The gap, in CSS pixels.
 * @returns The same gap.
 * @throws When the gap is not a finite number of 0 or more.
 */
function checkLaneGap(gap: number): number {
  if (!(gap >= 0) || !Number.isFinite(gap)) {
    throw new Error(`glscope needs a lane gap of 0 or more, not ${gap}`);
  }
  return gap;
}

/**
 * Checks the visible span of x for live data.
 *
 * @param window The span, in the unit of x.
 * @returns The same span.
 * @throws When the span is not a finite number larger than 0.
 */
function checkWindow(window: number): number {
  if (!(window > 0) || !Number.isFinite(window)) {
    throw new Error(`glscope needs a window larger than 0, not ${window}`);
  }
  return window;
}

/**
 * The font size that the sizes of the room for text are set for, in CSS pixels: the default font
 * size of the themes. A theme with another font size scales them by its size over this one, so its
 * numbers and labels keep their room. `textRoom` does it.
 */
const BASE_FONT_SIZE = 11;

/** The width of one y axis, in CSS pixels at the base font size: its line, its ticks and its numbers. */
const AXIS_WIDTH = 64;
/** The room on a side without an axis, and above the plot, in CSS pixels. */
const EDGE = 10;
/** The room above the plot when an axis shows its unit there, in CSS pixels at the base font size. */
const UNIT_ROOM = 24;
/** The room below the plot for the x axis, in CSS pixels at the base font size. */
const X_AXIS_HEIGHT = 26;
/** The gap between two lanes, in CSS pixels, when the options set none. */
const DEFAULT_LANE_GAP = 12;

/**
 * The visible rows per pixel column from which the chart reduces. Measured on an integrated GPU
 * with 64 traces: the reduction pays from about 4 rows per pixel column for a line 3 pixels wide,
 * and from about 30 for a line 1 pixel wide.
 */
const DEFAULT_REDUCTION_THRESHOLD = 4;

/** One lane: its rectangle, its scales and its traces. */
interface Lane {
  /** The rectangle of the lane in device pixels. All lanes share its left edge and width. */
  rect: PixelRect;
  /** The scales its traces use, in the order of the configuration. Each gets an axis here. */
  scales: string[];
  /** The indices of its traces in the list of traces. */
  traces: number[];
}

/**
 * A placed cursor: the x of its row, and a copy of the values of that row in every column, x
 * first. The copy keeps the values when the ring of live data replaces the row.
 */
interface Cursor {
  x: number;
  values: Float64Array;
}

/** A piece of the text of a hover label, in its own colour. */
interface LabelPart {
  text: string;
  /** The colour, as CSS. */
  color: string;
  /** The space before the piece, in device pixels. None when not set. */
  gapBefore?: number;
}

/** A point where a trace crosses the hover line. */
interface HoverPoint {
  /** The lane the point is in. */
  lane: Lane;
  /** The trace. */
  trace: GlscopeTrace;
  /** The recorded value of the trace at the hovered row. */
  value: number;
  /** The y of the point, in device pixels. */
  y: number;
  /** The colour of the trace, as CSS. */
  color: string;
}

/** A rectangle in device pixels, measured from the top left corner of the canvas. */
interface PixelRect {
  /** The distance of the left edge from the left edge of the canvas. */
  left: number;
  /** The distance of the top edge from the top edge of the canvas. */
  top: number;
  /** The width. */
  width: number;
  /** The height. */
  height: number;
}

/** About how much room one x label needs, in CSS pixels at the base font size. It sets how many x ticks fit. */
const X_LABEL_ROOM = 90;
/** The smallest gap between two x labels, in CSS pixels at the base font size. */
const X_LABEL_GAP = 12;
/** About how much room one y label needs, in CSS pixels at the base font size. It sets how many y ticks fit. */
const Y_LABEL_ROOM = 40;
/** The length of a tick mark on an axis, in CSS pixels. */
const TICK_LENGTH = 4;
/** The distance from an axis line to its numbers, in CSS pixels. */
const LABEL_GAP = 6;
/**
 * The distance from an axis line to the centre of its grid toggle, in CSS pixels. The toggle lies
 * where the numbers of the axis start, so it stays next to its own axis when axes stack.
 */
const TOGGLE_OFFSET = 16;
/** The width of a grid toggle icon, in CSS pixels. */
const TOGGLE_WIDTH = 15;
/** The height of a grid toggle icon, in CSS pixels. */
const TOGGLE_HEIGHT = 10;
/** The thickness of the axis line of a grid toggle icon, in CSS pixels. */
const TOGGLE_LINE = 1.5;
/**
 * The thickness of the grid lines of a grid toggle icon, in CSS pixels. Thinner than the axis line,
 * as a grid line is thinner than an axis.
 */
const TOGGLE_GRID_LINE = 1;
/** The distance between the two grid lines of a grid toggle icon, in CSS pixels. */
const TOGGLE_LINE_GAP = 5;
/** How far the grid lines of a grid toggle icon reach past its axis line, in CSS pixels. */
const TOGGLE_OVERHANG = 2;
/** The opacity of a grid toggle whose grid is hidden. */
const TOGGLE_OFF_ALPHA = 0.35;
/** The opacity of a grid toggle whose grid is hidden, while the mouse is over it. */
const TOGGLE_HOVER_ALPHA = 0.55;

/** The cell of one grid toggle, below a y axis of the last lane, in the band of the x axis. */
interface GridToggle {
  /** The name of the scale whose grid the toggle shows or hides. */
  scale: string;
  /** The cell in device pixels. A click anywhere in it flips the grid. */
  cell: PixelRect;
  /** The x of the axis line, in the middle of a pixel. */
  axisX: number;
  /** The direction away from the plot: -1 for a left axis, 1 for a right axis. */
  away: -1 | 1;
}

/** A part of the chart that the mouse acts on. */
type Region =
  /** The plot area of a lane. */
  | { kind: 'plot'; lane: Lane }
  /** The x axis, below the last lane and as wide as the plot. */
  | { kind: 'x-axis' }
  /** The column of one y axis, beside a lane. */
  | { kind: 'y-axis'; lane: Lane; scale: string };

/**
 * A drag that moves the visible ranges: a drag of an axis, or a drag of the plot with the middle
 * button. It keeps the ranges from when it began, so each move computes from them and Escape can
 * put them back.
 */
interface ViewDrag {
  /** Where the drag began, in device pixels. */
  from: { x: number; y: number };
  /** The plot area whose size turns a pixel distance into a share of a range. */
  plot: PixelRect;
  /** The visible x when the drag began, or `null` when the drag does not move x. */
  view: View | null;
  /** The x range of the chart when the drag began: `null` while the view followed the data. */
  xRangeBefore: [number, number] | null;
  /** The scales the drag moves, each with its range when the drag began. */
  scales: Map<string, [number, number]>;
  /** The auto flag of each scale the drag moves, when the drag began. */
  autoBefore: Map<string, boolean>;
  /**
   * Whether the drag zooms instead of moving: a drag of an axis with Shift held when it began. It
   * zooms around the value where it began.
   */
  zoom: boolean;
}

/**
 * A drag of the main button in the plot that selects a range to zoom to. Its direction is decided
 * once, when the drag starts: a band across the lane selects x, and a band along the lane selects
 * the range of every scale of the lane.
 */
interface Selection {
  /** Where the drag began, in device pixels. */
  from: { x: number; y: number };
  /** The lane the drag began in. The selection stays inside its plot area. */
  lane: Lane;
  /** What the selection zooms: x, or y of the lane. */
  direction: 'x' | 'y';
}

/** The visible range of the data, in data units, at full precision. */
interface View {
  /** The x at the left edge of the plot area. */
  xMin: number;
  /** The x at the right edge of the plot area. */
  xMax: number;
}

/**
 * Turns an x value into a horizontal pixel position on a 2D canvas. It is the same mapping that
 * the vertex shader and the viewport make on the GPU. If the two differed, a grid line and the
 * trace would drift apart.
 *
 * @param x The value.
 * @param view The visible range.
 * @param plot The plot area in device pixels.
 * @returns The distance from the left edge of the canvas, in device pixels.
 */
function xToPixel(x: number, view: View, plot: PixelRect): number {
  return plot.left + (plot.width * (x - view.xMin)) / (view.xMax - view.xMin);
}

/**
 * Turns a horizontal pixel position into an x value. It is the inverse of `xToPixel`.
 *
 * @param pixel The distance from the left edge of the canvas, in device pixels.
 * @param view The visible range.
 * @param plot The plot area in device pixels.
 * @returns The x value.
 */
function pixelToX(pixel: number, view: View, plot: PixelRect): number {
  return view.xMin + ((pixel - plot.left) / plot.width) * (view.xMax - view.xMin);
}

/**
 * Turns a vertical pixel position into a y value. It is the inverse of `yToPixel`.
 *
 * @param pixel The distance from the top edge of the canvas, in device pixels.
 * @param range The visible range of the scale, bottom and top.
 * @param plot The plot area in device pixels.
 * @returns The y value.
 */
function pixelToY(pixel: number, range: [number, number], plot: PixelRect): number {
  return range[1] - ((pixel - plot.top) / plot.height) * (range[1] - range[0]);
}

/**
 * Turns a y value into a vertical pixel position on a 2D canvas, the same mapping as on the GPU.
 * A larger y lies higher, so nearer to the top, where the 2D canvas counts from.
 *
 * @param y The value.
 * @param range The visible range of its scale, bottom and top.
 * @param plot The plot area in device pixels.
 * @returns The distance from the top edge of the canvas, in device pixels.
 */
function yToPixel(y: number, range: [number, number], plot: PixelRect): number {
  return plot.top + (plot.height * (range[1] - y)) / (range[1] - range[0]);
}

/**
 * Moves a pixel position to the middle of its pixel. A line of 1 device pixel is sharp only when
 * it runs through the middle of a pixel. Through the edge between two pixels, it is drawn half in
 * each, and both turn grey.
 *
 * @param position A position in device pixels.
 * @returns The middle of the pixel nearest to it.
 */
function crisp(position: number): number {
  return Math.round(position) + 0.5;
}

/** The number of bytes of one value on the GPU: a 32-bit float. */
const BYTES_PER_VALUE = 4;
/** The number of bytes of one reduced point on the GPU: x and y, each a 32-bit float. */
const BYTES_PER_POINT = 2 * BYTES_PER_VALUE;

/**
 * The source of the vertex shader, in GLSL ES 3.00, the shader language of WebGL2.
 *
 * The GPU runs it once per point. It moves the point from data units, relative to the origin,
 * into clip space, where the visible area spans -1 to 1 on both axes. A point outside that span is
 * outside the viewport, and the GPU cuts the line at its edge.
 *
 * - `a_x` and `a_y` are attributes: values that change per point. Each reads one float per point
 *   from its own buffer, so every trace can share one x buffer.
 * - `u_min` and `u_max` are uniforms: values that are the same for every point of one draw call.
 *   They hold the corner of the visible area at the bottom left and at the top right.
 * - `gl_Position` is the output: the position of the point in clip space. Its third value is the
 *   depth, which a 2D chart does not use, and its fourth must be 1 for a plain 2D point.
 */
const VERTEX_SHADER_SOURCE = `#version 300 es
in float a_x;
in float a_y;
uniform vec2 u_min;
uniform vec2 u_max;
void main() {
  gl_Position = vec4((vec2(a_x, a_y) - u_min) / (u_max - u_min) * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * The source of the fragment shader, in GLSL ES 3.00.
 *
 * The GPU runs it once per pixel that the line covers. It gives each pixel the trace colour.
 *
 * - `precision highp float` is required: a fragment shader has no default precision for floats.
 * - `u_color` is a uniform: the colour of the trace, the same for every pixel.
 * - `outColor` is the output: the colour that the GPU writes into the drawing buffer. It is
 *   premultiplied: red, green and blue are multiplied by alpha, which is the form the canvas keeps
 *   and the blending in `draw` expects.
 */
const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
uniform vec4 u_color;
out vec4 outColor;
void main() {
  outColor = vec4(u_color.rgb * u_color.a, u_color.a);
}
`;

/**
 * The location of `a_corner` in the wide program. The shader sets the locations of its attributes
 * with `layout`, so the code needs no lookup.
 */
const WIDE_CORNER = 0;
/** The location of `a_x0`, the x of the first point of a segment. */
const WIDE_X0 = 1;
/** The location of `a_y0`, the y of the first point of a segment. */
const WIDE_Y0 = 2;
/** The location of `a_x1`, the x of the second point of a segment. */
const WIDE_X1 = 3;
/** The location of `a_y1`, the y of the second point of a segment. */
const WIDE_Y1 = 4;

/**
 * The colour a wide trace is drawn with into a cover image. The wide shader then writes the
 * coverage of each pixel into every channel, and the colour mask keeps the channel of the trace.
 */
const COVER_WHITE: Rgba = [1, 1, 1, 1];

/**
 * The corners of the rectangle around one segment, as (along, side) pairs in the order of a
 * triangle strip. Along is 0 at the first point and 1 at the second. Side is -1 on one edge of the
 * line and 1 on the other. A triangle strip makes a triangle of every three corners in a row, so
 * four corners give the two triangles of the rectangle.
 */
const WIDE_CORNERS = new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]);

/**
 * The source of the vertex shader for a wide trace, in GLSL ES 3.00.
 *
 * A wide trace is drawn with instancing: one draw call draws the same four corners once per
 * segment, and each such copy is an instance. An attribute with a divisor of 0 gives a value per
 * corner, the same in every instance. An attribute with a divisor of 1 gives a value per instance.
 * So `a_corner` says which corner the GPU computes, and `a_x0` to `a_y1` give the two points of the
 * segment. The points of segment i are rows i and i + 1, so `a_x1` reads the same buffer as `a_x0`,
 * one value further on.
 *
 * The shader moves both points into pixels of the lane, where a width is a plain distance. It then
 * places the corner at half the width beside the segment. With round joins, the rectangle also
 * reaches half the width past both points, for the round ends. With antialiasing, it reaches one
 * pixel further, for the smoothed edge.
 *
 * - `u_size` is the size of the lane in device pixels.
 * - `u_halfWidth` is half the width of the line, in device pixels.
 * - `v_local` is a varying: an output of the vertex shader that the GPU interpolates between the
 *   corners and gives to the fragment shader for each pixel. It is the place of the pixel relative
 *   to the first point: along the segment, and across it.
 * - `v_length` is the length of the segment. `flat` means the GPU does not interpolate it.
 * - A segment with a `NaN` end is a gap. The shader moves all its corners outside clip space, so
 *   the GPU draws nothing for it.
 */
const WIDE_VERTEX_SHADER_SOURCE = `#version 300 es
layout(location = ${WIDE_CORNER}) in vec2 a_corner;
layout(location = ${WIDE_X0}) in float a_x0;
layout(location = ${WIDE_Y0}) in float a_y0;
layout(location = ${WIDE_X1}) in float a_x1;
layout(location = ${WIDE_Y1}) in float a_y1;
uniform vec2 u_min;
uniform vec2 u_max;
uniform vec2 u_size;
uniform float u_halfWidth;
uniform bool u_round;
uniform bool u_antialias;
out vec2 v_local;
flat out float v_length;
void main() {
  if (isnan(a_x0) || isnan(a_y0) || isnan(a_x1) || isnan(a_y1)) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    return;
  }
  vec2 p0 = (vec2(a_x0, a_y0) - u_min) / (u_max - u_min) * u_size;
  vec2 p1 = (vec2(a_x1, a_y1) - u_min) / (u_max - u_min) * u_size;
  vec2 delta = p1 - p0;
  float len = length(delta);
  vec2 along = len > 0.0 ? delta / len : vec2(1.0, 0.0);
  vec2 across = vec2(-along.y, along.x);
  float reach = u_halfWidth + (u_antialias ? 1.0 : 0.0);
  float beyond = u_round ? reach : 0.0;
  vec2 local = vec2(
    a_corner.x * len + (a_corner.x * 2.0 - 1.0) * beyond,
    a_corner.y * reach
  );
  v_local = local;
  v_length = len;
  vec2 pixel = p0 + along * local.x + across * local.y;
  gl_Position = vec4(pixel / u_size * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * The source of the fragment shader for a wide trace, in GLSL ES 3.00.
 *
 * It measures how far the pixel lies from the line. With round joins, that is the distance to the
 * nearest point of the segment, so the ends are half circles. With no joins, it is the distance
 * across the segment. A pixel within half the width is covered. With antialiasing, a pixel at the
 * edge is covered in part, from 1 half a pixel inside the edge to 0 half a pixel outside, and its
 * alpha is the trace alpha times that share. `discard` drops a pixel that is not covered.
 */
const WIDE_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
uniform vec4 u_color;
uniform float u_halfWidth;
uniform bool u_round;
uniform bool u_antialias;
in vec2 v_local;
flat in float v_length;
out vec4 outColor;
void main() {
  float away = u_round
    ? length(vec2(v_local.x - clamp(v_local.x, 0.0, v_length), v_local.y))
    : abs(v_local.y);
  float cover = u_antialias
    ? clamp(u_halfWidth + 0.5 - away, 0.0, 1.0)
    : (away <= u_halfWidth ? 1.0 : 0.0);
  if (cover <= 0.0) {
    discard;
  }
  float alpha = u_color.a * cover;
  outColor = vec4(u_color.rgb * alpha, alpha);
}
`;

/**
 * Compiles the source of one shader for the GPU of this context.
 *
 * @param gl The context that owns the shader.
 * @param type `gl.VERTEX_SHADER` or `gl.FRAGMENT_SHADER`.
 * @param source The GLSL source.
 * @returns The compiled shader.
 * @throws When the GPU driver refuses the source. The message holds the log of the compiler.
 */
function compileShader(gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader {
  /** The shader object. It is empty until its source is compiled. */
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new Error('glscope could not create a shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    /** The errors of the compiler, with line numbers into the source. */
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`glscope could not compile a shader: ${log}`);
  }
  return shader;
}

/**
 * Compiles both shaders and links them into one program. A program is the pair of shaders that
 * one draw call runs. Linking connects the output of the vertex shader to the input of the
 * fragment shader.
 *
 * @param gl The context that owns the program.
 * @param vertexSource The GLSL source of the vertex shader.
 * @param fragmentSource The GLSL source of the fragment shader.
 * @param feedback The outputs of the vertex shader that transform feedback catches in a buffer, in
 *   the order of the buffer, or none.
 * @returns The linked program.
 * @throws When a shader does not compile, or when the program does not link.
 */
function linkProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
  feedback: string[] = [],
): WebGLProgram {
  /** The compiled vertex shader. */
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  /** The compiled fragment shader. */
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  /** The program that holds both shaders. */
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  if (feedback.length > 0) {
    // The outputs to catch must be named before the link. INTERLEAVED_ATTRIBS writes them one
    // after the other into one buffer.
    gl.transformFeedbackVaryings(program, feedback, gl.INTERLEAVED_ATTRIBS);
  }
  gl.linkProgram(program);
  // The program keeps the compiled code, so the shaders are no longer needed.
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    /** The errors of the linker. */
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`glscope could not link the shader program: ${log}`);
  }
  return program;
}

/**
 * The GPU copy of the pyramids of the columns that the traces read, in one shared texture. One
 * texture upload per level then writes the changed blocks of every column.
 */
interface SharedPyramids extends GpuPyramids {
  /** The columns in the texture, in the order of their place. */
  columns: number[];
  /** The place of each column in the texture, by the index of the column. */
  places: Map<number, number>;
}

/** The program that draws wide traces, and where each of its uniforms lives. */
interface WideProgram {
  /** The linked program. */
  program: WebGLProgram;
  /** Where `u_min` lives: the corner of the visible area at the bottom left. */
  uMin: WebGLUniformLocation | null;
  /** Where `u_max` lives: the corner of the visible area at the top right. */
  uMax: WebGLUniformLocation | null;
  /** Where `u_color` lives: the colour of the trace. */
  uColor: WebGLUniformLocation | null;
  /** Where `u_size` lives: the size of the lane in device pixels. */
  uSize: WebGLUniformLocation | null;
  /** Where `u_halfWidth` lives: half the width of the line, in device pixels. */
  uHalfWidth: WebGLUniformLocation | null;
  /** Where `u_round` lives: whether the segments have round ends. */
  uRound: WebGLUniformLocation | null;
  /** Where `u_antialias` lives: whether the edges are smoothed. */
  uAntialias: WebGLUniformLocation | null;
}

/** Where the corners of the visible area go, in the program of one trace. */
interface VisibleAreaUniforms {
  /** Where `u_min` lives. */
  uMin: WebGLUniformLocation | null;
  /** Where `u_max` lives. */
  uMax: WebGLUniformLocation | null;
}

/**
 * A chart inside a container element. It draws on three canvases of the same size, one over the
 * other:
 *
 * 1. Behind, the axes canvas: the plot background, the border, the grid, the axes and their text,
 *    drawn with the Canvas 2D API, because WebGL has no text. The grid lies under the traces.
 * 2. In the middle, the traces canvas: the traces, drawn with WebGL2. It is transparent where no
 *    trace is, so the axes canvas shows through.
 * 3. In front, the overlay: the marks that follow the mouse, such as the hover line and the
 *    cursors. A mouse move redraws only this canvas, not the traces and not the text.
 *
 * The chart puts the canvases into the container, and removes them in `destroy`. The container
 * sets the size of the chart.
 *
 * The chart holds one WebGL2 context for its whole life. Every GPU resource belongs to that
 * context, so the resources end with it. The browser can take the context away, for example when
 * the GPU resets. The data stays on the CPU, so when the context comes back the chart uploads it
 * again and draws as before.
 *
 * The chart shows either fixed data, which `setData` sets at once, or live data, which `append`
 * adds row by row. Live data goes into a ring that keeps the newest rows.
 */
export class Glscope {
  /**
   * The WebGL2 context of the canvas: the handle to the GPU for this canvas. Every WebGL call goes
   * through it. It is `null` after `destroy`.
   */
  private gl: WebGL2RenderingContext | null;
  /** Every colour that is not a trace, and the font. */
  private theme: GlscopeTheme;
  /** The traces, as the page gave them and the check copied them. */
  private traces: GlscopeTrace[];
  /** The colour of each trace, parsed into the form WebGL takes, in the order of `traces`. */
  private traceColors: Rgba[];
  /** The scales by name, in the order their axes stack. */
  private scales: Map<string, CheckedScale>;
  /**
   * The home range of each scale: the last range the page set. A reset puts a scale back to it. A
   * range the mouse sets does not change it.
   */
  private homeRanges = new Map<string, [number, number]>();
  /** The home auto flag of each scale: the last one the page set. A reset puts it back. */
  private homeAuto = new Map<string, boolean>();
  /** The rule that gives each trace a lane. */
  private layout: GlscopeLayout;
  /** The gap between two lanes, in CSS pixels. */
  private laneGap: number;
  /** Writes the labels of the y axis. */
  private yTickFormat: TickFormat;
  /** How many of `xUnit` one x is. */
  private xScale: number;
  /** The unit after each label of x. */
  private xUnit: string;
  /** The x that the labels of x count from, or `'first'` for the first row of the data. */
  private xOrigin: number | 'first';
  /** The x of the first row of the data whose x is a number, or `null` before there is one. */
  private dataStartX: number | null = null;
  /** Whether the chart shows the grid toggles. */
  private gridToggles: boolean;
  /** Whether each y axis shows its unit above it. */
  private axisUnits: boolean;
  /** Called after a click on a grid toggle, or `undefined` when the page passed nothing. */
  private readonly onGridChange: ((scale: string, shown: boolean) => void) | undefined;
  /** Called after the mouse changed the range of a scale, or `undefined` when the page passed none. */
  private readonly onScaleRange: ((scale: string, range: [number, number]) => void) | undefined;
  /** Called after the chart turned an auto range on or off, or `undefined` when the page passed none. */
  private readonly onScaleAuto: ((scale: string, on: boolean) => void) | undefined;
  /** The scale of the grid toggle under the mouse, or `null` when the mouse is over none. */
  private hoveredToggle: string | null = null;
  /** The width of the hover line, in CSS pixels. */
  private hoverLineWidth: number;
  /** The dash pattern of the hover line, in CSS pixels. */
  private hoverLineDash: number[];
  /** The radius of a hover point, in CSS pixels. */
  private hoverPointRadius: number;
  /**
   * The mouse over the canvases, in device pixels from their top left corner, or `null` when the
   * mouse is not over the chart. The row under it is picked again at every draw, because live
   * data moves under a mouse that does not.
   */
  private mouse: { x: number; y: number } | null = null;
  /** Called when the row under the mouse changes, or `undefined` when the page passed nothing. */
  private readonly onHover: ((hover: GlscopeHover | null) => void) | undefined;
  /**
   * What `onHover` last reported, as the row's index and x, or `null` for no row. The chart
   * reports again only when this changes, or when the traces change.
   */
  private reportedHover: { row: number; x: number } | null = null;
  /** The lanes of the last draw, which the overlay draws on. */
  private lastLanes: Lane[] = [];
  /** The visible x of the last draw, or `null` when it showed no x range. */
  private lastView: View | null = null;
  /** Whether to draw the hover labels. */
  private hoverLabels: boolean;
  /** The space beside the text of a hover label, in CSS pixels. */
  private hoverLabelPadding: number;
  /** The height of a hover label, in CSS pixels. */
  private hoverLabelHeight: number;
  /** The gap between the hover line and its labels, in CSS pixels. */
  private hoverLabelGap: number;
  /** Writes the value in a hover label and in a limit label. */
  private hoverValueFormat: ValueFormat;
  /** The language of every number the chart writes, or `undefined` for the browser's. */
  private locale: string | undefined;
  /** The gap before `B−A` in a hover label, in CSS pixels. */
  private hoverDeltaGap: number;
  /**
   * The visible x that a zoom or a pan chose, or `null` while the visible x follows the data.
   */
  private xRange: [number, number] | null = null;
  /** The share of the width that one zoom in keeps. */
  private zoomStep: number;
  /** The share of the width that one pan moves. */
  private panStep: number;
  /** The smallest visible span of x, in the unit of x. */
  private minXSpan: number;
  /** The share of the width that one notch of the mouse wheel keeps. */
  private wheelZoomFactor: number;
  /** The share of the width that a drag with Shift held over the whole plot keeps. */
  private dragZoomFactor: number;
  /** The room that a fit of y and an auto range leave on each side, as a share of the range. */
  private fitMargin: number;
  /** The drag that moves the visible ranges, or `null` while there is none. */
  private viewDrag: ViewDrag | null = null;
  /** The drag that selects a range to zoom to, or `null` while there is none. */
  private selection: Selection | null = null;
  /** The keys of every action. */
  private keys: KeyMap = DEFAULT_KEYS;
  /** Called when a cursor is placed, moved or cleared, or `undefined` when the page passed none. */
  private readonly onCursors: ((cursors: GlscopeCursors) => void) | undefined;
  /** The width of a cursor line, in CSS pixels. */
  private cursorLineWidth: number;
  /** Whether the span between the two cursors is shaded. */
  private cursorShade: boolean;
  /** How far the mouse may move between press and release for a click, in CSS pixels. */
  private clickDistance: number;
  /** Cursor A and cursor B, each `null` when not placed. */
  private cursors: { a: Cursor | null; b: Cursor | null } = { a: null, b: null };
  /** Where the main button went down, in device pixels, or `null` when it is up. */
  private press: { x: number; y: number } | null = null;
  /** How near the mouse must be to a cursor to grab it, in CSS pixels. */
  private cursorGrabDistance: number;
  /**
   * The cursor being moved by a drag, and where it stood when the drag began, so Escape can put
   * it back. `null` while no cursor is moved.
   */
  private cursorDrag: { which: 'a' | 'b'; from: Cursor } | null = null;
  /**
   * The cursors as they were before the first click of a series of clicks. A double-click puts
   * them back, because the browser reports it as two clicks first, and each click placed a cursor.
   */
  private cursorsBeforeClicks: { a: Cursor | null; b: Cursor | null } = { a: null, b: null };
  /**
   * The x tick step of the last draw, in `xUnit`. The label at the foot of the hover line writes x
   * with it.
   */
  private lastXStep = 1;
  /** The pending frame request of the overlay alone, or `null` when none is pending. */
  private overlayFrame: number | null = null;

  /** The linked shader program that draws the traces. Set by `buildGpu`. */
  private program!: WebGLProgram;
  /** The number that the linker gave the attribute `a_x`. Set by `buildGpu`. */
  private aX!: number;
  /** The number that the linker gave the attribute `a_y`. Set by `buildGpu`. */
  private aY!: number;
  /**
   * One GPU buffer per data column, as 32-bit floats. Buffer 0 holds x, and every trace reads its
   * x from it. For fixed data a buffer holds one value per row. For live data it mirrors the ring
   * slot by slot, with one extra slot at the end that holds a copy of slot 0. See `draw` for why.
   */
  private columnBuffers: WebGLBuffer[] = [];
  /** The bytes of `columnBuffers` together. WebGL does not report the size of a buffer. */
  private columnBufferBytes = 0;
  /**
   * One vertex array per data column, from column 1 on: the recorded setup of where the attributes
   * read their values. `a_x` reads buffer 0 and `a_y` reads the buffer of the column. Binding it
   * restores that setup in one call. Two traces of one column share it. Entry 0 is `null`, because
   * x is no trace.
   */
  private columnVertexArrays: (WebGLVertexArrayObject | null)[] = [];
  /**
   * The GPU buffer for the reduced points of a draw: the min and max of each pixel column. It is
   * written again in every draw that reduces, so it is small: at most 2 points per pixel column.
   * Set by `buildGpu`.
   */
  private reducedBuffer!: WebGLBuffer;
  /**
   * The vertex array that reads `reducedBuffer`. The reduced points hold x and y together, because
   * every trace reduces to different x values. So both attributes read the same buffer, 8 bytes
   * per point: `a_x` from byte 0 and `a_y` from byte 4 of each point. Set by `buildGpu`.
   */
  private reducedVertexArray!: WebGLVertexArrayObject;
  /** The number of points `reducedBuffer` has room for. It grows when it is too small. */
  private reducedRoom = 0;
  /**
   * The reduced points of each trace that the CPU reduces, by its place in the list of traces,
   * before the upload. That is only a trace the GPU did not answer. The storage is kept between
   * draws, so a draw allocates nothing.
   */
  private reductions: Reduction[] = [];
  /** How long the data must fit a smaller range before an auto scale shrinks, in ms. */
  private autoShrinkDelay: number;
  /** Since when the data of each auto scale fits a smaller range, in ms, by name. */
  private shrinkSince = new Map<string, number | null>();
  /**
   * The auto scales whose next range is the range the data needs, with no wait to shrink, because
   * auto was just turned on.
   */
  private autoJump = new Set<string>();
  /** The timer that draws again when an auto scale may shrink, or `null` when none waits. */
  private shrinkTimer: ReturnType<typeof setTimeout> | null = null;
  /** The limits. */
  private limits: CheckedLimit[];
  /** Whether the limits are drawn. */
  private showLimits: boolean;
  /** When a limit label names the group of its limit. */
  private limitGroups: GlscopeLimitGroups;
  /** The strength of the grain in the gradient of a limit, from 0 to 1. */
  private limitGrain: number;
  /** How far the gradient of a limit reaches outside its line, in CSS pixels. */
  private limitFadeHeight: number;
  /** The strength of the gradient of a limit at its line. */
  private limitFadeAlpha: number;
  /** Whether the draw statistics are shown. */
  private showStats: boolean;
  /** The CPU and GPU times of the last second, counted while the statistics are shown. */
  private readonly drawStats = new DrawStats();
  /** The GPU timer of the context. A lost context gets a new one. */
  private gpuTimer!: GpuTimer;
  /** The number of draws since the chart was made. */
  private draws = 0;
  /** The CPU time of the last draw, in ms. */
  private lastDrawMs = 0;
  /**
   * The timer that draws the overlay once more after a second without a draw, so the statistics
   * fall to 0 on an idle chart. `null` when none is set.
   */
  private statsTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * The canvas the gradient of one limit is drawn on first, so the grain removes alpha from the
   * gradient only. On the axes canvas it would also cut holes into the grid behind it. It is
   * created on the first draw of a limit.
   */
  private fadeCanvas: HTMLCanvasElement | null = null;
  /** The grain, as a pattern of the fade canvas, or `null` before the first draw of a limit. */
  private grainPattern: CanvasPattern | null = null;
  /**
   * Where the uniform `u_min` lives in the program. A uniform is set through its location. The
   * location is `null` when the linker removed a uniform that the shader does not use. Set by
   * `buildGpu`.
   */
  private uMin!: WebGLUniformLocation | null;
  /** Where the uniform `u_max` lives in the program. Set by `buildGpu`. */
  private uMax!: WebGLUniformLocation | null;
  /** Where the uniform `u_color` lives in the program. Set by `buildGpu`. */
  private uColor!: WebGLUniformLocation | null;
  /** The program that draws wide traces, and where its uniforms live. Set by `buildGpu`. */
  private wide!: WideProgram;
  /** The buffer of the four corners of a segment, which every wide trace reads. */
  private cornerBuffer!: WebGLBuffer;
  /**
   * The vertex array of the wide program. The corners are set once. The points of the segments are
   * pointed at again in each draw call, because each call starts at another row.
   */
  private wideVertexArray!: WebGLVertexArrayObject;
  /**
   * The cover images: RGBA images the size of the canvas. Each wide trace of a group writes how
   * much of each pixel it covers into one channel of one image, and the composite pass lays the
   * group onto the canvas. Their size follows the canvas in `prepareCover`. Set by `buildGpu`.
   */
  private coverTextures: WebGLTexture[] = [];
  /** The framebuffer that draws into each cover image, in the same order. Set by `buildGpu`. */
  private coverFramebuffers: WebGLFramebuffer[] = [];
  /** The width and height the cover images have now, in device pixels. 0 before the first draw. */
  private coverSize: [number, number] = [0, 0];
  /** The program of the composite pass. Set by `buildGpu`. */
  private compositeProgram!: WebGLProgram;
  /** Where `u_colors` of the composite program lives. Set by `buildGpu`. */
  private uCompositeColors!: WebGLUniformLocation | null;
  /** Where `u_count` of the composite program lives. Set by `buildGpu`. */
  private uCompositeCount!: WebGLUniformLocation | null;
  /** The colours of the traces of the open group, 4 floats each. Kept, so a draw allocates nothing. */
  private readonly coverColors = new Float32Array(4 * COVER_GROUP);
  /** The min/max pass on the GPU. Set by `buildGpu`. */
  private gpuReduction!: GpuReduction;
  /** The largest width and height of a texture on this GPU. Set by `buildGpu`. */
  private maxTextureSize!: number;
  /** How two segments of a wide trace meet. */
  private joins: GlscopeJoins;
  /** Whether the edges of a wide trace are smoothed. */
  private antialias: boolean;
  /**
   * Whether the browser took the WebGL2 context away. The GPU resources are gone until the context
   * comes back, so the chart draws no traces in that time.
   */
  private contextLost = false;

  /** Whether the chart shows live data from the ring, or fixed data from `setData`. */
  private live = false;
  /** The visible span of x for live data, in the unit of x. */
  private window: number;
  /**
   * The id of the frame the chart asked the browser for, or `null` when it asked for none. The id
   * is what `cancelAnimationFrame` takes.
   */
  private frame: number | null = null;
  /** Whether to draw the min and max of each pixel column when the rows are dense. */
  private reduction: boolean;
  /** How many visible rows per pixel column the chart needs before it reduces. */
  private reductionThreshold: number;
  /** What the last draw counted and drew, for `dataInfo`. */
  private lastDraw = { visibleRows: 0, drawnPoints: 0, reduced: false };
  /** The largest number of live rows. */
  private readonly capacity: number;
  /**
   * The live data, column 0 is x. It is built at the first append after the chart was empty, with
   * the number of columns of that append. `null` while there is no live data.
   */
  private ring: ColumnRing | null = null;
  /**
   * Whether live data is paused. The ring and its GPU buffers then stay as they were at the pause,
   * so the rows on screen are not replaced, and new rows go to `pending`.
   */
  private paused = false;
  /**
   * The visible x at the pause, which a reset of x goes back to while the pause lasts. `null`
   * without a pause, or when the chart had no view at the pause.
   */
  private pausedXRange: [number, number] | null = null;
  /**
   * The rows that arrived during the pause, built at the first of them. It holds as many rows as
   * the ring, so it keeps the newest rows of a long pause. `null` while it holds no rows.
   */
  private pending: ColumnRing | null = null;
  /** The columns of the fixed data on the CPU, in full precision. Column 0 is x. */
  private fixedColumns: Float64Array[] = [];
  /**
   * The search copy of the x column, slot by slot like the x column itself: each `NaN` replaced by
   * the last real x before it, so a binary search works on a column with gaps.
   */
  private searchX = new Float64Array(0);
  /** The last real x of the live data so far, for the search copy of the next append. */
  private lastRealX = -Infinity;
  /**
   * The pyramid of each data column, x first: the smallest and the largest value of blocks of
   * rows, so that the reduction reads a few blocks per pixel column instead of every row. A
   * pyramid is built when a reduced draw first needs it, so a chart that never reduces pays
   * nothing. `null`, or missing, until then. The x pyramid finds the gap rows.
   */
  private pyramids: (Pyramid | null)[] = [];
  /**
   * The slots that live rows wrote since the pyramids were last repaired. An append only adds to
   * it. The next reduced draw repairs every pyramid once, so the work is once per frame, not once
   * per append.
   */
  private dirty: DirtyRun = { start: 0, count: 0 };
  /**
   * The GPU copy of each data column, x first, as a texture of 32-bit floats relative to the
   * column's origin, slot by slot like the storage on the CPU. x holds two floats per slot, split
   * with `splitFloats`, so its points keep their small steps far from the origin. The reduction on the GPU reads it.
   * A copy is made when a reduced draw first needs it, and `append` keeps it up to date. `null`, or
   * missing, until then, and for a column too long for a texture.
   */
  private gpuValues: (WebGLTexture | null)[] = [];
  /**
   * The GPU copy of the pyramids of the columns that the traces read. It is made with the pyramids
   * on the CPU, and their repair updates it. `null` until a reduced draw needs it.
   */
  private sharedPyramids: SharedPyramids | null = null;
  /**
   * The value each uploaded column is relative to, one per column, x first. The GPU computes in
   * 32-bit floats, which keep about 7 digits, so a large value such as a time in µs or a position
   * of a billion counts keeps its small steps only near 0. Each origin is the first value of its
   * column, so every column starts near 0. For live data, it is the first row after the ring was
   * empty. It stays there while the values move, so after a long run the small steps of x get lost
   * again in the drawing of every row. The reduced drawing does not use it.
   */
  private columnOrigins: number[] = [];

  /**
   * The element the chart creates inside the container. It holds the three canvases, one over the
   * other, and fills the container. It will take the mouse and the keys for every canvas.
   */
  private readonly root: HTMLDivElement;
  /** The canvas behind: the plot background, the border, the grid, the axes and their text. */
  private readonly axesCanvas: HTMLCanvasElement;
  /** The 2D context of `axesCanvas`. */
  private readonly axesContext: CanvasRenderingContext2D;
  /** The canvas in the middle, which WebGL draws the traces on. */
  private readonly canvas: HTMLCanvasElement;
  /** The canvas in front, for the marks that follow the mouse. */
  private readonly overlay: HTMLCanvasElement;
  /** The 2D context of `overlay`. */
  private readonly overlayContext: CanvasRenderingContext2D;
  /** The number of device pixels per CSS pixel, as the last resize measured it. */
  private pixelRatio = 1;
  /** The largest pixel ratio that the chart draws at, or `Infinity` for no cap. */
  private maxPixelRatio: number;
  /**
   * The size of the WebGL canvas on the page as the resize observer reported it last: in device
   * pixels and in CSS pixels. A change of the cap sizes the canvas again from it. `null` before the
   * first report.
   */
  private observedSize: { device: [number, number]; css: [number, number] } | null = null;
  /**
   * Watches the size of the WebGL canvas on the page. When the size changes, the chart sizes the
   * drawing buffers of both canvases to match and draws again.
   */
  private readonly resizeObserver: ResizeObserver;

  /**
   * Creates a chart inside a container. It creates both canvases, takes their contexts, and
   * creates the shader program, the buffer and the vertex array.
   *
   * @param container The element to put the chart into. The chart fills it, so the container needs
   *   a size, for example from CSS.
   * @param options The settings of the chart.
   * @throws When the browser has no WebGL2, when an option is not valid, or when a shader does not
   *   compile.
   */
  constructor(container: HTMLElement, options: GlscopeOptions = {}) {
    // The options are checked before anything is created, so a bad option leaves nothing behind.
    this.theme = checkTheme(options.theme ?? lightTheme);
    ({ traces: this.traces, colors: this.traceColors } = checkTraces(options.traces ?? []));
    this.scales = checkScales(options.scales ?? DEFAULT_SCALES);
    this.keepHomeRanges();
    this.layout = checkLayout(options.layout ?? 'one');
    this.laneGap = checkLaneGap(options.laneGap ?? DEFAULT_LANE_GAP);
    this.hoverLineWidth = checkSize(
      options.hoverLineWidth ?? DEFAULT_HOVER_LINE_WIDTH,
      'hover line width',
      0,
    );
    this.hoverLineDash = checkDash(options.hoverLineDash ?? DEFAULT_HOVER_LINE_DASH);
    this.onHover = options.onHover;
    this.hoverLabels = options.hoverLabels ?? true;
    this.hoverLabelPadding = checkSize(
      options.hoverLabelPadding ?? DEFAULT_HOVER_LABEL_PADDING,
      'hover label padding',
      0,
    );
    this.hoverLabelHeight = checkSize(
      options.hoverLabelHeight ?? DEFAULT_HOVER_LABEL_HEIGHT,
      'hover label height',
      1,
    );
    this.hoverLabelGap = checkSize(
      options.hoverLabelGap ?? DEFAULT_HOVER_LABEL_GAP,
      'hover label gap',
      0,
    );
    this.hoverValueFormat = options.hoverValueFormat ?? defaultHoverValueFormat;
    this.locale = checkLocale(options.locale);
    this.zoomStep = checkShare(options.zoomStep ?? DEFAULT_ZOOM_STEP, 'zoom step');
    this.panStep = checkShare(options.panStep ?? DEFAULT_PAN_STEP, 'pan step');
    this.minXSpan = checkPositive(options.minXSpan ?? DEFAULT_MIN_X_SPAN, 'smallest x span');
    this.keys = mergeKeys(options.keys ?? {});
    this.autoShrinkDelay = checkSize(
      options.autoShrinkDelay ?? DEFAULT_AUTO_SHRINK_DELAY,
      'auto shrink delay',
      0,
    );
    this.wheelZoomFactor = checkShare(
      options.wheelZoomFactor ?? DEFAULT_WHEEL_ZOOM_FACTOR,
      'wheel zoom factor',
    );
    this.dragZoomFactor = checkShare(
      options.dragZoomFactor ?? DEFAULT_DRAG_ZOOM_FACTOR,
      'drag zoom factor',
    );
    this.fitMargin = checkUnit(options.fitMargin ?? DEFAULT_FIT_MARGIN, 'fit margin');
    this.hoverDeltaGap = checkSize(
      options.hoverDeltaGap ?? DEFAULT_HOVER_DELTA_GAP,
      'hover delta gap',
      0,
    );
    this.onCursors = options.onCursors;
    this.cursorShade = options.cursorShade ?? true;
    this.cursorLineWidth = checkSize(
      options.cursorLineWidth ?? DEFAULT_CURSOR_LINE_WIDTH,
      'cursor line width',
      0,
    );
    this.cursorGrabDistance = checkSize(
      options.cursorGrabDistance ?? DEFAULT_CURSOR_GRAB_DISTANCE,
      'cursor grab distance',
      0,
    );
    this.clickDistance = checkSize(
      options.clickDistance ?? DEFAULT_CLICK_DISTANCE,
      'click distance',
      0,
    );
    this.hoverPointRadius = checkSize(
      options.hoverPointRadius ?? DEFAULT_HOVER_POINT_RADIUS,
      'hover point radius',
      0,
    );
    this.yTickFormat = options.yTickFormat ?? siTickFormat;
    this.xScale = checkXScale(options.xScale ?? DEFAULT_X_SCALE);
    this.xUnit = options.xUnit ?? DEFAULT_X_UNIT;
    this.xOrigin = checkXOrigin(options.xOrigin ?? 0);
    this.capacity = options.capacity ?? DEFAULT_RING_CAPACITY;
    if (!Number.isInteger(this.capacity) || this.capacity < 1) {
      throw new Error(`glscope needs a capacity of at least 1 row, not ${this.capacity}`);
    }
    this.window = checkWindow(options.window ?? 5000);
    this.reduction = options.reduction ?? true;
    this.reductionThreshold = checkSize(
      options.reductionThreshold ?? DEFAULT_REDUCTION_THRESHOLD,
      'reduction threshold',
      1,
    );
    this.joins = checkJoins(options.joins ?? 'round');
    this.antialias = options.antialias ?? true;
    this.maxPixelRatio = checkMaxPixelRatio(options.maxPixelRatio ?? Infinity);
    this.gridToggles = options.gridToggles ?? true;
    this.axisUnits = options.axisUnits ?? false;
    this.onGridChange = options.onGridChange;
    this.onScaleRange = options.onScaleRange;
    this.onScaleAuto = options.onScaleAuto;
    this.limits = checkLimits(options.limits ?? []);
    this.showLimits = options.showLimits ?? true;
    this.limitGroups = checkLimitGroups(options.limitGroups ?? 'auto');
    this.limitGrain = checkUnit(options.limitGrain ?? DEFAULT_LIMIT_GRAIN, 'limit grain');
    this.limitFadeHeight = checkSize(
      options.limitFadeHeight ?? DEFAULT_LIMIT_FADE_HEIGHT,
      'limit fade height',
      0,
    );
    this.limitFadeAlpha = checkUnit(
      options.limitFadeAlpha ?? DEFAULT_LIMIT_FADE_ALPHA,
      'limit fade alpha',
    );
    this.showStats = options.showStats ?? false;

    // The root is positioned, so the canvases can lie on top of each other inside it. Each canvas
    // is a block, which removes the gap that an inline element leaves below itself. The canvases
    // let the mouse through, so the root takes every mouse event, whichever canvas is in front.
    this.root = document.createElement('div');
    // tabIndex makes the chart take the keyboard focus on a click, for Escape and the keys. The
    // outline of the focus is not shown, because the whole chart would get a frame.
    this.root.style.cssText = 'position: relative; width: 100%; height: 100%; outline: none;';
    this.root.tabIndex = 0;
    this.axesCanvas = document.createElement('canvas');
    this.canvas = document.createElement('canvas');
    this.overlay = document.createElement('canvas');
    for (const layer of this.layers()) {
      layer.style.cssText =
        'position: absolute; inset: 0; width: 100%; height: 100%; display: block; ' +
        'pointer-events: none;';
    }
    // Later children lie in front, so the order is axes, traces, overlay.
    this.root.append(...this.layers());

    /** The WebGL2 context, or `null` when the browser has none. */
    const gl = this.canvas.getContext('webgl2');
    /** The 2D context of the axes canvas. */
    const axesContext = this.axesCanvas.getContext('2d');
    /** The 2D context of the overlay. */
    const overlayContext = this.overlay.getContext('2d');
    if (gl === null || axesContext === null || overlayContext === null) {
      throw new Error('glscope needs WebGL2 and Canvas 2D, and this browser does not provide them');
    }
    this.gl = gl;
    this.axesContext = axesContext;
    this.overlayContext = overlayContext;

    this.buildGpu(gl);
    // A browser takes the context away when the GPU resets, or when a page holds more contexts
    // than it allows. preventDefault asks the browser to give the context back later.
    this.canvas.addEventListener('webglcontextlost', (event) => this.loseContext(event));
    this.canvas.addEventListener('webglcontextrestored', () => this.restoreContext());

    // The root takes the mouse for every canvas. The handlers find what lies under the mouse.
    this.root.addEventListener('pointermove', (event) => this.pointerMove(event));
    this.root.addEventListener('pointerleave', () => this.pointerLeave());
    this.root.addEventListener('pointerdown', (event) => this.pointerDown(event));
    this.root.addEventListener('pointerup', (event) => this.pointerUp(event));
    this.root.addEventListener('keydown', (event) => this.keyDown(event));
    // Not passive, so that a wheel the chart takes does not also scroll the page.
    this.root.addEventListener('wheel', (event) => this.wheel(event), { passive: false });
    // A mouse event's `detail` counts the clicks of a series: 1 for a first click, 2 for the second
    // click of a double-click. The press comes before the release, where a click places its
    // cursor, so the copy is taken before the first click changes anything.
    this.root.addEventListener('mousedown', (event) => {
      // A press of the middle button starts a pan of the plot, not the scrolling of the page.
      if (event.button === 1) {
        event.preventDefault();
      }
      if (event.detail === 1) {
        this.cursorsBeforeClicks = { ...this.cursors };
      }
    });
    this.root.addEventListener('dblclick', (event) => this.doubleClick(event));

    container.append(this.root);
    this.resizeObserver = new ResizeObserver((entries) => this.resize(entries[0]));
    // The box 'device-pixel-content-box' reports the size in device pixels, exact to the pixel.
    // A browser without it, such as Safari, throws, and the chart watches the CSS size instead.
    try {
      this.resizeObserver.observe(this.canvas, { box: 'device-pixel-content-box' });
    } catch {
      this.resizeObserver.observe(this.canvas, { box: 'content-box' });
    }
  }

  /**
   * Sizes the drawing buffer to the size of the canvas on the page, in device pixels, and draws
   * again. A canvas has two sizes: its size on the page in CSS pixels, and the size of its drawing
   * buffer in pixels that WebGL draws into. When they differ, the browser scales the buffer, and a
   * line turns soft. A screen with a pixel ratio above 1 has more device pixels than CSS pixels.
   *
   * @param entry What the observer reports: the new size of the canvas.
   */
  private resize(entry: ResizeObserverEntry): void {
    /** The width of the canvas in device pixels. */
    let width: number;
    /** The height of the canvas in device pixels. */
    let height: number;
    if (entry.devicePixelContentBoxSize !== undefined) {
      width = entry.devicePixelContentBoxSize[0].inlineSize;
      height = entry.devicePixelContentBoxSize[0].blockSize;
    } else {
      // In CSS pixels, so the size is a guess that can be off by one device pixel.
      width = Math.round(entry.contentBoxSize[0].inlineSize * window.devicePixelRatio);
      height = Math.round(entry.contentBoxSize[0].blockSize * window.devicePixelRatio);
    }
    this.observedSize = {
      device: [width, height],
      css: [entry.contentBoxSize[0].inlineSize, entry.contentBoxSize[0].blockSize],
    };
    this.applySize();
  }

  /**
   * Sizes every canvas from the last observed size and the cap of the pixel ratio, and draws again
   * when the size changed.
   */
  private applySize(): void {
    if (this.observedSize === null) {
      return;
    }
    /** The size of the drawing buffer, and the ratio it gives. */
    const size = canvasSize(
      this.observedSize.device,
      this.observedSize.css,
      this.maxPixelRatio,
      Math.min(window.devicePixelRatio, this.maxPixelRatio),
    );
    this.pixelRatio = size.ratio;
    if (size.width === this.canvas.width && size.height === this.canvas.height) {
      return;
    }
    // Setting the size clears the drawing buffer, so the chart must draw again. Every canvas gets
    // the same size, so one pixel is at the same place on all of them.
    for (const layer of this.layers()) {
      layer.width = size.width;
      layer.height = size.height;
    }
    this.draw();
  }

  /** The number of rows the chart holds. */
  private rowCount(): number {
    return this.live ? (this.ring?.length ?? 0) : (this.fixedColumns[0]?.length ?? 0);
  }

  /** The number of data columns, x included. */
  private columnCount(): number {
    return this.live ? (this.ring?.columnCount ?? 0) : this.fixedColumns.length;
  }

  /**
   * The storage of one column: the ring's own array for live data, the page's array for fixed data.
   *
   * @param column The index of the column. It must exist.
   */
  private columnStorage(column: number): Float64Array {
    return this.live ? this.ring!.storage(column) : this.fixedColumns[column];
  }

  /** Where the rows lie in the storage of every column. */
  private rowSpan(): RowSpan {
    /** The number of rows. */
    const count = this.rowCount();
    return this.live
      ? { start: this.ring!.oldestSlot, count, capacity: this.capacity }
      : { start: 0, count, capacity: count };
  }

  /**
   * Makes the GPU resources that do not depend on the data: the program, the places of its inputs,
   * and the buffer of the reduced points with its vertex array. The buffers of the data columns
   * start empty, because only the data says how many columns there are. See `prepareColumns`.
   *
   * @param gl The context.
   * @throws When a shader does not compile, or when the program does not link.
   */
  private buildGpu(gl: WebGL2RenderingContext): void {
    this.gpuTimer = new GpuTimer(gl);
    this.program = linkProgram(gl, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE);
    this.uMin = gl.getUniformLocation(this.program, 'u_min');
    this.uMax = gl.getUniformLocation(this.program, 'u_max');
    this.uColor = gl.getUniformLocation(this.program, 'u_color');
    this.aX = gl.getAttribLocation(this.program, 'a_x');
    this.aY = gl.getAttribLocation(this.program, 'a_y');
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.gpuReduction = new GpuReduction(
      gl,
      linkProgram(gl, MINMAX_VERTEX_SHADER_SOURCE, MINMAX_FRAGMENT_SHADER_SOURCE),
      linkProgram(
        gl,
        POINTS_VERTEX_SHADER_SOURCE,
        POINTS_FRAGMENT_SHADER_SOURCE,
        POINTS_FEEDBACK_VARYINGS,
      ),
    );
    // The textures of a lost context are gone, so the next reduced draw makes them anew.
    this.gpuValues = [];
    this.sharedPyramids = null;
    this.columnBuffers = [];
    this.columnBufferBytes = 0;
    this.columnVertexArrays = [];
    this.reducedBuffer = gl.createBuffer();
    this.reducedRoom = 0;
    this.reducedVertexArray = gl.createVertexArray();
    gl.bindVertexArray(this.reducedVertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.reducedBuffer);
    gl.enableVertexAttribArray(this.aX);
    gl.enableVertexAttribArray(this.aY);
    // Both read 1 float of each 8-byte point: x at byte 0, y at byte 4. The stride is the distance
    // from one point to the next.
    gl.vertexAttribPointer(this.aX, 1, gl.FLOAT, false, BYTES_PER_POINT, 0);
    gl.vertexAttribPointer(this.aY, 1, gl.FLOAT, false, BYTES_PER_POINT, BYTES_PER_VALUE);
    gl.bindVertexArray(null);

    /** The wide program. */
    const wide = linkProgram(gl, WIDE_VERTEX_SHADER_SOURCE, WIDE_FRAGMENT_SHADER_SOURCE);
    this.wide = {
      program: wide,
      uMin: gl.getUniformLocation(wide, 'u_min'),
      uMax: gl.getUniformLocation(wide, 'u_max'),
      uColor: gl.getUniformLocation(wide, 'u_color'),
      uSize: gl.getUniformLocation(wide, 'u_size'),
      uHalfWidth: gl.getUniformLocation(wide, 'u_halfWidth'),
      uRound: gl.getUniformLocation(wide, 'u_round'),
      uAntialias: gl.getUniformLocation(wide, 'u_antialias'),
    };
    this.cornerBuffer = gl.createBuffer();
    this.wideVertexArray = gl.createVertexArray();
    gl.bindVertexArray(this.wideVertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, WIDE_CORNERS, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(WIDE_CORNER);
    // 2 floats per corner. The divisor stays 0, so each corner of an instance reads its own pair.
    gl.vertexAttribPointer(WIDE_CORNER, 2, gl.FLOAT, false, 0, 0);
    for (const location of [WIDE_X0, WIDE_Y0, WIDE_X1, WIDE_Y1]) {
      gl.enableVertexAttribArray(location);
      // A divisor of 1: the attribute moves on by one value per instance, not per corner.
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);

    this.compositeProgram = linkProgram(
      gl,
      COMPOSITE_VERTEX_SHADER_SOURCE,
      COMPOSITE_FRAGMENT_SHADER_SOURCE,
    );
    this.uCompositeColors = gl.getUniformLocation(this.compositeProgram, 'u_colors');
    this.uCompositeCount = gl.getUniformLocation(this.compositeProgram, 'u_count');
    gl.useProgram(this.compositeProgram);
    // Cover image n is always on texture unit n when the composite pass runs.
    for (let image = 0; image < COVER_IMAGES; image++) {
      gl.uniform1i(gl.getUniformLocation(this.compositeProgram, `u_cover${image}`), image);
    }
    gl.useProgram(null);
    this.coverTextures = Array.from({ length: COVER_IMAGES }, () => gl.createTexture());
    this.coverFramebuffers = Array.from({ length: COVER_IMAGES }, () => gl.createFramebuffer());
    // The image of a lost context is gone, so the next draw makes it anew.
    this.coverSize = [0, 0];
  }

  /**
   * Handles the loss of the context. The GPU resources are gone, so the chart stops drawing traces.
   * The data stays on the CPU, and `append` and `setData` go on taking rows.
   *
   * @param event The event of the loss.
   */
  private loseContext(event: Event): void {
    // `destroy` takes the context away on purpose, and then wants it back never.
    if (this.gl === null) {
      return;
    }
    event.preventDefault();
    this.contextLost = true;
    // The queries of the lost context are invalid. The restore makes a new timer.
    this.gpuTimer.destroy(this.gl);
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
  }

  /**
   * Handles the return of the context. Every GPU resource of the lost context is invalid, so the
   * chart makes them anew, uploads its data from the CPU again, and draws.
   */
  private restoreContext(): void {
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    if (gl === null) {
      return;
    }
    this.contextLost = false;
    this.buildGpu(gl);
    if (this.live && this.ring !== null) {
      /** The ring of the live rows. */
      const ring = this.ring;
      this.allocateRing(gl, ring.columnCount);
      // The whole storage goes up, slot by slot, so every row lands in the slot it has on the CPU.
      // A slot that holds no row yet is never drawn.
      this.columnBuffers.forEach((buffer, index) => {
        this.writeRingSlots(
          gl,
          buffer,
          Glscope.toFloats(ring.storage(index), 0, this.capacity, this.columnOrigins[index]),
          0,
        );
      });
    } else {
      this.uploadFixed(gl);
    }
    this.requestDraw();
  }

  /**
   * Uploads the fixed data, one buffer per column, at the origins in `columnOrigins`.
   *
   * @param gl The context.
   */
  private uploadFixed(gl: WebGL2RenderingContext): void {
    this.prepareColumns(gl, this.fixedColumns.length);
    this.columnBufferBytes = this.fixedColumns.reduce(
      (sum, column) => sum + column.length * BYTES_PER_VALUE,
      0,
    );
    this.fixedColumns.forEach((column, index) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.columnBuffers[index]);
      // bufferData allocates the buffer anew at the size of the data, and fills it. STATIC_DRAW
      // tells the driver that the data is written once and drawn many times.
      gl.bufferData(
        gl.ARRAY_BUFFER,
        Glscope.toFloats(column, 0, column.length, this.columnOrigins[index]),
        gl.STATIC_DRAW,
      );
    });
  }

  /**
   * Makes one empty GPU ring buffer per column of live data.
   *
   * @param gl The context.
   * @param count The number of data columns, x included.
   */
  private allocateRing(gl: WebGL2RenderingContext, count: number): void {
    this.prepareColumns(gl, count);
    // One slot per ring slot, plus the copy of slot 0. bufferData with a size and no data
    // allocates the buffer and leaves it empty. DYNAMIC_DRAW tells the driver that parts of it are
    // written again and again.
    for (const buffer of this.columnBuffers) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, (this.capacity + 1) * BYTES_PER_VALUE, gl.DYNAMIC_DRAW);
    }
    this.columnBufferBytes = this.columnBuffers.length * (this.capacity + 1) * BYTES_PER_VALUE;
  }

  /**
   * Makes one GPU buffer per data column, and one vertex array per column from column 1 on. It
   * keeps what exists, makes what is missing, and deletes what is left over.
   *
   * @param gl The context.
   * @param count The number of data columns, x included.
   */
  private prepareColumns(gl: WebGL2RenderingContext, count: number): void {
    while (this.columnBuffers.length > count) {
      gl.deleteBuffer(this.columnBuffers.pop()!);
      /** The vertex array of the column that goes. */
      const vertexArray = this.columnVertexArrays.pop();
      if (vertexArray) {
        gl.deleteVertexArray(vertexArray);
      }
    }
    while (this.columnBuffers.length < count) {
      /** The index of the new column. */
      const column = this.columnBuffers.length;
      /** The buffer of the new column. */
      const buffer = gl.createBuffer();
      this.columnBuffers.push(buffer);
      if (column === 0) {
        this.columnVertexArrays.push(null);
        continue;
      }
      // A vertex array records where each attribute reads its values. Everything between the two
      // bindVertexArray calls goes into the record. vertexAttribPointer takes the buffer that is
      // bound at that moment, so a_x reads buffer 0 and a_y reads the buffer of this column.
      /** The vertex array of the new column. */
      const vertexArray = gl.createVertexArray();
      gl.bindVertexArray(vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.columnBuffers[0]);
      gl.enableVertexAttribArray(this.aX);
      // 1 float per point, not normalised, packed with no gap (stride 0), starting at byte 0.
      gl.vertexAttribPointer(this.aX, 1, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(this.aY);
      gl.vertexAttribPointer(this.aY, 1, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      this.columnVertexArrays.push(vertexArray);
    }
  }

  /** The three canvases, from behind to in front. */
  private layers(): HTMLCanvasElement[] {
    return [this.axesCanvas, this.canvas, this.overlay];
  }

  /**
   * The name of the scale a trace is drawn on: the one it names, or the first scale.
   *
   * @param trace The trace.
   */
  private scaleName(trace: GlscopeTrace): string {
    return trace.scale ?? this.scales.keys().next().value!;
  }

  /**
   * The names of the scales of a lane whose axes stand on one side, in the order they stack
   * outward.
   *
   * @param lane The scales of the lane.
   * @param side The side.
   */
  private axesOn(lane: string[], side: 'left' | 'right'): string[] {
    return lane.filter((name) => {
      /** The scale. */
      const scale = this.scales.get(name)!;
      return scale.axis && scale.side === side;
    });
  }

  /**
   * The unit an axis shows: the unit of its traces when they all have the same one, and nothing
   * when they differ or have none, or when the axes show no units.
   *
   * @param name The name of the scale.
   */
  private unitOf(name: string): string {
    return this.axisUnits ? this.scaleUnit(name) : '';
  }

  /**
   * The unit of the traces on a scale, whether the axis shows it or not.
   *
   * @param name The name of the scale.
   * @returns The unit, or '' when the traces have no unit or different units.
   */
  private scaleUnit(name: string): string {
    /** The units of the traces on the scale, each once. */
    const units = new Set(
      this.traces
        .filter((trace) => this.scaleName(trace) === name)
        .map((trace) => trace.unit ?? ''),
    );
    return units.size === 1 ? [...units][0] : '';
  }

  /**
   * The key that puts a trace in a lane under the current layout. Traces with one key share a lane.
   *
   * @param trace The trace.
   */
  private laneKey(trace: GlscopeTrace): string {
    switch (this.layout) {
      case 'one':
        return '';
      case 'group':
        return trace.group ?? '';
      case 'scale':
        return this.scaleName(trace);
      case 'manual':
        return trace.lane ?? '';
    }
  }

  /**
   * Lays out the lanes: which traces and scales each holds, and where it lies, as in step 14c of
   * the learning plan. Lanes stack from top to bottom in the order their first trace appears, with
   * equal heights. Every lane has the same left edge and width, so the x axis fits all of them:
   * each side is as wide as the lane with the most axes there needs.
   *
   * @returns The lanes, at least one. Without traces, one lane shows every scale.
   */
  private lanes(): Lane[] {
    /** The number of device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The traces of each lane, by key, in the order the keys first appear. */
    const byKey = new Map<string, number[]>();
    this.traces.forEach((trace, index) => {
      if (!this.scales.has(this.scaleName(trace))) {
        // A trace whose scale does not exist draws nothing, so it gets no lane.
        return;
      }
      /** The key of the trace's lane. */
      const key = this.laneKey(trace);
      byKey.set(key, [...(byKey.get(key) ?? []), index]);
    });
    /** The traces of each lane. */
    const laneTraces = byKey.size > 0 ? [...byKey.values()] : [[]];
    /** The scales of each lane, in the order of the configuration. */
    const laneScales = laneTraces.map((indices) => {
      if (indices.length === 0) {
        return [...this.scales.keys()];
      }
      /** The names of the scales the lane's traces use. */
      const used = new Set(indices.map((index) => this.scaleName(this.traces[index])));
      return [...this.scales.keys()].filter((name) => used.has(name));
    });

    /** The room of one side in CSS pixels: one axis width per axis, or the edge without one. */
    const room = (side: 'left' | 'right') => {
      /** The most axes any lane has on the side. */
      const count = Math.max(...laneScales.map((names) => this.axesOn(names, side).length));
      return count > 0 ? count * this.textRoom(AXIS_WIDTH) : EDGE;
    };
    /** Whether a lane shows a unit above it, so the room above it must hold a line of text. */
    const showsUnit = (names: string[]) =>
      [...this.axesOn(names, 'left'), ...this.axesOn(names, 'right')].some(
        (name) => this.unitOf(name) !== '',
      );
    /**
     * The room above each lane in device pixels: the top edge for the first lane, the lane gap for
     * the others. A lane that shows a unit gets at least the room for a line of text, also when
     * the lane gap is smaller.
     */
    const above = laneScales.map((names, index) => {
      /** The room without a unit. */
      const plain = index === 0 ? EDGE : this.laneGap;
      return Math.round(
        (showsUnit(names) ? Math.max(this.textRoom(UNIT_ROOM), plain) : plain) * ratio,
      );
    });
    /** The left edge, rounded to a whole device pixel so that the frame and the viewport agree. */
    const left = Math.round(room('left') * ratio);
    /** The width shared by every lane. */
    const width = Math.max(0, this.canvas.width - left - Math.round(room('right') * ratio));
    /** The bottom edge of the last lane. */
    const bottom = this.canvas.height - Math.round(this.textRoom(X_AXIS_HEIGHT) * ratio);
    /** The height of every lane but the last, which takes what is left after rounding. */
    const even = Math.max(
      0,
      Math.floor((bottom - above.reduce((sum, gap) => sum + gap, 0)) / laneTraces.length),
    );
    /** The top edge of the next lane. */
    let top = 0;
    return laneTraces.map((traces, index) => {
      top += above[index];
      /** The height of this lane. */
      const height = index === laneTraces.length - 1 ? Math.max(0, bottom - top) : even;
      /** The rectangle of this lane. */
      const rect = { left, top, width, height };
      top += height;
      return { rect, scales: laneScales[index], traces };
    });
  }

  /**
   * Draws the limits of one lane on the axes canvas, behind the traces, so a trace that crosses a
   * limit stays visible. Each limit gets a line at its value, a gradient that fades from the line
   * to the outside, and a label. The labels come after every line and gradient, so no gradient
   * covers a label. Nothing reaches outside the plot of the lane.
   *
   * @param lane The lane.
   */
  private drawLimits(lane: Lane): void {
    if (!this.showLimits || this.limits.length === 0) {
      return;
    }
    /** The 2D context of the axes canvas. */
    const context = this.axesContext;
    /** The number of device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The rectangle of the lane. */
    const rect = lane.rect;
    /** The groups of the traces in the lane. Traces without a group add `undefined`. */
    const groups = new Set(lane.traces.map((index) => this.traces[index].group));
    /** Whether the labels name their groups in this lane. */
    const withGroup = limitLabelsNameGroups(this.limitGroups, groups.size);
    /** The limits the lane draws, each with its text, its colour and its label to place. */
    const drawn: { text: string; color: Rgba; label: LimitLabel }[] = [];
    context.save();
    context.beginPath();
    context.rect(rect.left, rect.top, rect.width, rect.height);
    context.clip();
    context.font = `${this.theme.fontSize * ratio}px ${this.theme.fontFamily}`;
    for (const limit of this.limits) {
      /** The scale of the limit, or `undefined` when there is no such scale. */
      const scale = this.scales.get(limit.scale);
      if (
        scale === undefined ||
        !lane.scales.includes(limit.scale) ||
        (limit.group !== undefined && !groups.has(limit.group))
      ) {
        continue;
      }
      /** The y of the middle of the line, on a whole pixel. */
      const y = Math.round(yToPixel(limit.value, scale.range, rect));
      if (!Number.isFinite(y) || y < rect.top || y > rect.top + rect.height) {
        continue;
      }
      /** The colour of the limit. */
      const color = limit.rgba ?? parseHexColor(this.theme.limit);
      /** The thickness of the line in whole device pixels, so the line is sharp. */
      const thick = Math.max(1, Math.round((limit.width ?? DEFAULT_LIMIT_WIDTH) * ratio));
      /** The direction of the outside, in pixels. */
      const out = limit.side === 'upper' ? -1 : 1;
      this.drawLimitFade(color, rect, y + (out * thick) / 2, out);
      context.fillStyle = toCssColor(color);
      context.fillRect(rect.left, Math.round(y - thick / 2), rect.width, thick);
      /** The unit in the label. */
      const unit = limit.unit ?? this.scaleUnit(limit.scale);
      /** The text of the label. */
      const text = limitLabelText(
        {
          group: limit.group,
          label: limit.label,
          value: this.hoverValueFormat(limit.value, this.locale),
          unit,
        },
        withGroup,
      );
      drawn.push({
        text,
        color,
        label: { y, out, thick, width: context.measureText(text).width },
      });
    }
    /** The place of each label. */
    const places = placeLimitLabels(
      drawn.map((entry) => entry.label),
      {
        top: rect.top,
        bottom: rect.top + rect.height,
        right: rect.left + rect.width - LIMIT_LABEL_INSET * ratio,
      },
      {
        height: this.textRoom(LIMIT_LABEL_HEIGHT) * ratio,
        gap: LIMIT_LABEL_GAP * ratio,
        margin: LIMIT_LABEL_MARGIN * ratio,
      },
    );
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    drawn.forEach((entry, index) => {
      context.fillStyle = toCssColor(entry.color);
      context.fillText(
        entry.text,
        places[index].right,
        places[index].top + (this.textRoom(LIMIT_LABEL_HEIGHT) * ratio) / 2,
      );
    });
    context.restore();
  }

  /**
   * Draws the gradient of one limit: it fades from the edge of the line to the outside, along the
   * curve of `fadeAlphas`, with the grain taken out of it. The gradient is drawn on the fade canvas
   * first, with the edge of the line at its top for a lower limit and at its bottom for an upper
   * one. The grain is fixed to that canvas, so it moves with the line on a zoom or a pan and does
   * not slide under it.
   *
   * @param color The colour of the limit.
   * @param rect The rectangle of the lane.
   * @param edge The y of the outer edge of the line.
   * @param out The direction of the outside: -1 up, 1 down.
   */
  private drawLimitFade(color: Rgba, rect: PixelRect, edge: number, out: -1 | 1): void {
    /** The number of device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The width of the gradient, in whole device pixels. */
    const width = Math.ceil(rect.width);
    /** The height of the gradient, in whole device pixels. */
    const height = Math.ceil(this.limitFadeHeight * ratio);
    if (width === 0 || height === 0) {
      return;
    }
    if (this.fadeCanvas === null) {
      this.fadeCanvas = document.createElement('canvas');
    }
    /** The fade canvas. */
    const canvas = this.fadeCanvas;
    if (canvas.width < width || canvas.height < height) {
      canvas.width = Math.max(canvas.width, width);
      canvas.height = Math.max(canvas.height, height);
    }
    /** The 2D context of the fade canvas. */
    const fade = canvas.getContext('2d');
    if (fade === null) {
      return;
    }
    this.grainPattern ??= fade.createPattern(makeGrainTile(), 'repeat');
    fade.globalCompositeOperation = 'source-over';
    fade.clearRect(0, 0, width, height);
    /** The y on the fade canvas where the gradient starts, at the line. */
    const start = out > 0 ? 0 : height;
    /** The gradient. */
    const gradient = fade.createLinearGradient(0, start, 0, start + out * height);
    fadeAlphas(this.limitFadeAlpha * color[3], LIMIT_FADE_STEPS).forEach((alpha, index) => {
      gradient.addColorStop(
        index / LIMIT_FADE_STEPS,
        toCssColor([color[0], color[1], color[2], alpha]),
      );
    });
    fade.fillStyle = gradient;
    fade.fillRect(0, 0, width, height);
    if (this.limitGrain > 0 && this.grainPattern !== null) {
      fade.globalCompositeOperation = 'destination-out';
      fade.globalAlpha = this.limitGrain;
      fade.imageSmoothingEnabled = false;
      // One grain is one CSS pixel, so the grain looks the same on every screen.
      this.grainPattern.setTransform(new DOMMatrix().scale(ratio));
      fade.fillStyle = this.grainPattern;
      fade.fillRect(0, 0, width, height);
      fade.globalAlpha = 1;
    }
    this.axesContext.drawImage(
      canvas,
      0,
      0,
      width,
      height,
      rect.left,
      out > 0 ? edge : edge - height,
      width,
      height,
    );
  }

  /**
   * Finds the x ticks: about one per `X_LABEL_ROOM` CSS pixels at first, then a larger step until
   * the widest label and `X_LABEL_GAP` fit between two ticks. So the labels never overlap, however
   * long they are. The font of the axes canvas must be set.
   *
   * @param view The visible x.
   * @param width The width of the plot, in device pixels.
   * @returns The ticks in `xUnit`, counted from the x origin. A tick lies at its value divided by
   *   the x scale, plus the origin.
   */
  private xTicks(view: View, width: number): Ticks {
    /** The x that the labels count from. */
    const origin = this.originX();
    /** The smallest visible x, from the origin, in `xUnit`. */
    const xMin = (view.xMin - origin) * this.xScale;
    /** The largest visible x, from the origin, in `xUnit`. */
    const xMax = (view.xMax - origin) * this.xScale;
    /** The ticks so far. */
    let result = ticks(xMin, xMax, width / (this.textRoom(X_LABEL_ROOM) * this.pixelRatio));
    // Each round at least doubles the step, so the loop ends within a few rounds: at the latest
    // when one tick or none is left.
    while (result.values.length > 1) {
      /** The decimals that show every tick exactly. */
      const decimals = result.decimals;
      /** The width of the widest label, in device pixels. */
      const widest = Math.max(
        ...result.values.map(
          (value) =>
            this.axesContext.measureText(formatX(value, decimals, this.xUnit, this.locale)).width,
        ),
      );
      /** The distance between two ticks, in device pixels. */
      const distance = (result.step / this.xScale / (view.xMax - view.xMin)) * width;
      if (widest + this.textRoom(X_LABEL_GAP) * this.pixelRatio <= distance) {
        break;
      }
      result = ticksWithStep(xMin, xMax, nextStep(result.step));
    }
    return result;
  }

  /**
   * The x that the labels of x count from: the x origin, or the x of the first row of the data
   * for `'first'`, which is 0 before there is data.
   */
  private originX(): number {
    return this.xOrigin === 'first' ? (this.dataStartX ?? 0) : this.xOrigin;
  }

  /**
   * Writes one x, or a distance of x, at the hover line or as `B−A`. It shows the decimals of the
   * x ticks, and at least those of one x, so a step of one x shows.
   *
   * @param x The x, from the x origin, or the distance.
   */
  private formatXValue(x: number): string {
    return formatX(
      x * this.xScale,
      xValueDecimals(this.lastXStep, this.xScale),
      this.xUnit,
      this.locale,
    );
  }

  /**
   * Draws the axes canvas, behind the traces: per lane its background, grid, border and y axes,
   * and the x axis once under the last lane. Outside the lanes the canvas stays transparent, so
   * the page shows through.
   *
   * @param lanes The lanes.
   * @param view The visible x, or `null` when there is no data to give the axes a range.
   */
  private drawAxes(lanes: Lane[], view: View | null): void {
    /** The 2D context of the axes canvas. */
    const context = this.axesContext;
    /** The number of device pixels per CSS pixel. Every size below is in CSS pixels times it. */
    const ratio = this.pixelRatio;
    /** The theme. */
    const theme = this.theme;
    context.clearRect(0, 0, this.axesCanvas.width, this.axesCanvas.height);
    context.lineWidth = 1;
    context.font = `${theme.fontSize * ratio}px ${theme.fontFamily}`;
    /** The x ticks, counted from the x origin. All lanes share them. */
    const xTicks = view === null ? null : this.xTicks(view, lanes[0].rect.width);
    /** The x that the ticks count from. */
    const xOrigin = this.originX();
    if (xTicks !== null) {
      this.lastXStep = xTicks.step;
    }

    for (const lane of lanes) {
      /** The rectangle of the lane. */
      const rect = lane.rect;
      // The Canvas 2D API reads a CSS colour, so the hex colours of the theme go in as they are.
      context.fillStyle = theme.plotBackground;
      context.fillRect(rect.left, rect.top, rect.width, rect.height);
      if (view !== null && xTicks !== null && rect.width > 0 && rect.height > 0) {
        /** The number of y ticks that fit: about one per `Y_LABEL_ROOM` CSS pixels. */
        const yTickCount = rect.height / (this.textRoom(Y_LABEL_ROOM) * ratio);
        /** The scales of the lane whose horizontal grid lines are drawn. */
        const gridScales = lane.scales.filter((name) =>
          gridShown(lane.scales, name, this.scales.get(name)!.grid),
        );

        // The grid lies on this canvas, behind the traces, so it never covers one. First a
        // vertical line at each x tick.
        context.strokeStyle = theme.grid;
        context.beginPath();
        for (const value of xTicks.values) {
          /** The x of the line, in the middle of a pixel. A tick counts from the x origin. */
          const x = crisp(xToPixel(value + xOrigin, view, rect));
          context.moveTo(x, rect.top);
          context.lineTo(x, rect.top + rect.height);
        }
        context.stroke();
        // Then a horizontal line at each tick of each scale whose grid is shown. One grid takes the
        // grid colour. Several grids each take a faded copy of their axis colour, so a reader can
        // tell which grid belongs to which axis.
        for (const name of gridScales) {
          /** The range of the scale. */
          const range = this.scales.get(name)!.range;
          /** The colour of the scale's axis, or `null` when no trace is on it. */
          const color = this.axisColor(name);
          context.strokeStyle =
            gridScales.length === 1 || color === null
              ? theme.grid
              : toCssColor(
                  mixColor(color, parseHexColor(theme.plotBackground), theme.scaleGridFade),
                );
          context.beginPath();
          for (const value of ticks(...range, yTickCount).values) {
            /** The y of the line, in the middle of a pixel. */
            const y = crisp(yToPixel(value, range, rect));
            context.moveTo(rect.left, y);
            context.lineTo(rect.left + rect.width, y);
          }
          context.stroke();
        }

        this.drawLimits(lane);
        context.font = `${theme.fontSize * ratio}px ${theme.fontFamily}`;
        for (const side of ['left', 'right'] as const) {
          this.axesOn(lane.scales, side).forEach((name, place) =>
            this.drawYAxis(name, side, place, rect, yTickCount),
          );
        }
      }
      // The border, after the grid, so the grid does not cover it. It lies one pixel outside the
      // lane, so it never covers a trace.
      context.strokeStyle = theme.border;
      context.strokeRect(rect.left - 0.5, rect.top - 0.5, rect.width + 1, rect.height + 1);
    }

    if (view === null || xTicks === null) {
      return;
    }
    // The x axis, once, below the last lane, with a tick and a label at each x tick.
    /** The last lane. */
    const last = lanes[lanes.length - 1].rect;
    /** The y of the bottom edge of the last lane, where the ticks start. */
    const bottom = last.top + last.height;
    context.font = `${theme.fontSize * ratio}px ${theme.fontFamily}`;
    context.strokeStyle = context.fillStyle = theme.axisText;
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.beginPath();
    for (const value of xTicks.values) {
      /** The x of the tick, in the middle of a pixel. A tick counts from the x origin, in `xUnit`. */
      const x = crisp(xToPixel(value / this.xScale + xOrigin, view, last));
      context.moveTo(x, bottom);
      context.lineTo(x, bottom + TICK_LENGTH * ratio);
      /** The label of the tick. */
      const label = formatX(value, xTicks.decimals, this.xUnit, this.locale);
      /** Half the width of the label, which is centred on its tick. */
      const half = context.measureText(label).width / 2;
      // A label near an edge of the plot moves inside it, so it is not cut off at the edge of the
      // canvas and does not cover a grid toggle below a y axis. The tick stays where it is.
      /** The x of the label's centre. */
      const labelX = Math.min(Math.max(x, last.left + half), last.left + last.width - half);
      context.fillText(label, labelX, bottom + (LABEL_GAP + 1) * ratio);
    }
    context.stroke();
    this.drawGridToggles(lanes);
  }

  /**
   * Draws one y axis on the axes canvas: its line, ticks, numbers, and its unit above the plot.
   * It takes the colour of the first trace on its scale, so a reader can tell which axis belongs to
   * which line. Without a trace it takes the axis colour of the theme. Ticks and numbers point away
   * from the plot.
   *
   * @param name The name of the scale.
   * @param side The side of the axis.
   * @param place The place of the axis on its side: 0 next to the plot, 1 outside it, and so on.
   * @param plot The plot area in device pixels.
   * @param tickCount About how many ticks fit.
   */
  private drawYAxis(
    name: string,
    side: 'left' | 'right',
    place: number,
    plot: PixelRect,
    tickCount: number,
  ): void {
    /** The 2D context of the axes canvas. */
    const context = this.axesContext;
    /** The number of device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The range of the scale. */
    const range = this.scales.get(name)!.range;
    /** The ticks of the scale. */
    const yTicks = ticks(...range, tickCount);
    /** The distance of this axis from the plot, in device pixels. */
    const offset = Math.round(place * this.textRoom(AXIS_WIDTH) * ratio);
    // The axis line lies one pixel outside the border, so the two do not overlap.
    /** The x of the axis line. */
    const axisX = crisp(
      side === 'left' ? plot.left - 2 - offset : plot.left + plot.width + 1 + offset,
    );
    /** The direction away from the plot: -1 to the left, 1 to the right. */
    const away = side === 'left' ? -1 : 1;
    /** The colour of the axis, or `null` when no trace is on its scale. */
    const color = this.axisColor(name);
    context.strokeStyle = context.fillStyle =
      color !== null ? toCssColor(color) : this.theme.axisText;
    context.beginPath();
    context.moveTo(axisX, plot.top);
    context.lineTo(axisX, plot.top + plot.height);
    for (const value of yTicks.values) {
      /** The y of the tick, in the middle of a pixel. */
      const y = crisp(yToPixel(value, range, plot));
      context.moveTo(axisX, y);
      context.lineTo(axisX + away * TICK_LENGTH * ratio, y);
    }
    context.stroke();
    context.textAlign = side === 'left' ? 'right' : 'left';
    for (const value of yTicks.values) {
      /** The label. */
      const text = this.yTickFormat(value, yTicks, this.locale);
      /** The y of the tick. */
      const y = yToPixel(value, range, plot);
      /** The size of the label's ink. */
      const metrics = context.measureText(text);
      /** Half the height of the label. */
      const half = (metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent) / 2;
      // A label stays inside the height of its lane. One at the top edge hangs below its tick, one
      // at the bottom edge sits on it, so it does not run into the next lane or the x axis.
      context.textBaseline =
        y - half < plot.top ? 'top' : y + half > plot.top + plot.height ? 'bottom' : 'middle';
      context.fillText(text, axisX + away * LABEL_GAP * ratio, y);
    }
    /** The unit of the axis, or an empty string. */
    const unit = this.unitOf(name);
    if (unit !== '') {
      context.textBaseline = 'bottom';
      // The top tick label is centred on the top edge, so half of it reaches above the plot. The
      // unit sits above that half.
      context.fillText(
        unit,
        axisX + away * LABEL_GAP * ratio,
        plot.top - (this.theme.fontSize / 2 + 3) * ratio,
      );
    }
  }

  /**
   * The colour of a y axis: the colour of the first trace on its scale, boosted like the trace.
   *
   * @param name The name of the scale.
   * @returns The colour, or `null` when no trace is on the scale. The axis then takes the axis
   *   colour of the theme.
   */
  private axisColor(name: string): Rgba | null {
    /** The first trace on the scale. */
    const first = this.traces.findIndex((trace) => this.scaleName(trace) === name);
    return first >= 0 ? boostColor(this.traceColors[first], this.theme.boost) : null;
  }

  /**
   * The grid toggles: one cell below each y axis of the last lane, in the band of the x axis,
   * which is empty there. Axes stack outward, one axis width each, as `drawYAxis` places them.
   *
   * @param lanes The lanes.
   * @returns The toggles. None when the toggles are off, or when the last lane has one scale,
   *   because a lane with one scale always draws its grid.
   */
  private gridToggleCells(lanes: Lane[]): GridToggle[] {
    /** The last lane. */
    const last = lanes[lanes.length - 1];
    if (!this.gridToggles || last.scales.length < 2) {
      return [];
    }
    /** The number of device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The plot area of the last lane. */
    const plot = last.rect;
    /** The width of one axis in device pixels. */
    const width = this.textRoom(AXIS_WIDTH) * ratio;
    /** The top of the cells: the bottom edge of the last lane. */
    const top = plot.top + plot.height;
    return (['left', 'right'] as const).flatMap((side) =>
      this.axesOn(last.scales, side).map((scale, place) => {
        /** The distance of the axis from the plot, as `drawYAxis` computes it. */
        const offset = Math.round(place * width);
        return {
          scale,
          cell: {
            left: side === 'left' ? plot.left - offset - width : plot.left + plot.width + offset,
            top,
            width,
            height: this.axesCanvas.height - top,
          },
          axisX: crisp(
            side === 'left' ? plot.left - 2 - offset : plot.left + plot.width + 1 + offset,
          ),
          away: side === 'left' ? -1 : 1,
        } satisfies GridToggle;
      }),
    );
  }

  /**
   * Draws the grid toggles on the axes canvas. Each icon is in the colour of its axis: an axis line
   * on the side of its axis, crossed by two grid lines that reach a little past it, as ticks do on
   * an axis. Only horizontal grid lines, because the toggle shows the grid of a y scale. A toggle
   * whose grid is shown is drawn at full strength. One whose grid is hidden is faded, and less
   * faded under the mouse, so it reads as a button and still reads as off.
   *
   * @param lanes The lanes.
   */
  private drawGridToggles(lanes: Lane[]): void {
    /** The 2D context of the axes canvas. */
    const context = this.axesContext;
    /** The number of device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The last lane, which the toggles belong to. */
    const last = lanes[lanes.length - 1];
    // The lines are filled rectangles on whole pixels, so they are sharp at every pixel ratio. A
    // stroke of 1.5 px covers two pixel rows at part strength and looks pale on a 1x screen.
    /** The thickness of the axis line, in whole device pixels. */
    const thick = Math.max(1, Math.round(TOGGLE_LINE * ratio));
    /** The thickness of a grid line, in whole device pixels. */
    const gridThick = Math.max(1, Math.round(TOGGLE_GRID_LINE * ratio));
    /** The distance from the top of one grid line to the top of the next, in whole device pixels. */
    const gap = Math.round(TOGGLE_LINE_GAP * ratio);
    /**
     * How far the axis line reaches past each grid line, in whole device pixels. One number for the
     * top and the bottom, so the icon is the same at both ends.
     */
    const reach = Math.max(
      1,
      Math.round(((TOGGLE_HEIGHT - TOGGLE_LINE_GAP - TOGGLE_GRID_LINE) / 2) * ratio),
    );
    /** How far the grid lines reach past the axis line, in whole device pixels. */
    const overhang = Math.max(1, Math.round(TOGGLE_OVERHANG * ratio));
    for (const toggle of this.gridToggleCells(lanes)) {
      /** The scale of the toggle. */
      const scale = this.scales.get(toggle.scale)!;
      /** Whether the last lane draws the grid of the scale. */
      const shown = gridShown(last.scales, toggle.scale, scale.grid);
      /** The colour of the axis, or `null` when no trace is on the scale. */
      const color = this.axisColor(toggle.scale);
      /** The centre of the icon. */
      const centerX = toggle.axisX + toggle.away * TOGGLE_OFFSET * ratio;
      /** The middle of the cell, from top to bottom. */
      const centerY = toggle.cell.top + toggle.cell.height / 2;
      /** The left edge of the icon. */
      const left = Math.round(centerX - (TOGGLE_WIDTH / 2) * ratio);
      /** The right edge of the icon. */
      const right = Math.round(centerX + (TOGGLE_WIDTH / 2) * ratio);
      /** The top of the upper grid line, on a whole pixel. */
      const upper = Math.round(centerY - (gap + gridThick) / 2);
      /** The top of the lower grid line. */
      const lower = upper + gap;
      /** The top edge of the icon. */
      const top = upper - reach;
      /** The bottom edge of the icon. */
      const bottom = lower + gridThick + reach;
      /**
       * The left edge of the axis line. It stands where the real axis is: near the left of the icon
       * for a left axis, near the right for a right axis.
       */
      const axisLeft = toggle.away < 0 ? left + overhang : right - overhang - thick;
      context.save();
      context.globalAlpha = shown
        ? 1
        : this.hoveredToggle === toggle.scale
          ? TOGGLE_HOVER_ALPHA
          : TOGGLE_OFF_ALPHA;
      context.fillStyle = color !== null ? toCssColor(color) : this.theme.axisText;
      // All three lines go into one path and one fill, so where they cross is not drawn twice and
      // keeps the same strength when the icon is faded.
      context.beginPath();
      context.rect(axisLeft, top, thick, bottom - top);
      for (const y of [upper, lower]) {
        context.rect(left, y, right - left, gridThick);
      }
      context.fill();
      context.restore();
    }
  }

  /**
   * The grid toggle under a point of the root element.
   *
   * @param event The mouse event.
   * @returns The toggle, or `undefined` when the point lies on none.
   */
  private gridToggleAt(event: PointerEvent): GridToggle | undefined {
    /** The root on the page, in CSS pixels. */
    const box = this.root.getBoundingClientRect();
    /** The point in device pixels, from the top left corner of the canvases. */
    const x = (event.clientX - box.left) * this.pixelRatio;
    /** The point in device pixels, from the top edge. */
    const y = (event.clientY - box.top) * this.pixelRatio;
    return this.gridToggleCells(this.lanes()).find(
      ({ cell }) =>
        x >= cell.left && x < cell.left + cell.width && y >= cell.top && y < cell.top + cell.height,
    );
  }

  /**
   * Notes the grid toggle under the mouse, and draws again when it changed. The mouse pointer
   * turns into a hand over a toggle, as over a link.
   *
   * @param scale The scale of the toggle under the mouse, or `null` for none.
   */
  private setHoveredToggle(scale: string | null): void {
    if (scale === this.hoveredToggle) {
      return;
    }
    this.hoveredToggle = scale;
    this.requestDraw();
  }

  /**
   * Follows the mouse over the chart.
   *
   * @param event The mouse event.
   */
  private pointerMove(event: PointerEvent): void {
    this.setHoveredToggle(this.gridToggleAt(event)?.scale ?? null);
    this.mouse = this.pointOf(event);
    if (this.cursorDrag !== null) {
      this.moveDraggedCursor();
    }
    if (this.viewDrag !== null) {
      this.moveViewDrag();
    }
    if (this.selection === null && this.press !== null && (event.buttons & 1) !== 0) {
      this.startSelection(event);
    }
    this.root.style.cursor = this.pointerShape(this.mouse);
    // Only the overlay changes, so the traces are not drawn again.
    this.requestOverlay();
  }

  /**
   * The mouse pointer that shows what a press does at a point: a hand over a grid toggle, as over a
   * link, a side arrow over a cursor or the x axis, an up and down arrow over a y axis, and a
   * crosshair over the plot. A closed hand while a drag moves the plot.
   *
   * @param point The point, in device pixels.
   * @returns The CSS cursor, or an empty string for the default.
   */
  private pointerShape(point: { x: number; y: number }): string {
    /** The drag that moves the ranges. */
    const drag = this.viewDrag;
    if (drag !== null) {
      // A drag of the plot moves both directions, a drag of an axis one.
      return drag.view !== null && drag.scales.size > 0
        ? 'grabbing'
        : drag.view !== null
          ? 'ew-resize'
          : 'ns-resize';
    }
    if (this.selection !== null) {
      return 'crosshair';
    }
    if (this.hoveredToggle !== null) {
      return 'pointer';
    }
    if (this.cursorDrag !== null || this.cursorNear(point) !== null) {
      return 'ew-resize';
    }
    /** The part of the chart under the point. */
    const region = this.regionAt(point);
    if (region === null) {
      return '';
    }
    return region.kind === 'plot'
      ? 'crosshair'
      : region.kind === 'x-axis'
        ? 'ew-resize'
        : 'ns-resize';
  }

  /**
   * Scales a size of the room for text from the base font size to the font size of the theme, so a
   * larger font gets wider axes, a higher x axis and more room per tick label.
   *
   * @param size The size at the base font size, in CSS pixels.
   * @returns The size at the font size of the theme, in CSS pixels.
   */
  private textRoom(size: number): number {
    return (size * this.theme.fontSize) / BASE_FONT_SIZE;
  }

  /**
   * The part of the chart at a point: the plot of a lane, the x axis, or the column of a y axis.
   *
   * @param point The point, in device pixels.
   * @returns The part, or `null` outside all of them, such as in a gap between lanes.
   */
  private regionAt(point: { x: number; y: number }): Region | null {
    /** The lanes of the last draw. */
    const lanes = this.lastLanes;
    if (lanes.length === 0) {
      return null;
    }
    /** The width of the column of one y axis, in device pixels. */
    const width = this.textRoom(AXIS_WIDTH) * this.pixelRatio;
    for (const lane of lanes) {
      /** The plot area of the lane. */
      const rect = lane.rect;
      if (point.y < rect.top || point.y >= rect.top + rect.height) {
        continue;
      }
      if (point.x >= rect.left && point.x < rect.left + rect.width) {
        return { kind: 'plot', lane };
      }
      for (const side of ['left', 'right'] as const) {
        /** The scales with an axis on this side, the nearest to the plot first. */
        const names = this.axesOn(lane.scales, side);
        for (let place = 0; place < names.length; place++) {
          /** The distance of the axis from the plot, as `drawYAxis` computes it. */
          const offset = Math.round(place * width);
          /** The left edge of the column. */
          const left =
            side === 'left' ? rect.left - offset - width : rect.left + rect.width + offset;
          if (point.x >= left && point.x < left + width) {
            return { kind: 'y-axis', lane, scale: names[place] };
          }
        }
      }
      return null;
    }
    /** The plot area of the last lane. */
    const last = lanes[lanes.length - 1].rect;
    if (
      point.y >= last.top + last.height &&
      point.x >= last.left &&
      point.x < last.left + last.width
    ) {
      return { kind: 'x-axis' };
    }
    return null;
  }

  /**
   * Starts a drag that moves the visible ranges. The chart keeps receiving the moves while the
   * button is held, also outside it.
   *
   * @param event The mouse event of the press.
   * @param point Where the press is, in device pixels.
   * @param plot The plot area whose size turns a pixel distance into a share of a range.
   * @param moveX Whether the drag moves x.
   * @param scales The scales the drag moves.
   * @param zoom Whether the drag zooms instead of moving.
   */
  private startViewDrag(
    event: PointerEvent,
    point: { x: number; y: number },
    plot: PixelRect,
    moveX: boolean,
    scales: readonly string[],
    zoom = false,
  ): void {
    /** The visible x now. */
    const view = moveX ? this.view() : null;
    if (moveX && view === null && scales.length === 0) {
      return;
    }
    this.viewDrag = {
      from: point,
      plot,
      view,
      xRangeBefore: this.xRange,
      scales: new Map(scales.map((name) => [name, [...this.scales.get(name)!.range]])),
      autoBefore: new Map(scales.map((name) => [name, this.scales.get(name)!.auto])),
      zoom,
    };
    this.root.setPointerCapture(event.pointerId);
    this.root.style.cursor = 'grabbing';
  }

  /**
   * Starts a selection when the main button, pressed in a plot area, has moved further than the
   * click distance. A shorter move is still a click, which places a cursor. The larger of the two
   * distances decides the direction: a move mostly across selects x, a move mostly up or down
   * selects y.
   *
   * @param event The mouse event of the move.
   */
  private startSelection(event: PointerEvent): void {
    /** Where the button went down. */
    const press = this.press!;
    /** The mouse now. */
    const point = this.pointOf(event);
    if (Math.hypot(point.x - press.x, point.y - press.y) <= this.clickDistance * this.pixelRatio) {
      return;
    }
    /** The part of the chart where the button went down. */
    const region = this.regionAt(press);
    if (region?.kind !== 'plot') {
      return;
    }
    this.press = null;
    this.selection = {
      from: press,
      lane: region.lane,
      direction: Math.abs(point.x - press.x) >= Math.abs(point.y - press.y) ? 'x' : 'y',
    };
    // The chart keeps receiving the moves while the button is held, also outside it.
    this.root.setPointerCapture(event.pointerId);
  }

  /**
   * The rectangle of the selection, inside the plot area of its lane. A band of x covers the full
   * height of the lane, and a band of y its full width.
   *
   * @returns The rectangle in device pixels, or `null` when there is no selection or no mouse.
   */
  private selectionRect(): PixelRect | null {
    /** The selection and the mouse. */
    const [selection, mouse] = [this.selection, this.mouse];
    if (selection === null || mouse === null) {
      return null;
    }
    /** The plot area of the lane. */
    const plot = selection.lane.rect;
    /** Holds a value between two bounds. */
    const clamp = (value: number, low: number, high: number) =>
      Math.min(high, Math.max(low, value));
    /** The two x ends: the mouse inside the plot for x, the plot edges for y. */
    const [x0, x1] =
      selection.direction === 'x'
        ? [selection.from.x, mouse.x].map((x) => clamp(x, plot.left, plot.left + plot.width))
        : [plot.left, plot.left + plot.width];
    /** The two y ends: the mouse inside the plot for y, the plot edges for x. */
    const [y0, y1] =
      selection.direction === 'y'
        ? [selection.from.y, mouse.y].map((y) => clamp(y, plot.top, plot.top + plot.height))
        : [plot.top, plot.top + plot.height];
    return {
      left: Math.min(x0, x1),
      top: Math.min(y0, y1),
      width: Math.abs(x1 - x0),
      height: Math.abs(y1 - y0),
    };
  }

  /**
   * Ends the selection and zooms to it: x to its width, which stops following the data, or every
   * scale of the lane to its height, which turns their auto ranges off. A selection less than one
   * device pixel long zooms nothing.
   */
  private finishSelection(): void {
    /** The rectangle of the selection. */
    const rect = this.selectionRect();
    /** The lane and the direction of the selection. */
    const { lane, direction } = this.selection!;
    this.selection = null;
    this.requestOverlay();
    /** The visible x now. */
    const view = this.view();
    if (rect === null || view === null) {
      return;
    }
    if (direction === 'x') {
      if (rect.width < 1) {
        return;
      }
      /** The x at the two ends of the selection. */
      const [xMin, xMax] = [rect.left, rect.left + rect.width].map((x) =>
        pixelToX(x, view, lane.rect),
      );
      this.xRange = zoomRange([xMin, xMax], 1, (xMin + xMax) / 2, this.minXSpan);
    } else {
      if (rect.height < 1) {
        return;
      }
      for (const name of lane.scales) {
        /** The range of the scale. */
        const range = this.scales.get(name)!.range;
        this.chooseScaleRange(name, [
          pixelToY(rect.top + rect.height, range, lane.rect),
          pixelToY(rect.top, range, lane.rect),
        ]);
      }
    }
    this.requestDraw();
  }

  /**
   * Draws the selection on the overlay: a fill in the selection colour, and the two edges that the
   * mouse sets in the colour of the hover line, so that a light fill still shows them. A selection
   * of x shows its left and right edges, and a selection of y its top and bottom edges. The other
   * two edges lie on the edges of the plot, so a line there would add nothing.
   *
   * The selection shows in every lane it zooms. Every lane shares x, so a selection of x shows in
   * every lane. A selection of y zooms the scales of its lane, and a scale has one range in every
   * lane that shows it, so it shows in every lane that shares a scale with its lane, at the same
   * share of the height.
   */
  private drawSelection(): void {
    /** The rectangle of the selection. */
    const rect = this.selectionRect();
    if (rect === null || this.selection === null) {
      return;
    }
    /** The 2D context of the overlay. */
    const context = this.overlayContext;
    /** The lane of the selection. */
    const from = this.selection.lane;
    /** The rectangles to fill, one in each lane that the selection zooms. */
    const rects =
      this.selection.direction === 'x'
        ? this.lastLanes.map((lane) => ({ ...rect, top: lane.rect.top, height: lane.rect.height }))
        : this.lastLanes
            .filter((lane) => lane.scales.some((name) => from.scales.includes(name)))
            .map((lane) => ({
              ...rect,
              top:
                lane.rect.top + ((rect.top - from.rect.top) / from.rect.height) * lane.rect.height,
              height: (rect.height / from.rect.height) * lane.rect.height,
            }));
    context.fillStyle = this.theme.selection;
    for (const part of rects) {
      context.fillRect(part.left, part.top, part.width, part.height);
    }
    context.strokeStyle = this.theme.hoverLine;
    context.lineWidth = 1;
    context.beginPath();
    if (this.selection.direction === 'x') {
      /** The x of the left and the right edge, on the middle of a pixel, so each line is sharp. */
      const [left, right] = [crisp(rect.left), crisp(rect.left) + Math.round(rect.width)];
      for (const part of rects) {
        context.moveTo(left, part.top);
        context.lineTo(left, part.top + part.height);
        context.moveTo(right, part.top);
        context.lineTo(right, part.top + part.height);
      }
    } else {
      for (const part of rects) {
        /** The y of the top and the bottom edge, on the middle of a pixel, so each line is sharp. */
        const [top, bottom] = [crisp(part.top), crisp(part.top) + Math.round(part.height)];
        context.moveTo(part.left, top);
        context.lineTo(part.left + part.width, top);
        context.moveTo(part.left, bottom);
        context.lineTo(part.left + part.width, bottom);
      }
    }
    context.stroke();
  }

  /**
   * Moves the visible ranges with the mouse, so the data under the mouse when the drag began stays
   * under it. A drag of x stops following the data.
   */
  private moveViewDrag(): void {
    /** The drag and the mouse. */
    const [drag, mouse] = [this.viewDrag, this.mouse];
    if (drag === null || mouse === null) {
      return;
    }
    if (drag.zoom) {
      this.zoomViewDrag(drag, mouse);
      return;
    }
    if (drag.view !== null) {
      // The data moves right with the mouse, so the range moves left.
      this.xRange = panRange(
        [drag.view.xMin, drag.view.xMax],
        -(mouse.x - drag.from.x) / drag.plot.width,
      );
    }
    for (const [name, range] of drag.scales) {
      // The data moves down with the mouse, so the range moves up.
      this.chooseScaleRange(name, panRange(range, (mouse.y - drag.from.y) / drag.plot.height));
    }
    this.requestDraw();
  }

  /**
   * Zooms the ranges of a drag with Shift held, around the value where the drag began. Up and to
   * the right zoom in. Each move zooms the range the drag began with, so a drag back to its start
   * gives that range again.
   *
   * @param drag The drag.
   * @param mouse The mouse now, in device pixels.
   */
  private zoomViewDrag(drag: ViewDrag, mouse: { x: number; y: number }): void {
    if (drag.view !== null) {
      /** The visible x when the drag began. */
      const view = drag.view;
      this.xRange = zoomRange(
        [view.xMin, view.xMax],
        dragZoom(mouse.x - drag.from.x, drag.plot.width, this.dragZoomFactor),
        pixelToX(drag.from.x, view, drag.plot),
        this.minXSpan,
      );
    }
    for (const [name, range] of drag.scales) {
      // y counts down from the top, so a move up is a negative difference.
      this.chooseScaleRange(
        name,
        zoomRange(
          range,
          dragZoom(drag.from.y - mouse.y, drag.plot.height, this.dragZoomFactor),
          pixelToY(drag.from.y, range, drag.plot),
          0,
        ),
      );
    }
    this.requestDraw();
  }

  /**
   * Gives a scale a range the user chose, with the mouse, a key or a fit of y. The range is
   * fixed from then on, so the auto range of the scale turns off.
   *
   * @param name The name of the scale.
   * @param range The new range, bottom and top.
   */
  private chooseScaleRange(name: string, range: [number, number]): void {
    this.changeScaleAuto(name, false);
    this.changeScaleRange(name, range);
  }

  /**
   * Turns the auto range of a scale on or off for the user, and tells the page through
   * `onScaleAuto`. Turned on, its next range is the range the data needs, with no wait.
   *
   * @param name The name of the scale.
   * @param on Whether the range follows the data.
   */
  private changeScaleAuto(name: string, on: boolean): void {
    /** The scale. */
    const scale = this.scales.get(name)!;
    if (scale.auto === on) {
      return;
    }
    scale.auto = on;
    this.shrinkSince.delete(name);
    if (on) {
      this.autoJump.add(name);
    }
    this.requestDraw();
    this.onScaleAuto?.(name, on);
  }

  /**
   * Gives a scale a new range from the mouse, and tells the page through `onScaleRange`. A range
   * that is not finite or not wider than 0 is left out, which happens only after a zoom far past
   * the precision of a number.
   *
   * @param name The name of the scale.
   * @param range The new range, bottom and top.
   */
  private changeScaleRange(name: string, range: [number, number]): void {
    if (!Number.isFinite(range[0]) || !Number.isFinite(range[1]) || !(range[1] > range[0])) {
      return;
    }
    this.scales.get(name)!.range = range;
    this.requestDraw();
    this.onScaleRange?.(name, [range[0], range[1]]);
  }

  /**
   * Takes a turn of the mouse wheel. Over the plot or the x axis it zooms x, over a y axis it zooms
   * that scale, and over the plot with Shift held it zooms every scale of the lane. The value under
   * the mouse stays under the mouse. A wheel elsewhere scrolls the page as usual.
   *
   * @param event The wheel event.
   */
  private wheel(event: WheelEvent): void {
    // With Shift held, Chrome turns a vertical wheel into a horizontal one: deltaY becomes 0 and
    // the turn arrives in deltaX. So the delta is whichever is set.
    /** The turn of the wheel. */
    const delta = event.deltaY || event.deltaX;
    if (delta === 0) {
      return;
    }
    /** The point of the mouse. */
    const point = this.pointOf(event);
    /** The part of the chart under the mouse. */
    const region = this.regionAt(point);
    if (region === null) {
      return;
    }
    // A turn toward the user gives a positive delta and zooms out.
    /** The new width as a share of the old width. */
    const factor = this.wheelZoomFactor ** -wheelNotches(delta, event.deltaMode);
    /** The scales the wheel zooms: of a y axis, or of the lane under the mouse with Shift. */
    const names =
      region.kind === 'y-axis'
        ? [region.scale]
        : region.kind === 'plot' && event.shiftKey
          ? region.lane.scales
          : null;
    if (names !== null && region.kind !== 'x-axis') {
      for (const name of names) {
        /** The range of the scale. */
        const range = this.scales.get(name)!.range;
        this.chooseScaleRange(
          name,
          zoomRange(range, factor, pixelToY(point.y, range, region.lane.rect), 0),
        );
      }
    } else {
      /** The visible x now. */
      const view = this.view();
      if (view === null) {
        return;
      }
      this.xRange = zoomRange(
        [view.xMin, view.xMax],
        factor,
        pixelToX(point.x, view, this.lastLanes[0].rect),
        this.minXSpan,
      );
      this.requestDraw();
    }
    event.preventDefault();
  }

  /**
   * The point of a mouse event over the canvases.
   *
   * @returns The point in device pixels, from the top left corner of the canvases.
   */
  private pointOf(event: MouseEvent): { x: number; y: number } {
    /** The root on the page, in CSS pixels. */
    const box = this.root.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) * this.pixelRatio,
      y: (event.clientY - box.top) * this.pixelRatio,
    };
  }

  /** Forgets the mouse when it leaves the chart. */
  private pointerLeave(): void {
    this.setHoveredToggle(null);
    this.mouse = null;
    this.requestOverlay();
  }

  /**
   * Takes a press of a mouse button. A press of the main button on a grid toggle shows or hides
   * the grid of its scale, and tells the page through `onGridChange`.
   *
   * @param event The mouse event.
   */
  private pointerDown(event: PointerEvent): void {
    if (event.button === 1) {
      /** Where the button went down. */
      const point = this.pointOf(event);
      /** The part of the chart under the mouse. */
      const region = this.regionAt(point);
      if (region !== null) {
        event.preventDefault();
        this.root.focus({ preventScroll: true });
      }
      // The middle button pans the plot, and on an axis it does what the main button does.
      if (region?.kind === 'plot') {
        this.startViewDrag(event, point, region.lane.rect, true, region.lane.scales);
      } else if (region?.kind === 'x-axis') {
        this.startViewDrag(event, point, this.lastLanes[0].rect, true, [], event.shiftKey);
      } else if (region?.kind === 'y-axis') {
        this.startViewDrag(event, point, region.lane.rect, false, [region.scale], event.shiftKey);
      }
      return;
    }
    if (event.button !== 0) {
      return;
    }
    /** The toggle under the mouse. */
    const toggle = this.gridToggleAt(event);
    if (toggle === undefined) {
      this.root.focus({ preventScroll: true });
      /** Where the button went down. */
      const point = this.pointOf(event);
      /** The cursor near the mouse, which a drag moves. */
      const near = this.cursorNear(point);
      if (near !== null) {
        this.cursorDrag = { which: near, from: this.cursors[near]! };
        // The chart keeps receiving the moves while the button is held, also outside it.
        this.root.setPointerCapture(event.pointerId);
        return;
      }
      /** The part of the chart under the mouse. */
      const region = this.regionAt(point);
      // With Shift held, a drag of an axis zooms it, for a mouse without a wheel.
      if (region?.kind === 'x-axis') {
        this.startViewDrag(event, point, this.lastLanes[0].rect, true, [], event.shiftKey);
        return;
      }
      if (region?.kind === 'y-axis') {
        this.startViewDrag(event, point, region.lane.rect, false, [region.scale], event.shiftKey);
        return;
      }
      // Perhaps the start of a click that places a cursor. The release decides.
      this.press = point;
      return;
    }
    /** The last lane, whose toggles these are. */
    const last = this.lanes().at(-1)!;
    /** The scale of the toggle. */
    const scale = this.scales.get(toggle.scale)!;
    scale.grid = !gridShown(last.scales, toggle.scale, scale.grid);
    this.requestDraw();
    this.onGridChange?.(toggle.scale, scale.grid);
  }

  /**
   * Takes the release of a mouse button. It ends a selection, which zooms to it, or a drag. A press
   * and release of the main button that moved less than the click distance is a click, and a
   * click in the plot places a cursor.
   *
   * @param event The mouse event.
   */
  private pointerUp(event: PointerEvent): void {
    if (this.selection !== null) {
      if (event.button !== 0) {
        return;
      }
      this.mouse = this.pointOf(event);
      this.finishSelection();
      if (this.root.hasPointerCapture(event.pointerId)) {
        this.root.releasePointerCapture(event.pointerId);
      }
      this.root.style.cursor = this.pointerShape(this.mouse);
      return;
    }
    if (this.viewDrag !== null) {
      this.viewDrag = null;
      if (this.root.hasPointerCapture(event.pointerId)) {
        this.root.releasePointerCapture(event.pointerId);
      }
      this.root.style.cursor = this.pointerShape(this.pointOf(event));
      return;
    }
    if (this.cursorDrag !== null) {
      this.cursorDrag = null;
      if (this.root.hasPointerCapture(event.pointerId)) {
        this.root.releasePointerCapture(event.pointerId);
      }
      return;
    }
    /** Where the button went down. */
    const press = this.press;
    this.press = null;
    if (event.button !== 0 || press === null) {
      return;
    }
    /** Where the button came up. */
    const point = this.pointOf(event);
    if (Math.hypot(point.x - press.x, point.y - press.y) > this.clickDistance * this.pixelRatio) {
      return;
    }
    this.mouse = point;
    /** The visible row under the mouse. */
    const row = this.visibleRowUnderMouse();
    if (row === undefined) {
      return;
    }
    this.placeCursor(row);
  }

  /**
   * The placed cursor within the grab distance of a point, B before A when both are near.
   *
   * @param point The point, in device pixels.
   * @returns Which cursor, or `null` for none.
   */
  private cursorNear(point: { x: number; y: number }): 'a' | 'b' | null {
    /** The lanes and the visible x. */
    const [lanes, view] = [this.lastLanes, this.lastView];
    if (view === null || lanes.length === 0) {
      return null;
    }
    /** The rectangle of the first lane. */
    const first = lanes[0].rect;
    /** The bottom of the last lane. */
    const bottom = lanes.at(-1)!.rect.top + lanes.at(-1)!.rect.height;
    if (point.y < first.top || point.y > bottom) {
      return null;
    }
    for (const which of ['b', 'a'] as const) {
      /** The cursor. */
      const cursor = this.cursors[which];
      if (
        cursor !== null &&
        cursor.x >= view.xMin &&
        cursor.x <= view.xMax &&
        Math.abs(xToPixel(cursor.x, view, first) - point.x) <=
          this.cursorGrabDistance * this.pixelRatio
      ) {
        return which;
      }
    }
    return null;
  }

  /**
   * Moves the dragged cursor to the real row nearest to the x of the mouse, inside the visible x.
   * It reports only when the cursor reaches another row.
   */
  private moveDraggedCursor(): void {
    /** The drag, the mouse, the lanes and the visible x. */
    const [drag, mouse, lanes, view] = [this.cursorDrag, this.mouse, this.lastLanes, this.lastView];
    if (drag === null || mouse === null || view === null || lanes.length === 0) {
      return;
    }
    /** The rectangle of the first lane. */
    const first = lanes[0].rect;
    /** The x of the mouse, held inside the plot. */
    const pixelX = Math.min(first.left + first.width, Math.max(first.left, mouse.x));
    /** The x under the mouse. */
    const x = view.xMin + ((pixelX - first.left) / first.width) * (view.xMax - view.xMin);
    /** The nearest real row. */
    const row = nearestRow(this.columnStorage(0), this.searchX, this.rowSpan(), x);
    if (row === undefined) {
      return;
    }
    /** The cursor at that row. */
    const cursor = this.cursorAt(row);
    if (cursor.x === this.cursors[drag.which]?.x) {
      return;
    }
    this.cursors = { ...this.cursors, [drag.which]: cursor };
    this.requestOverlay();
    this.reportCursors();
  }

  /**
   * Takes a key while the chart has the focus, and runs the action the key map gives it.
   *
   * @param event The keyboard event.
   */
  private keyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    /** The action of the key. */
    const action = actionOf(this.keys, event.code, event.shiftKey);
    if (action === undefined) {
      return;
    }
    if (action === 'cancel') {
      if (!this.cancel()) {
        return;
      }
    } else if (action === 'panUp' || action === 'panDown') {
      // Up shows higher values, as the right arrow shows larger x.
      if (!this.panLaneY(action === 'panUp' ? this.panStep : -this.panStep)) {
        return;
      }
    } else if (action === 'zoomInY' || action === 'zoomOutY') {
      if (!this.zoomLaneY(action === 'zoomInY' ? this.zoomStep : 1 / this.zoomStep)) {
        return;
      }
    } else {
      this[action]();
    }
    // The key does not also scroll the page, as Space and the arrow keys would.
    event.preventDefault();
  }

  /**
   * The lane under the mouse: the lane of its plot area or of its y axis.
   *
   * @returns The lane, or `null` when the mouse is over none.
   */
  private laneUnderMouse(): Lane | null {
    /** The part of the chart under the mouse. */
    const region = this.mouse === null ? null : this.regionAt(this.mouse);
    return region !== null && region.kind !== 'x-axis' ? region.lane : null;
  }

  /**
   * Moves every scale of the lane under the mouse by a share of its range. The ranges are the
   * user's, so their auto ranges turn off.
   *
   * @param share The share. A positive share shows higher values.
   * @returns Whether the mouse was over a lane.
   */
  private panLaneY(share: number): boolean {
    /** The lane under the mouse. */
    const lane = this.laneUnderMouse();
    if (lane === null) {
      return false;
    }
    for (const name of lane.scales) {
      this.chooseScaleRange(name, panRange(this.scales.get(name)!.range, share));
    }
    return true;
  }

  /**
   * Zooms every scale of the lane under the mouse around the middle of its range. The ranges are
   * the user's, so their auto ranges turn off.
   *
   * @param factor The new width as a share of the old width.
   * @returns Whether the mouse was over a lane.
   */
  private zoomLaneY(factor: number): boolean {
    /** The lane under the mouse. */
    const lane = this.laneUnderMouse();
    if (lane === null) {
      return false;
    }
    for (const name of lane.scales) {
      /** The range of the scale. */
      const range = this.scales.get(name)!.range;
      this.chooseScaleRange(name, zoomRange(range, factor, (range[0] + range[1]) / 2, 0));
    }
    return true;
  }

  /**
   * Cancels the action in progress: a selection is dropped, a drag of the ranges puts them back, a
   * cursor being moved goes back to where the drag began, and a cursor A that waits for B is
   * removed.
   *
   * @returns Whether there was an action to cancel.
   */
  private cancel(): boolean {
    if (this.selection !== null) {
      this.selection = null;
      this.requestOverlay();
      return true;
    }
    if (this.viewDrag !== null) {
      /** The drag, which ends here. */
      const drag = this.viewDrag;
      this.viewDrag = null;
      this.xRange = drag.xRangeBefore;
      for (const [name, range] of drag.scales) {
        this.changeScaleRange(name, range);
        this.changeScaleAuto(name, drag.autoBefore.get(name)!);
      }
      this.requestDraw();
      return true;
    }
    if (this.cursorDrag !== null) {
      this.cursors = { ...this.cursors, [this.cursorDrag.which]: this.cursorDrag.from };
      this.cursorDrag = null;
    } else if (this.cursors.a !== null && this.cursors.b === null) {
      this.cursors = { a: null, b: null };
    } else {
      return false;
    }
    this.requestOverlay();
    this.reportCursors();
    return true;
  }

  /**
   * Takes a double-click. It places no cursor, so the cursors from before its first click come
   * back. A single click still places its cursor at once, with no wait for a second click. It also
   * resets the view where it lands: in the plot the whole view, on the x axis x, and on a y axis
   * that scale.
   *
   * @param event The mouse event.
   */
  private doubleClick(event: MouseEvent): void {
    /** The part of the chart under the mouse. */
    const region = this.regionAt(this.pointOf(event));
    if (region?.kind === 'plot') {
      this.resetView();
    } else if (region?.kind === 'x-axis') {
      this.resetX();
    } else if (region?.kind === 'y-axis') {
      this.resetScale(region.scale);
    }
    /** The cursors before the first click. */
    const before = this.cursorsBeforeClicks;
    if (before.a === this.cursors.a && before.b === this.cursors.b) {
      return;
    }
    this.cursorDrag = null;
    this.cursors = { ...before };
    this.requestOverlay();
    this.reportCursors();
  }

  /**
   * A cursor at a row: the x of the row and a copy of its values in every column.
   *
   * @param row The row, where 0 is the oldest row.
   */
  private cursorAt(row: number): Cursor {
    /** Where the rows lie in the storage of every column. */
    const span = this.rowSpan();
    /** The slot of the row. */
    const slot = (span.start + row) % span.capacity;
    return {
      x: this.columnStorage(0)[slot],
      values: Float64Array.from(
        { length: this.columnCount() },
        (_, column) => this.columnStorage(column)[slot],
      ),
    };
  }

  /**
   * Places the next cursor at a row: cursor A when none is placed or both are, so a third click
   * starts again with a new A, and cursor B when A waits for it.
   *
   * @param row The row, where 0 is the oldest row.
   */
  private placeCursor(row: number): void {
    /** The cursor, with a copy of the row. */
    const cursor = this.cursorAt(row);
    if (this.cursors.a === null || this.cursors.b !== null) {
      this.cursors = { a: cursor, b: null };
    } else {
      this.cursors = { ...this.cursors, b: cursor };
    }
    this.requestOverlay();
    this.reportCursors();
  }

  /** Removes both cursors, and reports it. */
  clearCursors(): void {
    this.cursorDrag = null;
    if (this.cursors.a === null && this.cursors.b === null) {
      return;
    }
    this.cursors = { a: null, b: null };
    this.requestOverlay();
    this.reportCursors();
  }

  /** Calls `onCursors` with both cursors and the values of every trace at them. */
  private reportCursors(): void {
    if (this.onCursors === undefined) {
      return;
    }
    const { a, b } = this.cursors;
    /** The value of a column in a cursor's copy, or `null` for none. */
    const valueAt = (cursor: Cursor | null, column: number): number | null => {
      /** The value, when the copy has the column. */
      const value = cursor !== null && column < cursor.values.length ? cursor.values[column] : NaN;
      return Number.isFinite(value) ? value : null;
    };
    /** Where a cursor is: its x, and the row the chart holds at that x. */
    const placeOf = (cursor: Cursor | null): GlscopeCursorPlace | null => {
      if (cursor === null) {
        return null;
      }
      /** The nearest row the chart holds. */
      const row = nearestRow(this.columnStorage(0), this.searchX, this.rowSpan(), cursor.x);
      /** Where the rows lie. */
      const span = this.rowSpan();
      /** Whether that row is the cursor's own row. */
      const same =
        row !== undefined && this.columnStorage(0)[(span.start + row) % span.capacity] === cursor.x;
      return { x: cursor.x, row: same ? row : null };
    };
    this.onCursors({
      a: placeOf(a),
      b: placeOf(b),
      dx: a !== null && b !== null ? b.x - a.x : null,
      traces: this.traces.map((trace) => {
        /** The values at A and B. */
        const [atA, atB] = [valueAt(a, trace.column), valueAt(b, trace.column)];
        return {
          label: trace.label,
          unit: trace.unit,
          a: atA,
          b: atB,
          delta: atA !== null && atB !== null ? atB - atA : null,
        };
      }),
    });
  }

  /**
   * The visible x of the data. A zoom or a pan of x sets it. Otherwise it follows the data: live
   * data shows the window that ends at the newest row, and fixed data shows every row. Each scale
   * holds its own y range.
   *
   * @returns The range, or `null` when the chart holds fewer than 2 rows, or no 2 different real
   *   x, which give no x range.
   */
  private view(): View | null {
    /** Where the rows lie. */
    const span = this.rowSpan();
    if (span.count < 2) {
      return null;
    }
    if (this.xRange !== null) {
      return { xMin: this.xRange[0], xMax: this.xRange[1] };
    }
    // The search copy gives the last real x at the newest row, also when the newest rows are gaps.
    /** The x of the newest real row: the right edge of the view. */
    const xMax = this.searchX[(span.start + span.count - 1) % span.capacity];
    /** The x of the oldest real row. Gaps before any real x hold `-Infinity` in the copy. */
    const xFirst =
      this.searchX[
        (span.start + lowerBound(this.searchX, span, -Number.MAX_VALUE)) % span.capacity
      ];
    /** The left edge of the view. */
    const xMin = this.live ? xMax - this.window : xFirst;
    if (!(xMax > xMin)) {
      return null;
    }
    return { xMin, xMax };
  }

  /**
   * Asks the browser to draw the overlay alone before the next frame. A mouse move needs only
   * this, so it never draws the traces again. A full draw in the same frame draws the overlay
   * too, so the request then does nothing more.
   */
  private requestOverlay(): void {
    if (this.overlayFrame !== null || this.gl === null) {
      return;
    }
    this.overlayFrame = requestAnimationFrame(() => {
      this.overlayFrame = null;
      this.drawOverlay();
    });
  }

  /**
   * Finds the row under the mouse: the real row nearest to the x of the mouse, while the mouse is
   * over the plot, from the top of the first lane to the bottom of the last.
   *
   * @returns The row, where 0 is the oldest row, or `undefined` for none.
   */
  private rowUnderMouse(): number | undefined {
    /** The mouse, the lanes and the visible x. */
    const [mouse, lanes, view] = [this.mouse, this.lastLanes, this.lastView];
    if (mouse === null || view === null || lanes.length === 0) {
      return undefined;
    }
    /** The rectangle of the first lane, whose left edge and width every lane shares. */
    const first = lanes[0].rect;
    /** The rectangle of the last lane. */
    const last = lanes.at(-1)!.rect;
    if (
      mouse.x < first.left ||
      mouse.x > first.left + first.width ||
      mouse.y < first.top ||
      mouse.y > last.top + last.height
    ) {
      return undefined;
    }
    /** The x under the mouse. */
    const x = view.xMin + ((mouse.x - first.left) / first.width) * (view.xMax - view.xMin);
    return nearestRow(this.columnStorage(0), this.searchX, this.rowSpan(), x);
  }

  /**
   * The row under the mouse, when its x lies inside the visible x. The nearest row can lie outside
   * it, such as left of a live window.
   *
   * @returns The row, where 0 is the oldest row, or `undefined` for none.
   */
  private visibleRowUnderMouse(): number | undefined {
    /** The row under the mouse. */
    const row = this.rowUnderMouse();
    /** The visible x. */
    const view = this.lastView;
    if (row === undefined || view === null) {
      return undefined;
    }
    /** Where the rows lie. */
    const span = this.rowSpan();
    /** The x of the row. */
    const x = this.columnStorage(0)[(span.start + row) % span.capacity];
    return x >= view.xMin && x <= view.xMax ? row : undefined;
  }

  /**
   * Draws the placed cursors: a vertical line across every lane, in the colour of its cursor, with
   * its letter above the first lane, and with both placed and the shade on, a light shade over the
   * span between them. A cursor outside the visible x is not drawn.
   */
  private drawCursors(): void {
    /** The lanes and the visible x. */
    const [lanes, view] = [this.lastLanes, this.lastView];
    if (view === null || lanes.length === 0 || this.cursorLineWidth <= 0) {
      return;
    }
    /** The 2D context of the overlay. */
    const context = this.overlayContext;
    /** The device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The rectangle of the first lane. */
    const first = lanes[0].rect;
    /** The bottom of the last lane. */
    const bottom = lanes.at(-1)!.rect.top + lanes.at(-1)!.rect.height;
    /** The width of a line in whole device pixels. */
    const lineWidth = Math.max(1, Math.round(this.cursorLineWidth * ratio));
    if (this.cursorShade && this.cursors.a !== null && this.cursors.b !== null) {
      // The span between the two cursors, lightly shaded across every lane, inside the plot.
      /** The x of both cursors. */
      const [xa, xb] = [this.cursors.a.x, this.cursors.b.x].map((x) => xToPixel(x, view, first));
      /** The left edge of the span. */
      const left = Math.max(first.left, Math.min(xa, xb));
      /** The right edge of the span. */
      const right = Math.min(first.left + first.width, Math.max(xa, xb));
      if (right > left) {
        context.fillStyle = this.theme.cursorSpan;
        context.fillRect(left, first.top, right - left, bottom - first.top);
      }
    }
    context.font = `bold ${this.theme.fontSize * ratio}px ${this.theme.fontFamily}`;
    context.textAlign = 'center';
    context.textBaseline = 'bottom';
    for (const [cursor, letter, color] of [
      [this.cursors.a, 'A', this.theme.cursorA],
      [this.cursors.b, 'B', this.theme.cursorB],
    ] as const) {
      if (cursor === null || cursor.x < view.xMin || cursor.x > view.xMax) {
        continue;
      }
      /** The x of the line, on the pixel grid. */
      const x =
        lineWidth % 2 === 1
          ? crisp(xToPixel(cursor.x, view, first))
          : Math.round(xToPixel(cursor.x, view, first));
      context.strokeStyle = context.fillStyle = color;
      context.lineWidth = lineWidth;
      context.beginPath();
      context.moveTo(x, first.top);
      context.lineTo(x, bottom);
      context.stroke();
      context.fillText(letter, x, first.top);
    }
  }

  /**
   * Calls `onHover` when the row under the mouse changed since the last call, or its x.
   *
   * @param row The row under the mouse, or `undefined` for none.
   * @param slot The slot of the row in the storage of every column.
   */
  private reportHover(row: number | undefined, slot: number): void {
    if (this.onHover === undefined) {
      return;
    }
    if (row === undefined) {
      if (this.reportedHover !== null) {
        this.reportedHover = null;
        this.onHover(null);
      }
      return;
    }
    /** The x of the row. */
    const x = this.columnStorage(0)[slot];
    if (this.reportedHover?.row === row && this.reportedHover.x === x) {
      return;
    }
    this.reportedHover = { row, x };
    /** The number of data columns, x included. */
    const columns = this.columnCount();
    this.onHover({
      x,
      row,
      traces: this.traces.map((trace) => {
        /** The recorded value, when the data has the trace's column. */
        const value = trace.column < columns ? this.columnStorage(trace.column)[slot] : NaN;
        return {
          label: trace.label,
          unit: trace.unit,
          value: Number.isFinite(value) ? value : null,
        };
      }),
    });
  }

  /**
   * Draws the overlay, in front of the traces: the hover line at the row under the mouse, and a
   * point where each trace crosses it. The point shows the recorded value of the row, also where
   * the trace is drawn as the min and max of each pixel column, so it can sit inside the band.
   */
  private drawOverlay(): void {
    this.overlayContext.clearRect(0, 0, this.overlay.width, this.overlay.height);
    this.drawPointer();
    // The statistics come last, so no label covers them.
    if (this.showStats) {
      this.drawStatsLabel();
    }
  }

  /**
   * Draws the draw statistics in the top right corner of the first lane, on the background of a
   * label. The GPU times that came back since the last draw count first.
   */
  private drawStatsLabel(): void {
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    /** The first lane. */
    const first = this.lastLanes[0];
    if (gl === null || first === undefined) {
      return;
    }
    this.collectGpuTimes(gl);
    /** The 2D context of the overlay. */
    const context = this.overlayContext;
    /** The device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The space beside the text, in device pixels. */
    const padding = this.hoverLabelPadding * ratio;
    /** The height of the label, in device pixels. */
    const height = this.hoverLabelHeight * ratio;
    /** The text. */
    const text = formatStats(this.drawStats.summary(performance.now()), this.locale);
    context.font = `${this.theme.fontSize * ratio}px ${this.theme.fontFamily}`;
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    /** The width of the label, in device pixels. */
    const width = context.measureText(text).width + 2 * padding;
    /** The left edge of the label. */
    const left = first.rect.left + first.rect.width - width;
    context.fillStyle = this.theme.labelBackground;
    context.fillRect(left, first.rect.top, width, height);
    context.fillStyle = this.theme.axisText;
    context.fillText(text, left + padding, first.rect.top + height / 2);
  }

  /**
   * Adds the GPU times that came back to the statistics.
   *
   * @param gl The context.
   */
  private collectGpuTimes(gl: WebGL2RenderingContext): void {
    /** The time now. */
    const now = performance.now();
    for (const ms of this.gpuTimer.collect(gl)) {
      this.drawStats.recordGpu(now, ms);
    }
  }

  /**
   * Draws the cursors, and the selection or the hover line with its points and labels. The overlay
   * is clear when it starts.
   */
  private drawPointer(): void {
    /** The 2D context of the overlay. */
    const context = this.overlayContext;
    this.drawCursors();
    if (this.selection !== null) {
      // The hover line and its labels would hide the edges of the selection.
      this.drawSelection();
      this.reportHover(undefined, 0);
      return;
    }
    /** The row under the mouse. */
    const row = this.visibleRowUnderMouse();
    /** The lanes and the visible x. */
    const [lanes, view] = [this.lastLanes, this.lastView];
    /** Where the rows lie in the storage of every column. */
    const span = this.rowSpan();
    /** The slot of the hovered row. */
    const slot = row === undefined ? 0 : (span.start + row) % span.capacity;
    this.reportHover(row, slot);
    if (row === undefined || view === null) {
      return;
    }
    /** The rectangle of the first lane. */
    const first = lanes[0].rect;
    /** The x of the hovered row in device pixels. */
    const x = xToPixel(this.columnStorage(0)[slot], view, first);
    /** The device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The width of the line in whole device pixels, at least 1 when the line is drawn. */
    const lineWidth =
      this.hoverLineWidth > 0 ? Math.max(1, Math.round(this.hoverLineWidth * ratio)) : 0;
    if (lineWidth > 0) {
      // A line of an odd width is sharp through the middle of a pixel, one of an even width
      // through the edge between two.
      /** The x of the line, on the pixel grid. */
      const lineX = lineWidth % 2 === 1 ? crisp(x) : Math.round(x);
      context.strokeStyle = this.theme.hoverLine;
      context.lineWidth = lineWidth;
      context.setLineDash(this.hoverLineDash.map((length) => length * ratio));
      context.beginPath();
      context.moveTo(lineX, first.top);
      context.lineTo(lineX, lanes.at(-1)!.rect.top + lanes.at(-1)!.rect.height);
      context.stroke();
      context.setLineDash([]);
    }
    /** Every point on the hover line, for the labels. */
    const points: HoverPoint[] = [];
    /** The number of data columns, x included. */
    const columns = this.columnCount();
    for (const lane of lanes) {
      /** The rectangle of the lane. */
      const rect = lane.rect;
      for (const index of lane.traces) {
        /** The trace. */
        const trace = this.traces[index];
        if (trace.column >= columns) {
          continue;
        }
        /** The recorded value of the trace at the hovered row. */
        const value = this.columnStorage(trace.column)[slot];
        /** The range of the trace's scale. */
        const [min, max] = this.scales.get(this.scaleName(trace))!.range;
        /** The y of the value in device pixels. */
        const y = rect.top + ((max - value) / (max - min)) * rect.height;
        // A row without a value, or a value outside its lane, gets no point.
        if (!Number.isFinite(y) || y < rect.top || y > rect.top + rect.height) {
          continue;
        }
        /** The colour of the trace, as the GPU draws it. */
        const color = toCssColor(boostColor(this.traceColors[index], this.theme.boost));
        points.push({ lane, trace, value, y, color });
        if (this.hoverPointRadius > 0) {
          context.fillStyle = color;
          context.beginPath();
          context.arc(x, y, this.hoverPointRadius * ratio, 0, 2 * Math.PI);
          context.fill();
        }
      }
    }
    if (this.hoverLabels) {
      this.drawHoverLabels(x, this.columnStorage(0)[slot], row, points);
    }
  }

  /**
   * Draws a label beside each hover point, and a label at the foot of the hover line with x and
   * the row. All labels sit on one side of the line. Inside one lane they keep the order of their
   * points and do not overlap. A label that moved away from its point gets a line to it.
   *
   * @param lineX The x of the hover line, in device pixels.
   * @param x The x of the hovered row.
   * @param row The hovered row.
   * @param points The points on the hover line.
   */
  private drawHoverLabels(lineX: number, x: number, row: number, points: HoverPoint[]): void {
    /** The 2D context of the overlay. */
    const context = this.overlayContext;
    /** The device pixels per CSS pixel. */
    const ratio = this.pixelRatio;
    /** The lanes. */
    const lanes = this.lastLanes;
    /** The rectangle of the first lane, whose left edge and width every lane shares. */
    const first = lanes[0].rect;
    /** The last lane. */
    const last = lanes.at(-1)!;
    /** The space beside the text, in device pixels. */
    const padding = this.hoverLabelPadding * ratio;
    /** The height of a label, in device pixels. */
    const height = this.hoverLabelHeight * ratio;
    /** The gap between the line and a label, in device pixels. */
    const gap = this.hoverLabelGap * ratio;
    context.font = `${this.theme.fontSize * ratio}px ${this.theme.fontFamily}`;
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    const { a, b } = this.cursors;
    /** The gap before `B−A`, in device pixels. */
    const deltaGap = this.hoverDeltaGap * ratio;
    /**
     * The parts after the main text while both cursors are placed: `B−A=` and the difference,
     * with the letters B and A in the colours of their cursors. Empty otherwise.
     */
    const deltaParts = (difference: string | null, color: string): LabelPart[] =>
      a === null || b === null || difference === null
        ? []
        : [
            { text: 'B', color: this.theme.cursorB, gapBefore: deltaGap },
            { text: '−', color },
            { text: 'A', color: this.theme.cursorA },
            { text: `=${difference}`, color },
          ];
    /** The difference of a column between the cursors, written, or `null` when one is missing. */
    const differenceOf = (column: number): string | null => {
      /** The values at A and B. */
      const [atA, atB] = [a?.values[column] ?? NaN, b?.values[column] ?? NaN];
      return Number.isFinite(atA) && Number.isFinite(atB)
        ? this.hoverValueFormat(atB - atA, this.locale)
        : null;
    };
    /** The parts of each label, in the order of `points`. */
    const labels = points.map(({ trace, value, color }) => [
      {
        text: `${trace.label} ${this.hoverValueFormat(value, this.locale)} ${trace.unit ?? ''}`.trim(),
        color,
      },
      ...deltaParts(differenceOf(trace.column), color),
    ]);
    /** The parts of the label at the foot of the line. */
    const foot: LabelPart[] = [
      {
        text: `${this.formatXValue(x - this.originX())}  row ${row.toLocaleString(this.locale)}`,
        color: this.theme.axisText,
      },
      ...deltaParts(
        a !== null && b !== null ? this.formatXValue(b.x - a.x) : null,
        this.theme.axisText,
      ),
    ];
    /** The width of a label with its parts. */
    const widthOf = (parts: LabelPart[]) =>
      parts.reduce(
        (sum, part) => sum + (part.gapBefore ?? 0) + context.measureText(part.text).width,
        0,
      ) +
      2 * padding;
    /** Draws the parts of a label from its left edge, each in its own colour. */
    const drawParts = (parts: LabelPart[], left: number, y: number) => {
      /** The x of the next part. */
      let at = left;
      for (const part of parts) {
        at += part.gapBefore ?? 0;
        context.fillStyle = part.color;
        context.fillText(part.text, at, y);
        at += context.measureText(part.text).width;
      }
    };
    /** The width of each label. */
    const widths = labels.map(widthOf);
    /** The width of the label at the foot. */
    const footWidth = widthOf(foot);
    /** The side of the line every label sits on. */
    const side = labelSide(lineX, Math.max(footWidth, ...widths), gap, first.left + first.width);
    /** The left edge of a label of a width. */
    const leftOf = (width: number) => (side === 'right' ? lineX + gap : lineX - gap - width);
    /** The new y of each label, in the order of `points`. */
    const ys = points.map((point) => point.y);
    for (const lane of lanes) {
      /** The places in `points` of the points of this lane. */
      const mine = points.flatMap((point, index) => (point.lane === lane ? [index] : []));
      // In the last lane the labels stop one label above the label at the foot.
      /** The bottom of the room for labels. */
      const bottom = lane.rect.top + lane.rect.height - (lane === last ? height : 0);
      /** The spread y of the labels of this lane. */
      const spread = spreadLabels(
        mine.map((index) => points[index].y),
        height,
        lane.rect.top,
        bottom,
      );
      mine.forEach((index, place) => {
        ys[index] = spread[place];
      });
    }
    /** The width of a leader line, in whole device pixels. */
    const leaderWidth = Math.max(1, Math.round(ratio));
    points.forEach((point, index) => {
      /** The left edge of the label. */
      const left = leftOf(widths[index]);
      if (Math.abs(ys[index] - point.y) > LEADER_THRESHOLD * ratio) {
        context.strokeStyle = point.color;
        context.lineWidth = leaderWidth;
        context.beginPath();
        context.moveTo(lineX, point.y);
        context.lineTo(side === 'right' ? left : left + widths[index], ys[index]);
        context.stroke();
      }
      context.fillStyle = this.theme.labelBackground;
      context.fillRect(left, ys[index] - height / 2, widths[index], height);
      drawParts(labels[index], left + padding, ys[index]);
    });
    /** The middle of the label at the foot, at the bottom of the last lane. */
    const footY = last.rect.top + last.rect.height - height / 2;
    /** The left edge of the label at the foot. */
    const footLeft = leftOf(footWidth);
    context.fillStyle = this.theme.labelBackground;
    context.fillRect(footLeft, footY - height / 2, footWidth, height);
    drawParts(foot, footLeft + padding, footY);
  }

  /**
   * The value a column is uploaded relative to: its value at a row, or 0 when that value is not a
   * finite number, such as `NaN`.
   *
   * @param column The column.
   * @param row The row whose value becomes the origin.
   */
  private static originOf(column: ArrayLike<number>, row: number): number {
    /** The value at the row. */
    const value = column[row];
    return Number.isFinite(value) ? value : 0;
  }

  /**
   * Turns part of a column into values relative to an origin, as 32-bit floats: the form a GPU
   * buffer holds. The subtraction happens in full precision, before the conversion.
   *
   * @param column The column.
   * @param from The index of the first row to convert.
   * @param to The index after the last row to convert.
   * @param origin The value to subtract.
   * @returns One float per row.
   */
  private static toFloats(
    column: ArrayLike<number>,
    from: number,
    to: number,
    origin: number,
  ): Float32Array {
    /** The values, one float per row. */
    const values = new Float32Array(to - from);
    for (let i = from; i < to; i++) {
      values[i - from] = column[i] - origin;
    }
    return values;
  }

  /**
   * Writes new rows of one column into its GPU ring buffer, at the slots the ring gave them.
   *
   * @param gl The context.
   * @param buffer The GPU buffer of the column.
   * @param values The new rows, as floats relative to the origin.
   * @param slot The slot of the first new row.
   */
  private writeRingSlots(
    gl: WebGL2RenderingContext,
    buffer: WebGLBuffer,
    values: Float32Array,
    slot: number,
  ): void {
    /** The number of slots of the ring. */
    const capacity = this.capacity;
    /** The number of new rows that fit before the end of the buffer. */
    const beforeEnd = Math.min(values.length, capacity - slot);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // bufferSubData writes into part of the buffer and leaves the rest as it is.
    gl.bufferSubData(gl.ARRAY_BUFFER, slot * BYTES_PER_VALUE, values, 0, beforeEnd);
    if (beforeEnd < values.length) {
      // The rest wraps around to slot 0.
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, values, beforeEnd, values.length - beforeEnd);
    }
    // The extra slot at the end holds a copy of slot 0, so it is written whenever slot 0 is.
    if (slot === 0 || beforeEnd < values.length) {
      /** The index into `values` of the row that went to slot 0. */
      const atSlot0 = slot === 0 ? 0 : beforeEnd;
      gl.bufferSubData(gl.ARRAY_BUFFER, capacity * BYTES_PER_VALUE, values, atSlot0, 1);
    }
  }

  /**
   * Checks the columns of new rows: at least the x column, and every column of one length.
   *
   * @param columns The columns, x first.
   * @throws When there is no column, or when the columns differ in length.
   */
  private static checkColumns(columns: readonly ArrayLike<number>[]): void {
    if (columns.length === 0) {
      throw new Error('glscope needs at least the x column');
    }
    for (const column of columns) {
      if (column.length !== columns[0].length) {
        throw new Error(
          `glscope needs columns of one length, not ${columns[0].length} and ${column.length}`,
        );
      }
    }
  }

  /**
   * Sets fixed data: an x column and any number of other columns, all of the same length. The x
   * column must be sorted. The chart keeps the columns, uploads them to the GPU, and draws them in
   * the next frame. Fixed data replaces any live data, and removes the cursors.
   *
   * @param columns The columns: x first, then the columns the traces show.
   * @throws When there is no column, or when the columns differ in length.
   */
  setData(columns: Float64Array[]): void {
    Glscope.checkColumns(columns);
    this.endPause();
    this.live = false;
    this.ring = null;
    this.fixedColumns = [...columns];
    this.dataStartX = firstRealX(columns[0], 0);
    this.dropPyramids();
    // The cursors stood on rows of the data before, and the visible x shows all the new data.
    this.clearCursors();
    this.xRange = null;
    this.searchX = new Float64Array(columns[0].length);
    writeSearchX(columns[0], 0, this.searchX, 0, columns[0].length, -Infinity);
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    if (gl === null) {
      return;
    }
    this.columnOrigins = columns.map((column) => Glscope.originOf(column, 0));
    this.uploadFixed(gl);
    this.requestDraw();
  }

  /**
   * Adds live rows, and draws them in the next frame. The first append after fixed data, or after
   * `clear`, starts the ring with the number of columns it brings. When the ring is full, each new
   * row replaces the oldest row.
   *
   * @param columns The new rows, as one array per column: x first, then the columns the traces
   *   show. x must not decrease from one row to the next.
   * @throws When there is no column, when the columns differ in length, or when the number of
   *   columns differs from that of the live data so far. `clear` allows a new number.
   */
  append(columns: readonly ArrayLike<number>[]): void {
    Glscope.checkColumns(columns);
    if (this.live && this.ring !== null && this.ring.columnCount !== columns.length) {
      throw new Error(
        `glscope holds live data of ${this.ring.columnCount} columns, not ${columns.length}. ` +
          'Call clear first to change the number of columns.',
      );
    }
    if (this.paused) {
      this.pending ??= new ColumnRing(columns.length, this.capacity);
      this.pending.append(columns);
      return;
    }
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    if (!this.live || this.ring === null) {
      this.live = true;
      this.fixedColumns = [];
      this.dataStartX = null;
      this.ring = new ColumnRing(columns.length, this.capacity);
      this.searchX = new Float64Array(this.capacity);
      this.lastRealX = -Infinity;
      this.dropPyramids();
      if (gl !== null) {
        this.allocateRing(gl, columns.length);
      }
    }
    /** The number of new rows. */
    const rows = columns[0].length;
    /**
     * The index of the first new row that stays in the ring. Older new rows are replaced at once.
     */
    const first = Math.max(0, rows - this.capacity);
    if (this.ring.length === 0 && first < rows) {
      this.columnOrigins = columns.map((column) => Glscope.originOf(column, first));
    }
    // The first row of the live data stays the origin of `'first'`, also after the ring drops it.
    this.dataStartX ??= firstRealX(columns[0], first);
    /** The slot that the first kept row goes to. */
    const slot = this.ring.append(columns);
    if (slot === undefined) {
      return;
    }
    this.lastRealX = writeSearchX(
      columns[0],
      first,
      this.searchX,
      slot,
      this.capacity,
      this.lastRealX,
    );
    this.dirty = extendDirty(this.dirty, slot, rows - first, this.capacity);
    if (gl === null) {
      return;
    }
    // Only the kept rows are uploaded, into the slots the ring gave them.
    columns.forEach((column, index) => {
      /** The kept rows of the column, as the GPU holds them. */
      const values = Glscope.toFloats(column, first, rows, this.columnOrigins[index]);
      this.writeRingSlots(gl, this.columnBuffers[index], values, slot);
      /** The GPU copy of the column, when a reduced draw made one. */
      const texture = this.gpuValues[index];
      if (texture) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        /** The floats per slot: 2 for x, 1 for every other column. */
        const channels = index === 0 ? 2 : 1;
        /** The kept rows in the form of the copy. */
        const texels =
          index === 0 ? splitFloats(column, first, rows, this.columnOrigins[0]) : values;
        /** The format of the copy. */
        const format = index === 0 ? gl.RG : gl.RED;
        /** The number of kept rows that fit before the end of the ring. */
        const beforeEnd = Math.min(rows - first, this.capacity - slot);
        writeTexels(gl, slot, texels.subarray(0, beforeEnd * channels), channels, format, gl.FLOAT);
        if (beforeEnd < rows - first) {
          writeTexels(gl, 0, texels.subarray(beforeEnd * channels), channels, format, gl.FLOAT);
        }
      }
    });
    this.requestDraw();
  }

  /**
   * Sets fixed data from rows, as `setData` does from columns. A row is the x, then the value of
   * every other column. A `null` is a gap. No rows removes all data, as `clear` does.
   *
   * @param rows The rows. Every row has the same length, at least 1.
   * @throws When the rows differ in length, or when a row is empty.
   */
  setDataRows(rows: readonly GlscopeRow[]): void {
    if (rows.length === 0) {
      this.clear();
      return;
    }
    this.setData(rowsToColumns(rows));
  }

  /**
   * Adds live rows, as `append` does with columns. A row is the x, then the value of every other
   * column. A `null` is a gap. Data that arrives in rows, such as the batches of a data stream, can
   * go in as it is.
   *
   * @param rows The new rows. Every row has the same length, at least 1. No rows does nothing.
   * @throws When the rows differ in length, when a row is empty, or when the number of values
   *   differs from the number of columns of the live data so far. `clear` allows a new number.
   */
  appendRows(rows: readonly GlscopeRow[]): void {
    if (rows.length === 0) {
      return;
    }
    this.append(rowsToColumns(rows));
  }

  /**
   * Removes every row, live or fixed, and the cursors, and draws in the next frame. The traces, the
   * ranges, the theme and every other setting stay. The next `append` may bring another number of
   * columns.
   */
  clear(): void {
    this.endPause();
    this.live = false;
    this.ring = null;
    this.fixedColumns = [];
    this.dataStartX = null;
    this.searchX = new Float64Array(0);
    this.dropPyramids();
    this.clearCursors();
    this.xRange = null;
    this.requestDraw();
  }

  /**
   * Changes the traces, and draws in the next frame. No data is uploaded again.
   *
   * @param traces The new traces.
   * @throws When a trace is not valid. The traces then stay as they were.
   */
  setTraces(traces: readonly GlscopeTrace[]): void {
    ({ traces: this.traces, colors: this.traceColors } = checkTraces(traces));
    // The labels and the units may have changed, so the next draw reports the row again, and the
    // cursors are reported again now.
    this.reportedHover = null;
    if (this.cursors.a !== null) {
      this.reportCursors();
    }
    this.requestDraw();
  }

  /**
   * Copies rows that the chart holds, from the oldest to the newest, one array per column with x
   * first. A gap stays `NaN`. Rows that arrive during a pause are not in it until `resume`. A page
   * reads it to export the data or to compute statistics over it. It copies every row it returns,
   * so call it when needed, not for every frame.
   *
   * @param range `'all'` for every row, or `'visible'` for the rows inside the visible x, after a
   *   zoom or a pan. With fewer than 2 rows, or no x range, `'visible'` gives every row.
   * @returns The columns, or an empty array when the chart holds no rows.
   * @throws When the range is neither `'all'` nor `'visible'`.
   */
  copyColumns(range: 'all' | 'visible' = 'all'): Float64Array[] {
    if (range !== 'all' && range !== 'visible') {
      throw new Error(`glscope copies the rows 'all' or 'visible', not ${range}`);
    }
    /** Where the rows lie. */
    const span = this.rowSpan();
    if (span.count === 0) {
      return [];
    }
    /** The first row to copy. */
    let first = 0;
    /** The row after the last row to copy. */
    let end = span.count;
    /** The visible x, for `'visible'`. */
    const view = range === 'visible' ? this.view() : null;
    if (view !== null) {
      first = lowerBound(this.searchX, span, view.xMin);
      end = lowerBound(this.searchX, span, view.xMax);
      // The row at the right edge is visible too, and when the chart follows the data it is the
      // newest row.
      while (end < span.count && this.searchX[(span.start + end) % span.capacity] <= view.xMax) {
        end++;
      }
    }
    return Array.from({ length: this.columnCount() }, (_, column) => {
      /** The storage of the column. */
      const storage = this.columnStorage(column);
      /** The copy. */
      const copy = new Float64Array(end - first);
      for (let row = first; row < end; row++) {
        copy[row - first] = storage[(span.start + row) % span.capacity];
      }
      return copy;
    });
  }

  /**
   * Copies rows that the chart holds, as `copyColumns` does, but as rows: the x first, then the
   * value of every other column. A gap is `null`, so rows that went in through `appendRows` or
   * `setDataRows` come back the same. It builds one array per row, so `copyColumns` is faster for
   * many rows.
   *
   * @param range `'all'` for every row, or `'visible'` for the rows inside the visible x.
   * @returns The rows, or an empty array when the chart holds no rows.
   * @throws When the range is neither `'all'` nor `'visible'`.
   */
  copyRows(range: 'all' | 'visible' = 'all'): (number | null)[][] {
    return columnsToRows(this.copyColumns(range));
  }

  /** What the chart holds now. Reading it is cheap, and it does not draw. */
  get dataInfo(): GlscopeDataInfo {
    /** Where the rows lie. */
    const span = this.rowSpan();
    /** The storage of the x column, when there are rows. */
    const x = span.count > 0 ? this.columnStorage(0) : null;
    return {
      live: this.live,
      rows: span.count,
      capacity: this.capacity,
      firstX: x === null ? undefined : x[span.start],
      lastX: x === null ? undefined : x[(span.start + span.count - 1) % span.capacity],
      ...this.lastDraw,
      following: this.xRange === null,
      paused: this.paused,
      pendingRows: this.pending?.length ?? 0,
      draws: this.draws,
      drawMs: this.lastDrawMs,
      canvasWidth: this.canvas.width,
      canvasHeight: this.canvas.height,
      pixelRatio: this.pixelRatio,
      memory: this.memory(),
    };
  }

  /**
   * Adds up the memory that the chart holds, from the sizes of what it holds now.
   *
   * @returns The bytes.
   */
  private memory(): GlscopeMemory {
    /** The bytes of the columns on the CPU, live or fixed. */
    const columns =
      (this.ring?.bytes ?? 0) +
      this.fixedColumns.reduce((sum, column) => sum + column.byteLength, 0);
    /** The bytes of the rows that a pause collected. */
    const pending = this.pending?.bytes ?? 0;
    /** The bytes that the reduction holds on the CPU. */
    const reductionCpu =
      this.pyramids.reduce((sum, pyramid) => sum + (pyramid ? pyramidBytes(pyramid) : 0), 0) +
      this.reductions.reduce((sum, reduction) => sum + reduction.points.byteLength, 0);
    /** The texture rows of a copy of one column. The copies are dropped with the data they copy. */
    const valueRows = textureRows(this.rowSpan().capacity);
    /** The bytes of the copies of the columns: x as `RG32F`, 8 bytes a texel, the rest as `R32F`. */
    const values = this.gpuValues.reduce<number>(
      (sum, texture, column) =>
        sum + (texture ? dataTextureBytes(valueRows, column === 0 ? 8 : 4) : 0),
      0,
    );
    /** The bytes of the copy of the pyramids, as `RGBA32I`, 16 bytes a texel. */
    const sharedPyramids =
      this.sharedPyramids === null ? 0 : dataTextureBytes(this.sharedPyramids.layout.rows, 16);
    /** Whether the GPU holds anything. A lost context or `destroy` frees every GPU resource. */
    const gpuHolds = this.gl !== null && !this.contextLost;
    /** The bytes that the reduction holds on the GPU. */
    const reductionGpu = gpuHolds
      ? values + sharedPyramids + this.gpuReduction.bytes + this.reducedRoom * BYTES_PER_POINT
      : 0;
    /** The bytes of the cover images, as `RGBA8`, 4 bytes a pixel. */
    const cover = this.coverSize[0] * this.coverSize[1] * 4 * this.coverTextures.length;
    return {
      cpu: columns + this.searchX.byteLength + pending + reductionCpu,
      gpu: gpuHolds ? this.columnBufferBytes + cover + reductionGpu : 0,
      reductionCpu,
      reductionGpu,
    };
  }

  /**
   * Zooms x in by one zoom step around the middle of the visible x, and stops following the data.
   */
  zoomInX(): void {
    this.zoomX(this.zoomStep);
  }

  /**
   * Zooms x out by one zoom step around the middle of the visible x, and stops following the
   * data.
   */
  zoomOutX(): void {
    this.zoomX(1 / this.zoomStep);
  }

  /** Moves the visible x by one pan step toward smaller x, and stops following the data. */
  panLeft(): void {
    this.panX(-this.panStep);
  }

  /** Moves the visible x by one pan step toward larger x, and stops following the data. */
  panRight(): void {
    this.panX(this.panStep);
  }

  /**
   * Switches between following the data and holding the view.
   *
   * - Live data that the view follows is paused, as `pause` does.
   * - A pause ends, as `resume` does.
   * - A view that a zoom or a pan holds follows the data again: the newest rows, or every row of
   *   fixed data.
   */
  toggleLive(): void {
    if (this.paused) {
      this.resume();
    } else if (this.live && this.xRange === null) {
      this.pause();
    } else {
      this.resetX();
    }
  }

  /**
   * Pauses live data. The view holds the visible x, and the chart keeps the rows it holds, so
   * hover, the cursors and a zoom work on them. New rows from `append` are collected, up to the
   * capacity, and the chart shows them when the pause ends. Without live data, or during a pause,
   * it does nothing.
   */
  pause(): void {
    if (!this.live || this.paused) {
      return;
    }
    /** The visible x now, which the view holds. */
    const view = this.view();
    if (view !== null) {
      this.xRange = [view.xMin, view.xMax];
    }
    this.pausedXRange = this.xRange === null ? null : [this.xRange[0], this.xRange[1]];
    this.paused = true;
    this.requestDraw();
  }

  /**
   * Ends a pause: the rows collected during it go into the live data, and the view follows the
   * newest rows again. Without a pause, it does nothing.
   */
  resume(): void {
    if (!this.paused) {
      return;
    }
    /** The rows collected during the pause. */
    const pending = this.pending;
    this.endPause();
    if (pending !== null && pending.length > 0) {
      this.append(
        Array.from({ length: pending.columnCount }, (_, column) => pending.copyColumn(column)),
      );
    }
    this.resetX();
  }

  /**
   * Drops every pyramid and every GPU copy, for a change that replaces the data. The next reduced
   * draw builds them.
   */
  private dropPyramids(): void {
    this.pyramids = [];
    this.dirty = { start: 0, count: 0 };
    this.deleteGpuCopies();
  }

  /**
   * Frees the textures of the min/max pass and the buffer of the reduced points. Both only grow
   * while the reduction runs, so they keep the size of the largest draw until this frees them.
   */
  private releaseReductionBuffers(): void {
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    if (gl === null || this.contextLost) {
      return;
    }
    this.gpuReduction.releaseTextures(gl);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.reducedBuffer);
    // bufferData with a size of 0 frees the storage and keeps the buffer, which the vertex array of
    // the reduced points names.
    gl.bufferData(gl.ARRAY_BUFFER, 0, gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.reducedRoom = 0;
  }

  /** Deletes the GPU copies of the columns and of their pyramids. */
  private deleteGpuCopies(): void {
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    if (gl !== null && !this.contextLost) {
      for (const texture of this.gpuValues) {
        if (texture) {
          gl.deleteTexture(texture);
        }
      }
      if (this.sharedPyramids !== null) {
        gl.deleteTexture(this.sharedPyramids.texture);
      }
    }
    this.gpuValues = [];
    this.sharedPyramids = null;
  }

  /**
   * The GPU copy of a column, up to date with the rows. A missing copy is made from the storage,
   * which holds every row so far.
   *
   * @param gl The context.
   * @param column The index of the column. It must exist.
   * @param span Where the rows lie in the storage.
   * @returns The texture, or `null` when the column has more rows than a texture holds.
   */
  private gpuValuesOf(
    gl: WebGL2RenderingContext,
    column: number,
    span: RowSpan,
  ): WebGLTexture | null {
    /** The copy, when one exists. */
    const existing = this.gpuValues[column];
    if (existing !== undefined) {
      return existing;
    }
    /** The texture rows the column needs. */
    const rows = textureRows(span.capacity);
    if (rows > this.maxTextureSize) {
      this.gpuValues[column] = null;
      return null;
    }
    /** The storage of the column. */
    const storage = this.columnStorage(column);
    /** The origin of the column. */
    const origin = this.columnOrigins[column];
    /** The texture. */
    const texture = createDataTexture(gl, column === 0 ? gl.RG32F : gl.R32F, rows);
    if (column === 0) {
      writeTexels(gl, 0, splitFloats(storage, 0, span.capacity, origin), 2, gl.RG, gl.FLOAT);
    } else {
      writeTexels(gl, 0, Glscope.toFloats(storage, 0, span.capacity, origin), 1, gl.RED, gl.FLOAT);
    }
    this.gpuValues[column] = texture;
    return texture;
  }

  /**
   * The GPU copy of the pyramids of a set of columns, up to date with the rows. The copy is made
   * again when a column of the set is not in it, so it changes only when the traces change. It is
   * then filled in full from the pyramids on the CPU, after their repair.
   *
   * A column whose place would need more texture rows than the GPU holds gets none, and its traces
   * are reduced on the CPU. At 5 minutes of rows at 1 kHz a column needs 27 rows, so even a GPU at
   * the WebGL2 minimum of 2048 rows holds 75 columns.
   *
   * @param gl The context.
   * @param wanted The columns the traces read, without repeats. Each must exist.
   * @param span Where the rows lie in the storage.
   * @returns The copy, or `null` when not even one column fits.
   */
  private sharedPyramidsFor(
    gl: WebGL2RenderingContext,
    wanted: number[],
    span: RowSpan,
  ): SharedPyramids | null {
    /** The copy there is. */
    const existing = this.sharedPyramids;
    if (existing !== null && wanted.every((column) => existing.places.has(column))) {
      return existing;
    }
    if (existing !== null) {
      gl.deleteTexture(existing.texture);
      this.sharedPyramids = null;
    }
    if (wanted.length === 0) {
      return null;
    }
    /** The number of blocks of each level, the same for every column. */
    const levelBlocks = this.pyramidOf(wanted[0], span).levels.map((level) => level.minSlot.length);
    /** The texture rows one column needs. */
    const rowsPerColumn = sharedPyramidLayout(levelBlocks, 1).rows;
    /** The columns that fit, in the order the traces read them. */
    const columns = wanted.slice(0, Math.floor(this.maxTextureSize / rowsPerColumn));
    if (columns.length === 0) {
      return null;
    }
    /** Where each level and each column lies. */
    const layout = sharedPyramidLayout(levelBlocks, columns.length);
    /** The texture. */
    const texture = createDataTexture(gl, gl.RGBA32I, layout.rows);
    /** The copy. */
    const copy: SharedPyramids = {
      texture,
      layout,
      columns,
      places: new Map(columns.map((column, place) => [column, place])),
    };
    for (const column of columns) {
      // Builds the pyramid on the CPU when the column has none yet.
      this.pyramidOf(column, span);
    }
    /** The pyramid, the storage and the origin of each column, in the order of its place. */
    const sources = this.pyramidSources(copy);
    levelBlocks.forEach((blocks, level) => {
      /** The rectangles that write the whole level of every column. */
      const uploads = levelUploads(layout, level, 0, blocks);
      writeLevel(gl, uploads, packLevel(uploads, sources, level));
    });
    this.sharedPyramids = copy;
    return copy;
  }

  /**
   * The pyramid, the storage and the origin of each column of the shared copy, in the order of its
   * place, as `packLevel` takes them. Every column of the copy has a pyramid on the CPU, because
   * the copy is made from them, and both are dropped together.
   *
   * @param copy The shared copy.
   * @returns One entry per column.
   */
  private pyramidSources(
    copy: SharedPyramids,
  ): { pyramid: Pyramid; values: Float64Array; origin: number }[] {
    return copy.columns.map((column) => ({
      pyramid: this.pyramids[column]!,
      values: this.columnStorage(column),
      origin: this.columnOrigins[column],
    }));
  }

  /**
   * The pyramid of a column, up to date with the rows. A missing pyramid is built from the
   * storage, which holds every row so far, so it needs no repair.
   *
   * @param column The index of the column. It must exist.
   * @param span Where the rows lie in the storage.
   */
  private pyramidOf(column: number, span: RowSpan): Pyramid {
    return (this.pyramids[column] ??= buildPyramid(this.columnStorage(column), span.capacity));
  }

  /**
   * Repairs every pyramid that exists over the slots that live rows wrote since the last repair,
   * also those of columns that no trace draws now, because the dirty run is shared and then empty.
   */
  private repairPyramids(): void {
    if (this.dirty.count === 0) {
      return;
    }
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    this.pyramids.forEach((pyramid, column) => {
      if (pyramid !== null) {
        repairPyramid(pyramid, this.columnStorage(column), this.dirty);
      }
    });
    /** The GPU copy, when one exists. */
    const copy = this.sharedPyramids;
    if (gl !== null && copy !== null) {
      // Only the blocks over the dirty slots changed, so only they go up: a few blocks per level
      // for the rows of one frame. Every column has the same blocks, so one upload per level and
      // part of the dirty run writes them for every column.
      /** The pyramid, the storage and the origin of each column. */
      const sources = this.pyramidSources(copy);
      gl.bindTexture(gl.TEXTURE_2D, copy.texture);
      for (const blocks of changedBlocks(sources[0].pyramid, this.dirty)) {
        /** The rectangles of the run. */
        const uploads = levelUploads(copy.layout, blocks.level, blocks.first, blocks.end);
        writeLevel(gl, uploads, packLevel(uploads, sources, blocks.level));
      }
    }
    this.dirty = { start: 0, count: 0 };
  }

  /** Ends a pause and drops the collected rows, for a change that replaces the data. */
  private endPause(): void {
    this.paused = false;
    this.pausedXRange = null;
    this.pending = null;
  }

  /**
   * Zooms x around the middle of the visible x.
   *
   * @param factor The new width as a share of the old width.
   */
  private zoomX(factor: number): void {
    /** The visible x now. */
    const view = this.view();
    if (view === null) {
      return;
    }
    this.xRange = zoomRange(
      [view.xMin, view.xMax],
      factor,
      (view.xMin + view.xMax) / 2,
      this.minXSpan,
    );
    this.requestDraw();
  }

  /**
   * Moves the visible x by a share of its width.
   *
   * @param share The share. A positive share moves toward larger x.
   */
  private panX(share: number): void {
    /** The visible x now. */
    const view = this.view();
    if (view === null) {
      return;
    }
    this.xRange = panRange([view.xMin, view.xMax], share);
    this.requestDraw();
  }

  /**
   * Changes the zoom step.
   *
   * @param step The new width after one zoom in, as a share of the old width.
   * @throws When it is not larger than 0 and smaller than 1. It then stays as it was.
   */
  setZoomStep(step: number): void {
    this.zoomStep = checkShare(step, 'zoom step');
  }

  /**
   * Changes the pan step.
   *
   * @param step How far one pan moves, as a share of the width.
   * @throws When it is not larger than 0 and smaller than 1. It then stays as it was.
   */
  setPanStep(step: number): void {
    this.panStep = checkShare(step, 'pan step');
  }

  /**
   * Changes the smallest visible span of x. It applies from the next zoom in.
   *
   * @param span The span, in the unit of x.
   * @throws When it is not a finite number larger than 0. It then stays as it was.
   */
  setMinXSpan(span: number): void {
    this.minXSpan = checkPositive(span, 'smallest x span');
  }

  /**
   * Changes the zoom of one notch of the mouse wheel.
   *
   * @param factor The new width after one notch toward the screen, as a share of the old width.
   * @throws When it is not larger than 0 and smaller than 1. It then stays as it was.
   */
  setWheelZoomFactor(factor: number): void {
    this.wheelZoomFactor = checkShare(factor, 'wheel zoom factor');
  }

  /**
   * Changes the zoom of a drag with Shift held on an axis.
   *
   * @param factor The new width after a drag over the whole plot up or to the right, as a share of
   *   the old width.
   * @throws When it is not larger than 0 and smaller than 1. It then stays as it was.
   */
  setDragZoomFactor(factor: number): void {
    this.dragZoomFactor = checkShare(factor, 'drag zoom factor');
  }

  /**
   * Changes the room that Fit y and an auto range leave on each side of the data, and draws in the
   * next frame, so an auto range takes it at once. A fitted range keeps its margin until the next
   * fit.
   *
   * @param margin The room on each side, as a share of the range of the data, from 0 to 1.
   * @throws When it is not from 0 to 1. It then stays as it was.
   */
  setFitMargin(margin: number): void {
    this.fitMargin = checkUnit(margin, 'fit margin');
    this.requestDraw();
  }

  /**
   * Changes the visible range of one scale, in every lane that shows it, and draws in the next
   * frame. The data stays. The range is also the new home range, which a reset goes back to. The
   * auto range of the scale turns off, because the page chose a fixed range.
   *
   * @param name The name of the scale.
   * @param min The value at the bottom of the plot.
   * @param max The value at the top of the plot.
   * @throws When the scale does not exist, when a value is not finite, or when `max` is not larger
   *   than `min`. The range then stays as it was.
   */
  setScaleRange(name: string, min: number, max: number): void {
    /** The scale. */
    const scale = this.scales.get(name);
    if (scale === undefined) {
      throw new Error(`glscope has no scale ${name}`);
    }
    scale.range = checkRange([min, max]);
    this.homeRanges.set(name, [scale.range[0], scale.range[1]]);
    // The page chose a fixed range, so the range no longer follows the data.
    scale.auto = false;
    this.homeAuto.set(name, false);
    this.requestDraw();
  }

  /**
   * Changes the rule that gives each trace a lane, and draws in the next frame. No data moves:
   * each trace keeps its scale and its range.
   *
   * @param layout The new layout.
   * @throws When the layout is not one of the four. The layout then stays as it was.
   */
  setLayout(layout: GlscopeLayout): void {
    this.layout = checkLayout(layout);
    this.requestDraw();
  }

  /**
   * Changes the gap between two lanes, and draws in the next frame. The data stays.
   *
   * @param gap The gap, in CSS pixels. A lane that shows a unit keeps the room for it.
   * @throws When the gap is not a finite number of 0 or more. The gap then stays as it was.
   */
  setLaneGap(gap: number): void {
    this.laneGap = checkLaneGap(gap);
    this.requestDraw();
  }

  /**
   * Changes the width of the hover line, and draws the overlay in the next frame.
   *
   * @param width The width, in CSS pixels. 0 draws no line.
   * @throws When the width is not a finite number of 0 or more. The width then stays as it was.
   */
  setHoverLineWidth(width: number): void {
    this.hoverLineWidth = checkSize(width, 'hover line width', 0);
    this.requestOverlay();
  }

  /**
   * Changes the dash pattern of the hover line, and draws the overlay in the next frame.
   *
   * @param dash The lengths of dash and gap, in CSS pixels. `[]` draws a solid line.
   * @throws When a length is not a finite number of 0 or more. The pattern then stays as it was.
   */
  setHoverLineDash(dash: readonly number[]): void {
    this.hoverLineDash = checkDash(dash);
    this.requestOverlay();
  }

  /**
   * Changes the radius of the hover points, and draws the overlay in the next frame.
   *
   * @param radius The radius, in CSS pixels. 0 draws no points.
   * @throws When the radius is not a finite number of 0 or more. The radius then stays as it was.
   */
  setHoverPointRadius(radius: number): void {
    this.hoverPointRadius = checkSize(radius, 'hover point radius', 0);
    this.requestOverlay();
  }

  /**
   * Changes the width of the cursor lines, and draws the overlay in the next frame.
   *
   * @param width The width, in CSS pixels. 0 draws no cursors.
   * @throws When it is not a finite number of 0 or more. It then stays as it was.
   */
  setCursorLineWidth(width: number): void {
    this.cursorLineWidth = checkSize(width, 'cursor line width', 0);
    this.requestOverlay();
  }

  /**
   * Shades the span between cursor A and cursor B, or stops shading it, and draws the overlay in
   * the next frame.
   *
   * @param on Whether to shade it.
   */
  setCursorShade(on: boolean): void {
    this.cursorShade = on;
    this.requestOverlay();
  }

  /**
   * Changes how far the mouse may move between press and release for a click.
   *
   * @param distance The distance, in CSS pixels.
   * @throws When it is not a finite number of 0 or more. It then stays as it was.
   */
  setClickDistance(distance: number): void {
    this.clickDistance = checkSize(distance, 'click distance', 0);
  }

  /**
   * Changes how near the mouse must be to a cursor to grab it.
   *
   * @param distance The distance, in CSS pixels.
   * @throws When it is not a finite number of 0 or more. It then stays as it was.
   */
  setCursorGrabDistance(distance: number): void {
    this.cursorGrabDistance = checkSize(distance, 'cursor grab distance', 0);
  }

  /**
   * Shows or hides the hover labels, and draws the overlay in the next frame.
   *
   * @param on Whether to draw them.
   */
  setHoverLabels(on: boolean): void {
    this.hoverLabels = on;
    this.requestOverlay();
  }

  /**
   * Changes the space beside the text of a hover label, and draws the overlay in the next frame.
   *
   * @param padding The space, in CSS pixels.
   * @throws When it is not a finite number of 0 or more. It then stays as it was.
   */
  setHoverLabelPadding(padding: number): void {
    this.hoverLabelPadding = checkSize(padding, 'hover label padding', 0);
    this.requestOverlay();
  }

  /**
   * Changes the height of a hover label, and draws the overlay in the next frame.
   *
   * @param height The height, in CSS pixels.
   * @throws When it is not a finite number of 1 or more. It then stays as it was.
   */
  setHoverLabelHeight(height: number): void {
    this.hoverLabelHeight = checkSize(height, 'hover label height', 1);
    this.requestOverlay();
  }

  /**
   * Changes the gap between the hover line and its labels, and draws the overlay in the next frame.
   *
   * @param gap The gap, in CSS pixels.
   * @throws When it is not a finite number of 0 or more. It then stays as it was.
   */
  setHoverLabelGap(gap: number): void {
    this.hoverLabelGap = checkSize(gap, 'hover label gap', 0);
    this.requestOverlay();
  }

  /**
   * Changes the gap before `B−A` in a hover label, and draws the overlay in the next frame.
   *
   * @param gap The gap, in CSS pixels.
   * @throws When it is not a finite number of 0 or more. It then stays as it was.
   */
  setHoverDeltaGap(gap: number): void {
    this.hoverDeltaGap = checkSize(gap, 'hover delta gap', 0);
    this.requestOverlay();
  }

  /**
   * Changes how a hover label and a limit label write their value, and draws in the next frame.
   *
   * @param format Writes a value.
   */
  setHoverValueFormat(format: ValueFormat): void {
    this.hoverValueFormat = format;
    this.requestDraw();
  }

  /**
   * Changes the language of every number the chart writes, and draws in the next frame.
   *
   * @param locale The language, such as `de-DE`, or `undefined` for the language of the browser.
   * @throws When the browser does not take it as a language tag. It then stays as it was.
   */
  setLocale(locale: string | undefined): void {
    this.locale = checkLocale(locale);
    this.requestDraw();
  }

  /**
   * Changes every scale, and draws in the next frame. The data stays. A trace whose scale no
   * longer exists draws nothing. The range of each scale is also its new home range, which a reset
   * goes back to.
   *
   * @param scales The new scales, by name, in the order their axes stack.
   * @throws When a scale is not valid. The scales then stay as they were.
   */
  setScales(scales: Record<string, GlscopeScale>): void {
    this.scales = checkScales(scales);
    this.shrinkSince.clear();
    this.keepHomeRanges();
    this.requestDraw();
  }

  /** Takes the range of every scale as its home range. */
  private keepHomeRanges(): void {
    this.homeRanges = new Map(
      [...this.scales].map(([name, scale]) => [name, [scale.range[0], scale.range[1]]]),
    );
    this.homeAuto = new Map([...this.scales].map(([name, scale]) => [name, scale.auto]));
    this.autoJump = new Set([...this.scales].filter(([, s]) => s.auto).map(([name]) => name));
  }

  /**
   * Resets the view: x follows the data again, or goes back to the visible x at the pause during a
   * pause, and every scale goes back to its home state, the last the page set: its auto range, or
   * its home range. Each change is reported through
   * `onScaleAuto` and `onScaleRange`.
   */
  resetView(): void {
    this.resetX();
    for (const name of this.scales.keys()) {
      this.resetScale(name);
    }
  }

  /**
   * Fits every scale to the data in the visible x: from the smallest to the largest value of its
   * traces, with `fitMargin` on each side. A scale with no value in the visible x stays. Each
   * new range is reported through `onScaleRange`. A fitted scale no longer follows the data, so an
   * auto range turns off and is reported through `onScaleAuto`. The home states stay, so a reset
   * goes back to them.
   */
  fitY(): void {
    /** The visible x. */
    const view = this.view();
    if (view === null) {
      return;
    }
    /** Where the rows lie in the storage of every column. */
    const span = this.rowSpan();
    /** The number of columns. */
    const columns = this.columnCount();
    for (const name of this.scales.keys()) {
      /** The smallest and the largest value of the scale's traces so far. */
      let [min, max] = [Infinity, -Infinity];
      for (const trace of this.traces) {
        if (this.scaleName(trace) !== name || trace.column < 1 || trace.column >= columns) {
          continue;
        }
        /** The smallest and the largest value of the trace. */
        const found = visibleMinMax(
          this.columnStorage(0),
          this.searchX,
          this.columnStorage(trace.column),
          span,
          view.xMin,
          view.xMax,
        );
        if (found !== null) {
          [min, max] = [Math.min(min, found[0]), Math.max(max, found[1])];
        }
      }
      if (min <= max) {
        this.chooseScaleRange(name, fitRange(min, max, this.fitMargin));
      }
    }
  }

  /**
   * Changes the keys of some actions, over the default keys. An action left out gets its default
   * keys again.
   *
   * @param keys The keys, each a list of `KeyboardEvent.code` values. An empty list turns an action
   *   off.
   * @throws When an action is not known, when a key is not a non-empty string, or when one key is
   *   given to two actions. The keys then stay as they were.
   */
  setKeys(keys: GlscopeKeys): void {
    this.keys = mergeKeys(keys);
  }

  /**
   * Turns the auto range of one scale on or off, and draws in the next frame. Turned on, the range
   * fits the data from the next frame, with no wait. Turned off, the scale keeps the range it has.
   * The flag is also the new home flag, which a reset goes back to.
   *
   * @param name The name of the scale.
   * @param on Whether the range follows the data.
   * @throws When the scale does not exist.
   */
  setScaleAuto(name: string, on: boolean): void {
    /** The scale. */
    const scale = this.scales.get(name);
    if (scale === undefined) {
      throw new Error(`glscope has no scale ${name}`);
    }
    scale.auto = on;
    this.homeAuto.set(name, on);
    this.shrinkSince.delete(name);
    if (on) {
      this.autoJump.add(name);
    }
    this.requestDraw();
  }

  /**
   * Changes how long the data must fit a smaller range before an auto scale shrinks.
   *
   * @param delay The time, in ms. 0 shrinks at once.
   * @throws When it is not a finite number of 0 or more. It then stays as it was.
   */
  setAutoShrinkDelay(delay: number): void {
    this.autoShrinkDelay = checkSize(delay, 'auto shrink delay', 0);
    this.requestDraw();
  }

  /**
   * Makes x follow the data again, after a zoom, a pan or a hold. During a pause, it goes back to
   * the visible x at the pause instead, and the pause stays, so a reset undoes a zoom into the
   * paused rows without bringing in the rows collected since.
   */
  resetX(): void {
    if (this.paused) {
      this.xRange =
        this.pausedXRange === null ? null : [this.pausedXRange[0], this.pausedXRange[1]];
      this.requestDraw();
      return;
    }
    this.xRange = null;
    this.requestDraw();
  }

  /**
   * Puts one scale back to its home state, the last the page set: its auto range, or its home
   * range. A change is reported through `onScaleAuto` and `onScaleRange`.
   *
   * @param name The name of the scale.
   * @throws When the scale does not exist.
   */
  resetScale(name: string): void {
    /** The scale. */
    const scale = this.scales.get(name);
    if (scale === undefined) {
      throw new Error(`glscope has no scale ${name}`);
    }
    if (this.homeAuto.get(name)!) {
      // The range then follows the data again, from the next frame on, with no wait to shrink.
      if (scale.auto) {
        this.autoJump.add(name);
        this.requestDraw();
      } else {
        this.changeScaleAuto(name, true);
      }
      return;
    }
    this.changeScaleAuto(name, false);
    /** The home range. */
    const home = this.homeRanges.get(name)!;
    if (scale.range[0] !== home[0] || scale.range[1] !== home[1]) {
      this.changeScaleRange(name, [home[0], home[1]]);
    }
  }

  /**
   * Shows or hides the horizontal grid of one scale, in every lane with several scales that shows
   * it, and draws in the next frame. A lane with one scale always draws its grid.
   *
   * @param name The name of the scale.
   * @param shown Whether to draw its grid.
   * @throws When the scale does not exist.
   */
  setScaleGrid(name: string, shown: boolean): void {
    /** The scale. */
    const scale = this.scales.get(name);
    if (scale === undefined) {
      throw new Error(`glscope has no scale ${name}`);
    }
    scale.grid = shown;
    this.requestDraw();
  }

  /**
   * Shows or hides the unit above each y axis, and draws in the next frame. The lanes move, because
   * a lane that shows a unit gets the room for it.
   *
   * @param on Whether to show the units.
   */
  setAxisUnits(on: boolean): void {
    this.axisUnits = on;
    this.requestDraw();
  }

  /**
   * Replaces the limits, and draws in the next frame.
   *
   * @param limits The limits. The chart keeps a copy.
   * @throws When a limit is not valid, as `GlscopeLimit` says. The limits then stay as they were.
   */
  setLimits(limits: GlscopeLimit[]): void {
    this.limits = checkLimits(limits);
    this.requestDraw();
  }

  /**
   * Shows or hides the limits, and draws in the next frame. They stay set while they are hidden.
   *
   * @param on Whether to show them.
   */
  setShowLimits(on: boolean): void {
    this.showLimits = on;
    this.requestDraw();
  }
  /**
   * Shows or hides the draw statistics in the top right corner of the plot.
   *
   * @param on Whether the statistics are shown.
   */
  setShowStats(on: boolean): void {
    if (on && !this.showStats) {
      this.drawStats.clear();
    }
    this.showStats = on;
    if (!on && this.statsTimer !== null) {
      clearTimeout(this.statsTimer);
      this.statsTimer = null;
    }
    this.requestOverlay();
  }

  /**
   * Changes when a limit label names the group of its limit, and draws in the next frame.
   *
   * @param mode `'auto'`, `'always'` or `'never'`. See `GlscopeOptions.limitGroups`.
   * @throws When it is not one of the three. The mode then stays as it was.
   */
  setLimitGroups(mode: GlscopeLimitGroups): void {
    this.limitGroups = checkLimitGroups(mode);
    this.requestDraw();
  }

  /**
   * Changes the strength of the grain in the gradient of a limit, and draws in the next frame.
   *
   * @param grain The strength, from 0 to 1. 0 turns the grain off.
   * @throws When it is not from 0 to 1. It then stays as it was.
   */
  setLimitGrain(grain: number): void {
    this.limitGrain = checkUnit(grain, 'limit grain');
    this.requestDraw();
  }

  /**
   * Changes how far the gradient of a limit reaches outside its line, and draws in the next frame.
   *
   * @param height The height, in CSS pixels. 0 draws no gradient.
   * @throws When it is not a finite number of 0 or more. It then stays as it was.
   */
  setLimitFadeHeight(height: number): void {
    this.limitFadeHeight = checkSize(height, 'limit fade height', 0);
    this.requestDraw();
  }

  /**
   * Changes the strength of the gradient of a limit at its line, and draws in the next frame.
   *
   * @param alpha The strength, from 0 to 1.
   * @throws When it is not from 0 to 1. It then stays as it was.
   */
  setLimitFadeAlpha(alpha: number): void {
    this.limitFadeAlpha = checkUnit(alpha, 'limit fade alpha');
    this.requestDraw();
  }

  /**
   * Shows or hides the grid toggles below the y axes of the last lane, and draws in the next frame.
   *
   * @param on Whether to show them.
   */
  setGridToggles(on: boolean): void {
    this.gridToggles = on;
    if (!on) {
      this.setHoveredToggle(null);
    }
    this.requestDraw();
  }

  /**
   * Changes how the labels of the y axis are written, and draws in the next frame.
   *
   * @param format The function that writes one label, such as `siTickFormat` or `fullTickFormat`.
   */
  setYTickFormat(format: TickFormat): void {
    this.yTickFormat = format;
    this.requestDraw();
  }

  /**
   * Changes how many of `xUnit` one x is, and draws in the next frame. The data does not change.
   *
   * @param scale The scale, such as 0.001 for x in ms shown in seconds.
   * @throws When the scale is not a finite number larger than 0.
   */
  setXScale(scale: number): void {
    this.xScale = checkXScale(scale);
    this.requestDraw();
  }

  /**
   * Changes the unit after each label of x, and draws in the next frame.
   *
   * @param unit The unit, such as `s`, or an empty string for none.
   */
  setXUnit(unit: string): void {
    this.xUnit = unit;
    this.requestDraw();
  }

  /**
   * Changes the x that the labels of x count from, and draws in the next frame.
   *
   * @param origin A number, or `'first'` for the x of the first row of the data.
   * @throws When the origin is neither a finite number nor `'first'`.
   */
  setXOrigin(origin: number | 'first'): void {
    this.xOrigin = checkXOrigin(origin);
    this.requestDraw();
  }

  /**
   * Turns the min and max per pixel column on or off, and draws in the next frame.
   *
   * @param on Whether to reduce dense rows to the min and max of each pixel column.
   */
  setReduction(on: boolean): void {
    this.reduction = on;
    if (!on) {
      // A chart with the reduction off never reads these, so it does not keep their memory. The next
      // draw that reduces builds them again.
      this.dropPyramids();
      this.reductions = [];
      this.releaseReductionBuffers();
    }
    this.requestDraw();
  }

  /**
   * Changes how many visible rows per pixel column the chart needs before it reduces, and draws in
   * the next frame.
   *
   * @param threshold The rows per pixel column, 1 or more.
   * @throws When the threshold is not a finite number of 1 or more. It then stays as it was.
   */
  setReductionThreshold(threshold: number): void {
    this.reductionThreshold = checkSize(threshold, 'reduction threshold', 1);
    this.requestDraw();
  }

  /**
   * Changes how two segments of a wide trace meet, and draws in the next frame.
   *
   * @param joins `'round'` for round ends, `'none'` for plain rectangles.
   * @throws When it is not one of the two. The joins then stay as they were.
   */
  setJoins(joins: GlscopeJoins): void {
    this.joins = checkJoins(joins);
    this.requestDraw();
  }

  /**
   * Turns the smoothing of the edges of wide traces on or off, and draws in the next frame.
   *
   * @param on Whether to smooth the edges.
   */
  setAntialias(on: boolean): void {
    this.antialias = on;
    this.requestDraw();
  }

  /**
   * Changes the largest pixel ratio that the chart draws at, sizes the canvases again and draws.
   *
   * @param ratio The ratio, larger than 0, or `Infinity` for no cap.
   * @throws When the ratio is not larger than 0. It then stays as it was.
   */
  setMaxPixelRatio(ratio: number): void {
    this.maxPixelRatio = checkMaxPixelRatio(ratio);
    this.applySize();
    this.requestDraw();
  }

  /**
   * Changes the visible span of x for live data, and draws in the next frame. The data stays.
   *
   * @param window The span, in the unit of x, such as 5000 for 5 s when x is in ms.
   * @throws When the span is not a finite number larger than 0. The window then stays as it was.
   */
  setWindow(window: number): void {
    this.window = checkWindow(window);
    this.requestDraw();
  }

  /**
   * Changes the theme, and draws in the next frame. No data is uploaded again.
   *
   * @param theme The new theme, such as `darkTheme`, or `{ ...darkTheme, grid: '#333333' }`.
   * @throws When a value of the theme is not valid. The theme then stays as it was.
   */
  setTheme(theme: GlscopeTheme): void {
    this.theme = checkTheme(theme);
    this.requestDraw();
  }

  /**
   * Asks the browser to call `draw` once, just before it paints the next frame. A request while
   * one is pending does nothing, so any number of changes in one frame cost one draw. A frame
   * comes at the rate of the screen, often 60 per second. The browser sends no frames to a tab in
   * the background.
   */
  private requestDraw(): void {
    if (this.frame !== null || this.gl === null || this.contextLost) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.draw();
    });
  }

  /**
   * Draws the chart at once: clears the canvas, then draws the traces. The chart calls it by itself
   * after a change, so a page needs it rarely. After `destroy`, and while the browser has taken the
   * context away, it draws nothing.
   */
  draw(): void {
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    if (gl === null || this.contextLost || gl.isContextLost()) {
      return;
    }
    if (this.showStats) {
      this.collectGpuTimes(gl);
      this.gpuTimer.begin(gl);
    }
    /** The start of the draw. */
    const start = performance.now();
    this.drawChart();
    /** The end of the WebGL calls on the CPU. The GPU runs them later. */
    const end = performance.now();
    this.draws++;
    this.lastDrawMs = end - start;
    if (this.showStats) {
      this.gpuTimer.end(gl);
      this.drawStats.recordDraw(end, this.lastDrawMs);
      this.restartStatsTimer();
    }
  }

  /** Draws the overlay once more a second after the last draw, so an idle chart shows 0 draws/s. */
  private restartStatsTimer(): void {
    if (this.statsTimer !== null) {
      clearTimeout(this.statsTimer);
    }
    this.statsTimer = setTimeout(() => {
      this.statsTimer = null;
      this.requestOverlay();
    }, STATS_WINDOW_MS);
  }

  /**
   * Draws the chart for `draw`: clears the canvas, then draws the traces.
   */
  private drawChart(): void {
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    // The browser sends the loss event after the context is already gone, so a draw in between
    // sees `contextLost` still false. Its GPU calls would do nothing, and a read-back would give
    // zeros. `isContextLost` knows at once.
    if (gl === null || this.contextLost || gl.isContextLost()) {
      return;
    }
    /** The lanes, with their rectangles in device pixels, measured from the top left corner. */
    const lanes = this.lanes();
    /** The visible x. Both layers use this one value, so the grid and the traces agree. */
    const view = this.view();
    this.lastLanes = lanes;
    this.lastView = view;
    /** Where the rows lie in the storage of every column. */
    const span = this.rowSpan();
    /** The number of data columns, x included. */
    const columns = this.columnCount();
    /** The number of rows inside the visible x. Two binary searches count them. */
    const visibleRows =
      view === null
        ? 0
        : lowerBound(this.searchX, span, view.xMax) - lowerBound(this.searchX, span, view.xMin);
    /**
     * Whether to draw the min and max of each pixel column: when more rows than the threshold fall
     * on one column, they paint the same picture with far fewer points.
     */
    const reduce =
      view !== null &&
      this.reduction &&
      visibleRows > this.reductionThreshold * lanes[0].rect.width;
    // The reduction and the auto ranges come first, because the axes show the auto ranges.
    if (view !== null && reduce) {
      this.reduceTraces(lanes, span, view, columns);
    }
    if (view !== null) {
      this.updateAutoRanges(lanes, span, view, columns, reduce);
    }
    this.drawAxes(lanes, view);
    this.drawOverlay();
    // The traces canvas clears to transparent, so the axes canvas behind shows through wherever
    // no trace is.
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (view === null) {
      this.lastDraw = { visibleRows: 0, drawnPoints: 0, reduced: false };
      return;
    }
    /** The number of points the GPU draws, summed over the traces. */
    let drawnPoints = 0;
    // Blending mixes a new pixel with the one already in the drawing buffer, so the edge of a wide
    // line and a colour with alpha let what lies behind show through. The shaders write
    // premultiplied colours, so the new pixel counts in full and covers the old one by its alpha.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.prepareCover(gl);

    for (const lane of lanes) {
      /** The rectangle of the lane. */
      const rect = lane.rect;
      // The viewport maps clip space onto a rectangle of the drawing buffer: here, the lane. A
      // line outside clip space is cut at the edge of the viewport, so a trace never draws into
      // the margin or into another lane. WebGL counts y from the bottom edge, while the 2D canvas
      // counts it from the top, so the bottom of the lane is the canvas height minus its top and
      // its height.
      gl.viewport(rect.left, this.canvas.height - rect.top - rect.height, rect.width, rect.height);
      // A trace whose column the data does not have draws nothing.
      /** The traces of the lane that draw, in drawing order. */
      const drawing = lane.traces.filter((index) => this.traces[index].column < columns);
      /** Half the width of each in device pixels, or `null` for a plain line. */
      const halfWidths = drawing.map((index) => {
        /** The width of the trace in CSS pixels. */
        const width = this.traces[index].width;
        return width === undefined || width === 1 ? null : (width * this.pixelRatio) / 2;
      });
      /** Where each trace is drawn: onto the canvas, or into a channel of a cover image. */
      const steps = coverSteps(halfWidths.map((halfWidth) => halfWidth !== null));
      for (let place = 0; place < drawing.length; place++) {
        /** The place of the trace in the list of traces. */
        const index = drawing[place];
        /** The trace. */
        const trace = this.traces[index];
        /** The range of the trace's scale, the same in every lane that shows the scale. */
        const range = this.scales.get(this.scaleName(trace))!.range;
        /** Half the width of a wide trace in device pixels, or `null` for a plain line. */
        const halfWidth = halfWidths[place];
        /** The channel of the cover images for a wide trace, or `null` for a plain line. */
        const channel = steps[place].channel;
        /** The colour. The theme's boost moves it toward white or black, for contrast. */
        const color = boostColor(this.traceColors[index], this.theme.boost);
        /** The number of points the GPU wrote from its answers, or `null` to use the CPU points. */
        const gpuPoints = reduce ? this.writeGpuPoints(gl, index, view) : null;
        if (channel !== null) {
          this.beginCover(gl, rect, channel);
        }
        /** Where the visible area goes, in the program of the trace. */
        const uniforms = this.useTraceProgram(
          gl,
          channel === null ? color : COVER_WHITE,
          halfWidth,
          rect,
        );
        drawnPoints += reduce
          ? this.drawReduced(gl, index, view, range, rect, uniforms, halfWidth !== null, gpuPoints)
          : this.drawEveryRow(gl, trace.column, span, view, range, uniforms, halfWidth, rect);
        if (channel !== null) {
          this.endCover(gl);
          this.coverColors.set(color, 4 * channel);
          if (steps[place].composite) {
            this.composite(gl, channel + 1);
          }
        }
      }
    }
    this.lastDraw = { visibleRows, drawnPoints, reduced: reduce };
  }

  /**
   * Reduces every trace that a lane draws to the min and max of each pixel column. The points are
   * relative to the left edge of the view, which moves with the view, so x keeps its small steps
   * after a long live run. y is relative to the origin of the trace's column, a value of its data,
   * so a y far from 0, such as a position of a billion counts, keeps its small steps too.
   *
   * The pyramids are repaired first, over the rows that came since the last reduced draw. Then the
   * rows of each pixel column are found once. The GPU finds the min and max of each from the GPU
   * copy of each trace's pyramid, and the drawing writes the points from its answers. The CPU reads
   * its own pyramids only for a trace that the GPU did not answer, because its column or the
   * answers need a texture larger than the GPU holds.
   *
   * @param lanes The lanes.
   * @param span Where the rows lie in the storage of every column.
   * @param view The visible x.
   * @param columns The number of data columns, x included.
   */
  private reduceTraces(lanes: Lane[], span: RowSpan, view: View, columns: number): void {
    this.repairPyramids();
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    // Each column that a trace draws gets its GPU copies here, with the copy of x. From then on,
    // `append` and the repair keep them up to date.
    if (gl !== null) {
      this.gpuValuesOf(gl, 0, span);
    }
    /** The storage of the x column. */
    const x = this.columnStorage(0);
    // x is the same for every trace, so the rows of each pixel column are found once.
    /** The rows of each pixel column, as pairs. */
    const runs = columnRuns(
      x,
      this.searchX,
      this.pyramidOf(0, span),
      span,
      view.xMin,
      view.xMax,
      lanes[0].rect.width,
    );
    // A run gives at most 2 points of 2 floats. Gaps split pixel columns, so there can be more
    // runs than pixel columns.
    /** The floats a reduction can write. */
    const room = 2 * runs.length;
    /** The columns that the traces read, without repeats, in drawing order. */
    const wanted = [
      ...new Set(
        lanes.flatMap((lane) =>
          lane.traces
            .map((index) => this.traces[index].column)
            .filter((column) => column < columns),
        ),
      ),
    ];
    /** The GPU copy of their pyramids, or `null` without a context or when none fits. */
    const pyramids = gl === null ? null : this.sharedPyramidsFor(gl, wanted, span);
    /** The GPU copies of each drawn trace's column, for the min/max pass on the GPU. */
    const gpuInputs: GpuTraceInput[] = [];
    for (const lane of lanes) {
      for (const index of lane.traces) {
        /** The column of the trace. */
        const column = this.traces[index].column;
        /** The place of the column's pyramid in the shared copy. */
        const place = pyramids?.places.get(column);
        if (gl === null || column >= columns || place === undefined) {
          continue;
        }
        /** The GPU copy of the values. */
        const values = this.gpuValuesOf(gl, column, span);
        if (values !== null) {
          gpuInputs.push({ trace: index, values, place });
        }
      }
    }
    if (gl !== null && pyramids !== null) {
      this.gpuReduction.run(
        gl,
        runSlots(runs, span),
        span.start,
        span.capacity,
        gpuInputs,
        pyramids,
        this.maxTextureSize,
      );
    } else {
      this.gpuReduction.answers = null;
    }
    // A trace that the GPU did not answer is reduced on the CPU: its column, or all the answers,
    // need a texture larger than the GPU holds.
    /** The answers of the GPU, or `null` when the pass did not run. */
    const answers = gl === null ? null : this.gpuReduction.answers;
    for (const lane of lanes) {
      for (const index of lane.traces) {
        /** The column of the trace. */
        const column = this.traces[index].column;
        if (column >= columns || answers?.firstRow.has(index)) {
          continue;
        }
        /** The reduction of the trace, kept from the last draw. */
        const reduction = (this.reductions[index] ??= {
          points: new Float32Array(0),
          count: 0,
          originY: 0,
        });
        if (reduction.points.length < room) {
          reduction.points = new Float32Array(room);
        }
        reduction.originY = this.columnOrigins[column];
        reduction.count = reduceRuns(
          runs,
          x,
          this.columnStorage(column),
          this.pyramidOf(column, span),
          span,
          [view.xMin, reduction.originY],
          reduction.points,
        );
      }
    }
  }

  /**
   * Sets the range of every auto scale from the data in the visible x, with the rules of
   * `nextAutoRange`. Each new range is reported through `onScaleRange`. While a scale waits to
   * shrink, a timer draws again when the wait ends, because fixed data draws only on a change.
   *
   * @param lanes The lanes.
   * @param span Where the rows lie in the storage of every column.
   * @param view The visible x.
   * @param columns The number of data columns, x included.
   * @param reduced Whether the traces are reduced in this draw.
   */
  private updateAutoRanges(
    lanes: Lane[],
    span: RowSpan,
    view: View,
    columns: number,
    reduced: boolean,
  ): void {
    /** The time now, in ms. */
    const now = performance.now();
    /** The shortest wait until a scale may shrink, in ms. */
    let wait = Infinity;
    for (const [name, scale] of this.scales) {
      if (!scale.auto) {
        continue;
      }
      /** The smallest and the largest value of the scale's traces so far. */
      let [min, max] = [Infinity, -Infinity];
      for (const lane of lanes) {
        if (!lane.scales.includes(name)) {
          continue;
        }
        for (const index of lane.traces) {
          /** The trace. */
          const trace = this.traces[index];
          if (this.scaleName(trace) !== name || trace.column >= columns) {
            continue;
          }
          /** The smallest and the largest value of the trace. */
          const found = reduced
            ? pyramidMinMax(
                this.columnStorage(0),
                this.searchX,
                this.pyramidOf(0, span),
                this.columnStorage(trace.column),
                this.pyramidOf(trace.column, span),
                span,
                view.xMin,
                view.xMax,
              )
            : visibleMinMax(
                this.columnStorage(0),
                this.searchX,
                this.columnStorage(trace.column),
                span,
                view.xMin,
                view.xMax,
              );
          if (found !== null) {
            [min, max] = [Math.min(min, found[0]), Math.max(max, found[1])];
          }
        }
      }
      if (!(min <= max)) {
        continue;
      }
      /** The range the data needs now. */
      const wanted = snappedRange(min, max, this.fitMargin, AUTO_DIVISIONS);
      /** The next range, and since when the data fits a smaller one. */
      const next = this.autoJump.delete(name)
        ? { range: wanted, shrinkSince: null }
        : nextAutoRange(
            { range: scale.range, shrinkSince: this.shrinkSince.get(name) ?? null },
            wanted,
            now,
            this.autoShrinkDelay,
          );
      this.shrinkSince.set(name, next.shrinkSince);
      if (next.range[0] !== scale.range[0] || next.range[1] !== scale.range[1]) {
        scale.range = next.range;
        this.onScaleRange?.(name, [next.range[0], next.range[1]]);
      }
      if (next.shrinkSince !== null) {
        wait = Math.min(wait, next.shrinkSince + this.autoShrinkDelay - now);
      }
    }
    if (this.shrinkTimer !== null) {
      clearTimeout(this.shrinkTimer);
      this.shrinkTimer = null;
    }
    if (wait < Infinity) {
      this.shrinkTimer = setTimeout(
        () => {
          this.shrinkTimer = null;
          this.requestDraw();
        },
        Math.max(0, wait) + 1,
      );
    }
  }

  /**
   * Makes the cover images the size of the canvas. It is made anew only when the canvas changes
   * size, and after a context restore.
   *
   * @param gl The context.
   */
  private prepareCover(gl: WebGL2RenderingContext): void {
    /** The size of the drawing buffer. */
    const size: [number, number] = [this.canvas.width, this.canvas.height];
    if (this.coverSize[0] === size[0] && this.coverSize[1] === size[1]) {
      return;
    }
    this.coverTextures.forEach((texture, image) => {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        size[0],
        size[1],
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      // The composite pass reads each texel with texelFetch, but a texture without mipmaps is
      // complete only with a filter that needs none.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.coverFramebuffers[image]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.coverSize = size;
  }

  /**
   * Makes the next draw call of a wide trace write into one channel of a cover image.
   *
   * Overlapping segments of one trace each cover a pixel, and blending each of them over the
   * canvas makes the edges darker than the line, and costs the GPU more than anything else in a
   * frame with many points. MAX blending keeps the highest coverage instead, so the composite pass
   * blends each pixel onto the canvas once per trace.
   *
   * @param gl The context.
   * @param rect The rectangle of the lane. The first trace in each cover image clears it there.
   * @param channel The channel of the trace, counted over all cover images.
   */
  private beginCover(gl: WebGL2RenderingContext, rect: PixelRect, channel: number): void {
    /** The colour channel of the trace in its cover image. */
    const colorChannel = channel % COVER_CHANNELS;
    gl.bindFramebuffer(
      gl.FRAMEBUFFER,
      this.coverFramebuffers[Math.floor(channel / COVER_CHANNELS)],
    );
    if (colorChannel === 0) {
      // A scissor limits the clear to the lane, the only part the composite pass reads.
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(rect.left, this.canvas.height - rect.top - rect.height, rect.width, rect.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.SCISSOR_TEST);
    }
    gl.colorMask(colorChannel === 0, colorChannel === 1, colorChannel === 2, colorChannel === 3);
    gl.blendEquation(gl.MAX);
  }

  /**
   * Makes the draw calls write onto the canvas again, with the usual blending.
   *
   * @param gl The context.
   */
  private endCover(gl: WebGL2RenderingContext): void {
    gl.blendEquation(gl.FUNC_ADD);
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /**
   * Lays the traces of a group from the cover images onto the canvas, in the lane of the viewport.
   *
   * @param gl The context.
   * @param count The number of traces in the group. Their colours are in `coverColors`.
   */
  private composite(gl: WebGL2RenderingContext, count: number): void {
    gl.useProgram(this.compositeProgram);
    gl.uniform4fv(this.uCompositeColors, this.coverColors);
    gl.uniform1i(this.uCompositeCount, count);
    // Every image is bound, also one the group does not use: WebGL refuses a draw when a sampler
    // of the program sees a texture of another kind, such as the integer texture of the min/max
    // pass, whether the shader reads it or not.
    for (let image = 0; image < COVER_IMAGES; image++) {
      gl.activeTexture(gl.TEXTURE0 + image);
      gl.bindTexture(gl.TEXTURE_2D, this.coverTextures[image]);
    }
    // The shader reads no attribute, so the draw needs no vertex array.
    gl.bindVertexArray(null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // The loop ends on unit 0, which the rest of the drawing expects to be active.
    for (let image = COVER_IMAGES - 1; image >= 0; image--) {
      gl.activeTexture(gl.TEXTURE0 + image);
      gl.bindTexture(gl.TEXTURE_2D, null);
    }
  }

  /**
   * Makes the buffer of the reduced points hold at least a number of points. It grows only when the
   * plot grows, or when gaps make more points.
   *
   * @param gl The context.
   * @param points The number of points.
   */
  private reserveReducedRoom(gl: WebGL2RenderingContext, points: number): void {
    if (this.reducedRoom >= points) {
      return;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.reducedBuffer);
    // STREAM_DRAW tells the driver that the data is written once and drawn once.
    gl.bufferData(gl.ARRAY_BUFFER, points * BYTES_PER_POINT, gl.STREAM_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this.reducedRoom = points;
  }

  /**
   * Writes the reduced points of one trace on the GPU, from the answers of the min/max pass of this
   * draw, into the buffer of the reduced points.
   *
   * @param gl The context.
   * @param index The place of the trace in the list of traces.
   * @param view The visible x.
   * @returns The number of points, or `null` when the GPU has no answers for the trace. The CPU
   *   points are drawn then.
   */
  private writeGpuPoints(gl: WebGL2RenderingContext, index: number, view: View): number | null {
    /** The answers of the min/max pass. */
    const answers = this.gpuReduction.answers;
    /** The GPU copy of x. */
    const x = this.gpuValues[0];
    /** The GPU copy of the trace's column. */
    const y = this.gpuValues[this.traces[index].column];
    if (answers === null || !answers.firstRow.has(index) || !x || !y) {
      return null;
    }
    this.reserveReducedRoom(gl, 2 * answers.runs);
    return this.gpuReduction.writePoints(
      gl,
      index,
      this.reducedBuffer,
      x,
      y,
      splitFloat(view.xMin - this.columnOrigins[0]),
    );
  }

  /**
   * Draws one trace from its reduced points: the points that the GPU wrote into the buffer in this
   * draw, or else the points that `reduceTraces` wrote on the CPU.
   *
   * @param gl The context.
   * @param index The place of the trace in the list of traces.
   * @param view The visible x.
   * @param range The range of the trace's scale.
   * @param plot The plot area of its lane.
   * @param uniforms Where the visible area goes, in the program of the trace.
   * @param wide Whether the trace is drawn as triangles.
   * @param gpuPoints The number of points the GPU wrote, or `null` to draw the CPU points.
   * @returns The number of points drawn.
   */
  private drawReduced(
    gl: WebGL2RenderingContext,
    index: number,
    view: View,
    range: [number, number],
    plot: PixelRect,
    uniforms: VisibleAreaUniforms,
    wide: boolean,
    gpuPoints: number | null,
  ): number {
    /** The y the points are relative to: the origin of the trace's column. */
    const originY = this.columnOrigins[this.traces[index].column];
    /** The number of points to draw. */
    const count = gpuPoints ?? this.reductions[index].count;
    if (gpuPoints === null) {
      /** The points the CPU wrote. */
      const points = this.reductions[index].points;
      this.reserveReducedRoom(gl, Math.max(2 * plot.width + 4, count));
      // Every trace writes the same small buffer in turn. The GPU finishes one draw call before
      // the next write reaches it, so one buffer serves every trace.
      gl.bindBuffer(gl.ARRAY_BUFFER, this.reducedBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, points, 0, count * 2);
    }
    gl.uniform2f(uniforms.uMin, 0, range[0] - originY);
    gl.uniform2f(uniforms.uMax, view.xMax - view.xMin, range[1] - originY);
    if (wide) {
      // x and y of a point lie side by side, 8 bytes per point: x at byte 0, y at byte 4.
      this.drawWideRun(gl, this.reducedBuffer, 0, this.reducedBuffer, BYTES_PER_VALUE, {
        stride: BYTES_PER_POINT,
        first: 0,
        count,
      });
      return count;
    }
    gl.bindVertexArray(this.reducedVertexArray);
    gl.drawArrays(gl.LINE_STRIP, 0, count);
    gl.bindVertexArray(null);
    return count;
  }

  /**
   * Draws the visible rows of one column, from the buffers that hold every row. Nothing is
   * uploaded. Two binary searches find the visible rows, so a view of a few seconds of a long ring
   * draws only those seconds.
   *
   * @param gl The context.
   * @param column The column of the trace.
   * @param span Where the rows lie in the storage of every column.
   * @param view The visible x.
   * @param range The range of the trace's scale.
   * @param uniforms Where the visible area goes, in the program of the trace.
   * @param halfWidth Half the width in device pixels, or `null` for a plain line.
   * @param plot The plot area of the lane.
   * @returns The number of points drawn.
   */
  private drawEveryRow(
    gl: WebGL2RenderingContext,
    column: number,
    span: RowSpan,
    view: View,
    range: [number, number],
    uniforms: VisibleAreaUniforms,
    halfWidth: number | null,
    plot: PixelRect,
  ): number {
    /** The origin of the uploaded x column. */
    const x0 = this.columnOrigins[0];
    /** The origin of the uploaded trace column. */
    const y0 = this.columnOrigins[column];
    // The visible range, shifted by the same origins as the points. Points outside it fall outside
    // clip space, and the GPU cuts them away.
    gl.uniform2f(uniforms.uMin, view.xMin - x0, range[0] - y0);
    gl.uniform2f(uniforms.uMax, view.xMax - x0, range[1] - y0);
    // A wide line reaches half its width past its points, and its smooth edge one pixel more. So a
    // row that far outside the view can still show, and the search widens the view by that much,
    // in x.
    /** How far a line reaches past its points, in x. */
    const reach = (((halfWidth ?? 0) + 1) * (view.xMax - view.xMin)) / plot.width;
    /** The rows to draw. */
    const { first, end } = rowsToDraw(this.searchX, span, view.xMin - reach, view.xMax + reach);
    /** The runs of slots that the draw calls draw. */
    const runs = slotRuns(span, first, end);
    if (halfWidth !== null) {
      /** The buffer of x, and the buffer of the column. */
      const [xBuffer, yBuffer] = [this.columnBuffers[0], this.columnBuffers[column]];
      for (const run of runs) {
        this.drawWideRun(gl, xBuffer, 0, yBuffer, 0, {
          stride: BYTES_PER_VALUE,
          first: run.slot,
          count: run.count,
        });
      }
      return end - first;
    }
    gl.bindVertexArray(this.columnVertexArrays[column]);
    for (const run of runs) {
      // LINE_STRIP connects each point to the next one, so n points draw n - 1 segments.
      gl.drawArrays(gl.LINE_STRIP, run.slot, run.count);
    }
    gl.bindVertexArray(null);
    return end - first;
  }

  /**
   * Makes the program of a trace the current one, and gives it the colour and, for a wide trace,
   * the width, the lane size, the joins and the antialiasing.
   *
   * @param gl The context.
   * @param color The colour of the trace.
   * @param halfWidth Half the width in device pixels, or `null` for a plain line.
   * @param plot The plot area of the lane.
   * @returns Where the visible area goes, in that program.
   */
  private useTraceProgram(
    gl: WebGL2RenderingContext,
    color: Rgba,
    halfWidth: number | null,
    plot: PixelRect,
  ): VisibleAreaUniforms {
    if (halfWidth === null) {
      gl.useProgram(this.program);
      gl.uniform4f(this.uColor, ...color);
      return { uMin: this.uMin, uMax: this.uMax };
    }
    /** The wide program. */
    const wide = this.wide;
    gl.useProgram(wide.program);
    gl.uniform4f(wide.uColor, ...color);
    gl.uniform2f(wide.uSize, plot.width, plot.height);
    gl.uniform1f(wide.uHalfWidth, halfWidth);
    // A bool uniform is set as an int: 0 is false, 1 is true.
    gl.uniform1i(wide.uRound, this.joins === 'round' ? 1 : 0);
    gl.uniform1i(wide.uAntialias, this.antialias ? 1 : 0);
    return { uMin: wide.uMin, uMax: wide.uMax };
  }

  /**
   * Draws a run of rows as a wide line: one instance of the four corners per segment. Each
   * attribute of a point is pointed at the row where the run starts, because WebGL2 has no way to
   * start the instances at another row.
   *
   * @param gl The context.
   * @param xBuffer The buffer that holds x.
   * @param xOffset The byte of x in the first point of the buffer.
   * @param yBuffer The buffer that holds y.
   * @param yOffset The byte of y in the first point of the buffer.
   * @param run The bytes from one point to the next, the first row and the number of rows.
   */
  private drawWideRun(
    gl: WebGL2RenderingContext,
    xBuffer: WebGLBuffer,
    xOffset: number,
    yBuffer: WebGLBuffer,
    yOffset: number,
    run: { stride: number; first: number; count: number },
  ): void {
    /** The number of segments: one fewer than the rows. */
    const segments = run.count - 1;
    if (segments < 1) {
      return;
    }
    /** The byte where the first point of the run starts. */
    const start = run.first * run.stride;
    gl.bindVertexArray(this.wideVertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, xBuffer);
    gl.vertexAttribPointer(WIDE_X0, 1, gl.FLOAT, false, run.stride, start + xOffset);
    gl.vertexAttribPointer(WIDE_X1, 1, gl.FLOAT, false, run.stride, start + run.stride + xOffset);
    gl.bindBuffer(gl.ARRAY_BUFFER, yBuffer);
    gl.vertexAttribPointer(WIDE_Y0, 1, gl.FLOAT, false, run.stride, start + yOffset);
    gl.vertexAttribPointer(WIDE_Y1, 1, gl.FLOAT, false, run.stride, start + run.stride + yOffset);
    // 4 corners per instance, one instance per segment.
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, segments);
    gl.bindVertexArray(null);
  }

  /**
   * Stops watching the size of the canvas, removes the canvases from the container, cancels a
   * pending frame, frees the GPU resources and releases the WebGL2 context. A page allows only a
   * few live contexts, so a page that opens and closes charts runs out of them unless each chart
   * gives its context back.
   */
  destroy(): void {
    /** The context, or `null` when the chart is already destroyed. */
    const gl = this.gl;
    if (gl === null) {
      return;
    }
    this.resizeObserver.disconnect();
    this.root.remove();
    if (this.shrinkTimer !== null) {
      clearTimeout(this.shrinkTimer);
      this.shrinkTimer = null;
    }
    if (this.statsTimer !== null) {
      clearTimeout(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    if (this.overlayFrame !== null) {
      cancelAnimationFrame(this.overlayFrame);
      this.overlayFrame = null;
    }
    this.prepareColumns(gl, 0);
    this.deleteGpuCopies();
    this.gpuTimer.destroy(gl);
    this.gpuReduction.destroy(gl);
    gl.deleteVertexArray(this.reducedVertexArray);
    gl.deleteBuffer(this.reducedBuffer);
    gl.deleteProgram(this.program);
    gl.deleteVertexArray(this.wideVertexArray);
    gl.deleteBuffer(this.cornerBuffer);
    gl.deleteProgram(this.wide.program);
    this.coverFramebuffers.forEach((framebuffer) => gl.deleteFramebuffer(framebuffer));
    this.coverTextures.forEach((texture) => gl.deleteTexture(texture));
    gl.deleteProgram(this.compositeProgram);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.gl = null;
  }
}
