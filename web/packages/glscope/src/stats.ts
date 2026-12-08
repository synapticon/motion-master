// The statistics of the draws: how many draws the chart made in the last second, and how long each
// took on the CPU and on the GPU. The chart shows them in the overlay when `showStats` is on. The
// counting is pure, so it is tested in Node.js. The GPU timer needs a WebGL2 context.

/** The span of time the statistics count over, in ms. */
export const STATS_WINDOW_MS = 1000;

/** What the statistics report over the last second. */
export interface DrawStatsSummary {
  /** The number of draws in the last second. */
  drawsPerSecond: number;
  /** The mean CPU time of a draw in the last second, in ms, or `undefined` without a draw. */
  cpuMs: number | undefined;
  /**
   * The mean GPU time of a draw in the last second, in ms, or `undefined` when no GPU time came
   * back in that second.
   */
  gpuMs: number | undefined;
}

/** One measured time, and when it was measured. */
interface Sample {
  /** When it was measured, in ms of `performance.now`. */
  at: number;
  /** The time, in ms. */
  ms: number;
}

/**
 * Removes the samples older than the window. The samples are in the order of `at`, so the old ones
 * are at the front.
 *
 * @param samples The samples. The function changes the array.
 * @param now The time now, in ms.
 */
function dropOld(samples: Sample[], now: number): void {
  /** The number of samples at the front that are older than the window. */
  let old = 0;
  while (old < samples.length && samples[old].at <= now - STATS_WINDOW_MS) {
    old++;
  }
  samples.splice(0, old);
}

/**
 * The mean of the times of some samples.
 *
 * @param samples The samples.
 * @returns The mean, or `undefined` for no samples.
 */
function mean(samples: readonly Sample[]): number | undefined {
  if (samples.length === 0) {
    return undefined;
  }
  return samples.reduce((sum, sample) => sum + sample.ms, 0) / samples.length;
}

/** The CPU and GPU times of the draws in the last second. */
export class DrawStats {
  /** The CPU time of each draw in the window. */
  private readonly cpu: Sample[] = [];
  /** Each GPU time that came back in the window. */
  private readonly gpu: Sample[] = [];

  /**
   * Records one draw.
   *
   * @param now The end of the draw, in ms of `performance.now`.
   * @param cpuMs The CPU time of the draw, in ms.
   */
  recordDraw(now: number, cpuMs: number): void {
    this.cpu.push({ at: now, ms: cpuMs });
    dropOld(this.cpu, now);
  }

  /**
   * Records the GPU time of one draw. It comes back some frames after its draw, so it counts from
   * the time it came back.
   *
   * @param now The time the result came back, in ms of `performance.now`.
   * @param gpuMs The GPU time of the draw, in ms.
   */
  recordGpu(now: number, gpuMs: number): void {
    this.gpu.push({ at: now, ms: gpuMs });
    dropOld(this.gpu, now);
  }

  /**
   * Reports the last second.
   *
   * @param now The time now, in ms of `performance.now`.
   * @returns The draws per second and the mean times.
   */
  summary(now: number): DrawStatsSummary {
    dropOld(this.cpu, now);
    dropOld(this.gpu, now);
    return { drawsPerSecond: this.cpu.length, cpuMs: mean(this.cpu), gpuMs: mean(this.gpu) };
  }

  /** Forgets every draw, such as when the statistics are turned on again. */
  clear(): void {
    this.cpu.length = 0;
    this.gpu.length = 0;
  }
}

/**
 * Writes the statistics for the overlay, such as `60 draws/s · CPU 0.4 ms · GPU 3.1 ms`. A time
 * that is not known is written `–`.
 *
 * @param summary The statistics.
 * @param locale The language of the chart, or `undefined` for the language of the browser.
 * @returns The text.
 */
