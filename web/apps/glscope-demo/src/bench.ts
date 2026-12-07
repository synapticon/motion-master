// The benchmark page of glscope. It draws data in a matrix of cases, the number of traces, the
// visible span, the line width and the reduction, and measures each draw. It uses no React, so the times hold
// only the chart. The numbers depend on the computer and the browser, so a result names both.

import { Glscope, type GlscopeTrace } from 'glscope';
import './index.css';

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
  /** The median time of a whole frame, `draw()` and the wait for the GPU, in ms. */
  frameMedian: number;
  /** The longest time of a whole frame, in ms. */
  frameMax: number;
  /** The median time that the GPU took for one draw, in ms, or `null` without a GPU timer. */
  gpuMedian: number | null;
  /** The longest time that the GPU took for one draw, in ms, or `null` without a GPU timer. */
  gpuMax: number | null;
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
 * The traces of a case, all on one auto scale, as the Console shows a monitoring.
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
 * @returns The draw times, the frame times and the GPU times, in ms, and the visible rows and the
 *   points of the last draw. The GPU times are empty without a timer.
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

/** The column titles of the result table, in order. */
const HEADERS = [
  'Traces',
  'Span',
  'Visible rows',
  'Width',
  'Reduction',
  'Points',
  'Draw median',
  'Draw max',
  'Frame median',
  'Frame max',
  'GPU median',
  'GPU max',
  'Fits 16.7 ms',
];

/**
 * The cells of one result, in the order of `HEADERS`.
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
    result.frameMedian <= 1000 / 60 ? 'yes' : 'no',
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

/** The results of the last run. */
let results: BenchResult[] = [];

/** The environment line of the last run. */
let environmentLine = '';

/**
 * Shows the results in the table.
 */
function showResults(): void {
  /** The table. */
  const table = element<HTMLTableElement>('results');
  /** The header cells. */
  const head = HEADERS.map((header) => `<th class="p-1 pr-4 font-normal">${header}</th>`).join('');
  /** The rows. */
  const body = results
    .map(
      (result) =>
        `<tr>${cells(result)
          .map((cell) => `<td class="p-1 pr-4">${cell}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  table.innerHTML = `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
}

/**
 * The results as a Markdown table, with the environment above it, for an issue or a PR.
 *
 * @returns The Markdown text.
 */
function markdown(): string {
  /** The rows of the table. */
  const rows = [HEADERS, HEADERS.map(() => '---'), ...results.map(cells)];
  return `${environmentLine}\n\n${rows.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n`;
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
    // The plot is about DEVICE_WIDTH device pixels wide. The axis takes a little of the box.
    box.style.width = `${DEVICE_WIDTH / window.devicePixelRatio}px`;
    box.style.height = `${CSS_HEIGHT}px`;
    box.replaceChildren();
    scope = new Glscope(box, {
      // The ring holds every row, so live data has as many rows as fixed data.
      capacity: rows,
      scales: { y: { side: 'left', range: [-1.5, 1.5], auto: true } },
    });
    // The chart's own context: getContext gives the context that the canvas already has.
    /** The WebGL2 context of the trace canvas, the second of the three canvases. */
    const gl = box.querySelectorAll('canvas')[1].getContext('webgl2');
    if (gl === null) {
      throw new Error('The chart has no WebGL2 context');
    }
    /** The GPU timer, or `null` when the browser does not offer it. */
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQueryExtension | null;
    environmentLine = environment(gl);
    results = [];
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
          // Live data, as the Console shows a monitoring: the view follows the newest row and
          // shows the window.
          scope.clear();
          scope.setWindow(span);
          scope.append(data);
        }
        for (const width of widths) {
          for (const reduction of [true, false]) {
            status.textContent =
              `${traces} traces, span ${span ?? 'all'}, width ${width}, ` +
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
            });
            showResults();
          }
        }
      }
    }
    status.textContent = environmentLine;
  } catch (error) {
    status.textContent = `The run stopped: ${(error as Error).message}`;
  } finally {
    scope?.destroy();
    button.disabled = false;
  }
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
