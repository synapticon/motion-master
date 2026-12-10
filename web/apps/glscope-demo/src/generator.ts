// The data generator of the demo: one trace with a chosen waveform, range, period, phase, noise
// and spikes. The sample rate and the length of the fixed data are shared by every trace, because
// the traces share one x column. Live data and fixed data use the same generator.

/** The shapes the generator makes. */
export const WAVEFORMS = [
  'sine',
  'square',
  'triangle',
  'noise',
  'step response',
  'slider',
] as const;

/** One of the shapes the generator makes. */
export type Waveform = (typeof WAVEFORMS)[number];

/** Everything that shapes the data of one trace. */
export interface GeneratorSettings {
  /** The shape of one period. */
  waveform: Waveform;
  /** The lowest value of the shape, before noise. */
  min: number;
  /** The highest value of the shape, before noise. */
  max: number;
  /** The length of one period, in ms. */
  periodMs: number;
  /** The shift of the shape in time, in degrees of a period. */
  phaseDeg: number;
  /** The noise added on top, as a share of the range from min to max. 0 is none, 0.1 is 10 %. */
  noise: number;
  /** One row far above the range every so many seconds. 0 means no spikes. */
  spikeEverySeconds: number;
  /**
   * The value of the waveform `slider`, before noise. It is held between min and max, so a change
   * of min or max that leaves it outside moves it to the nearer end.
   */
  value: number;
}

/** What every trace shares: the rows per second, and the length of the fixed data. */
export interface Timing {
  /** Rows per second. */
  sampleRateHz: number;
  /** The length of the fixed data, in seconds. */
  fixedSeconds: number;
}

/**
 * The settings each waveform uses. The panel shows only these, and the generator ignores the
 * others. Noise has no period or phase, and noise on top of noise adds nothing.
 */
export const USED_SETTINGS: Record<Waveform, readonly (keyof GeneratorSettings)[]> = {
  sine: ['min', 'max', 'periodMs', 'phaseDeg', 'noise', 'spikeEverySeconds'],
  square: ['min', 'max', 'periodMs', 'phaseDeg', 'noise', 'spikeEverySeconds'],
  triangle: ['min', 'max', 'periodMs', 'phaseDeg', 'noise', 'spikeEverySeconds'],
  noise: ['min', 'max', 'spikeEverySeconds'],
  'step response': ['min', 'max', 'periodMs', 'phaseDeg', 'noise', 'spikeEverySeconds'],
  slider: ['min', 'max', 'value', 'noise', 'spikeEverySeconds'],
};

/** The timing at start: 1 kHz, and 5 minutes of fixed data. */
export const DEFAULT_TIMING: Timing = { sampleRateHz: 1000, fixedSeconds: 300 };

/** The largest number of fixed rows, so a typing mistake does not fill the memory of the tab. */
export const MAX_FIXED_ROWS = 5_000_000;

/**
 * Checks settings.
 *
 * @returns A message that says what is wrong, or `null` when the settings are good.
 */
export function checkSettings(settings: GeneratorSettings): string | null {
  const { min, max, periodMs, phaseDeg, noise, spikeEverySeconds, value } = settings;
  if (![min, max, periodMs, phaseDeg, noise, spikeEverySeconds, value].every(Number.isFinite)) {
    return 'Every field needs a number';
  }
  if (!(max > min)) {
    return 'Max must be larger than min';
  }
  if (!(periodMs > 0)) {
    return 'The period must be larger than 0';
  }
  if (noise < 0) {
    return 'The noise must not be below 0';
  }
  if (spikeEverySeconds < 0) {
    return 'The spike interval must not be below 0';
  }
  return null;
}

/**
 * Checks the timing.
 *
 * @returns A message that says what is wrong, or `null` when the timing is good.
 */
export function checkTiming(timing: Timing): string | null {
  const { sampleRateHz, fixedSeconds } = timing;
  if (![sampleRateHz, fixedSeconds].every(Number.isFinite)) {
    return 'Every field needs a number';
  }
  if (!(sampleRateHz > 0) || sampleRateHz > 100_000) {
    return 'The sample rate must be larger than 0 and at most 100,000 Hz';
  }
  if (!(fixedSeconds > 0) || fixedSeconds * sampleRateHz > MAX_FIXED_ROWS) {
    /** The largest row count, written with separators. */
    const limit = MAX_FIXED_ROWS.toLocaleString('en-US');
    return `The fixed data must be longer than 0 s and hold at most ${limit} rows`;
  }
  return null;
}

/**
 * Returns a generator of numbers from 0 to 1 that gives the same numbers for the same seed, so two
 * screenshots of the same data can be compared pixel by pixel.
 */
