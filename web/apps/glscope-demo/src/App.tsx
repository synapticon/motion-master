import { useEffect, useRef, useState, type RefObject } from 'react';
import { Glscope, type GlscopeDataInfo } from 'glscope';
import { Button, PageHeader } from '@synapticon/ui';

const LIGHT_BACKGROUND = '#ffffff';
// grey-900 of the Synapticon theme.
const DARK_BACKGROUND = '#191817';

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

// Fixed data: a sine of 1000 rows, 4 periods over 1000 ms.
const FIXED_ROWS = 1000;
const fixedX = new Float64Array(FIXED_ROWS);
const fixedY = new Float64Array(FIXED_ROWS);
for (let i = 0; i < FIXED_ROWS; i++) {
  fixedX[i] = i;
  fixedY[i] = sine(i);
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
  if (!info.live) {
    return (
      <p className="text-sm text-grey-600">
        Fixed · {count(info.rows)} rows · {range}
      </p>
    );
  }
  const share = Math.round((100 * info.rows) / info.capacity);
  return (
    <p className="text-sm text-grey-600">
      Live · {count(info.rows)} of {count(info.capacity)} rows ({share} %) · {range} ·{' '}
      {count(info.sent)} rows sent, {count(info.sent - info.rows)} dropped
    </p>
  );
}

/** Returns the text as a whole number larger than 0, or `undefined` when it is not one. */
function positiveInteger(text: string): number | undefined {
  const value = Number(text);
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Holds one chart, and puts it into `scopeRef` so that the controls can reach it. The effect makes
 * a new canvas for each chart, because a canvas keeps its context for life: after `destroy`, the
 * same canvas gives back the lost context, and React in strict mode runs the effect twice in
 * development.
 */
function Chart({
  background,
  capacity,
  windowRef,
  scopeRef,
}: {
  background: string;
  capacity: number;
  windowRef: RefObject<number>;
  scopeRef: RefObject<Glscope | null>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) {
      return;
    }
    const canvas = document.createElement('canvas');
    // The canvas fills the box. The chart sizes its drawing buffer to match.
    canvas.className = 'block h-full w-full';
    container.append(canvas);
    const scope = new Glscope(canvas, {
      background,
      color: TRACE_COLOR,
      yRange: [-1.2, 1.2],
      capacity,
      // A ref, so that a new window goes through setWindow and does not rebuild the chart.
      window: windowRef.current,
    });
    scopeRef.current = scope;
    return () => {
      scopeRef.current = null;
      scope.destroy();
      canvas.remove();
    };
  }, [background, capacity, scopeRef, windowRef]);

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

  // A new background builds a new chart, which starts empty.
  function switchTheme() {
    setDark(!dark);
    setRunning(false);
    sentRef.current = 0;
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
          <NumberField label="Window (ms)" value={windowText} onChange={changeWindow} />
          <NumberField
            label="Capacity (rows)"
            value={capacityText}
            onChange={setCapacityText}
            onCommit={commitCapacity}
          />
        </div>
        <InfoLine info={info} />
        <Chart
          background={dark ? DARK_BACKGROUND : LIGHT_BACKGROUND}
          capacity={capacity}
          windowRef={windowRef}
          scopeRef={scopeRef}
        />
      </div>
    </div>
  );
}
