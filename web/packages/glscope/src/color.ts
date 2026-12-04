/** A colour as red, green, blue and alpha, each from 0 to 1. This is the form WebGL takes. */
export type Rgba = [number, number, number, number];

/**
 * The hex colour forms that `parseHexColor` accepts: `#rgb`, `#rgba`, `#rrggbb` and `#rrggbbaa`,
 * in upper or lower case.
 */
const HEX_COLOR = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Turns a CSS hex colour into four numbers from 0 to 1, the form WebGL takes.
 *
 * A short form repeats each digit, as CSS does: `#0af` is `#00aaff`. A colour without alpha is
 * opaque.
 *
 * @param hex The colour, such as `#00849b`.
 * @returns Red, green, blue and alpha, each from 0 to 1.
 * @throws When the text is not one of the four hex forms.
 */
export function parseHexColor(hex: string): Rgba {
  /** The digits after `#`, or `null` when the text is not a hex colour. */
  const match = HEX_COLOR.exec(hex);
  if (match === null) {
    throw new Error(`glscope takes a colour as #rgb, #rgba, #rrggbb or #rrggbbaa, not "${hex}"`);
  }
  /** The digits after `#`. */
  let digits = match[1];
  if (digits.length <= 4) {
    digits = [...digits].map((digit) => digit + digit).join('');
  }
  /** Each channel as a number from 0 to 255: red, green, blue, and alpha when given. */
  const channels = (digits.match(/../g) ?? []).map((pair) => parseInt(pair, 16));
  return [
    channels[0] / 255,
    channels[1] / 255,
    channels[2] / 255,
    channels.length === 4 ? channels[3] / 255 : 1,
  ];
}

/**
 * Turns four numbers from 0 to 1 back into a CSS colour, the form the Canvas 2D API takes.
 *
 * @param color Red, green, blue and alpha, each from 0 to 1.
 * @returns The colour as `rgba(r, g, b, a)`, with red, green and blue from 0 to 255.
 */
export function toCssColor(color: Rgba): string {
  /** Red, green and blue from 0 to 255. */
  const [red, green, blue] = color.slice(0, 3).map((channel) => Math.round(channel * 255));
  return `rgba(${red}, ${green}, ${blue}, ${color[3]})`;
}

/**
 * Moves one colour part of the way toward another. Each of red, green, blue and alpha moves.
 *
 * @param from The colour to start from.
 * @param to The colour to move toward.
 * @param amount How far to move, from 0 to 1. 0 returns `from`, 1 returns `to`.
 * @returns The mixed colour.
 */
export function mixColor(from: Rgba, to: Rgba, amount: number): Rgba {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
    from[3] + (to[3] - from[3]) * amount,
  ];
}
