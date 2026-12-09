// The data model of the demo: the quantities that each simulated drive sends, the traces, scales
// and limits made from them, and the conversions between the fields as typed and the options of
// the chart. Nothing here draws.

import {
  DEFAULT_KEYS,
  fullTickFormat,
  siTickFormat,
  type GlscopeAction,
  type GlscopeLayout,
  type GlscopeLimit,
  type GlscopeScale,
  type GlscopeTrace,
  type TickFormat,
  type ValueFormat,
} from 'glscope';
import {
  DEFAULT_TIMING,
  Generator,
  USED_SETTINGS,
  type GeneratorSettings,
  type Timing,
  type Waveform,
} from './generator.ts';

/**
 * A quantity that each drive of the demo sends, such as its position. Each quantity has its own
 * scale, named after it, with its unit, and its own generator settings.
 */
export interface Quantity {
  name: string;
  unit: string;
  /** The colour of the quantity on the first drive. Each later drive gets a lighter shade. */
  color: string;
  /** The generator settings at start. They are made-up values that look plausible, not data. */
  settings: GeneratorSettings;
}

/** Generator settings with no noise, no spikes and no phase, changed by `change`. */
export function wave(change: Partial<GeneratorSettings>): GeneratorSettings {
  return {
    waveform: 'sine',
    min: -1,
    max: 1,
    periodMs: 1000,
    phaseDeg: 0,
    noise: 0,
    spikeEverySeconds: 0,
    ...change,
  };
}

/**
 * The quantities the demo offers, in this order. The first colours are ocean and red of the
 * Synapticon theme, then colours far from them and from each other. Position is a sine and
 * velocity a sine of the same period, 90° ahead, so velocity follows the slope of position.
 * Torque is a sine of the same period, 180° ahead, so it peaks where position turns around.
 * Current follows torque. Both have noise on top as ripple.
 */
export const QUANTITIES: Quantity[] = [
  {
    name: 'Position',
    unit: 'inc',
    color: '#00849b',
    settings: wave({ min: -1_000_000, max: 1_000_000, periodMs: 2000 }),
  },
  {
    name: 'Velocity',
    unit: 'rpm',
    color: '#e0004d',
    settings: wave({ min: -5000, max: 5000, periodMs: 2000, phaseDeg: 90 }),
  },
  {
    name: 'Torque',
    unit: '‰',
    color: '#2e7d32',
    settings: wave({ min: -3000, max: 3000, periodMs: 2000, phaseDeg: 180, noise: 0.1 }),
  },
  {
    name: 'Current',
    unit: 'mA',
    color: '#f97316',
    settings: wave({ min: -10_000, max: 10_000, periodMs: 2000, phaseDeg: 180, noise: 0.1 }),
  },
  {
    name: 'DC link voltage',
    unit: 'V',
    color: '#6a1b9a',
    settings: wave({ waveform: 'noise', min: 46, max: 50 }),
  },
  {
    name: 'Temperature',
    unit: 'm°C',
    color: '#166fc0',
    settings: wave({
      waveform: 'step response',
      min: 30_000,
      max: 60_000,
      periodMs: 10_000,
    }),
  },
  {
    name: 'Following error',
    unit: 'inc',
    color: '#c9a000',
    settings: wave({ min: -50, max: 50 }),
  },
  {
    name: 'Digital input',
    unit: '',
    color: '#8c072f',
    settings: wave({ waveform: 'square', min: 0, max: 1, periodMs: 3000 }),
  },
];

/**
 * The largest number of drives the demo offers. 8 drives with 8 quantities each make 64 traces,
 * the target of the chart at 1 kHz.
 */
export const MAX_DRIVES = 8;

/** The largest number of quantities the demo offers, and so of scales. */
export const MAX_QUANTITIES = QUANTITIES.length;

/**
 * The name of a scale of the demo: the name of its quantity when the drives share the scales, such
 * as "Velocity", or the drive and the quantity when each drive has its own, such as
 * "Drive 2 Velocity".
 *
 * @param quantity The quantity, as its place in `QUANTITIES`.
 * @param drive The drive, from 0, or `null` for the scale that every drive shares.
 */
export function scaleName(quantity: number, drive: number | null): string {
  /** The name of the quantity. */
  const name = QUANTITIES[quantity].name;
  return drive === null ? name : `Drive ${drive + 1} ${name}`;
}

/** A scale in use: its name and its quantity. */
export interface ScaleEntry {
  name: string;
  /** The quantity, as its place in `QUANTITIES`. */
  quantity: number;
}

