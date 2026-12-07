import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Download, Eraser, Maximize2, Pause, Play } from 'lucide-react';
import type { Glscope, GlscopeHover, GlscopeRow, GlscopeScale, GlscopeTrace } from 'glscope';
import { GlscopeReact } from 'glscope/react';
import CycleStatsBar from './CycleStatsBar';
import { type CycleStats, cycleStats } from '../utils/cycleStats';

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
const DEFAULT_HEIGHT = 280;

/** One scale on the left that follows the visible values, when the page sets no scales. */
const SCALES: Record<string, GlscopeScale> = {
  y: { side: 'left', range: [-1, 1], auto: true },
};

/** The windows of live data the toolbar offers, in seconds. */
const WINDOWS_S = [2, 5, 10, 30, 60];

/** The number of cycle times the statistics of live data cover: the newest ones. */
const STATS_DELTAS = 10_000;

/** How often the statistics of live data are computed again, in ms. The median sorts every delta. */
const STATS_PERIOD_MS = 500;

/** How often the legend and the toolbar show the newest rows of live data, in ms. */
const SHOW_PERIOD_MS = 100;

/** Writes the value of a legend entry: up to 3 decimals, in the language of the browser. */
const VALUE_FORMAT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

/** A toolbar button: the height of an input, so a button beside a select lines up. */
const BUTTON =
  'inline-flex h-[38px] items-center gap-1.5 border border-grey-300 bg-white px-3 text-xs ' +
  'text-grey-700 transition-colors hover:bg-grey-50 cursor-pointer ' +
  'disabled:cursor-not-allowed disabled:opacity-50';

