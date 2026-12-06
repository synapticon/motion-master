// The auto range of a scale: the range that follows the data in the visible x. It is widened to
// a round step on each side, so the range changes only when the data crosses a step. The step is
// fine, about a twentieth of the range, so a short lane with few ticks does not waste half its
// height. It grows at once, so no value leaves the plot, and shrinks only after the
// data fitted a smaller range for a while, so noisy live data does not make the axis restless.
// These are pure functions, so the rules are tested without a canvas.

import { fitRange } from './fit.ts';
import { ticks } from './ticks.ts';

/**
 * The range for data from `min` to `max`: a margin on each side, then widened to the next
 * multiple of a round step, 1, 2 or 5 times a power of ten.
 *
 * @param min The smallest value.
 * @param max The largest value.
 * @param margin The margin on each side, as a share of the distance between the two values.
 * @param divisions About how many steps the range holds, as `ticks` takes its `maxTicks`. More
 *   steps waste less height and change the range more often.
 * @returns The range, bottom and top. Both ends are multiples of the step.
 */
export function snappedRange(
  min: number,
  max: number,
  margin: number,
  divisions: number,
): [number, number] {
  /** The range with its margin. */
  const [low, high] = fitRange(min, max, margin);
  /** The step, as the ticks of that range would have it. */
  const { step, decimals } = ticks(low, high, divisions);
  if (step === 0) {
    return [low, high];
  }
  // Rounding to the decimals of the step removes the error of the multiplication, as in `ticks`.
  /** A multiple of the step as a number. */
  const tick = (multiple: number) => Number((multiple * step).toFixed(decimals)) + 0;
  return [tick(Math.floor(low / step + 1e-9)), tick(Math.ceil(high / step - 1e-9))];
}

/** The range of an auto scale, and since when the data fits a smaller range. */
export interface AutoRangeState {
  /** The range, bottom and top. */
  range: [number, number];
  /**
   * When the data began to fit a smaller range than `range`, in ms, or `null` when it fills
   * `range`.
   */
  shrinkSince: number | null;
}

/**
 * The next range of an auto scale. A range that the data leaves grows at once to hold both. A
 * range larger than the data shrinks to the data only after `delay` ms in which the data never
 * left it. A growth starts that wait again.
 *
 * @param state The range now, and since when the data fits a smaller range.
 * @param wanted The range the data needs now, from `snappedRange`.
 * @param now The time now, in ms.
 * @param delay How long the data must fit a smaller range before the range shrinks, in ms. 0
 *   shrinks at once.
 * @returns The new state.
 */
export function nextAutoRange(
  state: AutoRangeState,
  wanted: [number, number],
  now: number,
  delay: number,
): AutoRangeState {
  /** The range now. */
  const [low, high] = state.range;
  /** A range that holds the range now and the range the data needs. */
  const union: [number, number] = [Math.min(low, wanted[0]), Math.max(high, wanted[1])];
  if (union[0] === wanted[0] && union[1] === wanted[1]) {
    return { range: wanted, shrinkSince: null };
  }
  /** Whether the range grew now. */
  const grew = union[0] < low || union[1] > high;
  /** Since when the data fits a smaller range. */
  const since = grew || state.shrinkSince === null ? now : state.shrinkSince;
  if (now - since >= delay) {
    return { range: wanted, shrinkSince: null };
  }
  return { range: union, shrinkSince: since };
}
