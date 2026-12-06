import type { Ticks } from './ticks.ts';

/**
 * Writes the label of one tick of an axis. It gets all ticks of the axis, so it can pick one form
 * for the whole axis, such as one SI prefix.
 *
 * @param value The value of the tick.
 * @param ticks Every tick of the axis, with the step and the decimals that show it exactly.
 * @param locale The language of the chart, such as `de-DE`, or `undefined` for the language of
 *   the browser.
 * @returns The label.
 */
export type TickFormat = (value: number, ticks: Ticks, locale: string | undefined) => string;

/**
 * Writes a value, such as the value in a hover label or a limit label.
 *
 * @param value The value.
 * @param locale The language of the chart, such as `de-DE`, or `undefined` for the language of
 *   the browser.
 * @returns The text.
 */
export type ValueFormat = (value: number, locale: string | undefined) => string;

/** An SI prefix: the letter, and the factor it stands for. */
export interface SiPrefix {
  /** The letter, such as `k`, or an empty string for no prefix. */
  symbol: string;
  /** The factor, such as 1000 for `k`. */
  factor: number;
}

/** The SI prefixes an axis label uses, from the largest to the smallest. */
const SI_PREFIXES: readonly SiPrefix[] = [
  { symbol: 'G', factor: 1e9 },
  { symbol: 'M', factor: 1e6 },
  { symbol: 'k', factor: 1e3 },
  { symbol: '', factor: 1 },
  { symbol: 'm', factor: 1e-3 },
  { symbol: 'µ', factor: 1e-6 },
  { symbol: 'n', factor: 1e-9 },
];

/**
 * Picks the SI prefix for an axis from its largest value, so that the largest label has 1 to 3
 * digits before the decimal point.
 *
 * @param largest The largest absolute value on the axis.
 * @returns The prefix. No prefix for 0, and for a value that is not finite.
 */
export function siPrefix(largest: number): SiPrefix {
  if (!(largest > 0) || !Number.isFinite(largest)) {
    return SI_PREFIXES[3];
  }
  // The tolerance lets a value such as 0.001, which a float holds a little below 1e-3, keep its
  // prefix. It is small enough that 999,999,999 stays below 1e9.
  return (
    SI_PREFIXES.find((prefix) => largest >= prefix.factor * (1 - 1e-12)) ??
    SI_PREFIXES[SI_PREFIXES.length - 1]
  );
}

/**
 * The number of decimals that shows every multiple of a step exactly: 0 for a step of 1 or more,
 * 1 for 0.5, 2 for 0.05.
 *
 * @param step The step, larger than 0.
 */
function decimalsOf(step: number): number {
  return Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
}

/**
 * Writes a number with a fixed number of decimals, in the format of a language.
 *
 * @param value The number.
 * @param decimals The number of decimals.
 * @param locale The language, such as `en-US`. `undefined` takes the language of the browser.
 */
export function formatNumber(value: number, decimals: number, locale?: string): string {
  return value.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Writes a tick with one SI prefix for the whole axis, such as 0, 0.5M, 1.0M, 1.5M. The prefix
 * comes from the largest tick, and the decimals from the step after the prefix, so every label of
 * the axis has the same form and is exact.
 *
 * @param value The value of the tick.
 * @param ticks Every tick of the axis.
 * @param locale The language of the number. `undefined` takes the language of the browser.
 * @returns The label, such as `1.5M`.
 */
export function siTickFormat(value: number, ticks: Ticks, locale?: string): string {
  /** The prefix of the axis, from its largest tick. */
  const prefix = siPrefix(Math.max(0, ...ticks.values.map(Math.abs)));
  /** The decimals that show the step after the prefix. */
  const decimals = ticks.step > 0 ? decimalsOf(ticks.step / prefix.factor) : 0;
  // 0 needs no prefix and no decimals: "0" reads better than "0.0M".
  if (value === 0) {
    return '0';
  }
  return formatNumber(value / prefix.factor, decimals, locale) + prefix.symbol;
}

/**
 * Writes a tick as the full number, with the decimals of the step, such as 1,500,000.
 *
 * @param value The value of the tick.
 * @param ticks Every tick of the axis.
 * @param locale The language of the number. `undefined` takes the language of the browser.
 * @returns The label.
 */
export function fullTickFormat(value: number, ticks: Ticks, locale?: string): string {
  return formatNumber(value, ticks.decimals, locale);
}

/**
 * The number of decimals of a time in seconds that shows every x tick exactly: 0 for a step of
 * 1 s or more, 1 for a step of 100 ms, 200 ms or 500 ms, 3 for a step of 1 ms, and so on.
 *
 * @param stepMs The distance between two x ticks, in ms, larger than 0.
 */
export function timeDecimals(stepMs: number): number {
  return decimalsOf(stepMs / 1000);
}

/**
 * Writes a time in seconds with a fixed number of decimals, such as `15.4 s`. Seconds keep the
 * labels short at every zoom: `15.4 s` takes 6 characters, where `15,400 ms` takes 9.
 *
 * @param ms The time, in ms.
 * @param decimals The number of decimals of the seconds.
 * @param locale The language of the number. `undefined` takes the language of the browser.
 * @returns The time, such as `15.4 s`.
 */
export function formatTime(ms: number, decimals: number, locale?: string): string {
  // Adding 0 turns -0 into 0, so a time never reads "-0.0 s".
  return `${formatNumber(ms / 1000 + 0, decimals, locale)} s`;
}