/**
 * The scales in use: one per quantity, or with `perDrive` one per drive and quantity, drive by
 * drive, in the order of the traces.
 */
export function scaleEntries(shape: TraceShape, perDrive: boolean): ScaleEntry[] {
  /** The quantities in use. */
  const quantities = Array.from({ length: shape.quantities }, (_, quantity) => quantity);
  if (!perDrive) {
    return quantities.map((quantity) => ({ name: scaleName(quantity, null), quantity }));
  }
  return Array.from({ length: shape.drives }, (_, drive) =>
    quantities.map((quantity) => ({ name: scaleName(quantity, drive), quantity })),
  ).flat();
}

/** How far toward white the last drive shown moves the colour of its quantity. */
export const LAST_DRIVE_LIGHTEN = 0.6;

/**
 * Moves a hex colour of the form `#rrggbb` part of the way toward white.
 *
 * @param amount How far to move, from 0 to 1. 0 returns the colour, 1 returns white.
 */
export function lighten(hex: string, amount: number): string {
  /** The red, green and blue parts, each moved toward 255. */
  const parts = [1, 3, 5].map((start) => {
    const part = parseInt(hex.slice(start, start + 2), 16);
    return Math.round(part + (255 - part) * amount);
  });
  return '#' + parts.map((part) => part.toString(16).padStart(2, '0')).join('');
}

/** The layouts the demo offers, with the label of each. */
export const LAYOUTS: [GlscopeLayout, string][] = [
  ['one', 'One plot'],
  ['group', 'A lane per drive'],
  ['scale', 'A lane per quantity'],
  ['manual', 'A lane per trace'],
];

/** How many drives the demo shows, and how many quantities each drive sends. */
export interface TraceShape {
  drives: number;
  quantities: number;
}

/**
 * The shape when the page opens: 2 drives with position and velocity, 4 traces. Two drives show
 * the phase step and the lighter shade of the second drive, and two quantities show two scales.
 */
export const DEFAULT_SHAPE: TraceShape = { drives: 2, quantities: 2 };

/** The number of traces of a shape: one per drive and quantity. */
export function traceCount(shape: TraceShape): number {
  return shape.drives * shape.quantities;
}

/**
 * The traces of the demo, drive by drive: drive d sends quantities 1 to n, in columns
 * d × n + 1 to d × n + n. The drive is the group of the trace, the quantity its scale, or with
 * `perDrive` the drive and the quantity, and the pair its lane by hand.
 */
export function demoTraces(shape: TraceShape, perDrive: boolean): GlscopeTrace[] {
  return Array.from({ length: traceCount(shape) }, (_, index) => {
    /** The drive of the trace, from 0. */
    const drive = Math.floor(index / shape.quantities);
    /** The quantity of the trace. */
    const quantity = QUANTITIES[index % shape.quantities];
    /** The name of the trace, such as "Drive 2 Velocity". */
    const label = `Drive ${drive + 1} ${quantity.name}`;
    /** The share of the full lightening for this drive: 0 for drive 1, 1 for the last drive. */
    const share = drive / Math.max(1, shape.drives - 1);
    return {
      column: index + 1,
      label,
      color: lighten(quantity.color, LAST_DRIVE_LIGHTEN * share),
      unit: quantity.unit,
      scale: scaleName(index % shape.quantities, perDrive ? drive : null),
      group: `Drive ${drive + 1}`,
      lane: label,
    };
  });
}

/**
 * The look of the hover line, its points and its labels, as the chart options name them. Sizes
 * are in CSS pixels.
 */
export interface HoverStyle {
  lineWidth: number;
  lineDash: number[];
  pointRadius: number;
  labels: boolean;
  labelPadding: number;
  labelHeight: number;
  labelGap: number;
  deltaGap: number;
  valueFormat: string;
}

/** The value formats the demo offers for the hover labels. A page can pass any function. */
export const HOVER_VALUE_FORMATS: Record<string, ValueFormat> = {
  '1 decimal': (value, locale) => (Number(value.toFixed(1)) + 0).toLocaleString(locale),
  'Full number': (value, locale) => value.toLocaleString(locale, { maximumFractionDigits: 20 }),
};

/** One scale as the scale panel holds it: the side, the range as typed, and the axis switch. */
export interface ScaleRow {
  side: 'left' | 'right';
  minText: string;
  maxText: string;
  axis: boolean;
  // 'auto' leaves `grid` unset, so the chart picks: the first scale of a lane draws its grid.
  grid: 'auto' | 'on' | 'off';
  // Whether the range follows the data. The chart then writes each new range into the row.
  auto: boolean;
}

