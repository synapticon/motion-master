// The benchmark page of glscope. It draws data in a matrix of cases, the number of traces, the
// visible span, the line width and the reduction, and measures each draw. It uses no React, so the times hold
// only the chart. The numbers depend on the computer and the browser, so a result names both.

import { darkTheme, Glscope, lightTheme, type GlscopeMemory, type GlscopeTrace } from 'glscope';
import { btnOutline } from '@synapticon/ui';
import './index.css';
import { applyPageTheme, initialPageTheme, storePageTheme, type PageTheme } from './page-theme.ts';
import { CONTROL, INPUT } from './styles.ts';

/** The width of the plot that the issue names: about 2000 device pixels. */
const DEVICE_WIDTH = 2000;

/** The height of the chart, in CSS pixels. */
const CSS_HEIGHT = 500;

/** The draws before each case is measured, so the browser has compiled the code that runs. */
const WARM_UP_DRAWS = 3;

/** The colours of the traces, in turn. */
const COLORS = ['#00849b', '#e0004d', '#1976d2', '#f57c00', '#388e3c', '#7b1fa2', '#5d4037'];

/** One case of the matrix. */
interface BenchCase {
  /** The number of traces. */
  traces: number;
  /**
   * The visible span of x in ms, as the window of live data, or `null` for fixed data with every
   * row visible.
   */
  span: number | null;
  /** The line width of every trace, in CSS pixels. */
  width: number;
  /** Whether the chart reduces dense rows to the min and max of each pixel column. */
  reduction: boolean;
}

/** What one case measured. */
interface BenchResult extends BenchCase {
  /** The rows inside the visible x, per trace. */
  visibleRows: number;
  /** The points the GPU drew in one draw, summed over the traces. */
  drawnPoints: number;
  /** The median time of `draw()`, in ms. */
  drawMedian: number;
  /** The longest time of `draw()`, in ms. */
  drawMax: number;
  /** The median time until the GPU has drawn the frame, `draw()` and the wait for the GPU, in ms. */
  frameMedian: number;
  /** The longest time until the GPU has drawn the frame, in ms. */
  frameMax: number;
  /** The median time that the GPU took for one draw, in ms, or `null` without a GPU timer. */
  gpuMedian: number | null;
  /** The longest time that the GPU took for one draw, in ms, or `null` without a GPU timer. */
  gpuMax: number | null;
  /** The bytes that the chart holds on the CPU after the draws of the case. */
  cpuBytes: number;
  /** The bytes that the chart holds on the GPU after the draws of the case. */
  gpuBytes: number;
}

/** The constants of `EXT_disjoint_timer_query_webgl2` that the bench uses. */
interface TimerQueryExtension {
  /** The target of a query that measures the time of the GPU commands between begin and end. */
  TIME_ELAPSED_EXT: number;
  /** The parameter that says whether the GPU clock jumped, which makes the open queries invalid. */
  GPU_DISJOINT_EXT: number;
}

/**
 * Finds an element of the page by its id.
 *
 * @param id The id.
 * @returns The element.
 * @throws When the page has no such element.
 */
function element<T extends HTMLElement>(id: string): T {
  /** The element, or `null`. */
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`The page has no element ${id}`);
  }
  return found as T;
}

/**
 * Reads a list of numbers from a text, such as `8, 64`.
 *
 * @param text The text.
 * @returns The numbers.
 * @throws When an entry is not a number larger than 0.
 */
function readList(text: string): number[] {
  return text.split(',').map((entry) => {
    /** The number of the entry. */
    const value = Number(entry.trim());
    if (!(value > 0 && Number.isFinite(value))) {
      throw new Error(`"${entry.trim()}" is not a number larger than 0`);
    }
    return value;
  });
}

/**
 * Reads a list of spans from a text, such as `all, 5000`. `all` is every row of fixed data.
 *
 * @param text The text.
 * @returns The spans in ms, `null` for `all`.
 * @throws When an entry is neither `all` nor a number larger than 0.
 */
