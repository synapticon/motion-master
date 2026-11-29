import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  darkTheme,
  fullTickFormat,
  Glscope,
  lightTheme,
  siTickFormat,
  type GlscopeDataInfo,
  type GlscopeTheme,
  type TickFormat,
} from 'glscope';
import { Button, PageHeader } from '@synapticon/ui';

// ocean of the Synapticon theme.
const TRACE_COLOR = '#00849b';

// The live generator makes one row per ms, 1 kHz, and x is the time in ms since Run.
// It runs on a timer, the way WebSocket messages arrive, and not in a frame of the browser.
const TICK_MS = 10;
// One period of the sine, in rows.
const PERIOD = 250;

/** Returns the sine value at a row. */
function sine(row: number): number {
  return Math.sin((2 * Math.PI * row) / PERIOD);
}

// Fixed data: 5 minutes at 1 kHz, a sine of 1 s period with a little noise, and one spike of a
// single row. With the reduction on, the spike must still show, because it is the largest value
// of its pixel column.
const FIXED_ROWS = 300_000;
const FIXED_PERIOD = 1000;
const FIXED_NOISE = 0.05;
const SPIKE_ROW = 137_000;
const SPIKE_VALUE = 3;

/**
 * Returns a generator of numbers from 0 to 1 that gives the same numbers on every load, so two
 * screenshots of the fixed data can be compared pixel by pixel.
 */