/** One trace of the chart: a column of the rows, with the name the legend shows. */
export interface ChartTrace {
  /** The index of the column in each row. Column 0 is x, so a trace is 1 or later. */
  column: number;
  /** The name in the legend and at the hover line. A trace is hidden and shown by this name. */
  label: string;
  /** The text of the tooltip of the legend entry, such as the name of the parameter. */
  title?: string;
  /** The colour of the line, as a hex colour. A colour of the palette when not set. */
  color?: string;
  /** The unit after the value, such as `rpm`. */
  unit?: string;
  /** The name of the scale the trace draws on. The first scale when not set. */
  scale?: string;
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

/** Column 0 is a time stamp in epoch µs, as a monitoring sends it. The axis counts seconds. */
export const ELAPSED_TIME: ChartX = { scale: 0.000001, unit: 's', origin: 'first' };

/** Column 0 is a sample number, with no time in it. */
export const SAMPLE_NUMBER: ChartX = { scale: 1, unit: '', origin: 0 };

/** What a page with live data calls on the panel. */
export interface ChartPanelHandle {
  /** Adds rows as the server sends them: `[x, v0, v1, ...]`, with `null` for a missing value. */
  appendRows(rows: readonly GlscopeRow[]): void;
  /** Drops every row. */
  clear(): void;
}

/** The props of `ChartPanel`. */
export interface ChartPanelProps {
  /** The traces, in the order of the legend. */
  traces: ChartTrace[];
  /** The labels of the traces that start hidden. The legend shows them again. */
  hidden?: string[];
  /**
   * Fixed data as columns, x first, which replaces what the chart shows whenever it is another
   * array. Without it the panel shows live data, which the page appends through the ref.
   */
  columns?: Float64Array[];
  /** How the chart reads column 0. A monitoring time stamp when not set. */
  x?: ChartX;
  /**
   * The scales, by name. One auto scale on the left when not set. Keep the object the same while
   * it does not change, because a new one ends a zoom of the user.
   */
  scales?: Record<string, GlscopeScale>;
  /** The height of the chart, in CSS pixels. */
  height?: number;
  /** Whether the panel shows the statistics of the cycle time. x must be a time stamp in µs. */
  showCycleStats?: boolean;
  /**
   * Gets the rows of a CSV button: every row, or the rows in the visible x. Without it the panel
   * has no CSV buttons. A gap is `null`.
   */
  onExport?: (rows: (number | null)[][], range: 'all' | 'visible') => void;
  /** The title at the top of the panel. */
  title?: ReactNode;
  /** Buttons at the right of the title, such as Delete. */
  actions?: ReactNode;
  /** Content between the title and the toolbar, such as a table of the parameters. */
  children?: ReactNode;
}

/**
 * A chart in a box with a toolbar and a legend that shows the value of each trace: the newest
 * value, or the value at the hover line while the mouse is over the chart. A click on a legend
 * entry hides or shows its trace.
 *
 * Live data goes in through the ref: `panelRef.current?.appendRows(rows)`. The toolbar then pauses
 * and resumes the chart, clears it, and sets the window. Fixed data goes in through `columns`.
 */
const ChartPanel = forwardRef<ChartPanelHandle, ChartPanelProps>(function ChartPanel(
  {
    traces,
    hidden = [],
    columns,
    x = ELAPSED_TIME,
    scales = SCALES,
    height = DEFAULT_HEIGHT,
    showCycleStats = false,
    onExport,
    title,
    actions,
    children,
  },
  ref,
) {
  /** The chart, or `null` while there is none. */
  const [scope, setScope] = useState<Glscope | null>(null);
  /** The same chart, for the handle, which must not change with it. */
  const scopeRef = useRef<Glscope | null>(null);
  useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);
  /** Whether the panel shows live data. */
  const live = columns === undefined;

  /** The labels of the hidden traces. The page's `hidden` is only where it starts. */
  const [hiddenLabels, setHiddenLabels] = useState(() => new Set(hidden));
  /** The span of live data the chart shows, in seconds. */
  const [windowS, setWindowS] = useState(5);
  /** The values at the hover line, by label, or `null` while the mouse is not over the chart. */
  const [hover, setHover] = useState<Map<string, number | null> | null>(null);

  // The newest row and the row count change for every batch. A render for every batch would cost
  // more than the chart, so they live in refs, and one render per frame shows them.
  /** The newest row of live data. */
  const newestRef = useRef<GlscopeRow | null>(null);
  /** The time stamp of the newest row, for the next cycle time. */
  const lastXRef = useRef<number | null>(null);
  /** The newest cycle times, as a ring. */
  const deltasRef = useRef(new Float64Array(STATS_DELTAS));
  /** The number of cycle times in the ring, up to its length. */
  const deltaCountRef = useRef(0);
  /** The slot of the next cycle time in the ring. */
  const deltaSlotRef = useRef(0);
  /** The pending timer that shows the newest row, or `null`. */
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Counts the times the panel showed new rows, so the legend renders again. */
  const [, setTick] = useState(0);
  /** The statistics of the cycle time, or `null` before 2 rows. */
  const [stats, setStats] = useState<CycleStats | null>(null);

  /**
   * Shows the newest row within `SHOW_PERIOD_MS`, once however many batches arrive before it. The
   * chart draws every frame by itself. Only the legend and the toolbar wait, because a number that
   * changes every frame cannot be read.
   */
  const requestShow = useCallback(() => {
    if (showTimerRef.current === null) {
      showTimerRef.current = setTimeout(() => {
        showTimerRef.current = null;
        setTick((tick) => tick + 1);
      }, SHOW_PERIOD_MS);
    }
  }, []);
  useEffect(
    () => () => {
      if (showTimerRef.current !== null) {
        clearTimeout(showTimerRef.current);
      }
    },
    [],
  );

  /** Forgets the newest row and the cycle times, for a new start. */
  const forgetRows = useCallback(() => {
    newestRef.current = null;
    lastXRef.current = null;
    deltaCountRef.current = 0;
    deltaSlotRef.current = 0;
    setStats(null);
    requestShow();
  }, [requestShow]);

  useImperativeHandle(
    ref,
    () => ({
      appendRows(rows) {
        if (rows.length === 0) {
          return;
        }
        /** The chart. */
        const chart = scopeRef.current;
        chart?.appendRows(rows);
        /** The ring of cycle times. */
        const deltas = deltasRef.current;
        for (const row of rows) {
          /** The time stamp of the row. */
          const rowX = row[0];
          if (rowX === null) {
            continue;
          }
          if (lastXRef.current !== null) {
            deltas[deltaSlotRef.current] = rowX - lastXRef.current;
            deltaSlotRef.current = (deltaSlotRef.current + 1) % deltas.length;
            deltaCountRef.current = Math.min(deltaCountRef.current + 1, deltas.length);
          }
          lastXRef.current = rowX;
        }
        // A paused chart holds still, so its legend does too.
        if (chart?.dataInfo.paused !== true) {
          newestRef.current = rows[rows.length - 1];
        }
        requestShow();
      },
      clear() {
        scopeRef.current?.clear();
        forgetRows();
      },
    }),
    [forgetRows, requestShow],
  );

  // Live statistics: the newest cycle times, computed again twice a second.
  useEffect(() => {
    if (!live || !showCycleStats) {
      return;
    }
    const timer = setInterval(() => {
      /** The number of cycle times. */
      const count = deltaCountRef.current;
      if (count === 0) {
        return;
      }
      // cycleStats takes time stamps, so the deltas become a running sum. Their order does not
      // change the statistics.
      /** Time stamps whose differences are the cycle times. */
      const stamps = new Float64Array(count + 1);
      for (let index = 0; index < count; index++) {
        stamps[index + 1] = stamps[index] + deltasRef.current[index];
      }
      setStats(cycleStats(stamps));
    }, STATS_PERIOD_MS);
    return () => clearInterval(timer);
  }, [live, showCycleStats]);

  // Fixed data: the chart takes the columns, and the statistics cover every row.
  useEffect(() => {
    if (scope !== null && columns !== undefined) {
      if (columns.length === 0) {
        scope.clear();
      } else {
        scope.setData(columns);
      }
      // The toolbar reads the row count from the chart, so it renders once more.
      requestShow();
    }
  }, [scope, columns, requestShow]);
  /** The statistics of fixed data. */
  const fixedStats = useMemo(
    () =>
      columns !== undefined && showCycleStats && columns.length > 0 ? cycleStats(columns[0]) : null,
    [columns, showCycleStats],
  );

  // A page may build its trace list on every render, so the chart gets a new list only when the
  // content changes. A new list for glscope costs a new layout.
  /** The content of the traces, which decides when the chart gets a new list. */
  const tracesKey = JSON.stringify(traces);
  /** The traces with their colour, in the order of the legend. */
  const colored = useMemo(
    () =>
      (JSON.parse(tracesKey) as ChartTrace[]).map((trace, index) => ({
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
        .map(({ column, label, color, unit, scale }) => ({ column, label, color, unit, scale })),
    [colored, hiddenLabels],
  );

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

  /** Keeps the values at the hover line, by label. */
  const showHover = useCallback((at: GlscopeHover | null) => {
    setHover(at === null ? null : new Map(at.traces.map((trace) => [trace.label, trace.value])));
  }, []);

  /** Pauses a running chart, or resumes a paused one with the rows it collected meanwhile. */
  function switchPause() {
    if (scope === null) {
      return;
    }
    if (paused) {
      scope.resume();
    } else {
      scope.pause();
    }
    requestShow();
  }

  /** The newest value of a column: of the newest live row, or of the last fixed row. */
  function newestValue(column: number): number | null {
    if (columns !== undefined) {
      /** The column. */
      const values = columns[column];
      if (values === undefined || values.length === 0) {
        return null;
      }
      /** The last value. */
      const value = values[values.length - 1];
      return Number.isNaN(value) ? null : value;
    }
    return newestRef.current?.[column] ?? null;
  }

  // Read at each render. A batch of live rows renders once per frame, so a pause by a key of the
  // chart shows in the toolbar within a frame too.
  /** What the chart holds. */
  const info = scope?.dataInfo;
  /** The number of rows the chart holds. */
  const rows = info?.rows ?? 0;
  /** Whether the chart is paused. */
  const paused = info?.paused ?? false;

  return (
    <div className="border border-grey-200 bg-white">
      {(title !== undefined || actions !== undefined) && (
        <div className="flex items-start justify-between gap-3 border-b border-grey-100 px-5 py-3">
          <div>{title}</div>
          {actions}
        </div>
      )}
      {children}
      <div className="flex flex-wrap items-center gap-2 border-b border-grey-100 px-5 py-3">
        {live && (
          <>
            <button
              type="button"
              className={BUTTON}
              onClick={switchPause}
              title={
                paused
                  ? 'Show the rows again as they arrive, with every row that arrived during the pause.'
                  : 'Hold the chart still. Rows that arrive meanwhile are kept and shown on resume.'
              }
            >
              {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                scope?.clear();
                forgetRows();
              }}
              title="Drop the rows in this browser and start the chart over. The server keeps recording."
            >
              <Eraser className="h-4 w-4" />
              Clear
            </button>
          </>
        )}
        <button
          type="button"
          className={BUTTON}
          onClick={() => scope?.resetView()}
          title="Undo a zoom or a pan: x follows the data again and every scale takes its home range."
        >
          <Maximize2 className="h-4 w-4" />
          Reset view
        </button>
        {live && x.unit === 's' && (
          <label className="flex items-center gap-1.5 text-xs text-grey-500">
            Window
            <select
              className="h-[38px] border border-grey-300 bg-white px-2 text-xs"
              value={windowS}
              onChange={(event) => setWindowS(Number(event.target.value))}
            >
              {WINDOWS_S.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds} s
                </option>
              ))}
            </select>
          </label>
        )}
        {onExport !== undefined && (
          <>
            <button
              type="button"
              className={BUTTON}
              disabled={rows === 0}
              onClick={() => scope !== null && onExport(scope.copyRows('all'), 'all')}
              title="Download every row the chart holds as CSV."
            >
              <Download className="h-4 w-4" />
              CSV
            </button>
            <button
              type="button"
              className={BUTTON}
              disabled={rows === 0}
              onClick={() => scope !== null && onExport(scope.copyRows('visible'), 'visible')}
              title="Download the rows in the visible span of the chart as CSV."
            >
              <Download className="h-4 w-4" />
              CSV visible
            </button>
          </>
        )}
        <span className="ml-auto text-xs text-grey-400">
          {rows.toLocaleString()} rows{live ? ` · ${paused ? 'paused' : 'live'}` : ''}
        </span>
      </div>
      <div className="px-5 pt-3">
        <CycleStatsBar stats={live ? stats : fixedStats} />
        <GlscopeReact
          ref={setScope}
          style={{ height }}
          traces={visible}
          scales={scales}
          window={windowS / x.scale}
          xScale={x.scale}
          xUnit={x.unit}
          xOrigin={x.origin}
          onHover={showHover}
        />
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-6 gap-y-1 px-5 py-3 text-xs">
        {colored.map((trace) => {
          /** Whether the chart draws the trace. */
          const shown = !hiddenLabels.has(trace.label);
          /** The value to show: at the hover line, or the newest. */
          const value =
            hover !== null && hover.has(trace.label)
              ? (hover.get(trace.label) ?? null)
              : newestValue(trace.column);
          return (
            <button
              key={trace.label}
              type="button"
              title={trace.title}
              aria-pressed={shown}
              // A legend entry is a button for the click, but it shows names and units as they
              // are written, not in the capitals of a button.
              className="flex min-w-0 cursor-pointer items-center gap-2 text-left font-body normal-case tracking-normal"
              onClick={() => toggle(trace.label)}
            >
              <span
                className="inline-block h-0.5 w-4 shrink-0"
                style={{ backgroundColor: shown ? trace.color : HIDDEN_COLOR }}
              />
              <span
                className={`min-w-0 flex-1 truncate ${shown ? 'text-grey-700' : 'text-grey-400 line-through'}`}
              >
                {trace.label}
              </span>
              <span className="shrink-0 font-mono text-grey-700">
                {value === null ? '—' : VALUE_FORMAT.format(value)}
                {trace.unit ? ` ${trace.unit}` : ''}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
});

export default ChartPanel;
