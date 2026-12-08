import { useEffect, useRef, useState } from 'react';
import {
  darkTheme,
  DEFAULT_KEYS,
  fullTickFormat,
  Glscope,
  lightTheme,
  siTickFormat,
  type GlscopeAction,
  type GlscopeCursors,
  type GlscopeDataInfo,
  type GlscopeHover,
  type GlscopeJoins,
  type GlscopeKeys,
  type GlscopeLayout,
  type GlscopeLimit,
  type GlscopeLimitGroups,
  type GlscopeScale,
  type GlscopeTheme,
  type GlscopeTrace,
  type TickFormat,
  type ValueFormat,
} from 'glscope';
import { GlscopeReact, type SettableOption } from 'glscope/react';
import { Button, PageHeader } from '@synapticon/ui';
import {
  checkSettings,
  checkTiming,
  DEFAULT_TIMING,
  Generator,
  USED_SETTINGS,
  WAVEFORMS,
  type GeneratorSettings,
  type Timing,
  type Waveform,
} from './generator.ts';

/**
 * A quantity that each drive of the demo sends, such as its position. Each quantity has its own
 * scale, named after it, with its unit, and its own generator settings.
 */
interface Quantity {
  name: string;
  unit: string;
  /** The colour of the quantity on the first drive. Each later drive gets a lighter shade. */
  color: string;
  /** The generator settings at start. They are made-up values that look plausible, not data. */
  settings: GeneratorSettings;
}