function readSpans(text: string): (number | null)[] {
  return text.split(',').map((entry) => (entry.trim() === 'all' ? null : readList(entry)[0]));
}

/**
 * Makes fixed data: x in ms at 1 kHz, and one column per trace. Each trace is a sine of its own
 * frequency with noise, so the reduction has real minima and maxima to find.
 *
 * @param rows The number of rows.
 * @param traces The number of trace columns.
 * @returns The columns, x first.
 */
function makeData(rows: number, traces: number): Float64Array[] {
  /** The x column. */
  const x = new Float64Array(rows);
  for (let row = 0; row < rows; row++) {
    x[row] = row;
  }
  /** The trace columns. */
  const columns = Array.from({ length: traces }, (_, trace) => {
    /** The column of this trace. */
    const column = new Float64Array(rows);
    /** The angle per row: one period in 1 to 3 seconds. */
    const step = (2 * Math.PI) / (1000 + (trace % 8) * 250);
    for (let row = 0; row < rows; row++) {
      column[row] = Math.sin(row * step + trace) + (Math.random() - 0.5) * 0.1;
    }
    return column;
  });
  return [x, ...columns];
}

/**
 * The traces of a case, all on one auto scale.
 *
 * @param count The number of traces.
 * @param width The line width, in CSS pixels.
 * @returns The traces.
 */
function makeTraces(count: number, width: number): GlscopeTrace[] {
  return Array.from({ length: count }, (_, index) => ({
    column: index + 1,
    label: `Trace ${index + 1}`,
    color: COLORS[index % COLORS.length],
    width,
  }));
}

/**
 * Waits for the next frame, so the browser can lay out the page and show the status.
 *
 * @returns A promise that resolves in the next frame.
 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * The median of numbers.
 *
 * @param values The numbers, at least one.
 * @returns The median.
 */
function median(values: number[]): number {
  /** The numbers in order. */
  const sorted = [...values].sort((a, b) => a - b);
  /** The middle index. */
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Measures one case.
 *
 * @param scope The chart, with the data of the case set.
 * @param gl The WebGL2 context of the chart, for the read that waits for the GPU.
 * @param timer The GPU timer extension, or `null` when the browser does not offer it.
 * @param draws The number of measured draws.
 * @returns The draw times, the frame times and the GPU times, in ms, the visible rows and the
 *   points of the last draw, and the memory of the chart after it. The GPU times are empty without
 *   a timer.
 */
async function measure(
  scope: Glscope,
  gl: WebGL2RenderingContext,
  timer: TimerQueryExtension | null,
  draws: number,
): Promise<{
  drawTimes: number[];
  frameTimes: number[];
  gpuTimes: number[];
  drawnPoints: number;
  visibleRows: number;
  memory: GlscopeMemory;
}> {
  /** The pixel that the read writes. */
  const pixel = new Uint8Array(4);
  /** The time of each draw. */
  const drawTimes: number[] = [];
  /** The time of each frame. */
  const frameTimes: number[] = [];
  /** The GPU time query of each measured draw. */
  const queries: WebGLQuery[] = [];
  /** Whether the GPU clock jumped during a measured draw. */
  let disjoint = false;
  if (timer !== null) {
    // Reading the flag clears it, so a jump before the case does not count.
    gl.getParameter(timer.GPU_DISJOINT_EXT);
  }
  for (let draw = 0; draw < WARM_UP_DRAWS + draws; draw++) {
    /** The GPU time query of this draw, or `null` for a warm-up draw or without a timer. */
    const query = timer !== null && draw >= WARM_UP_DRAWS ? gl.createQuery() : null;
    if (query !== null && timer !== null) {
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    }
    /** The start of the draw. */
    const start = performance.now();
    scope.draw();
    /** The end of the WebGL calls on the CPU. */
    const drawn = performance.now();
    if (query !== null && timer !== null) {
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      queries.push(query);
    }
    // readPixels must return the pixel, so it waits until the GPU has run every call before it.
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    /** The end of the frame. */
    const end = performance.now();
    if (draw >= WARM_UP_DRAWS) {
      drawTimes.push(drawn - start);
      frameTimes.push(end - start);
    }
    if (timer !== null && gl.getParameter(timer.GPU_DISJOINT_EXT) === true) {
      disjoint = true;
    }
  }
  /** The GPU time of each measured draw. */
  const gpuTimes: number[] = [];
  for (const query of queries) {
    // WebGL gives a query result only after the page returns to the browser.
    while (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) !== true) {
      await nextFrame();
    }
    if (timer !== null && gl.getParameter(timer.GPU_DISJOINT_EXT) === true) {
      disjoint = true;
    }
    /** The GPU time of the draw, in ns. */
    const nanoseconds = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
    gpuTimes.push(nanoseconds / 1e6);
    gl.deleteQuery(query);
  }
  return {
    drawTimes,
    frameTimes,
    // A jump of the GPU clock makes every time of the case invalid.
    gpuTimes: disjoint ? [] : gpuTimes,
    drawnPoints: scope.dataInfo.drawnPoints,
    visibleRows: scope.dataInfo.visibleRows,
    memory: scope.dataInfo.memory,
  };
}