/**
 * The range that fits the data of generator settings: from min to max, widened by the noise and
 * by 5 % on each side, so the line stays off the edge. Spikes are left out: they would squeeze
 * the signal flat.
 *
 * @returns The min and the max, as text for the scale row.
 */
export function fittedRange(settings: GeneratorSettings): { minText: string; maxText: string } {
  const range = settings.max - settings.min;
  const noise = USED_SETTINGS[settings.waveform].includes('noise') ? settings.noise : 0;
  const margin = (noise / 2 + 0.05) * range;
  // toPrecision drops the float noise of the sum, such as 1.1500000000000001.
  const round = (value: number) => String(Number(value.toPrecision(6)));
  return { minText: round(settings.min - margin), maxText: round(settings.max + margin) };
}

/** The scale rows by the name of their scale. */
export type ScaleRows = Record<string, ScaleRow>;

/**
 * The scale rows at start, one per quantity: the range of each fits its quantity, and the sides
 * alternate, so axes appear on both sides.
 */
export const DEFAULT_SCALE_ROWS: ScaleRows = Object.fromEntries(
  QUANTITIES.map((quantity, index) => [
    quantity.name,
    {
      side: index % 2 === 0 ? 'left' : 'right',
      ...fittedRange(quantity.settings),
      axis: true,
      grid: 'auto',
      auto: false,
    } satisfies ScaleRow,
  ]),
);

/**
 * Gives every scale in use a row. A scale of one drive that has none yet starts from the shared
 * scale of its quantity, so a switch to a scale per drive keeps the ranges on screen.
 *
 * @returns The rows, with one for every scale in use.
 */
export function withScaleRows(rows: ScaleRows, entries: ScaleEntry[]): ScaleRows {
  /** The rows, with the missing ones added. */
  const all = { ...rows };
  for (const entry of entries) {
    all[entry.name] ??= { ...rows[scaleName(entry.quantity, null)] };
  }
  return all;
}

/**
 * Turns the rows of the scales in use into scales for the chart.
 *
 * @throws When a range field is empty. The chart checks the rest.
 */
export function toScales(rows: ScaleRows, entries: ScaleEntry[]): Record<string, GlscopeScale> {
  return Object.fromEntries(
    entries.map(({ name }) => {
      /** The row of the scale. */
      const row = rows[name];
      if (row.minText.trim() === '' || row.maxText.trim() === '') {
        throw new Error(`Enter a min and a max for ${name}`);
      }
      return [
        name,
        {
          side: row.side,
          range: [Number(row.minText), Number(row.maxText)],
          axis: row.axis,
          grid: row.grid === 'auto' ? undefined : row.grid === 'on',
          auto: row.auto,
        },
      ];
    }),
  );
}

/** What the generators of every trace use: the settings per quantity, and what they share. */
export interface DataSettings {
  /** The settings of each quantity, in the order of `QUANTITIES`. */
  quantities: GeneratorSettings[];
  timing: Timing;
  /** How much further in phase each drive is than the one before, in degrees. */
  phaseStepDeg: number;
}

/**
 * Makes the rows of every trace up to a time, as columns: x first, then one column per trace, in
 * the order of `demoTraces`. A trace uses the settings of its quantity, shifted in phase by its
 * drive × the phase step.
 *
 * @param generators One generator per trace. They all make the same x.
 * @param shape The drives and quantities of the traces.
 * @param data The settings.
 * @param untilMs The time to make rows up to, in ms.
 */
export function generateColumns(
  generators: Generator[],
  shape: TraceShape,
  data: DataSettings,
  untilMs: number,
): Float64Array[] {
  /** The columns, x first. */
  const columns: Float64Array[] = [];
  generators.forEach((generator, index) => {
    /** The drive of the trace, from 0. */
    const drive = Math.floor(index / shape.quantities);
    /** The settings of the quantity of the trace. */
    const settings = data.quantities[index % shape.quantities];
    const shifted = { ...settings, phaseDeg: settings.phaseDeg + drive * data.phaseStepDeg };
    const { x, y } = generator.generate(shifted, data.timing.sampleRateHz, untilMs);
    if (index === 0) {
      columns.push(x);
    }
    columns.push(y);
  });
  return columns;
}

/** One new generator per trace. */
export function newGenerators(count: number): Generator[] {
  return Array.from({ length: count }, () => new Generator());
}

