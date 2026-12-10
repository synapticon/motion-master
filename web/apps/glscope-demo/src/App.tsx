import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  darkTheme,
  DEFAULT_KEYS,
  estimateMemory,
  Glscope,
  lightTheme,
  type GlscopeAction,
  type GlscopeCursors,
  type GlscopeHover,
  type GlscopeJoins,
  type GlscopeKeys,
  type GlscopeLayout,
  type GlscopeLimitGroups,
  type GlscopeTheme,
  type GlscopeTrace,
} from 'glscope';
import { GlscopeReact, type SettableOption } from 'glscope/react';
import { Button, PageHeader } from '@synapticon/ui';
import { checkSettings, checkTiming, DEFAULT_TIMING } from './generator.ts';
import { ButtonRowHelp, CONTROL } from './controls.tsx';
import { BAR_HELP, STATS_HELP, TAB_HELP, TABS, VIEW_BUTTON_HELP, type Tab } from './help.ts';
import {
  DEFAULT_LIMIT_ROWS,
  DEFAULT_SHAPE,
  DEFAULT_SCALE_ROWS,
  DEFAULT_SHARED_TEXTS,
  demoTraces,
  fittedRange,
  fromTexts,
  GENERATOR_FIELDS,
  moveLimitScales,
  generateColumns,
  HOVER_VALUE_FORMATS,
  keyTexts,
  MAX_DRIVES,
  MAX_QUANTITIES,
  newGenerators,
  nonNegativeNumber,
  positiveInteger,
  QUANTITIES,
  scaleEntries,
  toLimits,
  toScales,
  toTexts,
  traceCount,
  withScaleRows,
  Y_FORMATS,
  type DataSettings,
  type GeneratorTexts,
  type HoverStyle,
  type LimitRow,
  type LimitStyle,
  type LimitStyleField,
  type ScaleRow,
  type ScaleRows,
  type SharedTexts,
  type TraceShape,
  type ViewStyle,
} from './model.ts';
import { keyName, keysOf } from './key-names.ts';
import { applyPageTheme, initialPageTheme, storePageTheme, type PageTheme } from './page-theme.ts';
import { AxesPanel } from './panels/AxesPanel.tsx';
import { DataPanel } from './panels/DataPanel.tsx';
import { HoverPanel, type CursorTexts, type HoverTexts } from './panels/HoverPanel.tsx';
import { LimitsPanel } from './panels/LimitsPanel.tsx';
import { RenderingPanel } from './panels/RenderingPanel.tsx';
import { ThemePanel } from './panels/ThemePanel.tsx';
import { TracesPanel } from './panels/TracesPanel.tsx';
import { KeysPanel } from './panels/KeysPanel.tsx';
import { MousePanel } from './panels/MousePanel.tsx';
import { ViewPanel } from './panels/ViewPanel.tsx';
import { CursorTable, HoverTable, INFO_MS, InfoLine, validLocale, type Info } from './readouts.tsx';

// The live generator runs on a timer, the way WebSocket messages arrive, and not in a frame of
// the browser. Each tick sends every row that is due by then. The Data tab changes the interval.
const DEFAULT_APPEND_INTERVAL_MS = 10;

/** The themes of the page, with the label of the switch of each. */
const PAGE_THEMES: [PageTheme, string][] = [
  ['light', 'Light'],
  ['dark', 'Dark'],
];

/** The buttons of the bar at the top of the page, for the help of the bar. */
const BAR_BUTTONS = [BAR_HELP.run, BAR_HELP.fixed, BAR_HELP.clear, BAR_HELP.theme];

/** The numbers of the draw statistics, for their help. */
const STATS_ENTRIES = Object.values(STATS_HELP);

/** The buttons under the chart, for the help of their row. */
const VIEW_BUTTONS = Object.values(VIEW_BUTTON_HELP);

/**
 * A button under the chart that does an action of the chart. It shows the first key of the action,
 * and its tooltip shows every key of it, so a user learns the keys from the buttons.
 */