/**
 * Writes a time in ms with two decimals.
 *
 * @param time The time.
 * @returns The text.
 */
function ms(time: number): string {
  return time.toFixed(2);
}

/**
 * Writes a number of bytes in MB, with one decimal.
 *
 * @param bytes The bytes.
 * @returns The text.
 */
function mb(bytes: number): string {
  return (bytes / 1e6).toFixed(1);
}

/** The classes of a header title with a tooltip: the dotted underline of the demo. */
const HELP_UNDERLINE =
  'cursor-help underline decoration-grey-300 decoration-dotted underline-offset-2 dark:decoration-grey-700';

/** One column of the result table. */
interface Column {
  /** The title in the header. */
  title: string;
  /**
   * The least width of the column, in characters. It holds the widest value of a usual run, such
   * as 64,000,000 points or 10000 ms, so the column does not grow while the rows come in. A wider
   * value still widens the column.
   */
  width: number;
  /** What the column shows, as the tooltip of its header. */
  help: string;
}

/** The columns of the result table, in order. */
const COLUMNS: Column[] = [
  { title: 'Traces', width: 3, help: 'The number of traces that the case draws.' },
  {
    title: 'Span',
    width: 8,
    help: 'The visible span of x. "all" shows every row as fixed data. A span in ms shows live data, with the view at the newest row.',
  },
  { title: 'Visible rows', width: 9, help: 'The rows inside the visible x, per trace.' },
  { title: 'Width', width: 3, help: 'The line width of every trace, in CSS pixels.' },
  {
    title: 'Reduction',
    width: 3,
    help: 'Whether the chart reduces dense rows to the minimum and the maximum of each pixel column. Each case runs once with reduction on and once with it off.',
  },
  {
    title: 'Points',
    width: 10,
    help: 'The points that the GPU drew in one draw, for all traces together.',
  },
  { title: 'Draw median', width: 6, help: 'The median time of draw() on the CPU, in ms.' },
  { title: 'Draw max', width: 6, help: 'The longest time of draw() on the CPU, in ms.' },
  {
    title: 'Frame median',
    width: 6,
    help: 'The median time until the GPU has drawn the frame, in ms. That is draw() plus the wait for the GPU.',
  },
  {
    title: 'Frame max',
    width: 6,
    help: 'The longest time until the GPU has drawn the frame, in ms. That is draw() plus the wait for the GPU.',
  },
  {
    title: 'GPU median',
    width: 6,
    help: 'The median time that the GPU took for one draw, in ms. "n/a" when the browser has no GPU timer, or when the GPU clock jumped.',
  },
  {
    title: 'GPU max',
    width: 6,
    help: 'The longest time that the GPU took for one draw, in ms. "n/a" when the browser has no GPU timer, or when the GPU clock jumped.',
  },
  {
    title: 'CPU MB',
    width: 6,
    help: 'The memory that the chart holds on the CPU, in MB, after the draws of the case: the columns, the search copy of x and, with reduction on, the pyramids. With span "all", the columns are the arrays of the benchmark, which the chart keeps and does not copy. The browser adds its own overhead.',
  },
  {
    title: 'GPU MB',
    width: 6,
    help: 'The memory that the chart asked for on the GPU, in MB, after the draws of the case: the buffers of the columns, the cover images of wide traces and, with reduction on, the copies of the columns and of the pyramids. The driver adds its own overhead and padding, and the browser does not report it.',
  },
  {
    title: 'Fits 16.7 ms',
    width: 3,
    help: '"yes" when the frame median is 16.7 ms or less, the length of one frame at 60 Hz.',
  },
];