/** Generator settings with no noise, no spikes and no phase, changed by `change`. */
function wave(change: Partial<GeneratorSettings>): GeneratorSettings {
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
 * Synapticon theme, then colours far from them and from each other. Position is a triangle and
 * velocity a square of the same period, so velocity is the slope of position.
 */
const QUANTITIES: Quantity[] = [
  {
    name: 'Position',
    unit: 'inc',
    color: '#00849b',
    settings: wave({ waveform: 'triangle', min: -100_000, max: 100_000, periodMs: 2000 }),
  },
  {
    name: 'Velocity',
    unit: 'rpm',
    color: '#e0004d',
    settings: wave({ waveform: 'square', min: -3000, max: 3000, periodMs: 2000 }),
  },
  {
    name: 'Torque',
    unit: '‰',
    color: '#2e7d32',
    settings: wave({ min: -500, max: 500, periodMs: 500, noise: 0.1 }),
  },
  {
    name: 'Current',
    unit: 'A',
    color: '#f97316',
    settings: wave({ min: -10, max: 10, periodMs: 500, noise: 0.1 }),
  },
  {
    name: 'DC link voltage',
    unit: 'V',
    color: '#6a1b9a',
    settings: wave({ waveform: 'noise', min: 46, max: 50 }),
  },
  {
    name: 'Temperature',
    unit: '°C',
    color: '#166fc0',
    settings: wave({ waveform: 'step response', min: 30, max: 60, periodMs: 10_000 }),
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
const MAX_DRIVES = 8;

/** The largest number of quantities the demo offers, and so of scales. */
const MAX_QUANTITIES = QUANTITIES.length;

/** The name of scale n of the demo, from 0: the name of its quantity. */
function scaleName(index: number): string {
  return QUANTITIES[index].name;
}

/** How far toward white the last of 8 drives moves the colour of its quantity. */
const LAST_DRIVE_LIGHTEN = 0.6;

/**
 * Moves a hex colour of the form `#rrggbb` part of the way toward white.
 *
 * @param amount How far to move, from 0 to 1. 0 returns the colour, 1 returns white.
 */
function lighten(hex: string, amount: number): string {
  /** The red, green and blue parts, each moved toward 255. */
  const parts = [1, 3, 5].map((start) => {
    const part = parseInt(hex.slice(start, start + 2), 16);
    return Math.round(part + (255 - part) * amount);
  });
  return '#' + parts.map((part) => part.toString(16).padStart(2, '0')).join('');
}

/** The layouts the demo offers, with the label of each. */
const LAYOUTS: [GlscopeLayout, string][] = [
  ['one', 'One plot'],
  ['group', 'A lane per drive'],
  ['scale', 'A lane per quantity'],
  ['manual', 'A lane per trace'],
];

/** How many drives the demo shows, and how many quantities each drive sends. */
interface TraceShape {
  drives: number;
  quantities: number;
}

/** The number of traces of a shape: one per drive and quantity. */
function traceCount(shape: TraceShape): number {
  return shape.drives * shape.quantities;
}

/**
 * The traces of the demo, drive by drive: drive d sends quantities 1 to n, in columns
 * d × n + 1 to d × n + n. The drive is the group of the trace, the quantity its scale, and the
 * pair its lane by hand.
 */
function demoTraces(shape: TraceShape): GlscopeTrace[] {
  return Array.from({ length: traceCount(shape) }, (_, index) => {
    /** The drive of the trace, from 0. */
    const drive = Math.floor(index / shape.quantities);
    /** The quantity of the trace. */
    const quantity = QUANTITIES[index % shape.quantities];
    /** The name of the trace, such as "Drive 2 Velocity". */
    const label = `Drive ${drive + 1} ${quantity.name}`;
    return {
      column: index + 1,
      label,
      color: lighten(quantity.color, (LAST_DRIVE_LIGHTEN * drive) / (MAX_DRIVES - 1)),
      unit: quantity.unit,
      scale: quantity.name,
      group: `Drive ${drive + 1}`,
      lane: label,
    };
  });
}

/**
 * The look of the hover line, its points and its labels, as the chart options name them. Sizes
 * are in CSS pixels.
 */
interface HoverStyle {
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
const HOVER_VALUE_FORMATS: Record<string, ValueFormat> = {
  '1 decimal': (value, locale) => (Number(value.toFixed(1)) + 0).toLocaleString(locale),
  'Full number': (value, locale) => value.toLocaleString(locale, { maximumFractionDigits: 20 }),
};

/** One scale as the scale panel holds it: the side, the range as typed, and the axis switch. */
interface ScaleRow {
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
function fittedRange(settings: GeneratorSettings): { minText: string; maxText: string } {
  const range = settings.max - settings.min;
  const noise = USED_SETTINGS[settings.waveform].includes('noise') ? settings.noise : 0;
  const margin = (noise / 2 + 0.05) * range;
  // toPrecision drops the float noise of the sum, such as 1.1500000000000001.
  const round = (value: number) => String(Number(value.toPrecision(6)));
  return { minText: round(settings.min - margin), maxText: round(settings.max + margin) };
}

/**
 * The scale rows at start: the range of each fits its quantity, and the sides alternate, so axes
 * appear on both sides.
 */
const DEFAULT_SCALE_ROWS: ScaleRow[] = QUANTITIES.map((quantity, index) => ({
  side: index % 2 === 0 ? 'left' : 'right',
  ...fittedRange(quantity.settings),
  axis: true,
  grid: 'auto',
  auto: false,
}));

/**
 * Turns the first `count` scale rows into scales for the chart.
 *
 * @throws When a range field is empty. The chart checks the rest.
 */
function toScales(rows: ScaleRow[], count: number): Record<string, GlscopeScale> {
  /** The scales, by name. */
  const scales: Record<string, GlscopeScale> = {};
  rows.slice(0, count).forEach((row, index) => {
    if (row.minText.trim() === '' || row.maxText.trim() === '') {
      throw new Error(`Enter a min and a max for ${scaleName(index)}`);
    }
    scales[scaleName(index)] = {
      side: row.side,
      range: [Number(row.minText), Number(row.maxText)],
      axis: row.axis,
      grid: row.grid === 'auto' ? undefined : row.grid === 'on',
      auto: row.auto,
    };
  });
  return scales;
}

/** What the generators of every trace use: the settings per quantity, and what they share. */
interface DataSettings {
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
function generateColumns(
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
function newGenerators(count: number): Generator[] {
  return Array.from({ length: count }, () => new Generator());
}

// The live generator runs on a timer, the way WebSocket messages arrive, and not in a frame of
// the browser. Each tick sends every row that is due by then.
const TICK_MS = 10;

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

// Every control on a row has this height, so a button and an input line up.
const CONTROL = 'h-[38px] inline-flex items-center justify-center';
const INPUT = 'h-[38px] w-[128px] border border-grey-700 bg-transparent px-3 text-sm';
// The hex field beside a colour picker: narrower, in a fixed-width font.
const HEX_INPUT = 'h-[38px] w-[104px] border border-grey-700 bg-transparent px-2 font-mono text-sm';

/** A number input with a label above it. */
function NumberField({
  label,
  value,
  min = 1,
  onChange,
  onCommit,
}: {
  label: string;
  value: string;
  /** The lowest value the arrows of the field go to. */
  min?: number;
  onChange: (value: string) => void;
  onCommit?: () => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-grey-600">
      {label}
      <input
        type="number"
        min={min}
        className={INPUT}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onCommit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            onCommit?.();
          }
        }}
      />
    </label>
  );
}

/**
 * How often the info line reads the chart, in ms. Often enough to follow, rare enough for React.
 */
const INFO_MS = 250;

/**
 * Gives a language that `toLocaleString` takes: the one typed, or `undefined`, the language of the
 * browser, when the typed one is not a valid language tag. The chart shows its own message for a
 * bad one, and the readouts of the demo go on in the language of the browser.
 */
function validLocale(locale: string | undefined): string | undefined {
  try {
    Intl.getCanonicalLocales(locale);
    return locale;
  } catch {
    return undefined;
  }
}

/** Writes a number with a separator between thousands, such as 47,213 in English. */
function count(value: number, locale: string | undefined): string {
  return value.toLocaleString(locale);
}

/** Writes an x, which is a time in ms, in seconds with 3 decimals, as the chart writes x. */
function seconds(x: number, locale: string | undefined): string {
  return `${(x / 1000).toLocaleString(locale, { minimumFractionDigits: 3, maximumFractionDigits: 3 })} s`;
}

/** What the info line shows: what the chart reports, and how many rows the demo sent. */
interface Info extends GlscopeDataInfo {
  sent: number;
}

/** The zoom and pan settings of the chart, as the demo keeps them for a chart built later. */
interface ViewStyle {
  /** The width after a zoom in, as a share of the width before it. */
  zoomStep: number;
  /** The distance of a pan, as a share of the width. */
  panStep: number;
  /** The smallest width of the x view, in ms. */
  minXSpan: number;
  /** The width after one notch of the mouse wheel toward the screen, as a share of the width. */
  wheelZoomFactor: number;
  /** How long the data must fit a smaller range before an auto scale shrinks, in ms. */
  autoShrinkDelay: number;
}

/** The info line under the controls. */
function InfoLine({ info, locale }: { info: Info | null; locale: string | undefined }) {
  if (info === null) {
    return <p className="text-sm text-grey-600">No chart</p>;
  }
  if (info.firstX === undefined || info.lastX === undefined) {
    return <p className="text-sm text-grey-600">Empty</p>;
  }
  const range = `x from ${seconds(info.firstX, locale)} to ${seconds(info.lastX, locale)}`;
  // Whether the view follows the newest data, stays where a zoom or a pan left it, or is paused.
  const view = info.paused
    ? `paused, ${count(info.pendingRows, locale)} rows collected`
    : info.following
      ? 'following'
      : 'stopped';
  // What the last draw did: how many rows were visible, and how many points the GPU drew.
  const drawn = (
    <>
      {count(info.visibleRows, locale)} visible rows · {count(info.drawnPoints, locale)} points
      drawn, {info.reduced ? 'min and max per pixel column' : 'every row'}
    </>
  );
  if (!info.live) {
    return (
      <div className="text-sm text-grey-600">
        <p>
          Fixed · {count(info.rows, locale)} rows · {range} · {view}
        </p>
        <p>{drawn}</p>
      </div>
    );
  }
  const share = Math.round((100 * info.rows) / info.capacity);
  // The rows that the ring or the pause no longer holds.
  const dropped = info.sent - info.rows - info.pendingRows;
  return (
    <div className="text-sm text-grey-600">
      <p>
        Live · {count(info.rows, locale)} of {count(info.capacity, locale)} rows ({share} %) ·{' '}
        {range} · {count(info.sent, locale)} rows sent, {count(dropped, locale)} dropped · {view}
      </p>
      <p>{drawn}</p>
    </div>
  );
}

/** Writes a value of the hover report, with at most 3 decimals. */
function hoverValue(value: number, locale: string | undefined): string {
  return value.toLocaleString(locale, { maximumFractionDigits: 3 });
}

/** The values of the row under the mouse, from the hover event of the chart. */
function HoverLine({ hover, locale }: { hover: GlscopeHover | null; locale: string | undefined }) {
  if (hover === null) {
    return <p className="text-sm text-grey-600">Hover: no row under the mouse</p>;
  }
  /** Each trace as "label value unit", or "label –" without a value. */
  const traces = hover.traces.map(({ label, unit, value }) =>
    value === null ? `${label} –` : `${label} ${hoverValue(value, locale)} ${unit ?? ''}`.trim(),
  );
  return (
    <p className="text-sm text-grey-600">
      Hover: x {seconds(hover.x, locale)} · row {count(hover.row, locale)} · {traces.join(' · ')}
    </p>
  );
}

/** Writes a cursor value, or a dash for none. */
function cursorValue(value: number | null, locale: string | undefined): string {
  return value === null ? '–' : hoverValue(value, locale);
}

/** Turns an x in ms into seconds, or keeps `null`. */
function toSeconds(x: number | null): number | null {
  return x === null ? null : x / 1000;
}

/**
 * The cursor report of the chart as a table: one row per trace with its value at A, at B and the
 * difference, and a row for x.
 */
function CursorTable({
  cursors,
  locale,
}: {
  cursors: GlscopeCursors | null;
  locale: string | undefined;
}) {
  if (cursors === null || (cursors.a === null && cursors.b === null)) {
    return <p className="text-sm text-grey-600">Cursors: click the plot to place A, then B</p>;
  }
  /** One table row: a name, the value at A, at B, and B − A. */
  const rows: [string, number | null, number | null, number | null][] = [
    // x in seconds, as the chart writes it.
    [
      'x (s)',
      toSeconds(cursors.a?.x ?? null),
      toSeconds(cursors.b?.x ?? null),
      toSeconds(cursors.dx),
    ],
    ...cursors.traces.map(
      ({ label, unit, a, b, delta }) =>
        [`${label}${unit ? ` (${unit})` : ''}`, a, b, delta] as [
          string,
          number | null,
          number | null,
          number | null,
        ],
    ),
  ];
  return (
    <table className="w-fit text-sm">
      <thead>
        <tr className="text-left text-xs text-grey-600">
          <th className="p-1 pr-6 font-normal" />
          <th className="p-1 pr-6 font-normal">A</th>
          <th className="p-1 pr-6 font-normal">B</th>
          <th className="p-1 pr-6 font-normal">B − A</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, a, b, delta]) => (
          <tr key={name}>
            <td className="p-1 pr-6">{name}</td>
            <td className="p-1 pr-6 text-right font-mono">{cursorValue(a, locale)}</td>
            <td className="p-1 pr-6 text-right font-mono">{cursorValue(b, locale)}</td>
            <td className="p-1 pr-6 text-right font-mono">{cursorValue(delta, locale)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The colour fields of a theme, with the label the theme panel shows for each. */
const COLOR_FIELDS = [
  ['plotBackground', 'Plot background'],
  ['grid', 'Grid'],
  ['border', 'Border'],
  ['axisText', 'Axis text'],
  ['hoverLine', 'Hover line'],
  ['cursorA', 'Cursor A'],
  ['cursorB', 'Cursor B'],
  ['cursorSpan', 'Cursor span'],
  ['selection', 'Selection'],
  ['limit', 'Limit'],
  ['labelBackground', 'Label background'],
] as const;

/** Writes a hex colour in its long form, `#rrggbb` or `#rrggbbaa`. */
function longHex(hex: string): string {
  if (hex.length === 4 || hex.length === 5) {
    return '#' + [...hex.slice(1)].map((digit) => digit + digit).join('');
  }
  return hex;
}

/**
 * One colour of the theme: a colour picker and the hex text beside it. A colour picker knows no
 * alpha, so a change in the picker keeps the alpha of the colour as it was. The text takes any hex
 * form, alpha included.
 */
function ColorField({
  label,
  value,
  fallback,
  onChange,
}: {
  label: string;
  value: string;
  /** The colour the picker shows while the text is empty, and the hint in the empty text. */
  fallback?: string;
  onChange: (value: string) => void;
}) {
  const long = longHex(value === '' && fallback !== undefined ? fallback : value);
  return (
    <label className="flex flex-col gap-1 text-xs text-grey-600">
      {label}
      <span className="flex gap-1">
        <input
          type="color"
          className="h-[38px] w-[38px] cursor-pointer border border-grey-700 bg-transparent"
          value={long.slice(0, 7)}
          onChange={(event) => onChange(event.target.value + long.slice(7))}
        />
        <input
          type="text"
          className={HEX_INPUT}
          value={value}
          placeholder={fallback === undefined ? undefined : 'theme'}
          onChange={(event) => onChange(event.target.value)}
        />
      </span>
    </label>
  );
}

/** The theme panel: every value of the active theme, and a reset to the built-in values. */
function ThemePanel({
  name,
  theme,
  error,
  onChange,
  onReset,
}: {
  name: string;
  theme: GlscopeTheme;
  error: string | null;
  onChange: (theme: GlscopeTheme) => void;
  onReset: () => void;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-display text-sm uppercase">Theme: {name}</h3>
      <div className="flex flex-wrap items-end gap-3">
        {COLOR_FIELDS.map(([field, label]) => (
          <ColorField
            key={field}
            label={label}
            value={theme[field]}
            onChange={(value) => onChange({ ...theme, [field]: value })}
          />
        ))}
        <label className="flex flex-col gap-1 text-xs text-grey-600">
          Boost
          <input
            type="number"
            min={-1}
            max={1}
            step={0.05}
            className={INPUT}
            value={theme.boost}
            onChange={(event) => onChange({ ...theme, boost: Number(event.target.value) })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-grey-600">
          Scale grid fade
          <input
            type="number"
            min={0}
            max={1}
            step={0.05}
            className={INPUT}
            value={theme.scaleGridFade}
            onChange={(event) => onChange({ ...theme, scaleGridFade: Number(event.target.value) })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-grey-600">
          Font family
          <input
            type="text"
            className={INPUT}
            value={theme.fontFamily}
            onChange={(event) => onChange({ ...theme, fontFamily: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-grey-600">
          Font size (px)
          <input
            type="number"
            min={1}
            className={INPUT}
            value={theme.fontSize}
            onChange={(event) => onChange({ ...theme, fontSize: Number(event.target.value) })}
          />
        </label>
        <Button className={CONTROL} onClick={onReset}>
          Reset {name}
        </Button>
      </div>
      {/* The chart refuses a bad value and keeps the theme it had. The message says why. */}
      {error !== null && <p className="text-sm text-status-bad">{error}</p>}
    </section>
  );
}

/** The label formats the demo offers for the y axis. A page can pass any function. */
const Y_FORMATS: Record<string, TickFormat> = {
  'SI prefix': siTickFormat,
  'Full number': fullTickFormat,
};

/** A text input for any number, with a label above it. */
function ValueField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-grey-600">
      {label}
      <input
        type="text"
        inputMode="decimal"
        className={INPUT}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/** The number fields of the generator panel, with the label the panel shows for each. */
const GENERATOR_FIELDS = [
  ['min', 'Min'],
  ['max', 'Max'],
  ['periodMs', 'Period (ms)'],
  ['phaseDeg', 'Phase (°)'],
  ['noise', 'Noise (share of range)'],
  ['spikeEverySeconds', 'Spike interval (s)'],
] as const;

/** The number fields of the generator settings. */
type GeneratorNumberField = (typeof GENERATOR_FIELDS)[number][0];

/** The generator settings as typed: the waveform, and every number field as text. */
type GeneratorTexts = { waveform: Waveform } & Record<GeneratorNumberField, string>;

/** Writes generator settings as text, for the fields of the panel. */
function toTexts(settings: GeneratorSettings): GeneratorTexts {
  const texts = { waveform: settings.waveform } as GeneratorTexts;
  for (const [field] of GENERATOR_FIELDS) {
    texts[field] = String(settings[field]);
  }
  return texts;
}

/** Reads generator settings from the text of the panel. An empty field reads as not a number. */
function fromTexts(texts: GeneratorTexts): GeneratorSettings {
  const settings = { waveform: texts.waveform } as GeneratorSettings;
  for (const [field] of GENERATOR_FIELDS) {
    settings[field] = texts[field].trim() === '' ? NaN : Number(texts[field]);
  }
  return settings;
}

/** The fields that every trace shares, as typed. */
interface SharedTexts {
  sampleRateHz: string;
  fixedSeconds: string;
  phaseStepDeg: string;
}

/** The shared fields at start: the default timing, and drive n 45° after drive n − 1. */
const DEFAULT_SHARED_TEXTS: SharedTexts = {
  sampleRateHz: String(DEFAULT_TIMING.sampleRateHz),
  fixedSeconds: String(DEFAULT_TIMING.fixedSeconds),
  phaseStepDeg: '45',
};

/**
 * The generator panel: the fields that every trace shares, then the quantity to edit, its
 * waveform and the numbers that shape it, and a button that fits every scale to its data.
 */
function GeneratorPanel({
  shared,
  quantity,
  texts,
  sharedError,
  error,
  onSharedChange,
  onQuantityChange,
  onChange,
  onFitY,
}: {
  shared: SharedTexts;
  /** The quantity the panel edits, as its place in `QUANTITIES`. */
  quantity: number;
  texts: GeneratorTexts;
  sharedError: string | null;
  error: string | null;
  onSharedChange: (shared: SharedTexts) => void;
  onQuantityChange: (quantity: number) => void;
  onChange: (texts: GeneratorTexts) => void;
  onFitY: () => void;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="font-display text-sm uppercase">Data</h3>
      <div className="flex flex-wrap items-end gap-3">
        <ValueField
          label="Sample rate (Hz)"
          value={shared.sampleRateHz}
          onChange={(value) => onSharedChange({ ...shared, sampleRateHz: value })}
        />
        <ValueField
          label="Fixed duration (s)"
          value={shared.fixedSeconds}
          onChange={(value) => onSharedChange({ ...shared, fixedSeconds: value })}
        />
        <ValueField
          label="Phase step per drive (°)"
          value={shared.phaseStepDeg}
          onChange={(value) => onSharedChange({ ...shared, phaseStepDeg: value })}
        />
        <Button className={CONTROL} onClick={onFitY}>
          Fit y ranges to data
        </Button>
      </div>
      {/* A bad value keeps the shared settings as they were. The message says why. */}
      {sharedError !== null && <p className="text-sm text-status-bad">{sharedError}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-grey-600">
          Quantity
          <select
            className={`${INPUT} w-[168px]`}
            value={quantity}
            onChange={(event) => onQuantityChange(Number(event.target.value))}
          >
            {QUANTITIES.map((item, index) => (
              <option key={item.name} value={index}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-grey-600">
          Waveform
          <select
            className={INPUT}
            value={texts.waveform}
            onChange={(event) => onChange({ ...texts, waveform: event.target.value as Waveform })}
          >
            {WAVEFORMS.map((waveform) => (
              <option key={waveform}>{waveform}</option>
            ))}
          </select>
        </label>
        {GENERATOR_FIELDS.filter(([field]) => USED_SETTINGS[texts.waveform].includes(field)).map(
          ([field, label]) => (
            <ValueField
              key={field}
              label={label}
              value={texts[field]}
              onChange={(value) => onChange({ ...texts, [field]: value })}
            />
          ),
        )}
      </div>
      {/* A bad value keeps the settings of the quantity as they were. The message says why. */}
      {error !== null && <p className="text-sm text-status-bad">{error}</p>}
    </section>
  );
}

/** A text input inside a table cell, with no label. */
const CELL_INPUT = 'h-[38px] w-full border border-grey-700 bg-transparent px-2 text-sm';

/** The key actions, in the order of the key table. */
const KEY_ACTIONS = Object.keys(DEFAULT_KEYS) as GlscopeAction[];

/** The key map as text: per action, its key codes separated by commas. */
function keyTexts(keys: Record<GlscopeAction, readonly string[]>): Record<GlscopeAction, string> {
  return Object.fromEntries(
    KEY_ACTIONS.map((action) => [action, keys[action].join(', ')]),
  ) as Record<GlscopeAction, string>;
}

/**
 * The key table: one field per action, with its key codes separated by commas. An empty field
 * turns the action off. Folded at start.
 */
function KeyTable({
  texts,
  error,
  onChange,
}: {
  texts: Record<GlscopeAction, string>;
  error: string | null;
  onChange: (action: GlscopeAction, text: string) => void;
}) {
  return (
    <details className="flex flex-col gap-3">
      <summary className="cursor-pointer font-display text-sm uppercase">Keys</summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        {KEY_ACTIONS.map((action) => (
          <ValueField
            key={action}
            label={action}
            value={texts[action]}
            onChange={(text) => onChange(action, text)}
          />
        ))}
      </div>
      {error !== null && <p className="text-sm text-status-bad">{error}</p>}
    </details>
  );
}

/** One limit as the limit panel holds it: every field as typed. */
interface LimitRow {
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
const DEFAULT_LIMIT_ROWS: LimitRow[] = Array.from({ length: MAX_DRIVES }, (_, drive) => [
  { side: 'upper' as const, valueText: String(90000 - drive * 5000) },
  { side: 'lower' as const, valueText: String(-95000 + drive * 5000) },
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
 * Turns the limit rows into limits for the chart. An empty field is left out, so the chart takes
 * its default. An empty value reads as not a number, which the chart refuses.
 */
function toLimits(rows: LimitRow[]): GlscopeLimit[] {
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
interface LimitStyle {
  show: boolean;
  grain: number;
  fadeHeight: number;
  fadeAlpha: number;
}

/** The number fields of the limit look, with the label the panel shows for each. */
const LIMIT_STYLE_FIELDS = [
  ['grain', 'Grain (0 to 1)'],
  ['fadeHeight', 'Fade height (CSS px)'],
  ['fadeAlpha', 'Fade alpha (0 to 1)'],
] as const;

/** A number field of the limit look. */
type LimitStyleField = (typeof LIMIT_STYLE_FIELDS)[number][0];

/**
 * The limit panel: the switch and the look of the limits, then one row per limit, to change it or
 * to remove it, and a button to add one. Open at start, because the list is short.
 */
function LimitPanel({
  rows,
  scales,
  themeLimit,
  show,
  groups,
  styleTexts,
  error,
  onRowsChange,
  onShowChange,
  onGroupsChange,
  onStyleChange,
}: {
  rows: LimitRow[];
  /** The names of the scales in use. */
  scales: string[];
  /** The limit colour of the theme, which a row without a colour of its own takes. */
  themeLimit: string;
  show: boolean;
  /** When a label names the group of its limit. */
  groups: GlscopeLimitGroups;
  styleTexts: Record<LimitStyleField, string>;
  error: string | null;
  onRowsChange: (rows: LimitRow[]) => void;
  onShowChange: (show: boolean) => void;
  onGroupsChange: (groups: GlscopeLimitGroups) => void;
  onStyleChange: (field: LimitStyleField, text: string) => void;
}) {
  /** Changes one field of the limit in row `row`. */
  function edit(row: number, change: Partial<LimitRow>) {
    onRowsChange(rows.map((limit, index) => (index === row ? { ...limit, ...change } : limit)));
  }

  /** A text cell for one field of a limit. */
  function textCell(row: number, field: 'label' | 'valueText' | 'unit' | 'group' | 'widthText') {
    return (
      <td className="p-1">
        <input
          type="text"
          className={CELL_INPUT}
          value={rows[row][field]}
          onChange={(event) => edit(row, { [field]: event.target.value })}
        />
      </td>
    );
  }

  return (
    <details open className="flex flex-col gap-3">
      <summary className="cursor-pointer font-display text-sm uppercase">
        Limits ({rows.length})
      </summary>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex h-[38px] items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={show}
            onChange={(event) => onShowChange(event.target.checked)}
          />
          Show limits
        </label>
        <label className="flex flex-col gap-1 text-xs text-grey-600">
          Group in label
          <select
            className={`${INPUT} w-[240px]`}
            value={groups}
            onChange={(event) => onGroupsChange(event.target.value as GlscopeLimitGroups)}
          >
            <option value="auto">Auto: in a lane of several groups</option>
            <option value="always">Always</option>
            <option value="never">Never</option>
          </select>
        </label>
        {LIMIT_STYLE_FIELDS.map(([field, label]) => (
          <ValueField
            key={field}
            label={label}
            value={styleTexts[field]}
            onChange={(text) => onStyleChange(field, text)}
          />
        ))}
      </div>
      <table className="mt-3 text-sm">
        <thead>
          <tr className="text-left text-xs text-grey-600">
            <th className="p-1 font-normal">Scale</th>
            <th className="p-1 font-normal">Side</th>
            <th className="p-1 font-normal">Label</th>
            <th className="p-1 font-normal">Value</th>
            <th className="p-1 font-normal">Unit</th>
            <th className="p-1 font-normal">Group</th>
            <th className="p-1 font-normal">Colour</th>
            <th className="p-1 font-normal">Width (CSS px)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((limit, row) => (
            <tr key={row}>
              <td className="p-1">
                <select
                  className={`${CELL_INPUT} min-w-[168px]`}
                  value={limit.scale}
                  onChange={(event) => edit(row, { scale: event.target.value })}
                >
                  {/* A scale that is no longer in use stays in the list, so the row keeps it. */}
                  {[...new Set([...scales, limit.scale])].map((scale) => (
                    <option key={scale}>{scale}</option>
                  ))}
                </select>
              </td>
              <td className="p-1">
                <select
                  className={CELL_INPUT}
                  value={limit.side}
                  onChange={(event) => edit(row, { side: event.target.value as 'upper' | 'lower' })}
                >
                  <option>upper</option>
                  <option>lower</option>
                </select>
              </td>
              {textCell(row, 'label')}
              {textCell(row, 'valueText')}
              {textCell(row, 'unit')}
              {textCell(row, 'group')}
              <td className="p-1">
                <ColorField
                  label=""
                  value={limit.color}
                  fallback={themeLimit}
                  onChange={(color) => edit(row, { color })}
                />
              </td>
              {textCell(row, 'widthText')}
              <td className="p-1">
                <Button
                  className={CONTROL}
                  onClick={() => onRowsChange(rows.filter((_, index) => index !== row))}
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex items-end gap-3">
        <Button
          className={CONTROL}
          onClick={() =>
            onRowsChange([
              ...rows,
              {
                scale: scales[0],
                side: 'upper',
                label: 'Limit',
                valueText: '0',
                unit: '',
                group: '',
                color: '',
                widthText: '',
              },
            ])
          }
        >
          Add limit
        </Button>
      </div>
      {/* The chart refuses a bad limit and keeps its limits. The message says why. */}
      {error !== null && <p className="mt-3 text-sm text-status-bad">{error}</p>}
    </details>
  );
}

/**
 * The trace list: one row per trace, to change its label, colour, width, unit, scale, group and
 * lane, or
 * to remove it, and a row to add a trace for any data column. Folded at start, because 64 rows are
 * long.
 */
function TraceList({
  traces,
  shape,
  error,
  onChange,
}: {
  traces: GlscopeTrace[];
  /** The drives and quantities, which give the data columns and the scales in use. */
  shape: TraceShape;
  error: string | null;
  onChange: (traces: GlscopeTrace[]) => void;
}) {
  // The data column the add button adds a trace for.
  const [addColumn, setAddColumn] = useState(1);
  /** The trace each data column has at start, from column 1. */
  const defaults = demoTraces(shape);
  /** The names of the scales in use. */
  const scales = QUANTITIES.slice(0, shape.quantities).map((quantity) => quantity.name);

  /** Changes one field of the trace in row `row`. */
  function edit(row: number, change: Partial<GlscopeTrace>) {
    onChange(traces.map((trace, index) => (index === row ? { ...trace, ...change } : trace)));
  }

  /** A text cell for one field of a trace. */
  function textCell(row: number, field: 'label' | 'unit' | 'group' | 'lane') {
    return (
      <td className="p-1">
        <input
          type="text"
          className={CELL_INPUT}
          value={traces[row][field] ?? ''}
          onChange={(event) => edit(row, { [field]: event.target.value })}
        />
      </td>
    );
  }

  return (
    <details className="flex flex-col gap-3">
      <summary className="cursor-pointer font-display text-sm uppercase">
        Traces ({traces.length})
      </summary>
      <table className="mt-3 text-sm">
        <thead>
          <tr className="text-left text-xs text-grey-600">
            <th className="p-1 font-normal">Column</th>
            <th className="p-1 font-normal">Label</th>
            <th className="p-1 font-normal">Colour</th>
            <th className="p-1 font-normal">Width (CSS px)</th>
            <th className="p-1 font-normal">Unit</th>
            <th className="p-1 font-normal">Scale</th>
            <th className="p-1 font-normal">Group</th>
            <th className="p-1 font-normal">Lane</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {traces.map((trace, row) => (
            <tr key={row}>
              <td className="p-1">{trace.column}</td>
              {textCell(row, 'label')}
              <td className="p-1">
                <ColorField
                  label=""
                  value={trace.color}
                  onChange={(color) => edit(row, { color })}
                />
              </td>
              <td className="p-1">
                {/* An empty field leaves the width unset, which is 1. */}
                <input
                  type="number"
                  step={0.5}
                  className={`${CELL_INPUT} w-[96px]`}
                  value={trace.width ?? ''}
                  placeholder="1"
                  onChange={(event) =>
                    edit(row, {
                      width: event.target.value === '' ? undefined : Number(event.target.value),
                    })
                  }
                />
              </td>
              {textCell(row, 'unit')}
              <td className="p-1">
                <select
                  className={`${CELL_INPUT} min-w-[168px]`}
                  value={trace.scale}
                  onChange={(event) => edit(row, { scale: event.target.value })}
                >
                  {scales.map((scale) => (
                    <option key={scale}>{scale}</option>
                  ))}
                </select>
              </td>
              {textCell(row, 'group')}
              {textCell(row, 'lane')}
              <td className="p-1">
                <Button
                  className={CONTROL}
                  onClick={() => onChange(traces.filter((_, index) => index !== row))}
                >
                  Remove
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex items-end gap-3">
        <label className="flex flex-col gap-1 text-xs text-grey-600">
          Data column
          <select
            className={`${INPUT} w-[240px]`}
            value={addColumn}
            onChange={(event) => setAddColumn(Number(event.target.value))}
          >
            {defaults.map((trace) => (
              <option key={trace.column} value={trace.column}>
                {trace.column}: {trace.label}
              </option>
            ))}
          </select>
        </label>
        <Button
          className={CONTROL}
          onClick={() => onChange([...traces, defaults[Math.min(addColumn, defaults.length) - 1]])}
        >
          Add trace
        </Button>
      </div>
      {/* The chart refuses a bad value and keeps its traces. The message says why. */}
      {error !== null && <p className="mt-3 text-sm text-status-bad">{error}</p>}
    </details>
  );
}

/** Returns the text as a finite number of 0 or more, or `undefined` when it is not one. */
function nonNegativeNumber(text: string): number | undefined {
  const value = Number(text);
  return text.trim() !== '' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Returns the text as a whole number larger than 0, or `undefined` when it is not one. */
function positiveInteger(text: string): number | undefined {
  const value = Number(text);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

export default function App() {
  const [dark, setDark] = useState(darkQuery.matches);
  const [running, setRunning] = useState(false);
  // The chart, from the ref of GlscopeReact, for its methods such as append and clear.
  const scopeRef = useRef<Glscope | null>(null);
  // The number of rows sent to the chart since live data started.
  const sentRef = useRef(0);
  // The live generator. It remembers the time of its next row, so Stop and Run go on without a gap.
  const generatorsRef = useRef(newGenerators(1));
  // The page time at which the generators' time 0 lies. Run and every restart set it.
  const startRef = useRef(0);
  // The numbers of drives and quantities as typed, the shape they make, and the traces of the
  // chart.
  const [driveCountText, setDriveCountText] = useState('1');
  const [quantityCountText, setQuantityCountText] = useState('1');
  const shapeRef = useRef<TraceShape>({ drives: 1, quantities: 1 });
  // The traces of the list as typed, which go to the chart. A bad value in the list keeps the
  // chart's traces.
  const [listTraces, setListTraces] = useState(() => demoTraces(shapeRef.current));
  const [traceError, setTraceError] = useState<string | null>(null);
  const [layout, setLayout] = useState<GlscopeLayout>('one');
  // The lane gap as typed, and the last valid gap.
  const [laneGapText, setLaneGapText] = useState('12');
  const [laneGap, setLaneGap] = useState(12);
  // The hover fields as typed, the hover style for the chart, and the message of a bad value.
  const [hoverTexts, setHoverTexts] = useState({
    lineWidth: '1',
    lineDash: '4, 3',
    pointRadius: '3.5',
    labelPadding: '4',
    labelHeight: '16',
    labelGap: '8',
    deltaGap: '12',
  });
  const [hoverStyle, setHoverStyle] = useState<HoverStyle>({
    lineWidth: 1,
    lineDash: [4, 3],
    pointRadius: 3.5,
    labels: true,
    labelPadding: 4,
    labelHeight: 16,
    labelGap: 8,
    deltaGap: 12,
    valueFormat: '1 decimal',
  });
  const [hoverLabels, setHoverLabels] = useState(true);
  const [hoverValueFormat, setHoverValueFormat] = useState('1 decimal');
  const [hoverError, setHoverError] = useState<string | null>(null);
  // The generator settings of each quantity and the shared fields, as typed, the quantity the
  // panel edits, and the last good settings, which the live timer reads.
  const [generatorTexts, setGeneratorTexts] = useState(() =>
    QUANTITIES.map((quantity) => toTexts(quantity.settings)),
  );
  const [sharedTexts, setSharedTexts] = useState(DEFAULT_SHARED_TEXTS);
  const [editedQuantity, setEditedQuantity] = useState(0);
  const dataRef = useRef<DataSettings>({
    quantities: QUANTITIES.map((quantity) => quantity.settings),
    timing: DEFAULT_TIMING,
    phaseStepDeg: Number(DEFAULT_SHARED_TEXTS.phaseStepDeg),
  });
  const [generatorError, setGeneratorError] = useState<string | null>(null);
  const [sharedError, setSharedError] = useState<string | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  // The newest hover report of the chart, and the copy the page shows.
  const hoverReportRef = useRef<GlscopeHover | null>(null);
  const [hoverReport, setHoverReport] = useState<GlscopeHover | null>(null);
  // The last cursor report of the chart. Cursors change on a click, so the page shows each report.
  const [cursorReport, setCursorReport] = useState<GlscopeCursors | null>(null);
  // The cursor fields as typed, the values for the chart, and the message of a bad value.
  const [cursorTexts, setCursorTexts] = useState({
    lineWidth: '1',
    clickDistance: '4',
    grabDistance: '5',
  });
  const [cursorStyle, setCursorStyle] = useState({
    lineWidth: 1,
    clickDistance: 4,
    grabDistance: 5,
  });
  const [cursorShade, setCursorShade] = useState(true);
  const [cursorError, setCursorError] = useState<string | null>(null);
  // The view fields as typed, the values for the chart, and the message of a bad value.
  const [viewTexts, setViewTexts] = useState({
    zoomStep: '0.8',
    panStep: '0.1',
    minXSpan: '1',
    wheelZoomFactor: '0.9',
    autoShrinkDelay: '1000',
  });
  const [viewStyle, setViewStyle] = useState<ViewStyle>({
    zoomStep: 0.8,
    panStep: 0.1,
    minXSpan: 1,
    wheelZoomFactor: 0.9,
    autoShrinkDelay: 1000,
  });
  const [viewError, setViewError] = useState<string | null>(null);
  // The limits as typed, the limits for the chart, and the message of a bad limit.
  const [limitRows, setLimitRows] = useState(DEFAULT_LIMIT_ROWS);
  const [limits, setLimits] = useState(() => toLimits(DEFAULT_LIMIT_ROWS));
  const [limitError, setLimitError] = useState<string | null>(null);
  // The look of the limits as typed, and the values for the chart.
  const [showLimits, setShowLimits] = useState(true);
  // When a limit label names the group of its limit.
  const [limitGroups, setLimitGroups] = useState<GlscopeLimitGroups>('auto');
  const [limitStyleTexts, setLimitStyleTexts] = useState<Record<LimitStyleField, string>>({
    grain: '0.6',
    fadeHeight: '48',
    fadeAlpha: '0.15',
  });
  const [limitStyle, setLimitStyle] = useState<LimitStyle>({
    show: true,
    grain: 0.6,
    fadeHeight: 48,
    fadeAlpha: 0.15,
  });
  // The key fields as typed, the keys for the chart, and the message of a bad key.
  const [keyFields, setKeyFields] = useState(() => keyTexts(DEFAULT_KEYS));
  const [keys, setKeys] = useState<GlscopeKeys>({});
  const [keyError, setKeyError] = useState<string | null>(null);
  // Both themes as the panel edited them, so a switch keeps the edits of each.
  const [themes, setThemes] = useState({ light: { ...lightTheme }, dark: { ...darkTheme } });
  const themeName = dark ? 'dark' : 'light';
  const [themeError, setThemeError] = useState<string | null>(null);
  const [reduction, setReduction] = useState(true);
  // The reduction threshold as typed, and the last valid threshold.
  const [reductionThresholdText, setReductionThresholdText] = useState('4');
  const [reductionThreshold, setReductionThreshold] = useState(4);
  // How the segments of a wide trace meet.
  const [joins, setJoins] = useState<GlscopeJoins>('round');
  // Whether the edges of a wide trace are smoothed.
  const [antialias, setAntialias] = useState(true);
  const [showStats, setShowStats] = useState(true);
  // The scales as typed, and the scales of the chart: one per quantity in use.
  const [scaleRows, setScaleRows] = useState(DEFAULT_SCALE_ROWS);
  const [scales, setScales] = useState(() => toScales(DEFAULT_SCALE_ROWS, 1));
  const [scaleError, setScaleError] = useState<string | null>(null);
  const [gridToggles, setGridToggles] = useState(true);
  const [axisUnits, setAxisUnits] = useState(false);
  // A click on a grid toggle in the chart. The scale row takes the new grid, so the next change of
  // a scale row keeps it.
  function changeGridFromChart(scale: string, shown: boolean) {
    const grid = shown ? 'on' : 'off';
    setScaleRows((rows) =>
      rows.map((row, index) => (scaleName(index) === scale ? { ...row, grid } : row)),
    );
  }
  // A range the mouse gave a scale in the chart. The scale row takes it, so the next change of a
  // scale row keeps it. The text keeps 6 significant digits.
  function changeRangeFromChart(scale: string, range: [number, number]) {
    /** The value as short text. */
    const text = (value: number) => String(Number(value.toPrecision(6)));
    setScaleRows((rows) =>
      rows.map((row, index) =>
        scaleName(index) === scale
          ? { ...row, minText: text(range[0]), maxText: text(range[1]) }
          : row,
      ),
    );
  }
  // An auto range the chart turned on or off. The scale row takes it.
  function changeAutoFromChart(scale: string, on: boolean) {
    setScaleRows((rows) =>
      rows.map((row, index) => (scaleName(index) === scale ? { ...row, auto: on } : row)),
    );
  }
  const [yFormatName, setYFormatName] = useState('SI prefix');
  // The x scale as typed, the x unit, and the message of a bad scale. The demo's x is in ms.
  const [xScaleText, setXScaleText] = useState('0.001');
  const [xUnit, setXUnit] = useState('s');
  const [xError, setXError] = useState<string | null>(null);
  // The x that the labels count from: 0, or the first row of the data.
  const [xOriginFirst, setXOriginFirst] = useState(false);
  // The language as typed, the language for the chart, and the message of a bad one. Empty takes
  // the language of the browser.
  const [localeText, setLocaleText] = useState('');
  const [locale, setLocale] = useState<string | undefined>(undefined);
  const [localeError, setLocaleError] = useState<string | null>(null);
  /** The language of the readouts below the chart: the chart's, when it is valid. */
  const readoutLocale = validLocale(locale);

  // The info line reads the chart on its own timer, so React does not render on every frame.
  useEffect(() => {
    const timer = setInterval(() => {
      const scope = scopeRef.current;
      setInfo(scope === null ? null : { ...scope.dataInfo, sent: sentRef.current });
      setHoverReport(hoverReportRef.current);
    }, INFO_MS);
    return () => clearInterval(timer);
  }, []);
  // The window as typed, and the last valid window.
  const [windowText, setWindowText] = useState('5000');
  const [chartWindow, setChartWindow] = useState(5000);
  // The capacity as typed, and the capacity of the chart. A new capacity builds a new chart, so it
  // applies only on Enter or when the input loses focus, not on every key.
  const [capacityText, setCapacityText] = useState('120000');
  const [capacity, setCapacity] = useState(120_000);

  useEffect(() => {
    if (!running) {
      return;
    }
    // A resume after Stop moves the start, so x goes on without a jump.
    startRef.current = performance.now() - generatorsRef.current[0].timeMs;
    const timer = setInterval(() => {
      // Every row that is due by now. A slow timer, such as in a background tab, sends more rows
      // at once, and none is lost.
      const columns = generateColumns(
        generatorsRef.current,
        shapeRef.current,
        dataRef.current,
        performance.now() - startRef.current,
      );
      if (columns[0].length === 0) {
        return;
      }
      scopeRef.current?.append(columns);
      sentRef.current += columns[0].length;
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [running]);

  // The chart keeps its data through a new theme, so it goes on running.
  function switchTheme() {
    setDark(!dark);
    setThemeError(null);
  }

  function editTheme(theme: GlscopeTheme) {
    setThemes({ ...themes, [themeName]: theme });
    setThemeError(null);
  }

  function resetTheme() {
    editTheme({ ...(dark ? darkTheme : lightTheme) });
  }

  function changeWindow(text: string) {
    setWindowText(text);
    const value = positiveInteger(text);
    if (value !== undefined) {
      setChartWindow(value);
    }
  }

  // A new capacity builds a new chart, which starts empty.
  function commitCapacity() {
    const value = positiveInteger(capacityText);
    if (value === undefined || value === capacity) {
      setCapacityText(String(capacity));
      return;
    }
    setCapacity(value);
    setRunning(false);
    restartLive();
  }

  /** Starts live data again from time 0, for a chart that starts empty. */
  function restartLive() {
    generatorsRef.current = newGenerators(traceCount(shapeRef.current));
    startRef.current = performance.now();
    sentRef.current = 0;
  }

  /** Empties the chart, and starts live data again from time 0. Running stays as it was. */
  function clearData() {
    scopeRef.current?.clear();
    restartLive();
  }

  /**
   * Takes a typed number of drives or of quantities, from 1 to its largest. The data then has
   * another number of columns, so the chart is cleared and live data starts again. Running stays
   * as it was. A new number of quantities is also a new number of scales.
   */
  function changeShape(field: keyof TraceShape, text: string) {
    (field === 'drives' ? setDriveCountText : setQuantityCountText)(text);
    const count = positiveInteger(text);
    /** The largest number the field takes. */
    const largest = field === 'drives' ? MAX_DRIVES : MAX_QUANTITIES;
    if (count === undefined || count > largest || count === shapeRef.current[field]) {
      return;
    }
    shapeRef.current = { ...shapeRef.current, [field]: count };
    if (field === 'quantities') {
      applyScales(scaleRows);
    }
    applyTraces(demoTraces(shapeRef.current));
    clearData();
  }

  /** Gives traces to the list and to the chart. A bad value shows its message. */
  function applyTraces(traces: GlscopeTrace[]) {
    setListTraces(traces);
    setTraceError(null);
  }

  function changeLayout(next: GlscopeLayout) {
    setLayout(next);
  }

  /**
   * Takes a typed hover field. The chart checks the value; a bad one shows its message and keeps
   * the style the chart has.
   */
  function changeHover(field: keyof typeof hoverTexts, text: string) {
    setHoverTexts({ ...hoverTexts, [field]: text });
    if (field === 'lineDash') {
      /** The lengths, or an empty pattern for an empty field. */
      const dash = text.trim() === '' ? [] : text.split(',').map((part) => Number(part));
      setHoverStyle({ ...hoverStyle, lineDash: dash });
    } else {
      /** The number, or not a number for an empty field. */
      const value = text.trim() === '' ? NaN : Number(text);
      setHoverStyle({ ...hoverStyle, [field]: value });
    }
    setHoverError(null);
  }

  /** Takes a typed cursor field. The chart checks it; a bad value shows its message. */
  function changeCursorField(field: 'lineWidth' | 'clickDistance' | 'grabDistance', text: string) {
    setCursorTexts({ ...cursorTexts, [field]: text });
    /** The number, or not a number for an empty field. */
    const value = text.trim() === '' ? NaN : Number(text);
    setCursorStyle({ ...cursorStyle, [field]: value });
    setCursorError(null);
  }

  /** Takes a typed view field. The chart checks it; a bad value shows its message. */
  function changeViewField(field: keyof ViewStyle, text: string) {
    setViewTexts({ ...viewTexts, [field]: text });
    /** The number, or not a number for an empty field. */
    const value = text.trim() === '' ? NaN : Number(text);
    setViewStyle({ ...viewStyle, [field]: value });
    setViewError(null);
  }

  /** Takes the limit rows as typed. The chart checks them; a bad limit shows its message. */
  function changeLimitRows(rows: LimitRow[]) {
    setLimitRows(rows);
    setLimits(toLimits(rows));
    setLimitError(null);
  }

  /** Shows or hides the limits. */
  function changeShowLimits(show: boolean) {
    setLimitStyle({ ...limitStyle, show });
    setShowLimits(show);
  }

  /** Takes a typed field of the limit look. The chart checks it; a bad value shows its message. */
  function changeLimitStyle(field: LimitStyleField, text: string) {
    setLimitStyleTexts({ ...limitStyleTexts, [field]: text });
    /** The number, or not a number for an empty field. */
    const value = text.trim() === '' ? NaN : Number(text);
    setLimitStyle({ ...limitStyle, [field]: value });
    setLimitError(null);
  }

  /** Takes a typed key field. The chart checks the keys; a bad key shows its message. */
  function changeKeys(action: GlscopeAction, text: string) {
    setKeyFields({ ...keyFields, [action]: text });
    /** The key codes of the field. */
    const codes = text
      .split(',')
      .map((code) => code.trim())
      .filter((code) => code !== '');
    setKeys({ ...keys, [action]: codes });
    setKeyError(null);
  }

  function switchHoverLabels() {
    setHoverStyle({ ...hoverStyle, labels: !hoverLabels });
    setHoverLabels(!hoverLabels);
  }

  function changeHoverValueFormat(name: string) {
    setHoverStyle({ ...hoverStyle, valueFormat: name });
    setHoverValueFormat(name);
  }

  /** Takes a typed reduction threshold when it is a number of 1 or more. */
  function changeReductionThreshold(text: string) {
    setReductionThresholdText(text);
    const value = nonNegativeNumber(text);
    if (value !== undefined && value >= 1) {
      setReductionThreshold(value);
    }
  }

  function changeLaneGap(text: string) {
    setLaneGapText(text);
    const value = nonNegativeNumber(text);
    if (value !== undefined) {
      setLaneGap(value);
    }
  }

  /**
   * Takes the typed settings of the quantity the panel edits when they are good. Live data uses
   * them from the next row, and the scale of the quantity fits the new range.
   */
  function changeGenerator(texts: GeneratorTexts) {
    setGeneratorTexts(
      generatorTexts.map((item, index) => (index === editedQuantity ? texts : item)),
    );
    const settings = fromTexts(texts);
    const error = checkSettings(settings);
    setGeneratorError(error);
    if (error !== null) {
      return;
    }
    dataRef.current = {
      ...dataRef.current,
      quantities: dataRef.current.quantities.map((item, index) =>
        index === editedQuantity ? settings : item,
      ),
    };
    applyScales(
      scaleRows.map((row, index) =>
        index === editedQuantity ? { ...row, ...fittedRange(settings) } : row,
      ),
    );
  }

  /** Shows the settings of another quantity in the panel. */
  function changeEditedQuantity(quantity: number) {
    setEditedQuantity(quantity);
    setGeneratorError(checkSettings(fromTexts(generatorTexts[quantity])));
  }

  /** Takes the typed shared fields when they are good. Live data uses them from the next row. */
  function changeShared(texts: SharedTexts) {
    setSharedTexts(texts);
    /** Reads a field. An empty field reads as not a number. */
    const read = (text: string) => (text.trim() === '' ? NaN : Number(text));
    const timing = {
      sampleRateHz: read(texts.sampleRateHz),
      fixedSeconds: read(texts.fixedSeconds),
    };
    const phaseStepDeg = read(texts.phaseStepDeg);
    const error =
      checkTiming(timing) ??
      (Number.isFinite(phaseStepDeg) ? null : 'The phase step needs a number');
    setSharedError(error);
    if (error === null) {
      dataRef.current = { ...dataRef.current, timing, phaseStepDeg };
    }
  }

  /**
   * Gives the scale rows of the quantities in use to the chart. A bad value shows its message and
   * keeps the chart's scales.
   */
  function applyScales(rows: ScaleRow[]) {
    setScaleRows(rows);
    try {
      setScales(toScales(rows, shapeRef.current.quantities));
      setScaleError(null);
    } catch (error) {
      setScaleError((error as Error).message);
    }
  }

  function changeScaleRow(index: number, change: Partial<ScaleRow>) {
    applyScales(scaleRows.map((row, place) => (place === index ? { ...row, ...change } : row)));
  }

  /** Sets every scale to the range of the data of its quantity. */
  function fitYRange() {
    applyScales(
      scaleRows.map((row, index) => ({
        ...row,
        ...fittedRange(dataRef.current.quantities[index]),
      })),
    );
  }

  function changeYFormat(name: string) {
    setYFormatName(name);
  }

  /** Takes a typed x scale. The chart checks it; a bad one shows its message. */
  function changeXScale(text: string) {
    setXScaleText(text);
    setXError(null);
  }

  /** Takes a typed language. The chart checks it; a bad one shows its message. */
  function changeLocale(text: string) {
    setLocaleText(text);
    /** The language, or `undefined` for the language of the browser. */
    const locale = text.trim() === '' ? undefined : text.trim();
    setLocale(locale);
    setLocaleError(null);
  }

  function switchGridToggles() {
    setGridToggles(!gridToggles);
  }

  function switchAxisUnits() {
    setAxisUnits(!axisUnits);
  }

  function switchReduction() {
    setReduction(!reduction);
  }

  /**
   * Shows a value that the chart refused in the panel of its option. The demo checks the options
   * without a panel itself, so the chart refuses none of them.
   */
  function showOptionError(option: SettableOption, error: Error) {
    /** The message setter of the panel of each option that a panel can make bad. */
    const panels: Partial<Record<SettableOption, (message: string) => void>> = {
      theme: setThemeError,
      traces: setTraceError,
      scales: setScaleError,
      keys: setKeyError,
      locale: setLocaleError,
      xScale: setXError,
      limits: setLimitError,
      limitGrain: setLimitError,
      limitFadeHeight: setLimitError,
      limitFadeAlpha: setLimitError,
      hoverLineWidth: setHoverError,
      hoverLineDash: setHoverError,
      hoverPointRadius: setHoverError,
      hoverLabelPadding: setHoverError,
      hoverLabelHeight: setHoverError,
      hoverLabelGap: setHoverError,
      hoverDeltaGap: setHoverError,
      cursorLineWidth: setCursorError,
      clickDistance: setCursorError,
      cursorGrabDistance: setCursorError,
      zoomStep: setViewError,
      panStep: setViewError,
      minXSpan: setViewError,
      wheelZoomFactor: setViewError,
      autoShrinkDelay: setViewError,
    };
    /** The setter of the panel. */
    const show = panels[option];
    if (show === undefined) {
      throw error;
    }
    show(error.message);
  }

  function showFixed() {
    setRunning(false);
    restartLive();
    const data = dataRef.current;
    scopeRef.current?.setData(
      generateColumns(
        newGenerators(traceCount(shapeRef.current)),
        shapeRef.current,
        data,
        data.timing.fixedSeconds * 1000,
      ),
    );
  }

  return (
    <div className={dark ? 'min-h-screen bg-grey-900 text-grey-100' : 'min-h-screen'}>
      <PageHeader
        eyebrow="glscope"
        title="Demo"
        description="High-performance WebGL2 time-series charting library."
      />
      <p className="px-8 pt-4 text-sm">
        {/* BASE_URL is the base of the demo, so the link works where the demo is deployed. */}
        <a className="underline" href={`${import.meta.env.BASE_URL}bench.html`}>
          Benchmark
        </a>
        : the time of a draw for many traces, widths and the reduction.
      </p>
      <div className="flex flex-col gap-4 px-8 py-7">
        <div className="flex flex-wrap items-end gap-3">
          <Button className={CONTROL} onClick={switchTheme}>
            {dark ? 'Light' : 'Dark'}
          </Button>
          {/* A fixed width, so the controls after it do not move when Run becomes Stop. */}
          <Button className={`${CONTROL} w-[72px]`} onClick={() => setRunning(!running)}>
            {running ? 'Stop' : 'Run'}
          </Button>
          <Button className={CONTROL} onClick={showFixed}>
            Fixed data
          </Button>
          <Button className={CONTROL} onClick={clearData}>
            Clear
          </Button>
          <NumberField
            label={`Drives (1 to ${MAX_DRIVES})`}
            value={driveCountText}
            onChange={(text) => changeShape('drives', text)}
          />
          <NumberField
            label={`Quantities (1 to ${MAX_QUANTITIES})`}
            value={quantityCountText}
            onChange={(text) => changeShape('quantities', text)}
          />
          {/* A fixed width, so the controls after it do not move when the label changes. */}
          <Button className={`${CONTROL} w-[168px]`} onClick={switchReduction}>
            Reduction: {reduction ? 'on' : 'off'}
          </Button>
          <NumberField
            label="Reduce from (rows per pixel column)"
            value={reductionThresholdText}
            min={1}
            onChange={changeReductionThreshold}
          />
          <NumberField label="Window (ms)" value={windowText} onChange={changeWindow} />
          <NumberField
            label="Capacity (rows)"
            value={capacityText}
            onChange={setCapacityText}
            onCommit={commitCapacity}
          />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-grey-600">
            Joins
            <select
              className={`${INPUT} w-[168px]`}
              value={joins}
              onChange={(event) => setJoins(event.target.value as GlscopeJoins)}
            >
              <option value="round">Round</option>
              <option value="none">None</option>
            </select>
          </label>
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={antialias}
              onChange={(event) => setAntialias(event.target.checked)}
            />
            Antialias
          </label>
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showStats}
              onChange={(event) => setShowStats(event.target.checked)}
            />
            Draw statistics
          </label>
          <label className="flex flex-col gap-1 text-xs text-grey-600">
            Layout
            <select
              className={`${INPUT} w-[168px]`}
              value={layout}
              onChange={(event) => changeLayout(event.target.value as GlscopeLayout)}
            >
              {LAYOUTS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <NumberField
            label="Lane gap (CSS px)"
            value={laneGapText}
            min={0}
            onChange={changeLaneGap}
          />
          <ValueField
            label="Hover line width (CSS px)"
            value={hoverTexts.lineWidth}
            onChange={(text) => changeHover('lineWidth', text)}
          />
          <ValueField
            label="Hover line dash (CSS px)"
            value={hoverTexts.lineDash}
            onChange={(text) => changeHover('lineDash', text)}
          />
          <ValueField
            label="Hover point radius (CSS px)"
            value={hoverTexts.pointRadius}
            onChange={(text) => changeHover('pointRadius', text)}
          />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input type="checkbox" checked={hoverLabels} onChange={switchHoverLabels} />
            Hover labels
          </label>
          <ValueField
            label="Label padding (CSS px)"
            value={hoverTexts.labelPadding}
            onChange={(text) => changeHover('labelPadding', text)}
          />
          <ValueField
            label="Label height (CSS px)"
            value={hoverTexts.labelHeight}
            onChange={(text) => changeHover('labelHeight', text)}
          />
          <ValueField
            label="Label gap (CSS px)"
            value={hoverTexts.labelGap}
            onChange={(text) => changeHover('labelGap', text)}
          />
          <ValueField
            label="Gap before B−A (CSS px)"
            value={hoverTexts.deltaGap}
            onChange={(text) => changeHover('deltaGap', text)}
          />
          <label className="flex flex-col gap-1 text-xs text-grey-600">
            Label values
            <select
              className={INPUT}
              value={hoverValueFormat}
              onChange={(event) => changeHoverValueFormat(event.target.value)}
            >
              {Object.keys(HOVER_VALUE_FORMATS).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-grey-600">
            y labels
            <select
              className={INPUT}
              value={yFormatName}
              onChange={(event) => changeYFormat(event.target.value)}
            >
              {Object.keys(Y_FORMATS).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <ValueField label="x scale (x is ms)" value={xScaleText} onChange={changeXScale} />
          <label className="flex flex-col gap-1 text-xs text-grey-600">
            x unit
            <input
              type="text"
              className={INPUT}
              value={xUnit}
              onChange={(event) => setXUnit(event.target.value)}
            />
          </label>
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={xOriginFirst}
              onChange={(event) => setXOriginFirst(event.target.checked)}
            />
            x from the first row
          </label>
          <ValueField label="Locale (empty: browser)" value={localeText} onChange={changeLocale} />
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input type="checkbox" checked={gridToggles} onChange={switchGridToggles} />
            Grid toggles
          </label>
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input type="checkbox" checked={axisUnits} onChange={switchAxisUnits} />
            Axis units
          </label>
        </div>
        {scaleRows.slice(0, shapeRef.current.quantities).map((row, index) => (
          <div key={index} className="flex flex-wrap items-end gap-3">
            <span className="flex h-[38px] w-[144px] items-center text-sm">{scaleName(index)}</span>
            <label className="flex flex-col gap-1 text-xs text-grey-600">
              Side
              <select
                className={INPUT}
                value={row.side}
                onChange={(event) =>
                  changeScaleRow(index, { side: event.target.value as 'left' | 'right' })
                }
              >
                <option>left</option>
                <option>right</option>
              </select>
            </label>
            <ValueField
              label="Min"
              value={row.minText}
              onChange={(text) => changeScaleRow(index, { minText: text })}
            />
            <ValueField
              label="Max"
              value={row.maxText}
              onChange={(text) => changeScaleRow(index, { maxText: text })}
            />
            <label className="flex h-[38px] items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={row.axis}
                onChange={(event) => changeScaleRow(index, { axis: event.target.checked })}
              />
              Axis visible
            </label>
            <label className="flex h-[38px] items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={row.auto}
                onChange={(event) => changeScaleRow(index, { auto: event.target.checked })}
              />
              Auto range
            </label>
            <label className="flex flex-col gap-1 text-xs text-grey-600">
              Grid
              <select
                className={INPUT}
                value={row.grid}
                onChange={(event) =>
                  changeScaleRow(index, { grid: event.target.value as ScaleRow['grid'] })
                }
              >
                <option value="auto">auto</option>
                <option value="on">on</option>
                <option value="off">off</option>
              </select>
            </label>
          </div>
        ))}
        {localeError !== null && <p className="text-sm text-status-bad">{localeError}</p>}
        {xError !== null && <p className="text-sm text-status-bad">{xError}</p>}
        {scaleError !== null && <p className="text-sm text-status-bad">{scaleError}</p>}
        {hoverError !== null && <p className="text-sm text-status-bad">{hoverError}</p>}
        <InfoLine info={info} locale={readoutLocale} />
        {/* `resize` adds a handle at the bottom right corner. It needs `overflow-hidden`. */}
        <GlscopeReact
          ref={scopeRef}
          className="h-[400px] min-h-24 w-full min-w-48 resize overflow-hidden border border-grey-700"
          capacity={capacity}
          theme={themes[themeName]}
          traces={listTraces}
          scales={scales}
          layout={layout}
          laneGap={laneGap}
          window={chartWindow}
          reduction={reduction}
          reductionThreshold={reductionThreshold}
          joins={joins}
          antialias={antialias}
          showStats={showStats}
          yTickFormat={Y_FORMATS[yFormatName]}
          xScale={Number(xScaleText)}
          xUnit={xUnit}
          xOrigin={xOriginFirst ? 'first' : 0}
          locale={locale}
          gridToggles={gridToggles}
          axisUnits={axisUnits}
          hoverLineWidth={hoverStyle.lineWidth}
          hoverLineDash={hoverStyle.lineDash}
          hoverPointRadius={hoverStyle.pointRadius}
          hoverLabels={hoverStyle.labels}
          hoverLabelPadding={hoverStyle.labelPadding}
          hoverLabelHeight={hoverStyle.labelHeight}
          hoverLabelGap={hoverStyle.labelGap}
          hoverDeltaGap={hoverStyle.deltaGap}
          hoverValueFormat={HOVER_VALUE_FORMATS[hoverStyle.valueFormat]}
          cursorLineWidth={cursorStyle.lineWidth}
          cursorShade={cursorShade}
          clickDistance={cursorStyle.clickDistance}
          cursorGrabDistance={cursorStyle.grabDistance}
          zoomStep={viewStyle.zoomStep}
          panStep={viewStyle.panStep}
          minXSpan={viewStyle.minXSpan}
          wheelZoomFactor={viewStyle.wheelZoomFactor}
          autoShrinkDelay={viewStyle.autoShrinkDelay}
          keys={keys}
          limits={limits}
          showLimits={limitStyle.show}
          limitGroups={limitGroups}
          limitGrain={limitStyle.grain}
          limitFadeHeight={limitStyle.fadeHeight}
          limitFadeAlpha={limitStyle.fadeAlpha}
          onGridChange={changeGridFromChart}
          onScaleRange={changeRangeFromChart}
          onScaleAuto={changeAutoFromChart}
          // The demo keeps the newest report, and the info timer shows it.
          onHover={(hover) => {
            hoverReportRef.current = hover;
          }}
          onCursors={setCursorReport}
          onOptionError={showOptionError}
        />
        <HoverLine hover={hoverReport} locale={readoutLocale} />
        <div className="flex flex-wrap items-end gap-3">
          <Button className={CONTROL} onClick={() => scopeRef.current?.zoomInX()}>
            Zoom in
          </Button>
          <Button className={CONTROL} onClick={() => scopeRef.current?.zoomOutX()}>
            Zoom out
          </Button>
          <Button className={CONTROL} onClick={() => scopeRef.current?.panLeft()}>
            Pan left
          </Button>
          <Button className={CONTROL} onClick={() => scopeRef.current?.panRight()}>
            Pan right
          </Button>
          {/* What Space does now. Fixed data that the view follows has nothing to pause. */}
          <Button
            className={`${CONTROL} w-[88px]`}
            disabled={info?.live === false && info.following}
            onClick={() => scopeRef.current?.toggleLive()}
          >
            {info?.paused ? 'Resume' : info?.following === false ? 'Follow' : 'Pause'}
          </Button>
          <Button className={CONTROL} onClick={() => scopeRef.current?.resetView()}>
            Reset view
          </Button>
          <Button className={CONTROL} onClick={() => scopeRef.current?.fitY()}>
            Fit y
          </Button>
          <ValueField
            label="Zoom step"
            value={viewTexts.zoomStep}
            onChange={(text) => changeViewField('zoomStep', text)}
          />
          <ValueField
            label="Pan step"
            value={viewTexts.panStep}
            onChange={(text) => changeViewField('panStep', text)}
          />
          <ValueField
            label="Smallest x span (ms)"
            value={viewTexts.minXSpan}
            onChange={(text) => changeViewField('minXSpan', text)}
          />
          <ValueField
            label="Wheel zoom factor"
            value={viewTexts.wheelZoomFactor}
            onChange={(text) => changeViewField('wheelZoomFactor', text)}
          />
          <ValueField
            label="Auto shrink delay (ms)"
            value={viewTexts.autoShrinkDelay}
            onChange={(text) => changeViewField('autoShrinkDelay', text)}
          />
        </div>
        {viewError !== null && <p className="text-sm text-status-bad">{viewError}</p>}
        <KeyTable texts={keyFields} error={keyError} onChange={changeKeys} />
        <div className="flex flex-wrap items-end gap-3">
          <Button className={CONTROL} onClick={() => scopeRef.current?.clearCursors()}>
            Clear cursors
          </Button>
          <ValueField
            label="Cursor line width (CSS px)"
            value={cursorTexts.lineWidth}
            onChange={(text) => changeCursorField('lineWidth', text)}
          />
          <ValueField
            label="Click distance (CSS px)"
            value={cursorTexts.clickDistance}
            onChange={(text) => changeCursorField('clickDistance', text)}
          />
          <ValueField
            label="Cursor grab distance (CSS px)"
            value={cursorTexts.grabDistance}
            onChange={(text) => changeCursorField('grabDistance', text)}
          />
          <label className="flex h-[38px] items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={cursorShade}
              onChange={(event) => setCursorShade(event.target.checked)}
            />
            Cursor shade
          </label>
        </div>
        {cursorError !== null && <p className="text-sm text-status-bad">{cursorError}</p>}
        <CursorTable cursors={cursorReport} locale={readoutLocale} />
        <LimitPanel
          rows={limitRows}
          scales={QUANTITIES.slice(0, shapeRef.current.quantities).map((quantity) => quantity.name)}
          themeLimit={themes[themeName].limit}
          show={showLimits}
          groups={limitGroups}
          styleTexts={limitStyleTexts}
          error={limitError}
          onRowsChange={changeLimitRows}
          onShowChange={changeShowLimits}
          onGroupsChange={setLimitGroups}
          onStyleChange={changeLimitStyle}
        />
        <TraceList
          traces={listTraces}
          shape={shapeRef.current}
          error={traceError}
          onChange={applyTraces}
        />
        <GeneratorPanel
          shared={sharedTexts}
          quantity={editedQuantity}
          texts={generatorTexts[editedQuantity]}
          sharedError={sharedError}
          error={generatorError}
          onSharedChange={changeShared}
          onQuantityChange={changeEditedQuantity}
          onChange={changeGenerator}
          onFitY={fitYRange}
        />
        <ThemePanel
          name={themeName}
          theme={themes[themeName]}
          error={themeError}
          onChange={editTheme}
          onReset={resetTheme}
        />
      </div>
    </div>
  );
}