/** The zoom and pan settings of the chart, as the demo keeps them for a chart built later. */
export interface ViewStyle {
  /** The width after a zoom in, as a share of the width before it. */
  zoomStep: number;
  /** The distance of a pan, as a share of the width. */
  panStep: number;
  /** The smallest width of the x view, in ms. */
  minXSpan: number;
  /** The width after one notch of the mouse wheel toward the screen, as a share of the width. */
  wheelZoomFactor: number;
  /** The width after a Shift drag over the whole plot toward larger values, as a share. */
  dragZoomFactor: number;
  /** The room that Fit y and an auto range leave on each side, as a share of the range. */
  fitMargin: number;
  /** How long the data must fit a smaller range before an auto scale shrinks, in ms. */
  autoShrinkDelay: number;
}

/** The label formats the demo offers for the y axis. A page can pass any function. */
export const Y_FORMATS: Record<string, TickFormat> = {
  'SI prefix': siTickFormat,
  'Full number': fullTickFormat,
};

/** The number fields of the generator panel, in the order of the panel. */
export const GENERATOR_FIELDS = [
  'min',
  'max',
  'periodMs',
  'phaseDeg',
  'noise',
  'spikeEverySeconds',
] as const;

/** The number fields of the generator settings. */
export type GeneratorNumberField = (typeof GENERATOR_FIELDS)[number];

/** The generator settings as typed: the waveform, and every number field as text. */
export type GeneratorTexts = { waveform: Waveform } & Record<GeneratorNumberField, string>;

/** Writes generator settings as text, for the fields of the panel. */
export function toTexts(settings: GeneratorSettings): GeneratorTexts {
  const texts = { waveform: settings.waveform } as GeneratorTexts;
  for (const field of GENERATOR_FIELDS) {
    texts[field] = String(settings[field]);
  }
  return texts;
}

/** Reads generator settings from the text of the panel. An empty field reads as not a number. */
export function fromTexts(texts: GeneratorTexts): GeneratorSettings {
  const settings = { waveform: texts.waveform } as GeneratorSettings;
  for (const field of GENERATOR_FIELDS) {
    settings[field] = texts[field].trim() === '' ? NaN : Number(texts[field]);
  }
  return settings;
}

/** The fields that every trace shares, as typed. */
export interface SharedTexts {
  sampleRateHz: string;
  fixedSeconds: string;
  phaseStepDeg: string;
}

/** The shared fields at start: the default timing, and drive n 45° after drive n − 1. */
export const DEFAULT_SHARED_TEXTS: SharedTexts = {
  sampleRateHz: String(DEFAULT_TIMING.sampleRateHz),
  fixedSeconds: String(DEFAULT_TIMING.fixedSeconds),
  phaseStepDeg: '45',
};

/** The key actions, in the order of the key table. */
export const KEY_ACTIONS = Object.keys(DEFAULT_KEYS) as GlscopeAction[];

/** The key map as text: per action, its key codes separated by commas. */
export function keyTexts(
  keys: Record<GlscopeAction, readonly string[]>,
): Record<GlscopeAction, string> {
  return Object.fromEntries(
    KEY_ACTIONS.map((action) => [action, keys[action].join(', ')]),
  ) as Record<GlscopeAction, string>;
}

/** One limit as the limit panel holds it: every field as typed. */
export interface LimitRow {
  scale: string;
  side: 'upper' | 'lower';
  label: string;
  valueText: string;
  // Empty for the unit of the traces on the scale.
  unit: string;
  // Empty for every lane with the scale.
  group: string;
  // Empty for the limit colour of the theme.
  color: string;
  // Empty for the default width.
  widthText: string;
}

/**
 * The limits at start: the upper and the lower software position limit of every drive, in the group
 * of its traces, so a lane draws only the limits of its own drives. Each drive has other values, so
 * the lanes show that. A drive that the demo does not show draws no limit.
 */
export const DEFAULT_LIMIT_ROWS: LimitRow[] = Array.from({ length: MAX_DRIVES }, (_, drive) => [
  { side: 'upper' as const, valueText: String(900_000 - drive * 50_000) },
  { side: 'lower' as const, valueText: String(-950_000 + drive * 50_000) },
]).flatMap((pair, drive) =>
  pair.map(({ side, valueText }) => ({
    scale: 'Position',
    side,
    label: 'Software position limit',
    valueText,
    unit: '',
    group: `Drive ${drive + 1}`,
    color: '',
    widthText: '',
  })),
);

/**
 * Moves the limits to the scales of a switch between shared scales and a scale per drive. A limit
 * on the shared scale of a quantity, in the group of one drive, goes to the scale of that drive,
 * and back. A limit with no drive group stays on its scale, because it belongs to no single drive.
 */
