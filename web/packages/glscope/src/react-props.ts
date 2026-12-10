// The options of the React component, and how a change of a prop reaches the chart: through the
// set method of its option, so the chart keeps its data and its view. This module does not import
// React, so its rules are tested in Node.js without a DOM.

import type { Glscope, GlscopeOptions } from './glscope.ts';

/** The options that are callbacks. The component passes them through a ref and needs no setter. */
export type CallbackOption =
  'onGridChange' | 'onScaleRange' | 'onScaleAuto' | 'onHover' | 'onCursors';

/** The options that a set method changes: every option except `capacity` and the callbacks. */
export type SettableOption = Exclude<keyof GlscopeOptions, 'capacity' | CallbackOption>;

/**
 * The set methods of the chart, one per settable option. The name of each is `set` and the name of
 * its option, so a new option without a set method fails the build here.
 */
export type OptionTarget = Pick<Glscope, `set${Capitalize<SettableOption>}`>;

/**
 * The value a setter takes. `undefined` is a value only for `locale`, where it means the language
 * of the browser.
 */
type SetterValue<K extends SettableOption> = K extends 'locale'
  ? GlscopeOptions[K]
  : NonNullable<GlscopeOptions[K]>;

/** Calls the set method of an option. */
type Setter<K extends SettableOption> = (target: OptionTarget, value: SetterValue<K>) => void;

/**
 * The setter of each settable option. The type lists every settable option, so a new option fails
 * the build until it has a row here.
 */
export const OPTION_SETTERS: { [K in SettableOption]-?: Setter<K> } = {
  theme: (target, value) => target.setTheme(value),
  traces: (target, value) => target.setTraces(value),
  layout: (target, value) => target.setLayout(value),
  laneGap: (target, value) => target.setLaneGap(value),
  scales: (target, value) => target.setScales(value),
  yTickFormat: (target, value) => target.setYTickFormat(value),
  xScale: (target, value) => target.setXScale(value),
  xUnit: (target, value) => target.setXUnit(value),
  xOrigin: (target, value) => target.setXOrigin(value),
  window: (target, value) => target.setWindow(value),
  reduction: (target, value) => target.setReduction(value),
  reductionThreshold: (target, value) => target.setReductionThreshold(value),
  joins: (target, value) => target.setJoins(value),
  antialias: (target, value) => target.setAntialias(value),
  maxPixelRatio: (target, value) => target.setMaxPixelRatio(value),
  gridToggles: (target, value) => target.setGridToggles(value),
  axisUnits: (target, value) => target.setAxisUnits(value),
  hoverLineWidth: (target, value) => target.setHoverLineWidth(value),
  hoverLineDash: (target, value) => target.setHoverLineDash(value),
  hoverPointRadius: (target, value) => target.setHoverPointRadius(value),
  hoverLabels: (target, value) => target.setHoverLabels(value),
  hoverLabelPadding: (target, value) => target.setHoverLabelPadding(value),
  hoverLabelHeight: (target, value) => target.setHoverLabelHeight(value),
  hoverLabelGap: (target, value) => target.setHoverLabelGap(value),
  hoverValueFormat: (target, value) => target.setHoverValueFormat(value),
  locale: (target, value) => target.setLocale(value),
  cursorLineWidth: (target, value) => target.setCursorLineWidth(value),
  cursorShade: (target, value) => target.setCursorShade(value),
  clickDistance: (target, value) => target.setClickDistance(value),
  cursorGrabDistance: (target, value) => target.setCursorGrabDistance(value),
  hoverDeltaGap: (target, value) => target.setHoverDeltaGap(value),
  zoomStep: (target, value) => target.setZoomStep(value),
  panStep: (target, value) => target.setPanStep(value),
  minXSpan: (target, value) => target.setMinXSpan(value),
  wheelZoomFactor: (target, value) => target.setWheelZoomFactor(value),
  dragZoomFactor: (target, value) => target.setDragZoomFactor(value),
  fitMargin: (target, value) => target.setFitMargin(value),
  keys: (target, value) => target.setKeys(value),
  autoShrinkDelay: (target, value) => target.setAutoShrinkDelay(value),
  limits: (target, value) => target.setLimits(value),
  showLimits: (target, value) => target.setShowLimits(value),
  limitGroups: (target, value) => target.setLimitGroups(value),
  limitGrain: (target, value) => target.setLimitGrain(value),
  limitFadeHeight: (target, value) => target.setLimitFadeHeight(value),
  limitFadeAlpha: (target, value) => target.setLimitFadeAlpha(value),
  showStats: (target, value) => target.setShowStats(value),
};

/** The settable options, in the order of `OPTION_SETTERS`. */
export const SETTABLE_OPTIONS = Object.keys(OPTION_SETTERS) as SettableOption[];

/** The value of each option that was given to the chart, by option. */
export type OptionValues = Map<SettableOption, unknown>;

/**
 * Gives the chart each option whose prop changed since the last call. A prop changes when its value
 * is another value or another object than the one given last, so an array made anew on every render
 * is given again on every render.
 *
 * A prop that is `undefined` is not given, so the chart keeps its value. The exception is `locale`,
 * where `undefined` is the language of the browser.
 *
 * A setter that throws leaves the chart's value as it was. The prop counts as given all the same, so
 * the same bad value is not given again on the next render.
 *
 * @param target The set methods of the chart.
 * @param props The props of the component.
 * @param given The value of each option given last. The call adds the new values.
 * @param held The value of each option that the chart took. The call adds the new values that it
 *   took. A new chart starts from these values.
 * @param report Gets the option and the error of each setter that throws.
 */
export function applyOptions(
  target: OptionTarget,
  props: GlscopeOptions,
  given: OptionValues,
  held: OptionValues,
  report: (option: SettableOption, error: Error) => void,
): void {
  for (const option of SETTABLE_OPTIONS) {
    /** The value of the prop. */
    const value = props[option];
    if (value === undefined && option !== 'locale') {
      continue;
    }
    if (given.has(option) && Object.is(given.get(option), value)) {
      continue;
    }
    given.set(option, value);
    try {
      // The table pairs each option with its own setter, which TypeScript cannot follow through
      // the loop variable.
      (OPTION_SETTERS[option] as Setter<SettableOption>)(target, value as never);
      held.set(option, value);
    } catch (error) {
      report(option, error instanceof Error ? error : new Error(String(error)));
    }
  }
}
