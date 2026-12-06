// Zoom and pan of a range, such as the visible x or the range of a scale. These are pure
// functions, so the rules are tested without a canvas.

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