export function formatStats(summary: DrawStatsSummary, locale: string | undefined): string {
  /** Writes a time with one decimal. */
  const time = (ms: number | undefined): string =>
    ms === undefined
      ? '–'
      : `${ms.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ms`;
  return (
    `${summary.drawsPerSecond.toLocaleString(locale)} draws/s · ` +
    `CPU ${time(summary.cpuMs)} · GPU ${time(summary.gpuMs)}`
  );
}

/** The most queries that wait for their result. A new draw is not timed while this many wait. */
const MAX_PENDING_QUERIES = 8;

/**
 * Measures the GPU time of draws with `EXT_disjoint_timer_query_webgl2`. A result comes back some
 * frames after its draw. The timer asks for it in a later frame, so a draw never waits for the GPU.
 * A browser without the extension, which Firefox and Safari often are, gives no GPU times.
 */
export class GpuTimer {
  /** The extension, or `null` when the browser does not offer it. */
  private readonly extension: {
    TIME_ELAPSED_EXT: GLenum;
    GPU_DISJOINT_EXT: GLenum;
  } | null;
  /** The queries that wait for their result, oldest first. */
  private readonly pending: WebGLQuery[] = [];
  /** The query of the draw that runs now, or `null`. */
  private running: WebGLQuery | null = null;

  /** @param gl The context. */
  constructor(gl: WebGL2RenderingContext) {
    this.extension = gl.getExtension('EXT_disjoint_timer_query_webgl2') as {
      TIME_ELAPSED_EXT: GLenum;
      GPU_DISJOINT_EXT: GLenum;
    } | null;
  }

  /**
   * Starts to time a draw. It does nothing without the extension, while too many results wait, and
   * while another timer query runs, because WebGL runs one at a time. A page that times `draw` with
   * its own query, as the bench of the demo does, therefore keeps its measurement.
   *
   * @param gl The context.
   */
  begin(gl: WebGL2RenderingContext): void {
    /** The extension. */
    const extension = this.extension;
    if (
      extension === null ||
      this.running !== null ||
      this.pending.length >= MAX_PENDING_QUERIES ||
      gl.getQuery(extension.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) !== null
    ) {
      return;
    }
    /** The query of this draw. */
    const query = gl.createQuery();
    gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
    this.running = query;
  }

  /**
   * Ends the timing of the draw that `begin` started.
   *
   * @param gl The context.
   */
  end(gl: WebGL2RenderingContext): void {
    if (this.extension === null || this.running === null) {
      return;
    }
    gl.endQuery(this.extension.TIME_ELAPSED_EXT);
    this.pending.push(this.running);
    this.running = null;
  }

  /**
   * Collects the results that came back, oldest first. The GPU finishes the queries in order, so
   * the collection stops at the first query without a result. When the GPU clock jumped, such as
   * after a change of the GPU's power state, every waiting result is wrong and is dropped.
   *
   * @param gl The context.
   * @returns The GPU time of each draw that came back, in ms.
   */
  collect(gl: WebGL2RenderingContext): number[] {
    /** The extension. */
    const extension = this.extension;
    if (extension === null || this.pending.length === 0) {
      return [];
    }
    if (gl.getParameter(extension.GPU_DISJOINT_EXT) === true) {
      this.pending.forEach((query) => gl.deleteQuery(query));
      this.pending.length = 0;
      return [];
    }
    /** The GPU times that came back. */
    const times: number[] = [];
    while (this.pending.length > 0) {
      /** The oldest waiting query. */
      const query = this.pending[0];
      if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) !== true) {
        break;
      }
      // The result is in nanoseconds.
      times.push((gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6);
      gl.deleteQuery(query);
      this.pending.shift();
    }
    return times;
  }

  /**
   * Deletes every query. Call it before the context goes, or after it is lost, where the queries
   * are already invalid.
   *
   * @param gl The context.
   */
  destroy(gl: WebGL2RenderingContext): void {
    this.pending.forEach((query) => gl.deleteQuery(query));
    this.pending.length = 0;
    if (this.running !== null) {
      gl.deleteQuery(this.running);
      this.running = null;
    }
  }
}