/** The columns that turn red when the frame median does not fit one frame at 60 Hz. */
const FIT_COLUMNS = new Set(['Frame median', 'Fits 16.7 ms']);

/** The column titles, in order. */
const HEADERS = COLUMNS.map((column) => column.title);

/**
 * Whether the median frame of a case fits one frame at 60 Hz, 16.7 ms.
 *
 * @param result The result.
 * @returns `true` when the frame median is 16.7 ms or less.
 */
function fits(result: BenchResult): boolean {
  return result.frameMedian <= 1000 / 60;
}

/** A level of the score, with the longest frame median it allows, in ms, and its badge classes. */
interface ScoreLevel {
  /** The name of the level. */
  name: string;
  /** The longest frame median of the level, in ms. */
  limit: number;
  /** The classes of the badge that shows the level. */
  badge: string;
}

/**
 * The levels of the score, from the best. A level holds when the slowest case with reduction on
 * fits its frame: one frame at 60 Hz, one at 30 Hz, or neither.
 */
const SCORE_LEVELS: ScoreLevel[] = [
  { name: 'Smooth', limit: 1000 / 60, badge: 'bg-status-good text-white' },
  { name: 'Usable', limit: 1000 / 30, badge: 'bg-status-warn text-black' },
  { name: 'Slow', limit: Infinity, badge: 'bg-syn-red text-white' },
];

/**
 * The score of a run: the level of the slowest case with reduction on. Reduction is on by default,
 * so those cases show what the chart gives a user. The cases with reduction off are stress tests.
 *
 * @param all The results of the run.
 * @returns The level and the slowest case, or `null` when no case had reduction on.
 */
function score(all: BenchResult[]): { level: ScoreLevel; slowest: BenchResult } | null {
  /** The cases with reduction on. */
  const reduced = all.filter((result) => result.reduction);
  if (reduced.length === 0) {
    return null;
  }
  /** The case with the longest frame median. */
  const slowest = reduced.reduce((a, b) => (b.frameMedian > a.frameMedian ? b : a));
  return {
    level: SCORE_LEVELS.find((level) => slowest.frameMedian <= level.limit)!,
    slowest,
  };
}

/**
 * The sentence after the level of a score: the slowest case and its frame median.
 *
 * @param slowest The slowest case with reduction on.
 * @returns The text.
 */
function scoreReason(slowest: BenchResult): string {
  return (
    `The slowest case with reduction on takes ${ms(slowest.frameMedian)} ms: ` +
    `${slowest.traces} traces, span ${slowest.span === null ? 'all' : `${slowest.span} ms`}, ` +
    `width ${slowest.width}.`
  );
}

/**
 * Shows the score of the results, or nothing before a run is complete.
 *
 * @param complete Whether the run is complete. A partial run gets no score.
 */
function showScore(complete: boolean): void {
  /** The line of the score. */
  const line = element<HTMLParagraphElement>('score');
  /** The score, or `null`. */
  const found = complete ? score(results) : null;
  scoreLine = found === null ? '' : `Score: ${found.level.name}. ${scoreReason(found.slowest)}`;
  line.replaceChildren();
  if (found === null) {
    return;
  }
  /** The badge of the level. */
  const badge = document.createElement('span');
  badge.className = `px-2 py-0.5 font-semibold ${found.level.badge}`;
  badge.textContent = found.level.name;
  line.append('Score: ', badge, ` ${scoreReason(found.slowest)}`);
}