function repeatableRandom(seed: number): () => number {
  let state = seed;
  return () => {
    // A linear congruential generator with the constants of Numerical Recipes.
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const fixedX = new Float64Array(FIXED_ROWS);
const fixedY = new Float64Array(FIXED_ROWS);
{
  const random = repeatableRandom(1);
  for (let i = 0; i < FIXED_ROWS; i++) {
    fixedX[i] = i;
    fixedY[i] = Math.sin((2 * Math.PI * i) / FIXED_PERIOD) + FIXED_NOISE * (2 * random() - 1);
  }
  fixedY[SPIKE_ROW] = SPIKE_VALUE;
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

// Every control on a row has this height, so a button and an input line up.
const CONTROL = 'h-[38px] inline-flex items-center justify-center';
const INPUT = 'h-[38px] w-[128px] border border-grey-700 bg-transparent px-3 text-sm';

/** A number input with a label above it. */
function NumberField({
  label,
  value,
  onChange,
  onCommit,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onCommit?: () => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-grey-600">
      {label}
      <input
        type="number"
        min={1}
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

/** How often the info line reads the chart, in ms. Often enough to follow, rare enough for React. */
const INFO_MS = 250;

/** Writes a number with a separator between thousands, such as 47,213. */
function count(value: number): string {
  return value.toLocaleString('en-US');
}

/** What the info line shows: what the chart reports, and how many rows the demo sent. */
interface Info extends GlscopeDataInfo {
  sent: number;
}

/** The info line under the controls. */
function InfoLine({ info }: { info: Info | null }) {
  if (info === null) {
    return <p className="text-sm text-grey-600">No chart</p>;
  }
  if (info.firstX === undefined || info.lastX === undefined) {
    return <p className="text-sm text-grey-600">Empty</p>;
  }
  const range = `x from ${count(info.firstX)} to ${count(info.lastX)} ms`;
  // What the last draw did: how many rows were visible, and how many points the GPU drew.
  const drawn = (
    <>
      {count(info.visibleRows)} visible rows · {count(info.drawnPoints)} points drawn,{' '}
      {info.reduced ? 'min and max per pixel column' : 'every row'}
    </>
  );
  if (!info.live) {
    return (
      <div className="text-sm text-grey-600">
        <p>
          Fixed · {count(info.rows)} rows · {range}
        </p>
        <p>{drawn}</p>
      </div>
    );
  }
  const share = Math.round((100 * info.rows) / info.capacity);
  return (
    <div className="text-sm text-grey-600">
      <p>
        Live · {count(info.rows)} of {count(info.capacity)} rows ({share} %) · {range} ·{' '}
        {count(info.sent)} rows sent, {count(info.sent - info.rows)} dropped
      </p>
      <p>{drawn}</p>
    </div>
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
  ['selection', 'Selection'],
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
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const long = longHex(value);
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
          className="h-[38px] w-[104px] border border-grey-700 bg-transparent px-2 font-mono text-sm"
          value={value}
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
  'SI prefix': (value, ticks) => siTickFormat(value, ticks),
  'Full number': (value, ticks) => fullTickFormat(value, ticks),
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

/** Returns the text as a whole number larger than 0, or `undefined` when it is not one. */
function positiveInteger(text: string): number | undefined {
  const value = Number(text);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Holds one chart, and puts it into `scopeRef` so that the controls can reach it. The chart makes
 * new canvases each time, so React in strict mode can build it, destroy it and build it again.
 */
function Chart({
  capacity,
  reductionRef,
  themeRef,
  windowRef,
  yRangeRef,
  yFormatRef,
  scopeRef,
}: {
  capacity: number;
  reductionRef: RefObject<boolean>;
  yRangeRef: RefObject<[number, number]>;
  yFormatRef: RefObject<TickFormat>;
  themeRef: RefObject<GlscopeTheme>;
  windowRef: RefObject<number>;
  scopeRef: RefObject<Glscope | null>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    // The chart creates its canvases inside the box, fills it, and removes them in destroy.
    // Every setting that has a set method comes from a ref, so that a change goes through that
    // method and does not rebuild the chart.
    const scope = new Glscope(container, {
      theme: themeRef.current,
      color: TRACE_COLOR,
      yRange: yRangeRef.current,
      yTickFormat: yFormatRef.current,
      capacity,
      window: windowRef.current,
      reduction: reductionRef.current,
    });
    scopeRef.current = scope;
    return () => {
      scopeRef.current = null;
      scope.destroy();
    };
  }, [capacity, reductionRef, scopeRef, themeRef, windowRef, yFormatRef, yRangeRef]);

  // `resize` adds a handle at the bottom right corner. It needs `overflow-hidden`.
  return (
    <div
      ref={containerRef}
      className="h-[400px] min-h-24 w-full min-w-48 resize overflow-hidden border border-grey-700"
    />
  );
}

export default function App() {
  const [dark, setDark] = useState(darkQuery.matches);
  const [running, setRunning] = useState(false);
  const scopeRef = useRef<Glscope | null>(null);
  // The number of rows sent to the chart since live data started. It is also the x of the next
  // row, in ms.
  const sentRef = useRef(0);
  const [info, setInfo] = useState<Info | null>(null);
  // Both themes as the panel edited them, so a switch keeps the edits of each.
  const [themes, setThemes] = useState({ light: { ...lightTheme }, dark: { ...darkTheme } });
  const themeName = dark ? 'dark' : 'light';
  // The theme the chart uses, for a chart that is built later, such as after a new capacity.
  const themeRef = useRef<GlscopeTheme>(themes[themeName]);
  const [themeError, setThemeError] = useState<string | null>(null);
  const [reduction, setReduction] = useState(true);
  const reductionRef = useRef(true);
  // The y range as typed, and the last valid range.
  const [yMinText, setYMinText] = useState('-1.2');
  const [yMaxText, setYMaxText] = useState('1.2');
  const yRangeRef = useRef<[number, number]>([-1.2, 1.2]);
  const [yRangeError, setYRangeError] = useState<string | null>(null);
  const [yFormatName, setYFormatName] = useState('SI prefix');
  const yFormatRef = useRef<TickFormat>(Y_FORMATS['SI prefix']);

  // The info line reads the chart on its own timer, so React does not render on every frame.
  useEffect(() => {
    const timer = setInterval(() => {
      const scope = scopeRef.current;
      setInfo(scope === null ? null : { ...scope.dataInfo, sent: sentRef.current });
    }, INFO_MS);
    return () => clearInterval(timer);
  }, []);
  // The window as typed, and the last valid window.
  const [windowText, setWindowText] = useState('5000');
  const windowRef = useRef(5000);
  // The capacity as typed, and the capacity of the chart. A new capacity builds a new chart, so it
  // applies only on Enter or when the input loses focus, not on every key.
  const [capacityText, setCapacityText] = useState('120000');
  const [capacity, setCapacity] = useState(120_000);

  useEffect(() => {
    if (!running) {
      return;
    }
    // The time at which row 0 was due. A resume after Stop moves it, so x goes on without a jump.
    const start = performance.now() - sentRef.current;
    const timer = setInterval(() => {
      // Every row that is due by now. A slow timer, such as in a background tab, sends more rows
      // at once, and none is lost.
      const due = Math.floor(performance.now() - start);
      const from = sentRef.current;
      if (due <= from) {
        return;
      }
      const x = new Float64Array(due - from);
      const y = new Float64Array(due - from);
      for (let i = 0; i < x.length; i++) {
        x[i] = from + i;
        y[i] = sine(from + i);
      }
      scopeRef.current?.append(x, y);
      sentRef.current = due;
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [running]);

  /** Gives a theme to the chart. A bad value leaves the chart's theme as it was. */
  function applyTheme(theme: GlscopeTheme) {
    try {
      scopeRef.current?.setTheme(theme);
      themeRef.current = theme;
      setThemeError(null);
    } catch (error) {
      setThemeError((error as Error).message);
    }
  }

  // setTheme keeps the data, so the chart goes on running.
  function switchTheme() {
    const next = dark ? 'light' : 'dark';
    setDark(!dark);
    applyTheme(themes[next]);
  }

  function editTheme(theme: GlscopeTheme) {
    setThemes({ ...themes, [themeName]: theme });
    applyTheme(theme);
  }

  function resetTheme() {
    editTheme({ ...(dark ? darkTheme : lightTheme) });
  }

  function changeWindow(text: string) {
    setWindowText(text);
    const value = positiveInteger(text);
    if (value !== undefined) {
      windowRef.current = value;
      scopeRef.current?.setWindow(value);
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
    sentRef.current = 0;
  }

  /** Gives the typed y range to the chart. A bad range shows the chart's message. */
  function changeYRange(minText: string, maxText: string) {
    setYMinText(minText);
    setYMaxText(maxText);
    const min = Number(minText);
    const max = Number(maxText);
    try {
      if (minText.trim() === '' || maxText.trim() === '') {
        throw new Error('Enter a number in y min and in y max');
      }
      scopeRef.current?.setYRange(min, max);
      yRangeRef.current = [min, max];
      setYRangeError(null);
    } catch (error) {
      setYRangeError((error as Error).message);
    }
  }

  function changeYFormat(name: string) {
    setYFormatName(name);
    yFormatRef.current = Y_FORMATS[name];
    scopeRef.current?.setYTickFormat(Y_FORMATS[name]);
  }

  function switchReduction() {
    reductionRef.current = !reduction;
    setReduction(!reduction);
    scopeRef.current?.setReduction(!reduction);
  }

  function showFixed() {
    setRunning(false);
    sentRef.current = 0;
    scopeRef.current?.setData(fixedX, fixedY);
  }

  return (
    <div className={dark ? 'min-h-screen bg-grey-900 text-grey-100' : 'min-h-screen'}>
      <PageHeader
        eyebrow="glscope"
        title="Demo"
        description="A time-series chart that draws with WebGL2."
      />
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
          {/* A fixed width, so the controls after it do not move when the label changes. */}
          <Button className={`${CONTROL} w-[168px]`} onClick={switchReduction}>
            Reduction: {reduction ? 'on' : 'off'}
          </Button>
          <NumberField label="Window (ms)" value={windowText} onChange={changeWindow} />
          <NumberField
            label="Capacity (rows)"
            value={capacityText}
            onChange={setCapacityText}
            onCommit={commitCapacity}
          />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <ValueField
            label="y min"
            value={yMinText}
            onChange={(text) => changeYRange(text, yMaxText)}
          />
          <ValueField
            label="y max"
            value={yMaxText}
            onChange={(text) => changeYRange(yMinText, text)}
          />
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
          {yRangeError !== null && <p className="text-sm text-status-bad">{yRangeError}</p>}
        </div>
        <InfoLine info={info} />
        <Chart
          capacity={capacity}
          reductionRef={reductionRef}
          themeRef={themeRef}
          windowRef={windowRef}
          yRangeRef={yRangeRef}
          yFormatRef={yFormatRef}
          scopeRef={scopeRef}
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