export function moveLimitScales(rows: LimitRow[], perDrive: boolean): LimitRow[] {
  return rows.map((row) => {
    /** The drive of the group, from 0, or -1 for a group that is not a drive. */
    const drive = Number(/^Drive (\d+)$/.exec(row.group)?.[1] ?? 0) - 1;
    /** The quantity of the scale, whether shared or of one drive. */
    const quantity = QUANTITIES.findIndex(
      (_, index) =>
        row.scale === scaleName(index, null) ||
        (drive >= 0 && row.scale === scaleName(index, drive)),
    );
    if (drive < 0 || quantity < 0) {
      return row;
    }
    return { ...row, scale: scaleName(quantity, perDrive ? drive : null) };
  });
}

/**
 * Turns the limit rows into limits for the chart. An empty field is left out, so the chart takes
 * its default. An empty value reads as not a number, which the chart refuses.
 */
export function toLimits(rows: LimitRow[]): GlscopeLimit[] {
  return rows.map((row) => ({
    scale: row.scale,
    side: row.side,
    value: row.valueText.trim() === '' ? NaN : Number(row.valueText),
    ...(row.label === '' ? {} : { label: row.label }),
    ...(row.unit === '' ? {} : { unit: row.unit }),
    ...(row.group === '' ? {} : { group: row.group }),
    ...(row.color === '' ? {} : { color: row.color }),
    ...(row.widthText.trim() === '' ? {} : { width: Number(row.widthText) }),
  }));
}

/** The look of the limits, as the demo keeps it for a chart built later. */
export interface LimitStyle {
  show: boolean;
  grain: number;
  fadeHeight: number;
  fadeAlpha: number;
}

/** The number fields of the limit look, in the order of the panel. */
export const LIMIT_STYLE_FIELDS = ['grain', 'fadeHeight', 'fadeAlpha'] as const;

/** A number field of the limit look. */
export type LimitStyleField = (typeof LIMIT_STYLE_FIELDS)[number];

/** Returns the text as a finite number of 0 or more, or `undefined` when it is not one. */
export function nonNegativeNumber(text: string): number | undefined {
  const value = Number(text);
  return text.trim() !== '' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Returns the text as a whole number larger than 0, or `undefined` when it is not one. */
export function positiveInteger(text: string): number | undefined {
  const value = Number(text);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * The bytes per row of one data column, from the stores of glscope: the ring or the fixed column
 * (`Float64Array`, 8 bytes) and its GPU buffer (32-bit floats, 4 bytes). With the reduction in use,
 * the min/max tables add 9 bytes per block of 8 rows on the CPU over all levels, and 16 bytes per
 * block on the GPU, and the GPU holds the values once more in a texture (`R32F`, 4 bytes).
 */
const DATA_COLUMN_BYTES = { cpu: 8, gpu: 4, reducedCpu: 8 + 9 / 7, reducedGpu: 4 + 4 + 16 / 7 };

/**
 * The bytes per row of the x column: a data column, plus the search copy of x on the CPU
 * (`Float64Array`, 8 bytes), and with the reduction in use a texture of x on the GPU (`RG32F`, 8
 * bytes) in place of the value texture.
 */
const X_COLUMN_BYTES = { cpu: 16, gpu: 4, reducedCpu: 16 + 9 / 7, reducedGpu: 4 + 8 + 16 / 7 };

/** An estimate of the memory that the data of the chart takes, in bytes. */
export interface MemoryEstimate {
  cpu: number;
  gpu: number;
}

/**
 * Estimates the memory of the data of the chart: the stores of glscope for a number of rows. It
 * leaves out what does not grow with the rows, such as the canvases, and the overhead of the
 * browser and of the driver.
 *
 * @param rows The rows: the capacity for live data, or the rows of fixed data.
 * @param traces The number of data columns, one per trace.
 * @param reduction Whether the reduction is on. It is in use only when a pixel column holds more
 *   rows than the threshold, so the estimate with it is the upper one.
 * @returns The bytes on the CPU and on the GPU.
 */
export function estimateMemory(rows: number, traces: number, reduction: boolean): MemoryEstimate {
  /** The bytes per row of the columns. */
  const perRow = (key: 'cpu' | 'gpu') => {
    /** The key of the bytes, with or without the reduction. */
    const bytes = reduction ? (key === 'cpu' ? 'reducedCpu' : 'reducedGpu') : key;
    return X_COLUMN_BYTES[bytes] + traces * DATA_COLUMN_BYTES[bytes];
  };
  return { cpu: rows * perRow('cpu'), gpu: rows * perRow('gpu') };
}

/** Writes a number of bytes in MB, with one decimal. */
export function megabytes(bytes: number): string {
  return `${(bytes / 1e6).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MB`;
}