/**
 * The cells of one result, in the order of `COLUMNS`.
 *
 * @param result The result.
 * @returns The texts of the cells.
 */
function cells(result: BenchResult): string[] {
  return [
    String(result.traces),
    result.span === null ? 'all' : `${result.span} ms`,
    result.visibleRows.toLocaleString('en-US'),
    String(result.width),
    result.reduction ? 'on' : 'off',
    result.drawnPoints.toLocaleString('en-US'),
    ms(result.drawMedian),
    ms(result.drawMax),
    ms(result.frameMedian),
    ms(result.frameMax),
    result.gpuMedian === null ? 'n/a' : ms(result.gpuMedian),
    result.gpuMax === null ? 'n/a' : ms(result.gpuMax),
    mb(result.cpuBytes),
    mb(result.gpuBytes),
    fits(result) ? 'yes' : 'no',
  ];
}

/**
 * The computer and the browser, as far as the page can tell: the GPU that WebGL names, the screen
 * scale and the browser.
 *
 * @param gl The WebGL2 context.
 * @returns One line of text.
 */
function environment(gl: WebGL2RenderingContext): string {
  /** The extension that names the GPU itself, which some browsers do not offer. */
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  /** The GPU. Without the extension, the browser gives only a generic name. */
  const renderer = String(
    gl.getParameter(info === null ? gl.RENDERER : info.UNMASKED_RENDERER_WEBGL),
  );
  return `GPU: ${renderer} · device pixel ratio ${window.devicePixelRatio} · ${navigator.userAgent}`;
}

/** The theme of the page and of the chart. */
let pageTheme: PageTheme = initialPageTheme();

/** The chart of the run that goes on, or `null` between runs. */
let runningScope: Glscope | null = null;

/** The results of the last run. */
let results: BenchResult[] = [];

/** The environment line of the last run. */
let environmentLine = '';

/** The settings of the last run that the table does not show: the rows and the draws per case. */
let settingsLine = '';

/** The score of the last run as one line, or empty when it has none. */
let scoreLine = '';

/**
 * Puts the content of a cell in a box with the least width of its column. A table cell takes no
 * min-width, so the least width is on a box inside the cell. The box is in the monospace font, so
 * a width in characters fits the values.
 *
 * @param column The index of the column.
 * @param content The HTML of the cell.
 * @returns The HTML of the box.
 */
function leastWidth(column: number, content: string): string {
  return `<span class="inline-block font-mono" style="min-width: ${COLUMNS[column].width}ch">${content}</span>`;
}

/**
 * Shows the results in the table.
 */
