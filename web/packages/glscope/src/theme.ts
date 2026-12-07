import { parseHexColor, type Rgba } from './color.ts';

/**
 * Every colour the chart draws that is not a trace, and the font of its text.
 *
 * A colour is a CSS hex colour: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. A page passes a
 * built-in theme, a built-in theme with single colours changed, such as
 * `{ ...darkTheme, grid: '#333333' }`, or a theme of its own.
 */
export interface GlscopeTheme {
  /** The background of the plot area, behind the grid and the traces. */
  plotBackground: string;
  /** The grid lines inside the plot area. */
  grid: string;
  /** The border around the plot area. */
  border: string;
  /** The x axis: its ticks and its numbers. A y axis takes the colour of its first trace. */
  axisText: string;
  /** The vertical line that follows the mouse. */
  hoverLine: string;
  /** Measurement cursor A. */
  cursorA: string;
  /** Measurement cursor B. */
  cursorB: string;
  /**
   * The span between cursor A and cursor B, drawn over the plot. It needs alpha to let the traces
   * show.
   */
  cursorSpan: string;
  /** The span that a drag selects, drawn over the plot. It needs alpha to let the traces show. */
  selection: string;
  /** The line, gradient and label of a limit that sets no colour of its own. */
  limit: string;
  /** The background of a label at the hover line. Alpha lets the plot show through a little. */
  labelBackground: string;
  /**
   * Moves the trace and axis colours toward white or black, so a trace keeps its contrast on the
   * plot background. 0 draws the configured colours unchanged. 0.3 moves each colour 30 % of the
   * way toward white, which suits a dark background. -0.3 moves it 30 % toward black. From -1 to 1.
   */
  boost: number;
  /**
   * How far the grid of a scale moves from the colour of its axis toward the plot background, when
   * a lane draws the grids of several scales. Each grid then shows which axis it belongs to. 0
   * draws the grid in the axis colour, 1 hides it. From 0 to 1. A lane that draws one grid uses
   * `grid` instead.
   */
  scaleGridFade: number;
  /** The font family of the axis numbers and the labels, as in CSS, such as `monospace`. */
  fontFamily: string;
  /** The font size of the axis numbers and the labels, in CSS pixels. */
  fontSize: number;
}

/** The theme for a light page. */
export const lightTheme: Readonly<GlscopeTheme> = Object.freeze({
  plotBackground: '#ffffff',
  grid: '#eaeaea',
  border: '#cccccc',
  axisText: '#555555',
  hoverLine: '#888888',
  cursorA: '#e07000',
  cursorB: '#6a1b9a',
  cursorSpan: '#0000000d',
  limit: '#d32f2f',
  selection: '#0000000d',
  labelBackground: '#ffffffe0',
  boost: 0,
  scaleGridFade: 0.75,
  fontFamily: 'monospace',
  fontSize: 11,
});

/** The theme for a dark page. */
export const darkTheme: Readonly<GlscopeTheme> = Object.freeze({
  plotBackground: '#1d2126',
  grid: '#2c3238',
  border: '#3a4148',
  axisText: '#9aa4ad',
  hoverLine: '#8a949c',
  cursorA: '#ffa040',
  cursorB: '#c792ff',
  cursorSpan: '#ffffff0f',
  limit: '#ff5252',
  selection: '#ffffff0f',
  labelBackground: '#1d2126e0',
  boost: 0.3,
  scaleGridFade: 0.75,
  fontFamily: 'monospace',
  fontSize: 11,
});

/** The fields of a theme that hold a colour. */
const COLOR_FIELDS = [
  'plotBackground',
  'grid',
  'border',
  'axisText',
  'hoverLine',
  'cursorA',
  'cursorB',
  'cursorSpan',
  'selection',
  'limit',
  'labelBackground',
] as const;

/**
 * Checks a theme, so that a bad value fails when the page sets the theme, not later in a draw.
 *
 * @param theme The theme to check.
 * @returns A copy of the theme, so a later change to the page's object does not reach the chart.
 * @throws When a colour is not a hex colour, when `boost` is outside -1 to 1, when
 *   `scaleGridFade` is outside 0 to 1, when the font size is not larger than 0, or when the font
 *   family is empty. The message names the field.
 */
export function checkTheme(theme: GlscopeTheme): GlscopeTheme {
  for (const field of COLOR_FIELDS) {
    try {
      parseHexColor(theme[field]);
    } catch (error) {
      throw new Error(`glscope theme field ${field}: ${(error as Error).message}`, {
        cause: error,
      });
    }
  }
  if (!(theme.boost >= -1 && theme.boost <= 1)) {
    throw new Error(`glscope theme field boost must be from -1 to 1, not ${theme.boost}`);
  }
  if (!(theme.scaleGridFade >= 0 && theme.scaleGridFade <= 1)) {
    throw new Error(
      `glscope theme field scaleGridFade must be from 0 to 1, not ${theme.scaleGridFade}`,
    );
  }
  if (!(theme.fontSize > 0) || !Number.isFinite(theme.fontSize)) {
    throw new Error(`glscope theme field fontSize must be larger than 0, not ${theme.fontSize}`);
  }
  if (theme.fontFamily.trim() === '') {
    throw new Error('glscope theme field fontFamily must not be empty');
  }
  return { ...theme };
}

/**
 * Moves a colour toward white or black by the theme's `boost`. Alpha stays.
 *
 * @param color The colour, as four numbers from 0 to 1.
 * @param boost From -1 to 1. Above 0 moves toward white, below 0 toward black, 0 changes nothing.
 * @returns The moved colour.
 */
export function boostColor(color: Rgba, boost: number): Rgba {
  /** The colour to move toward: white for a positive boost, black for a negative one. */
  const target = boost >= 0 ? 1 : 0;
  /** How far to move, from 0 to 1. */
  const amount = Math.abs(boost);
  return [
    color[0] + (target - color[0]) * amount,
    color[1] + (target - color[1]) * amount,
    color[2] + (target - color[2]) * amount,
    color[3],
  ];
}
