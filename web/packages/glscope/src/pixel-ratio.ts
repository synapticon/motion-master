// The size of the drawing buffer of a canvas under a cap of the pixel ratio. A screen with a high
// pixel ratio has many device pixels per CSS pixel, and the GPU fills each of them. A cap draws
// fewer pixels, and the browser scales the canvas up to its size on the page.

/** The size of the drawing buffer, and the pixel ratio it gives. */
export interface CanvasSize {
  /** The width in pixels. */
  width: number;
  /** The height in pixels. */
  height: number;
  /** The pixels per CSS pixel. Every size of the chart in CSS pixels multiplies by it. */
  ratio: number;
}

/**
 * Computes the size of the drawing buffer of a canvas.
 *
 * @param device The size of the canvas in device pixels, width and height.
 * @param css The size of the canvas in CSS pixels, width and height.
 * @param maxRatio The largest pixel ratio to draw at. `Infinity` draws at the device pixel ratio.
 * @param fallbackRatio The ratio for a canvas that is 0 CSS pixels wide, where no ratio can be
 *   measured.
 * @returns The size, and the ratio it gives.
 */
export function canvasSize(
  device: readonly [number, number],
  css: readonly [number, number],
  maxRatio: number,
  fallbackRatio: number,
): CanvasSize {
  /** The ratio of the screen, as the device size and the CSS size give it. */
  const deviceRatio = css[0] > 0 ? device[0] / css[0] : fallbackRatio;
  if (deviceRatio <= maxRatio) {
    return { width: device[0], height: device[1], ratio: deviceRatio };
  }
  /** The width at the cap. */
  const width = Math.round(css[0] * maxRatio);
  /** The height at the cap. */
  const height = Math.round(css[1] * maxRatio);
  // The rounding moves the ratio a little, so it comes from the width that the canvas gets. That
  // keeps a mouse position and a drawn pixel at the same place.
  return { width, height, ratio: css[0] > 0 ? width / css[0] : maxRatio };
}

/**
 * Checks a largest pixel ratio.
 *
 * @param ratio The ratio: larger than 0, or `Infinity` for no cap.
 * @returns The same ratio.
 * @throws When the ratio is not larger than 0.
 */
export function checkMaxPixelRatio(ratio: number): number {
  if (!(ratio > 0)) {
    throw new Error(`glscope needs a largest pixel ratio larger than 0, not ${ratio}`);
  }
  return ratio;
}