function showResults(): void {
  /** The table. */
  const table = element<HTMLTableElement>('results');
  /** The header cells. The box keeps the least width in the monospace font of the values. */
  const head = COLUMNS.map(
    ({ title, help }, index) =>
      `<th class="p-1 pr-4 font-normal whitespace-nowrap text-grey-600">` +
      leastWidth(
        index,
        // The dotted underline says that the title has a tooltip, as on the info line of the demo.
        `<span class="font-body ${HELP_UNDERLINE}" title="${help.replaceAll('"', '&quot;')}">` +
          `${title}</span>`,
      ) +
      `</th>`,
  ).join('');
  /** The rows. */
  const body = results
    .map(
      (result) =>
        `<tr>${cells(result)
          .map(
            (cell, column) =>
              // Red text marks the frame median that does not fit one frame at 60 Hz, and its "no".
              `<td class="p-1 pr-4 font-mono whitespace-nowrap` +
              `${!fits(result) && FIT_COLUMNS.has(COLUMNS[column].title) ? ' text-syn-red' : ''}">` +
              `${leastWidth(column, cell)}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');
  table.innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
  // Nothing to copy before the first case is done.
  element<HTMLButtonElement>('copy').disabled = results.length === 0;
}

/**
 * The results as a Markdown table, with the environment above it, for an issue or a PR.
 *
 * @returns The Markdown text.
 */
function markdown(): string {
  /** The rows of the table. */
  const rows = [HEADERS, HEADERS.map(() => '---'), ...results.map(cells)];
  return (
    `${environmentLine}\n\n${settingsLine}\n\n` +
    (scoreLine === '' ? '' : `${scoreLine}\n\n`) +
    `${rows.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n`
  );
}

/**
 * Runs every case of the form and shows the results.
 */
async function run(): Promise<void> {
  /** The line that says what runs. */
  const status = element<HTMLParagraphElement>('status');
  /** The button that starts a run. */
  const button = element<HTMLButtonElement>('run');
  /** The box of the chart. */
  const box = element<HTMLDivElement>('chart');
  /** The chart, or `null` before it is built. */
  let scope: Glscope | null = null;
  button.disabled = true;
  try {
    /** The number of rows. */
    const rows = readList(element<HTMLInputElement>('rows').value)[0];
    /** The numbers of traces. */
    const traceCounts = readList(element<HTMLInputElement>('traces').value);
    /** The visible spans. */
    const spans = readSpans(element<HTMLInputElement>('spans').value);
    /** The line widths. */
    const widths = readList(element<HTMLInputElement>('widths').value);
    /** The measured draws per case. */
    const draws = Math.round(readList(element<HTMLInputElement>('draws').value)[0]);
    /** The text of the cap of the pixel ratio. Empty is no cap. */
    const capText = element<HTMLInputElement>('max-pixel-ratio').value.trim();
    /** The cap of the pixel ratio, or `Infinity` for none. */
    const maxPixelRatio = capText === '' ? Infinity : readList(capText)[0];
    /** The number of cases: each count of traces, span and width, with reduction on and off. */
    const total = traceCounts.length * spans.length * widths.length * 2;
    /** The number of the case that runs, from 1. */
    let caseNumber = 0;
    // The plot is about DEVICE_WIDTH device pixels wide. The axis takes a little of the box.
    box.style.width = `${DEVICE_WIDTH / window.devicePixelRatio}px`;
    box.style.height = `${CSS_HEIGHT}px`;
    box.replaceChildren();
    element<HTMLDivElement>('chart-frame').classList.remove('hidden');
    scope = new Glscope(box, {
      theme: pageTheme === 'dark' ? darkTheme : lightTheme,
      // The ring holds every row, so live data has as many rows as fixed data.
      capacity: rows,
      scales: { y: { side: 'left', range: [-1.5, 1.5], auto: true } },
      // A cap draws the same box with fewer pixels, so a run with it and a run without it compare
      // the cost of the pixels on a screen with a high pixel ratio.
      maxPixelRatio,
    });
    runningScope = scope;
    // The chart's own context: getContext gives the context that the canvas already has.
    /** The WebGL2 context of the trace canvas, the second of the three canvases. */
    const gl = box.querySelectorAll('canvas')[1].getContext('webgl2');
    if (gl === null) {
      throw new Error('The chart has no WebGL2 context');
    }
    /** The GPU timer, or `null` when the browser does not offer it. */
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExtension | null;
    environmentLine = environment(gl);
    settingsLine =
      `${rows.toLocaleString('en-US')} rows, ${draws} draws per case, ` +
      `max pixel ratio ${maxPixelRatio === Infinity ? 'none' : maxPixelRatio}`;
    element<HTMLParagraphElement>('environment').textContent =
      `${environmentLine} · ${settingsLine}`;
    results = [];
    showScore(false);
    showResults();
    for (const traces of traceCounts) {
      status.textContent = `Making ${rows.toLocaleString('en-US')} rows of ${traces} traces …`;
      await nextFrame();
      /** The data of every case with this number of traces. */
      const data = makeData(rows, traces);
      for (const span of spans) {
        if (span === null) {
          scope.setData(data);
        } else {
          // Live data: the view follows the newest row and shows the window.
          scope.clear();
          scope.setWindow(span);
          scope.append(data);
        }
        for (const width of widths) {
          for (const reduction of [true, false]) {
            caseNumber++;
            status.textContent =
              `Case ${caseNumber} of ${total}: ${traces} traces, span ${span ?? 'all'}, ` +
              `width ${width}, ` +
              `reduction ${reduction ? 'on' : 'off'} …`;
            scope.setTraces(makeTraces(traces, width));
            scope.setReduction(reduction);
            // Two frames: one for the size of the canvas, one for the auto range to settle.
            await nextFrame();
            await nextFrame();
            /** The times of the case. */
            const measured = await measure(scope, gl, timer, draws);
            results.push({
              traces,
              span,
              visibleRows: measured.visibleRows,
              width,
              reduction,
              drawnPoints: measured.drawnPoints,
              drawMedian: median(measured.drawTimes),
              drawMax: Math.max(...measured.drawTimes),
              frameMedian: median(measured.frameTimes),
              frameMax: Math.max(...measured.frameTimes),
              gpuMedian: measured.gpuTimes.length === 0 ? null : median(measured.gpuTimes),
              gpuMax: measured.gpuTimes.length === 0 ? null : Math.max(...measured.gpuTimes),
              cpuBytes: measured.memory.cpu,
              gpuBytes: measured.memory.gpu,
            });
            showResults();
          }
        }
      }
    }
    status.textContent = `The run is complete: ${total} cases.`;
    showScore(true);
  } catch (error) {
    status.textContent = `The run stopped: ${(error as Error).message}`;
  } finally {
    scope?.destroy();
    runningScope = null;
    element<HTMLDivElement>('chart-frame').classList.add('hidden');
    button.disabled = false;
  }
}

/**
 * Gives the page and the chart a theme, and marks the button of the theme as pressed.
 *
 * @param theme The theme.
 */
function selectPageTheme(theme: PageTheme): void {
  pageTheme = theme;
  applyPageTheme(theme);
  runningScope?.setTheme(theme === 'dark' ? darkTheme : lightTheme);
  for (const [name, id] of THEME_BUTTONS) {
    /** The button of the theme. */
    const button = element<HTMLButtonElement>(id);
    button.setAttribute('aria-pressed', String(name === theme));
    button.classList.toggle('bg-syn-red', name === theme);
    button.classList.toggle('text-white', name === theme);
  }
}

/** The theme buttons of the bar, by theme. */
const THEME_BUTTONS: [PageTheme, string][] = [
  ['light', 'theme-light'],
  ['dark', 'theme-dark'],
];

// The buttons and the inputs take the classes of the demo, so the two pages look alike.
for (const id of ['run', 'copy', ...THEME_BUTTONS.map(([, id]) => id)]) {
  element<HTMLButtonElement>(id).classList.add(...`${btnOutline} ${CONTROL}`.split(' '));
}
for (const input of document.querySelectorAll<HTMLInputElement>('#form input')) {
  input.classList.add(...INPUT.split(' '));
}
selectPageTheme(pageTheme);
// Nothing to copy before the first run.
element<HTMLButtonElement>('copy').disabled = true;
for (const [name, id] of THEME_BUTTONS) {
  element<HTMLButtonElement>(id).addEventListener('click', () => {
    selectPageTheme(name);
    storePageTheme(name);
  });
}

element<HTMLFormElement>('form').addEventListener('submit', (event) => {
  event.preventDefault();
  void run();
});
element<HTMLButtonElement>('copy').addEventListener('click', () => {
  navigator.clipboard.writeText(markdown()).then(
    () => {
      element<HTMLParagraphElement>('status').textContent = 'The results are on the clipboard.';
    },
    (error: Error) => {
      element<HTMLParagraphElement>('status').textContent = `No copy: ${error.message}`;
    },
  );
});