function repeatableRandom(seed: number): () => number {
  let state = seed;
  return () => {
    // A linear congruential generator with the constants of Numerical Recipes.
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

// The step response is that of a spring and a damper to a square wave: it overshoots, rings and
// settles in each half period. The damping ratio sets how much it overshoots, and the natural
// frequency how fast it settles.
const DAMPING = 0.3;
const RINGS_PER_PERIOD = 8;

/**
 * The response of the spring and damper to a step from 0 to 1, after a time.
 *
 * @param periods The time since the step, in periods.
 */
function stepResponse(periods: number): number {
  /** The natural frequency, in radians per period. */
  const natural = 2 * Math.PI * RINGS_PER_PERIOD;
  /** The frequency of the ringing, a little lower than the natural frequency. */
  const damped = natural * Math.sqrt(1 - DAMPING * DAMPING);
  return (
    1 -
    Math.exp(-DAMPING * natural * periods) *
      (Math.cos(damped * periods) +
        (DAMPING / Math.sqrt(1 - DAMPING * DAMPING)) * Math.sin(damped * periods))
  );
}

/**
 * The shape of the waveform at a point of its period, from -1 to 1.
 *
 * @param waveform The shape.
 * @param phase The point of the period, from 0 to 1.
 * @param random A random number from 0 to 1, for the noise waveform.
 * @param level The value of the slider, from -1 to 1, for the slider waveform.
 */
function shape(waveform: Waveform, phase: number, random: number, level: number): number {
  switch (waveform) {
    case 'sine':
      return Math.sin(2 * Math.PI * phase);
    case 'square':
      return phase < 0.5 ? 1 : -1;
    case 'triangle':
      return phase < 0.5 ? -1 + 4 * phase : 3 - 4 * phase;
    case 'noise':
      return 2 * random - 1;
    case 'step response':
      // Up in the first half of the period, down in the second.
      return phase < 0.5 ? -1 + 2 * stepResponse(phase) : 1 - 2 * stepResponse(phase - 0.5);
    case 'slider':
      return level;
  }
}

/**
 * Makes rows one after the other. It remembers the time of the next row, so live data goes on
 * without a gap or a jump when the settings change.
 */
export class Generator {
  /** The time of the next row, in ms. */
  private nextMs = 0;
  /** The number of the last spike interval that got its spike. */
  private lastSpike = 0;
  /** Random numbers, the same on every run. */
  private readonly random = repeatableRandom(1);

  /** The time of the next row, in ms. It is also how far the generator has come. */
  get timeMs(): number {
    return this.nextMs;
  }

  /**
   * Makes every row up to a time.
   *
   * @param settings The settings. A change between two calls applies from the next row.
   * @param sampleRateHz Rows per second. A change between two calls applies from the next row.
   * @param untilMs The time to make rows up to, in ms. Rows at this time and later are not made.
   * @returns The x column, the time in ms, and the trace column.
   */
  generate(
    settings: GeneratorSettings,
    sampleRateHz: number,
    untilMs: number,
  ): { x: Float64Array; y: Float64Array } {
    /** The time between two rows, in ms. */
    const stepMs = 1000 / sampleRateHz;
    /** The number of rows to make. */
    const count = Math.max(0, Math.ceil((untilMs - this.nextMs) / stepMs));
    const x = new Float64Array(count);
    const y = new Float64Array(count);
    /** The middle of the range. */
    const middle = (settings.min + settings.max) / 2;
    /** Half the range. */
    const half = (settings.max - settings.min) / 2;
    /** The value of the slider, held between min and max, from -1 to 1 of the range. */
    const level =
      half > 0
        ? (Math.min(settings.max, Math.max(settings.min, settings.value)) - middle) / half
        : 0;
    /** The noise on top, or 0 when the waveform does not use it. */
    const noise = USED_SETTINGS[settings.waveform].includes('noise') ? settings.noise : 0;
    for (let i = 0; i < count; i++) {
      /** The time of this row, in ms. */
      const time = this.nextMs + i * stepMs;
      /** The point of the period, from 0 to 1. */
      const phase = (((time / settings.periodMs + settings.phaseDeg / 360) % 1) + 1) % 1;
      x[i] = time;
      y[i] =
        middle +
        half * shape(settings.waveform, phase, this.random(), level) +
        noise * 2 * half * (this.random() - 0.5);
      if (settings.spikeEverySeconds > 0) {
        /** The number of the spike interval this row is in. */
        const interval = Math.floor(time / (settings.spikeEverySeconds * 1000));
        if (interval > this.lastSpike) {
          // The first row of a new interval is the spike: three ranges above the top.
          this.lastSpike = interval;
          y[i] = settings.max + 3 * 2 * half;
        }
      }
    }
    this.nextMs += count * stepMs;
    return { x, y };
  }
}
