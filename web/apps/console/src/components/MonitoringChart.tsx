import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import type { Glscope, GlscopeRow, GlscopeScale, GlscopeTrace } from 'glscope';
import { GlscopeReact } from 'glscope/react';

/** The colours of the traces that bring none, in turn. */
const COLORS = [
  '#e0004d',
  '#00849b',
  '#2e7d32',
  '#f9a825',
  '#6a1b9a',
  '#00838f',
  '#c2185b',
  '#5d4037',
];

/** The colour of the line in the legend of a hidden trace. */
const HIDDEN_COLOR = '#d1d5db';

/** The height of the chart, in CSS pixels, when the page sets none. */
const DEFAULT_HEIGHT = 240;

/** One scale on the left that follows the visible values. Every trace draws on it. */
const SCALES: Record<string, GlscopeScale> = {
  y: { side: 'left', range: [-1, 1], auto: true },
};

/** One trace of the chart: a column of the rows, with the name the legend shows. */
export interface MonitoringTrace {
  /** The index of the column in each row. Column 0 is the time stamp, so a trace is 1 or later. */
  column: number;
  /** The name in the legend and at the hover line. A trace is hidden and shown by this name. */
  label: string;
  /** The text of the tooltip of the legend entry, such as the name of the parameter. */
  title?: string;
  /** The colour of the line, as a hex colour. A colour of the palette when not set. */
  color?: string;
  /** The unit at the hover line, such as `rpm`. */
  unit?: string;
}

/** How the chart reads column 0 of each row. */
export interface ChartX {
  /** How many of `unit` one x is. */
  scale: number;
  /** The unit after each label of x. Empty writes the number alone. */
  unit: string;
  /** The x that the labels count from, or `'first'` for the first row. */
  origin: number | 'first';
}

/** Column 0 is a time stamp in epoch µs, as a monitoring sends it. The axis shows seconds from the first row. */
export const ELAPSED_TIME: ChartX = { scale: 0.000001, unit: 's', origin: 'first' };

/** Column 0 is a sample number, with no time in it. */
export const SAMPLE_NUMBER: ChartX = { scale: 1, unit: '', origin: 0 };

/**
 * A chart of monitoring rows, drawn with glscope, with a legend that hides and shows each trace.
 *
 * The rows go in as the server sends them, `[timestamp, v0, v1, ...]`, with `null` for a value of a
 * device that was not exchanging. A page with live data appends each batch through the ref:
 * `chartRef.current?.appendRows(rows)`. A page with fixed data passes `rows` instead. The ref gives
 * the `Glscope`, or `null` while there is no chart.
 */
const MonitoringChart = forwardRef<
  Glscope,
  {
    /** The traces, in the order of the legend. */
    traces: MonitoringTrace[];
    /** The labels of the traces that start hidden. The legend shows them again. */
    hidden?: string[];
    /** Fixed data, which replaces what the chart shows whenever it is another array. */
    rows?: readonly GlscopeRow[];
    /** How the chart reads column 0. A monitoring time stamp when not set. */
    x?: ChartX;
    /** The span of live data the chart shows, in the unit of column 0. 5 s of µs when not set. */
    window?: number;
    /** The height of the chart, in CSS pixels. */
    height?: number;
  }
>(function MonitoringChart(
  { traces, hidden = [], rows, x = ELAPSED_TIME, window = 5_000_000, height = DEFAULT_HEIGHT },
  ref,
) {
  /** The chart, or `null` while there is none. */
  const [scope, setScope] = useState<Glscope | null>(null);
  // The types of React want a handle that is not null. A null handle sets the ref to null, which is
  // what the ref holds while there is no chart.
  useImperativeHandle(ref, () => scope as Glscope, [scope]);

  /** The labels of the hidden traces. The page's `hidden` is only where it starts. */
  const [hiddenLabels, setHiddenLabels] = useState(() => new Set(hidden));

  // A page may build its trace list on every render, so the chart gets a new list only when the
  // content changes. A new list for glscope costs a new layout.
  /** The content of the traces, which decides when the chart gets a new list. */
  const tracesKey = JSON.stringify(traces);
  /** The traces with their colour, in the order of the legend. */
  const colored = useMemo(
    () =>
      (JSON.parse(tracesKey) as MonitoringTrace[]).map((trace, index) => ({
        ...trace,
        color: trace.color || COLORS[index % COLORS.length],
      })),
    [tracesKey],
  );
  /** The visible traces, for glscope. */
  const visible = useMemo<GlscopeTrace[]>(
    () =>
      colored
        .filter((trace) => !hiddenLabels.has(trace.label))
        .map(({ column, label, color, unit }) => ({ column, label, color, unit })),
    [colored, hiddenLabels],
  );

  useEffect(() => {
    if (scope !== null && rows !== undefined) {
      scope.setDataRows(rows);
    }
  }, [scope, rows]);

  /** Hides a visible trace, or shows a hidden one. */
  function toggle(label: string) {
    setHiddenLabels((labels) => {
      /** The labels after the change. */
      const next = new Set(labels);
      if (!next.delete(label)) {
        next.add(label);
      }
      return next;
    });
  }

  return (
    <div className="space-y-2">
      <GlscopeReact
        ref={setScope}
        style={{ height }}
        traces={visible}
        scales={SCALES}
        window={window}
        xScale={x.scale}
        xUnit={x.unit}
        xOrigin={x.origin}
      />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {colored.map((trace) => {
          /** Whether the chart draws the trace. */
          const shown = !hiddenLabels.has(trace.label);
          return (
            <button
              key={trace.label}
              type="button"
              title={trace.title}
              aria-pressed={shown}
              className="flex cursor-pointer items-center gap-1.5"
              onClick={() => toggle(trace.label)}
            >
              <span
                className="inline-block h-0.5 w-4"
                style={{ backgroundColor: shown ? trace.color : HIDDEN_COLOR }}
              />
              <span className={shown ? 'text-grey-700' : 'text-grey-400 line-through'}>
                {trace.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
});

export default MonitoringChart;
