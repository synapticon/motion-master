// The placement of the labels at the hover line. All labels sit on one side of the line, and
// inside one lane they are pushed apart so that none overlaps the next. These are pure functions,
// so the rules are tested without a canvas.

/**
 * Picks the side of the hover line for all labels: the right, or the left when the widest label
 * has no room on the right. Labels on both sides are hard to read as one column.
 *
 * @param lineX The x of the hover line.
 * @param widest The width of the widest label.
 * @param gap The gap between the line and a label.
 * @param plotRight The right edge of the plot.
 * @returns The side.
 */
export function labelSide(
  lineX: number,
  widest: number,
  gap: number,
  plotRight: number,
): 'left' | 'right' {
  return lineX + gap + widest <= plotRight ? 'right' : 'left';
}

/**
 * Spreads the labels of one lane, so that none overlaps the next and all stay inside the lane.
 * Each label starts at the y of its point. The labels keep their order from top to bottom.
 *
 * A first pass from the top pushes each label down below the one above it. A second pass from the
 * bottom pushes the column back up where it left the lane. When more labels arrive than the lane
 * holds, they share its height evenly, and then they overlap.
 *
 * @param ys The y of the middle of each label, at its point, in any order.
 * @param height The height of one label.
 * @param top The top of the room for labels.
 * @param bottom The bottom of the room for labels.
 * @returns The new y of the middle of each label, in the order of `ys`.
 */
export function spreadLabels(
  ys: readonly number[],
  height: number,
  top: number,
  bottom: number,
): number[] {
  /** The places in `ys`, from the top label to the bottom label. */
  const order = ys.map((_, index) => index).sort((a, b) => ys[a] - ys[b]);
  /** The highest middle of a label inside the room. */
  const yMin = top + height / 2;
  /** The lowest middle of a label inside the room. */
  const yMax = bottom - height / 2;
  /** The new y of each label, in the order of `ys`. */
  const result = [...ys];
  if (order.length === 0) {
    return result;
  }
  /** The distance between two labels: their height, or less when they do not fit. */
  const step =
    order.length > 1 ? Math.min(height, Math.max(0, yMax - yMin) / (order.length - 1)) : height;
  for (let i = 0; i < order.length; i++) {
    /** The highest y this label may take: below the label above it. */
    const floor = i === 0 ? yMin : result[order[i - 1]] + step;
    result[order[i]] = Math.max(result[order[i]], floor);
  }
  for (let i = order.length - 1; i >= 0; i--) {
    /** The lowest y this label may take: above the label below it. */
    const ceiling = i === order.length - 1 ? yMax : result[order[i + 1]] - step;
    result[order[i]] = Math.min(result[order[i]], ceiling);
  }
  return result;
}