function ActionButton({
  action,
  keys,
  className = '',
  disabled,
  onClick,
  children,
}: {
  action: GlscopeAction;
  /** The keys that the page set, over the default keys. */
  keys: GlscopeKeys;
  className?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  /** The keys of the action. None when the user turned the action off. */
  const codes = keysOf(keys, action);
  return (
    <Button
      className={`${CONTROL} gap-2 ${className}`}
      disabled={disabled}
      title={codes.length === 0 ? 'No key' : `Keys: ${codes.map(keyName).join(', ')}`}
      onClick={onClick}
    >
      {children}
      {codes.length > 0 && (
        // A thicker bottom edge and a grey fill make it read as a key, with the square corners of
        // the design system.
        <kbd className="min-w-[22px] border border-b-2 border-grey-400 bg-grey-100 px-1 text-center font-body text-xs leading-[16px] text-grey-700 normal-case dark:border-grey-600 dark:bg-grey-800 dark:text-grey-200">
          {keyName(codes[0])}
        </kbd>
      )}
    </Button>
  );
}

/** The width and the height of the chart's container as typed, in CSS pixels. */
export interface ChartSizeTexts {
  width: string;
  height: string;
}

/**
 * Gives the size of the chart's container, the only child of the box, as texts for the fields.
 *
 * @param box The box around the chart.
 * @returns The width and the height, rounded to whole CSS pixels.
 */
function containerSizeTexts(box: HTMLElement): ChartSizeTexts {
  /** The box of the container. */
  const rect = box.firstElementChild!.getBoundingClientRect();
  return { width: String(Math.round(rect.width)), height: String(Math.round(rect.height)) };
}

/**
 * Gives how much larger the box is than the chart's container in one direction: its borders and
 * its padding, which holds the strip below the chart.
 *
 * @param box The box around the chart.
 * @param field The direction.
 * @returns The difference in CSS pixels.
 */
function boxExtra(box: HTMLElement, field: keyof ChartSizeTexts): number {
  /** The computed style of the box. */
  const style = getComputedStyle(box);
  /** The sides of the direction. */
  const sides = field === 'width' ? ['Left', 'Right'] : ['Top', 'Bottom'];
  return sides.reduce(
    (sum, side) =>
      sum +
      (parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) || 0) +
      (parseFloat(style.getPropertyValue(`padding-${side.toLowerCase()}`)) || 0),
    0,
  );
}

/**
 * Gives the width inside the padding of an element.
 *
 * @param element The element.
 * @returns The width in CSS pixels.
 */
function contentWidth(element: HTMLElement): number {
  /** The computed style of the element. */
  const style = getComputedStyle(element);
  return (
    element.clientWidth -
    (parseFloat(style.paddingLeft) || 0) -
    (parseFloat(style.paddingRight) || 0)
  );
}

/** The id of the tab button of a tab, which its panel names. */
function tabId(tab: Tab): string {
  return `tab-${tab}`;
}

