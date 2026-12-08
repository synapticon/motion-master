// Zoom and pan of a range, such as the visible x or the range of a scale, the notches of a turn
// of the mouse wheel, and the zoom of a drag with Shift held. These are pure functions, so the rules are tested without a canvas.

/**
 * Zooms a range around a point. The point keeps its place in the range: the value under the mouse
 * stays under the mouse.
 *
 * @param range The range, as its smallest and its largest value.
 * @param factor The new width as a share of the old width. Below 1 zooms in, above 1 zooms out.
 * @param anchor The value that keeps its place. It may lie outside the range.
 * @param minWidth The smallest width the range may get. A zoom in stops there.
 * @returns The new range.
 */
export function zoomRange(
  range: readonly [number, number],
  factor: number,
  anchor: number,
  minWidth: number,
): [number, number] {
  const [min, max] = range;
  /** The new width, not below the smallest width. */
  const width = Math.max(minWidth, (max - min) * factor);
  /** Where the anchor lies in the old range, from 0 at the start to 1 at the end. */
  const share = (anchor - min) / (max - min);
  /** The new start. */
  const start = anchor - share * width;
  return [start, start + width];
}

/**
 * Moves a range by a share of its width. The width stays.
 *
 * @param range The range, as its smallest and its largest value.
 * @param share How far to move, as a share of the width. A positive share moves toward larger
 *   values.
 * @returns The new range.
 */
export function panRange(range: readonly [number, number], share: number): [number, number] {
  const [min, max] = range;
  /** The distance to move. */
  const distance = (max - min) * share;
  return [min + distance, max + distance];
}

/**
 * The zoom of a drag with Shift held, for `zoomRange`. A drag toward larger values, up or to the
 * right, zooms in. The zoom changes smoothly with the distance, so a drag back to its start gives 1
 * and the range it began with.
 *
 * @param distance How far the drag moved toward larger values, in pixels. Negative zooms out.
 * @param size The height or the width of the plot, in pixels.
 * @param factor The new width after a drag over the whole plot toward larger values, as a share
 *   of the old width. A drag over the whole plot the other way divides by it.
 * @returns The new width as a share of the width when the drag began.
 */
export function dragZoom(distance: number, size: number, factor: number): number {
  return factor ** (distance / size);
}

/** The delta of one notch of the mouse wheel, in pixels, as browsers report it. */
const PIXELS_PER_NOTCH = 100;

/** The delta of one notch of the mouse wheel, in lines, as Firefox reports it. */
const LINES_PER_NOTCH = 3;

/**
 * Turns the delta of a wheel event into notches of the mouse wheel. A touchpad gives a fraction of
 * a notch.
 *
 * @param delta The delta, such as `deltaY`. Positive toward the user.
 * @param mode The unit of the delta, as `deltaMode` gives it: 0 for pixels, 1 for lines, 2 for
 *   pages. A page counts as one notch.
 * @returns The number of notches, with the sign of the delta.
 */
export function wheelNotches(delta: number, mode: number): number {
  if (mode === 1) {
    return delta / LINES_PER_NOTCH;
  }
  if (mode === 2) {
    return delta;
  }
  return delta / PIXELS_PER_NOTCH;
}
