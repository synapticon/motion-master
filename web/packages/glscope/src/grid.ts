/**
 * Whether a lane draws the horizontal grid of one of its scales.
 *
 * A lane with one scale always draws its grid, because a lane without a grid is hard to read and
 * there is no second grid to confuse it with. In a lane with several scales, a scale draws its grid
 * when its `grid` says so. A scale without `grid` draws it only when it is the first scale of the
 * lane, so a lane starts with one grid.
 *
 * @param laneScales The names of the lane's scales, in the order of the configuration.
 * @param name The name of the scale.
 * @param grid The scale's `grid`, or `undefined` when it has none.
 * @returns Whether the lane draws the grid of the scale.
 */
export function gridShown(
  laneScales: readonly string[],
  name: string,
  grid: boolean | undefined,
): boolean {
  if (laneScales.length === 1) {
    return true;
  }
  return grid ?? laneScales[0] === name;
}