export default function App() {
  const [pageTheme, setPageTheme] = useState(initialPageTheme);
  const dark = pageTheme === 'dark';
  // Live data runs from the start, so the chart shows what it does as soon as the page opens.
  const [running, setRunning] = useState(true);
  // The tab of the settings under the chart.
  const [tab, setTab] = useState<Tab>('data');
  // The chart, from the ref of GlscopeReact, for its methods such as append and clear.
  const scopeRef = useRef<Glscope | null>(null);
  // The number of rows sent to the chart since live data started.
  const sentRef = useRef(0);
  // The live generator. It remembers the time of its next row, so Stop and Run go on without a gap.
  const generatorsRef = useRef(newGenerators(traceCount(DEFAULT_SHAPE)));
  // The page time at which the generators' time 0 lies. Run and every restart set it.
  const startRef = useRef(0);
  // The numbers of drives and quantities as typed, the shape they make, and the traces of the
  // chart.
  const [driveCountText, setDriveCountText] = useState(String(DEFAULT_SHAPE.drives));
  const [quantityCountText, setQuantityCountText] = useState(String(DEFAULT_SHAPE.quantities));
  const shapeRef = useRef<TraceShape>(DEFAULT_SHAPE);
  // Whether each drive has its own scale per quantity, so a y zoom stays in the lane of its drive.
  const [scalePerDrive, setScalePerDrive] = useState(false);
  // The traces of the list as typed, which go to the chart. A bad value in the list keeps the
  // chart's traces.
  const [listTraces, setListTraces] = useState(() => demoTraces(shapeRef.current, false));
  const [traceError, setTraceError] = useState<string | null>(null);
  const [layout, setLayout] = useState<GlscopeLayout>('group');
  // The size of the chart's container as typed, in CSS pixels. The fields show the real size, also
  // after a drag of the handle or a change of the window.
  const [chartSizeTexts, setChartSizeTexts] = useState<ChartSizeTexts>({ width: '', height: '' });
  // The resizable box around the chart.
  const chartBoxRef = useRef<HTMLDivElement>(null);
  // Whether a size field is being edited. The size of the box then does not overwrite the fields.
  const editingChartSizeRef = useRef(false);
  // The lane gap as typed, and the last valid gap.
  const [laneGapText, setLaneGapText] = useState('12');
  const [laneGap, setLaneGap] = useState(12);
  // The hover fields as typed, the hover style for the chart, and the message of a bad value.
  const [hoverTexts, setHoverTexts] = useState<HoverTexts>({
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
  // The newest hover report of the chart, the animation frame that shows it, and the copy the page
  // shows. The chart can report more than once per frame, and the page renders once per frame.
  const hoverReportRef = useRef<GlscopeHover | null>(null);
  const hoverFrameRef = useRef<number | null>(null);
  const [hoverReport, setHoverReport] = useState<GlscopeHover | null>(null);
  // The last cursor report of the chart. Cursors change on a click, so the page shows each report.
  const [cursorReport, setCursorReport] = useState<GlscopeCursors | null>(null);
  // The cursor fields as typed, the values for the chart, and the message of a bad value.
  const [cursorTexts, setCursorTexts] = useState<CursorTexts>({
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
  const [viewTexts, setViewTexts] = useState<Record<keyof ViewStyle, string>>({
    zoomStep: '0.8',
    panStep: '0.1',
    minXSpan: '1',
    wheelZoomFactor: '0.9',
    dragZoomFactor: '0.25',
    fitMargin: '0.05',
    autoShrinkDelay: '1000',
  });
  const [viewStyle, setViewStyle] = useState<ViewStyle>({
    zoomStep: 0.8,
    panStep: 0.1,
    minXSpan: 1,
    wheelZoomFactor: 0.9,
    dragZoomFactor: 0.25,
    fitMargin: 0.05,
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
  // The cap of the pixel ratio as typed, and the last valid cap. Empty is no cap.
  const [maxPixelRatioText, setMaxPixelRatioText] = useState('');
  const [maxPixelRatio, setMaxPixelRatio] = useState(Infinity);
  const [reductionThresholdText, setReductionThresholdText] = useState('4');
  const [reductionThreshold, setReductionThreshold] = useState(4);
  // How the segments of a wide trace meet.
  const [joins, setJoins] = useState<GlscopeJoins>('round');
  // Whether the edges of a wide trace are smoothed.
  const [antialias, setAntialias] = useState(true);
  const [showStats, setShowStats] = useState(true);
  // The scales as typed, by name, and the scales of the chart: one per quantity in use, or one per
  // drive and quantity. A row stays when its scale goes out of use, so it comes back as it was.
  const [scaleRows, setScaleRows] = useState<ScaleRows>(DEFAULT_SCALE_ROWS);
  const [scales, setScales] = useState(() =>
    toScales(DEFAULT_SCALE_ROWS, scaleEntries(DEFAULT_SHAPE, false)),
  );
  const [scaleError, setScaleError] = useState<string | null>(null);
  const [gridToggles, setGridToggles] = useState(true);
  const [axisUnits, setAxisUnits] = useState(true);
  // A click on a grid toggle in the chart. The scale row takes the new grid, so the next change of
  // a scale row keeps it.
  function changeGridFromChart(scale: string, shown: boolean) {
    const grid = shown ? 'on' : 'off';
    setScaleRows((rows) => ({ ...rows, [scale]: { ...rows[scale], grid } }));
  }
  // A range the mouse gave a scale in the chart. The scale row takes it, so the next change of a
  // scale row keeps it. The text keeps 6 significant digits.
  function changeRangeFromChart(scale: string, range: [number, number]) {
    /** The value as short text. */
    const text = (value: number) => String(Number(value.toPrecision(6)));
    setScaleRows((rows) => ({
      ...rows,
      [scale]: { ...rows[scale], minText: text(range[0]), maxText: text(range[1]) },
    }));
  }
  // An auto range the chart turned on or off. The scale row takes it.
  function changeAutoFromChart(scale: string, on: boolean) {
    setScaleRows((rows) => ({ ...rows, [scale]: { ...rows[scale], auto: on } }));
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
    }, INFO_MS);
    return () => clearInterval(timer);
  }, []);
  /** Keeps the newest hover report and shows it at the next animation frame. */
  function showHover(hover: GlscopeHover | null) {
    hoverReportRef.current = hover;
    if (hoverFrameRef.current !== null) {
      return;
    }
    hoverFrameRef.current = requestAnimationFrame(() => {
      hoverFrameRef.current = null;
      setHoverReport(hoverReportRef.current);
    });
  }
  // The window as typed, and the last valid window.
  const [windowText, setWindowText] = useState('5000');
  const [chartWindow, setChartWindow] = useState(5000);
  // The capacity as typed, and the capacity of the chart. A new capacity builds a new chart, so it
  // applies only on Enter or when the input loses focus, not on every key.
  const [capacityText, setCapacityText] = useState('120000');
  const [capacity, setCapacity] = useState(120_000);
  // The append interval as typed, and the last valid interval.
  const [appendIntervalText, setAppendIntervalText] = useState(String(DEFAULT_APPEND_INTERVAL_MS));
  const [appendInterval, setAppendInterval] = useState(DEFAULT_APPEND_INTERVAL_MS);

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
    }, appendInterval);
    return () => clearInterval(timer);
  }, [running, appendInterval]);

  // The chart keeps its data through a new theme, so it goes on running.
  function selectPageTheme(theme: PageTheme) {
    setPageTheme(theme);
    applyPageTheme(theme);
    storePageTheme(theme);
    setThemeError(null);
  }

  function editTheme(theme: GlscopeTheme) {
    setThemes({ ...themes, [themeName]: theme });
    setThemeError(null);
  }

  function resetTheme() {
    editTheme({ ...(dark ? darkTheme : lightTheme) });
  }

  /**
   * The memory of live data at the typed capacity, before it applies, and of fixed data at the
   * last valid duration and sample rate, on the canvas that the chart has now.
   */
  function memoryEstimates() {
    /** The settings that live and fixed data share. */
    const shared = {
      traces: traceCount(shapeRef.current),
      reduction,
      canvasWidth: info?.canvasWidth ?? 0,
      canvasHeight: info?.canvasHeight ?? 0,
      wideTraces: listTraces.some((trace) => trace.width !== undefined && trace.width !== 1),
    };
    /** The rows of fixed data. */
    const { sampleRateHz, fixedSeconds } = dataRef.current.timing;
    /** The rows of live data: the typed capacity, or the capacity in use while it is not valid. */
    const liveRows = positiveInteger(capacityText) ?? capacity;
    /** The rows of fixed data. */
    const fixedRows = Math.round(fixedSeconds * sampleRateHz);
    return {
      live: { rows: liveRows, bytes: estimateMemory({ ...shared, rows: liveRows, live: true }) },
      fixed: {
        rows: fixedRows,
        bytes: estimateMemory({ ...shared, rows: fixedRows, live: false }),
      },
    };
  }

  function changeAppendInterval(text: string) {
    setAppendIntervalText(text);
    const value = positiveInteger(text);
    if (value !== undefined) {
      setAppendInterval(value);
    }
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
    // A new number of quantities is a new number of scales, and so is a new number of drives with a
    // scale per drive.
    applyScales(scaleRows);
    applyTraces(demoTraces(shapeRef.current, scalePerDrive));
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
  function changeHover(field: keyof HoverTexts, text: string) {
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
  function changeCursorField(field: keyof CursorTexts, text: string) {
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

  /** Takes a typed cap of the pixel ratio when it is larger than 0. Empty removes the cap. */
  function changeMaxPixelRatio(text: string) {
    setMaxPixelRatioText(text);
    if (text.trim() === '') {
      setMaxPixelRatio(Infinity);
      return;
    }
    const value = nonNegativeNumber(text);
    if (value !== undefined && value > 0) {
      setMaxPixelRatio(value);
    }
  }

  /** Takes a typed reduction threshold when it is a number of 1 or more. */
  function changeReductionThreshold(text: string) {
    setReductionThresholdText(text);
    const value = nonNegativeNumber(text);
    if (value !== undefined && value >= 1) {
      setReductionThreshold(value);
    }
  }

  // The fields follow the size of the box, while nobody edits them.
  useEffect(() => {
    /** The box around the chart. */
    const box = chartBoxRef.current!;
    /** Writes the size of the chart's container into the fields. */
    const observer = new ResizeObserver(() => {
      if (!editingChartSizeRef.current) {
        setChartSizeTexts(containerSizeTexts(box));
      }
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  /**
   * Takes a typed width or height of the chart's container. The box gets that size plus its border
   * and the strip below the chart. Empty gives the box back its size from the page. A size below
   * the smallest size of the box, or wider than the page, is not applied.
   */
  function changeChartSize(field: keyof ChartSizeTexts, text: string) {
    editingChartSizeRef.current = true;
    setChartSizeTexts((texts) => ({ ...texts, [field]: text }));
    /** The box around the chart. */
    const box = chartBoxRef.current!;
    if (text.trim() === '') {
      box.style[field] = '';
      return;
    }
    /** The typed size. */
    const value = nonNegativeNumber(text);
    if (value === undefined) {
      return;
    }
    /** The size of the box for that size of the container. */
    const outer = value + boxExtra(box, field);
    /** The computed style of the box, for its smallest size. */
    const style = getComputedStyle(box);
    /** The smallest size of the box. */
    const min = parseFloat(field === 'width' ? style.minWidth : style.minHeight) || 0;
    /** The largest size of the box: the width of the page column, and no limit for the height. */
    const max = field === 'width' ? contentWidth(box.parentElement!) : Infinity;
    if (outer < min || outer > max) {
      return;
    }
    box.style[field] = `${outer}px`;
  }

  /** Ends the edit of a size field, and shows the real size again. */
  function commitChartSize() {
    editingChartSizeRef.current = false;
    setChartSizeTexts(containerSizeTexts(chartBoxRef.current!));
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
   * them from the next row, and the scale of the quantity fits the new range. A move of the slider
   * leaves the scale as it is, so an auto range can follow the value.
   */
  function changeGenerator(texts: GeneratorTexts) {
    /** Whether only the value of the slider changed. */
    const onlyValue =
      GENERATOR_FIELDS.every(
        (field) => field === 'value' || texts[field] === generatorTexts[editedQuantity][field],
      ) && texts.waveform === generatorTexts[editedQuantity].waveform;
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
    if (onlyValue) {
      return;
    }
    applyScales(
      withRanges(
        scaleRows,
        (quantity) => (quantity === editedQuantity ? fittedRange(settings) : null),
        scalePerDrive,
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
   * Gives the scale rows of the scales in use to the chart. A scale in use with no row gets one.
   * A bad value shows its message and keeps the chart's scales.
   *
   * @param perDrive Whether each drive has its own scales, when that is about to change.
   */
  function applyScales(rows: ScaleRows, perDrive = scalePerDrive) {
    /** The scales in use. */
    const entries = scaleEntries(shapeRef.current, perDrive);
    /** The rows, with one for every scale in use. */
    const all = withScaleRows(rows, entries);
    setScaleRows(all);
    try {
      setScales(toScales(all, entries));
      setScaleError(null);
    } catch (error) {
      setScaleError((error as Error).message);
    }
  }

  /**
   * Gives each scale in use a new range for its quantity, where `rangeOf` gives one.
   *
   * @param rangeOf The range of a quantity, as text for its rows, or `null` to keep its rows.
   */
  function withRanges(
    rows: ScaleRows,
    rangeOf: (quantity: number) => { minText: string; maxText: string } | null,
    perDrive: boolean,
  ): ScaleRows {
    /** The scales in use. */
    const entries = scaleEntries(shapeRef.current, perDrive);
    /** The rows, with one for every scale in use. */
    const all = withScaleRows(rows, entries);
    for (const entry of entries) {
      /** The new range, or `null`. */
      const range = rangeOf(entry.quantity);
      if (range !== null) {
        all[entry.name] = { ...all[entry.name], ...range };
      }
    }
    return all;
  }

  function changeScaleRow(name: string, change: Partial<ScaleRow>) {
    applyScales({ ...scaleRows, [name]: { ...scaleRows[name], ...change } });
  }

  /** Sets every scale to the range of the data of its quantity. */
  function setRangesFromGenerators() {
    applyScales(
      withRanges(
        scaleRows,
        (quantity) => fittedRange(dataRef.current.quantities[quantity]),
        scalePerDrive,
      ),
    );
  }

  /**
   * Switches between scales that the drives share and a scale per drive and quantity. The traces,
   * the scales and the limits of a drive move to the new scales together.
   */
  function changeScalePerDrive(on: boolean) {
    setScalePerDrive(on);
    applyScales(scaleRows, on);
    applyTraces(demoTraces(shapeRef.current, on));
    changeLimitRows(moveLimitScales(limitRows, on));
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
      dragZoomFactor: setViewError,
      fitMargin: setViewError,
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

  /** Whether each tab holds the message of a refused value, so its tab shows a mark. */
  const tabErrors: Record<Tab, boolean> = {
    data: sharedError !== null || generatorError !== null,
    rendering: false,
    axes: xError !== null || localeError !== null || scaleError !== null,
    hover: hoverError !== null || cursorError !== null,
    view: viewError !== null,
    keys: keyError !== null,
    mouse: false,
    limits: limitError !== null,
    traces: traceError !== null,
    theme: themeError !== null,
  };

  /** Moves to the tab before or after with the arrow keys, as a tab list does. */
  function moveTab(event: KeyboardEvent) {
    /** How far to move. */
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) {
      return;
    }
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
    setTab(next);
    document.getElementById(tabId(next))?.focus();
  }

  /** The scales in use. */
  const scaleEntriesInUse = scaleEntries(shapeRef.current, scalePerDrive);
  /** The names of the scales in use. */
  const scalesInUse = scaleEntriesInUse.map((entry) => entry.name);

  /** The panel of each tab. Only the panel of the selected tab is rendered. */
  const panels: Record<Tab, () => ReactNode> = {
    data: () => (
      <DataPanel
        driveCountText={driveCountText}
        quantityCountText={quantityCountText}
        onShapeChange={changeShape}
        scalePerDrive={scalePerDrive}
        onScalePerDriveChange={changeScalePerDrive}
        windowText={windowText}
        onWindowChange={changeWindow}
        capacityText={capacityText}
        onCapacityChange={setCapacityText}
        onCapacityCommit={commitCapacity}
        appendIntervalText={appendIntervalText}
        memory={memoryEstimates()}
        onAppendIntervalChange={changeAppendInterval}
        shared={sharedTexts}
        sharedError={sharedError}
        onSharedChange={changeShared}
        onSetRangesFromGenerators={setRangesFromGenerators}
        quantity={editedQuantity}
        texts={generatorTexts[editedQuantity]}
        error={generatorError}
        onQuantityChange={changeEditedQuantity}
        onChange={changeGenerator}
      />
    ),
    rendering: () => (
      <RenderingPanel
        chartSizeTexts={chartSizeTexts}
        onChartSizeChange={changeChartSize}
        onChartSizeCommit={commitChartSize}
        layout={layout}
        onLayoutChange={changeLayout}
        laneGapText={laneGapText}
        onLaneGapChange={changeLaneGap}
        reduction={reduction}
        onReductionChange={setReduction}
        reductionThresholdText={reductionThresholdText}
        onReductionThresholdChange={changeReductionThreshold}
        maxPixelRatioText={maxPixelRatioText}
        onMaxPixelRatioChange={changeMaxPixelRatio}
        joins={joins}
        onJoinsChange={setJoins}
        antialias={antialias}
        onAntialiasChange={setAntialias}
        showStats={showStats}
        onShowStatsChange={setShowStats}
      />
    ),
    axes: () => (
      <AxesPanel
        yFormatName={yFormatName}
        onYFormatChange={changeYFormat}
        xScaleText={xScaleText}
        onXScaleChange={changeXScale}
        xUnit={xUnit}
        onXUnitChange={setXUnit}
        xOriginFirst={xOriginFirst}
        onXOriginFirstChange={setXOriginFirst}
        localeText={localeText}
        onLocaleChange={changeLocale}
        gridToggles={gridToggles}
        onGridTogglesChange={setGridToggles}
        axisUnits={axisUnits}
        onAxisUnitsChange={setAxisUnits}
        scaleRows={scaleEntriesInUse.map((entry) => [entry.name, scaleRows[entry.name]] as const)}
        onScaleRowChange={changeScaleRow}
        xError={xError}
        localeError={localeError}
        scaleError={scaleError}
      />
    ),
    hover: () => (
      <HoverPanel
        hoverTexts={hoverTexts}
        onHoverChange={changeHover}
        hoverLabels={hoverLabels}
        onHoverLabelsChange={switchHoverLabels}
        valueFormat={hoverValueFormat}
        onValueFormatChange={changeHoverValueFormat}
        hoverError={hoverError}
        cursorTexts={cursorTexts}
        onCursorChange={changeCursorField}
        cursorShade={cursorShade}
        onCursorShadeChange={setCursorShade}
        cursorError={cursorError}
      />
    ),
    view: () => (
      <ViewPanel viewTexts={viewTexts} onViewChange={changeViewField} viewError={viewError} />
    ),
    keys: () => <KeysPanel keyTexts={keyFields} onKeyChange={changeKeys} keyError={keyError} />,
    mouse: () => <MousePanel />,
    limits: () => (
      <LimitsPanel
        rows={limitRows}
        scales={scalesInUse}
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
    ),
    traces: () => (
      <TracesPanel
        traces={listTraces}
        shape={shapeRef.current}
        scalePerDrive={scalePerDrive}
        error={traceError}
        onChange={applyTraces}
      />
    ),
    theme: () => (
      <ThemePanel
        name={themeName}
        theme={themes[themeName]}
        error={themeError}
        onChange={editTheme}
        onReset={resetTheme}
      />
    ),
  };

  return (
    <div className="flex min-h-screen flex-col">
      {/* PageHeader takes no class, so the wrapper makes it smaller on a short window. */}
      <div className="short:[&_h1]:text-2xl short:[&>div]:py-3">
        <PageHeader
          eyebrow="glscope"
          title="Demo"
          icon={
            // BASE_URL is the base of the demo, so the logo loads where the demo is deployed.
            // The logo spans from the top of the eyebrow letters to the baseline of the title.
            <img
              src={`${import.meta.env.BASE_URL}favicon.svg`}
              alt=""
              className="h-[54px] w-[54px] short:h-[46px] short:w-[46px]"
            />
          }
          description={
            <>
              High-performance WebGL2 time-series charting library.
              <br />
              Stream live data into the chart below and change any setting.{' '}
              {/* BASE_URL is the base of the demo, so the link works where the demo is deployed. */}
              <a
                className="text-syn-red hover:underline"
                href={`${import.meta.env.BASE_URL}benchmark.html`}
                title="How long one draw takes, by trace count, visible span, line width and reduction."
              >
                Benchmark it
              </a>{' '}
              on your computer, or read the{' '}
              <a
                className="text-syn-red hover:underline"
                href="https://github.com/synapticon/motion-master/tree/main/web/packages/glscope"
                target="_blank"
                rel="noopener noreferrer"
                title="The README of glscope on GitHub: how to install it, its API and every option."
              >
                README
              </a>{' '}
              to use it in your own page.
            </>
          }
        />
      </div>
      {/* The bar stays at the top while the page scrolls, so Run and Stop are always in reach. On a
          short window it scrolls away, because there it would take a fifth of the height. */}
      <div className="sticky top-0 z-10 short:static flex flex-wrap items-center gap-3 border-b border-grey-300 bg-white px-8 py-3 dark:border-grey-800 dark:bg-grey-900">
        {/* A fixed width, so the controls after it do not move when Run becomes Stop. */}
        <Button
          className={`${CONTROL} w-[72px]`}
          onClick={() => setRunning(!running)}
          title={
            running ? 'Stops the live data. The rows stay on the chart.' : 'Starts the live data.'
          }
        >
          {running ? 'Stop' : 'Run'}
        </Button>
        <Button className={CONTROL} onClick={showFixed} title={BAR_HELP.fixed.short}>
          Fixed data
        </Button>
        <Button className={CONTROL} onClick={clearData} title={BAR_HELP.clear.short}>
          Clear
        </Button>
        <ButtonRowHelp name="the buttons of this bar" entries={BAR_BUTTONS} />
        <div role="group" aria-label="Theme" className="ml-auto flex">
          {PAGE_THEMES.map(([theme, label]) => (
            <Button
              key={theme}
              className={`${CONTROL} -ml-px w-[72px] ${pageTheme === theme ? 'bg-syn-red text-white' : ''}`}
              aria-pressed={pageTheme === theme}
              onClick={() => selectPageTheme(theme)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-4 px-8 py-6">
        {/* The help of the statistics sits at the right of the info line, above the plot where the
            statistics are. */}
        <div className="flex items-start justify-between gap-3">
          <InfoLine info={info} locale={readoutLocale} />
          <ButtonRowHelp name="the draw statistics" entries={STATS_ENTRIES} />
        </div>
        {/* `resize` adds a handle at the bottom right corner. It needs `overflow-hidden`. The box
            leaves a strip free below the chart, because Safari gives a press on the handle to a
            child that covers it, and the chart would take it as a drag. The chart draws no focus
            outline, so the border turns red while the chart has the focus and takes the keys. */}
        <div
          ref={chartBoxRef}
          className="h-[480px] min-h-24 short:h-[80dvh] w-full min-w-48 resize overflow-hidden pb-[16px] border border-grey-700 focus-within:border-syn-red motion-safe:duration-300"
        >
          <GlscopeReact
            ref={scopeRef}
            className="h-full w-full"
            capacity={capacity}
            theme={themes[themeName]}
            traces={listTraces}
            scales={scales}
            layout={layout}
            laneGap={laneGap}
            window={chartWindow}
            reduction={reduction}
            reductionThreshold={reductionThreshold}
            maxPixelRatio={maxPixelRatio}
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
            dragZoomFactor={viewStyle.dragZoomFactor}
            fitMargin={viewStyle.fitMargin}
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
            onHover={showHover}
            onCursors={setCursorReport}
            onOptionError={showOptionError}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton action="zoomInX" keys={keys} onClick={() => scopeRef.current?.zoomInX()}>
            Zoom in
          </ActionButton>
          <ActionButton action="zoomOutX" keys={keys} onClick={() => scopeRef.current?.zoomOutX()}>
            Zoom out
          </ActionButton>
          <ActionButton action="panLeft" keys={keys} onClick={() => scopeRef.current?.panLeft()}>
            Pan left
          </ActionButton>
          <ActionButton action="panRight" keys={keys} onClick={() => scopeRef.current?.panRight()}>
            Pan right
          </ActionButton>
          {/* What Space does now: hold the view, or follow the data again. Resume and Follow both
              follow, but only Resume brings in the rows collected during a pause, so each has its
              own label. Fixed data that the view follows has nothing to pause. A fixed width, so
              the buttons after it do not move when the label changes. */}
          <ActionButton
            action="toggleLive"
            keys={keys}
            className="w-[136px]"
            disabled={info?.live === false && info.following}
            onClick={() => scopeRef.current?.toggleLive()}
          >
            {info?.paused ? 'Resume' : info?.following === false ? 'Follow' : 'Pause'}
          </ActionButton>
          <ActionButton
            action="resetView"
            keys={keys}
            onClick={() => scopeRef.current?.resetView()}
          >
            Reset view
          </ActionButton>
          <ActionButton action="fitY" keys={keys} onClick={() => scopeRef.current?.fitY()}>
            Fit y
          </ActionButton>
          <ActionButton
            action="clearCursors"
            keys={keys}
            onClick={() => scopeRef.current?.clearCursors()}
          >
            Clear cursors
          </ActionButton>
          <ButtonRowHelp name="the buttons under the chart" entries={VIEW_BUTTONS} />
        </div>
        {/* The hover values and the cursor values side by side, so a reader can compare them. */}
        <div className="flex flex-wrap items-start gap-7">
          <HoverTable hover={hoverReport} traces={listTraces} locale={readoutLocale} />
          <CursorTable cursors={cursorReport} traces={listTraces} locale={readoutLocale} />
        </div>
      </div>
      <section className="flex flex-col gap-5 px-8 pb-8">
        <div
          role="tablist"
          aria-label="Settings"
          className="flex flex-wrap border-b border-grey-300 dark:border-grey-800"
          onKeyDown={moveTab}
        >
          {TABS.map((item) => (
            <button
              key={item}
              id={tabId(item)}
              type="button"
              role="tab"
              aria-selected={tab === item}
              aria-controls="tab-panel"
              tabIndex={tab === item ? 0 : -1}
              className={`-mb-px h-[38px] cursor-pointer border-b-2 px-4 text-xs ${
                tab === item
                  ? 'border-syn-red text-syn-red'
                  : 'border-transparent text-grey-600 hover:text-syn-red'
              }`}
              onClick={() => setTab(item)}
            >
              {TAB_HELP[item].title}
              {/* A refused value in a tab that is not shown would go unseen without a mark. */}
              {tabErrors[item] && (
                <span className="ml-1 text-status-bad" aria-label="holds an error">
                  ●
                </span>
              )}
            </button>
          ))}
        </div>
        <div
          id="tab-panel"
          role="tabpanel"
          aria-labelledby={tabId(tab)}
          className="flex flex-col gap-5"
        >
          {panels[tab]()}
        </div>
      </section>
      {/* The footer of motion-master.synapticon.com, with a line like the one under the header. Its
          grey is lighter in the dark theme, where the grey of the landing page cannot be read. On
          a page shorter than the window, it sits at the bottom of the window. */}
      <footer className="mt-auto border-t border-grey-200 px-8 py-[24px] text-[13px] text-grey-800 dark:text-grey-500">
        &copy; 2026 Synapticon GmbH
      </footer>
    </div>
  );
}
