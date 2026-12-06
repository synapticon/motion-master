/** The ticks of an axis, as `ticks` returns them. */
export interface Ticks {
  /** The tick values from the smallest to the largest. Each is a whole multiple of `step`. */
  values: number[];
  /** The distance between two ticks: 1, 2 or 5 times a power of ten. */
  step: number;
  /**
   * The number of decimals that shows every tick exactly: 0 for a step of 1 or more, 1 for a step
   * of 0.5 or 0.2 or 0.1, 2 for a step of 0.05, and so on. A label format uses it.
   */
  decimals: number;
}

/**
 * Finds the ticks of an axis: round values, evenly spaced, about `maxTicks` of them across the
 * range.
 *
 * The step is 1, 2 or 5 times a power of ten, so the labels read as round numbers, such as 0,
 * 200, 400 or 0.05, 0.10, 0.15. The step is the one of those that comes nearest to the range
 * divided by `maxTicks`. So the number of ticks is close to `maxTicks`, and may be a little more.
 *
 * @param min The smallest value of the range.
 * @param max The largest value of the range.
 * @param maxTicks About how many ticks fit, such as the axis length divided by the room one label
 *   needs. A value below 1 counts as 1.
 * @returns The ticks inside the range, ends included. No ticks when the range is empty or not
 *   finite.
 */
export function ticks(min: number, max: number, maxTicks: number): Ticks {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min)) {
    return { values: [], step: 0, decimals: 0 };
  }
  /** The step that would give exactly `maxTicks` ticks. */
  const raw = (max - min) / Math.max(1, maxTicks);
  /** The power of ten at or below the raw step, such as 100 for a raw step of 340. */
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  /** The raw step scaled into the range from 1 to 10, such as 3.4 for a raw step of 340. */
  const norm = raw / magnitude;
  // Each threshold lies about halfway between two candidates on a log scale: 1.5 between 1 and 2,
  // 3 between 2 and 5, 7 between 5 and 10.
  /** The candidate nearest to the raw step: 1, 2, 5 or 10. */
  const factor = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  return ticksWithStep(min, max, factor * magnitude);
}

/**
 * The next larger step after a step of 1, 2 or 5 times a power of ten: 1 → 2 → 5 → 10.
 *
 * @param step The step, 1, 2 or 5 times a power of ten.
 * @returns The next larger step.
 */
export function nextStep(step: number): number {
  /** The power of ten at or below the step. */
  const magnitude = 10 ** Math.floor(Math.log10(step) + 1e-9);
  /** The step scaled into the range from 1 to 10. */
  const norm = Math.round(step / magnitude);
  return (norm < 2 ? 2 : norm < 5 ? 5 : 10) * magnitude;
}

/**
 * Finds the ticks of an axis with a given step.
 *
 * @param min The smallest value of the range.
 * @param max The largest value of the range.
 * @param step The distance between two ticks: 1, 2 or 5 times a power of ten.
 * @returns The ticks inside the range, ends included. No ticks when the range is empty or not
 *   finite.
 */
export function ticksWithStep(min: number, max: number, step: number): Ticks {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !(max > min) || !(step > 0)) {
    return { values: [], step: 0, decimals: 0 };
  }
  /** The decimals of the step, such as 2 for 0.05. A step of 10 or more has none. */
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  /** The multiple of the step at the first tick: the first multiple at or above `min`. */
  const first = Math.ceil(min / step - 1e-9);
  /** The multiple of the step at the last tick: the last multiple at or below `max`. */
  const last = Math.floor(max / step + 1e-9);
  /** The ticks. */
  const values: number[] = [];
  for (let k = first; k <= last; k++) {
    // Each tick is computed from its multiple, not by adding the step again and again, so a
    // rounding error does not grow from tick to tick. Rounding to the decimals of the step
    // removes the error of the multiplication, such as 0.30000000000000004 for 3 × 0.1. Adding 0
    // turns -0 into 0, so a label never reads "-0".
    values.push(Number((k * step).toFixed(decimals)) + 0);
  }
  return { values, step, decimals };
}
