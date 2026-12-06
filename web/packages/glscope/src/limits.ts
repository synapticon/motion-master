// The parts of a limit that are pure: the strength of its gradient, and the places of the labels
// of the limits in one lane. A limit is a value of one scale that must not be passed, such as a
// software position limit. These are pure functions, so the rules are tested without a canvas.

/**
 * The strength of the gradient of a limit, from its line outward. It falls along the curve
 * (1 - t)², not along a straight line: a straight fade ends in a visible edge where it reaches 0,
 * and the curve falls fast near the line and leaves a long, soft tail.
 *
 * @param alpha The strength at the line, from 0 to 1.
 * @param steps The number of steps between the line and the end. A gradient takes `steps + 1`
 *   colour stops.
 * @returns The strength at each stop, from the line, at t = 0, to the end, at t = 1.
 */
export function fadeAlphas(alpha: number, steps: number): number[] {
  return Array.from({ length: steps + 1 }, (_, i) => alpha * (1 - i / steps) ** 2);
}

/** A label of a limit, as `placeLimitLabels` takes it. Every size is in device pixels. */
export interface LimitLabel {
  /** The y of the middle of the line. */
  y: number;
  /** The side of the line the outside of the limit lies on: -1 above, 1 below. */
  out: -1 | 1;
  /** The thickness of the line. */
  thick: number;
  /** The width of the text. */
  width: number;
}

/** The sizes that place the labels, in device pixels. */
export interface LimitLabelSizes {
  /** The height of one label. */
  height: number;
  /** The gap between a line and its label. */
  gap: number;
  /** The gap between two labels side by side. */
  margin: number;
}

/** The room of one lane for labels, in device pixels. */
export interface LimitLabelRoom {
  /** The top of the lane. */
  top: number;
  /** The bottom of the lane. */
  bottom: number;
  /** The x of the right edge of the first label. */
  right: number;
}

/**
 * Places the labels of the limits of one lane. Two rules place them:
 *
 * 1. A label sits on the outside of its line. When the lane has no room there, near its top or
 *    bottom edge, it sits on the inside, so it is never cut off.
 * 2. A label that would overlap a label placed before it moves left, past it. So each label stays
 *    at the height of its own line, also when two limits lie close together.
 *
 * @param labels The labels, in the order they are placed.
 * @param room The room of the lane.
 * @param sizes The sizes.
 * @returns The top and the right edge of each label, in the order of `labels`.
 */
export function placeLimitLabels(
  labels: readonly LimitLabel[],
  room: LimitLabelRoom,
  sizes: LimitLabelSizes,
): { top: number; right: number }[] {
  /** The boxes placed so far. */
  const placed: { top: number; right: number; width: number }[] = [];
  return labels.map((label) => {
    /** The top of the box on one side of the line. */
    const topOn = (side: -1 | 1) =>
      side < 0
        ? label.y - label.thick / 2 - sizes.gap - sizes.height
        : label.y + label.thick / 2 + sizes.gap;
    /** The top of the box on the outside of the line. */
    const outside = topOn(label.out);
    /** The top of the box. */
    const top =
      outside < room.top || outside + sizes.height > room.bottom
        ? topOn(-label.out as -1 | 1)
        : outside;
    /** The right edge of the box. */
    let right = room.right;
    // Moving left past one label can bring the box onto another, so look again after each move,
    // until the box overlaps none.
    let moved = true;
    while (moved) {
      moved = false;
      for (const other of placed) {
        /** Whether the two boxes overlap in y. */
        const overlapsY = top < other.top + sizes.height && other.top < top + sizes.height;
        /** Whether the two boxes overlap in x. */
        const overlapsX = right - label.width < other.right && other.right - other.width < right;
        if (overlapsY && overlapsX) {
          right = other.right - other.width - sizes.margin;
          moved = true;
        }
      }
    }
    placed.push({ top, right, width: label.width });
    return { top, right };
  });
}

/**
 * When a limit label names the group of its limit. See `GlscopeOptions.limitGroups`.
 *
 * - `'auto'`: only in a lane that shows traces of more than one group.
 * - `'always'`: in every lane.
 * - `'never'`: in no lane.
 */
export type GlscopeLimitGroups = 'auto' | 'always' | 'never';

/** The values of `GlscopeLimitGroups`, for the check. */
export const LIMIT_GROUPS: readonly GlscopeLimitGroups[] = ['auto', 'always', 'never'];

/**
 * Whether the limit labels of a lane name their groups.
 *
 * @param mode When a label names its group.
 * @param groupCount The number of groups of the traces in the lane. Traces without a group count as
 *   one group of their own.
 * @returns Whether the labels name their groups.
 */
export function limitLabelsNameGroups(mode: GlscopeLimitGroups, groupCount: number): boolean {
  return mode === 'always' || (mode === 'auto' && groupCount > 1);
}

/**
 * Writes the text of a limit label: the group when asked for, the name, the value and the unit.
 * An empty part is left out.
 *
 * @param parts The group, the name, the value as text, and the unit of the limit.
 * @param withGroup Whether to write the group in front.
 * @returns The text, such as `Drive 2 · Software position limit 85,000 inc`.
 */
export function limitLabelText(
  parts: { group?: string; label?: string; value: string; unit: string },
  withGroup: boolean,
): string {
  /** The name, the value and the unit. */
  const text = [parts.label ?? '', parts.value, parts.unit].filter((part) => part !== '').join(' ');
  return withGroup && parts.group !== undefined && parts.group !== ''
    ? `${parts.group} · ${text}`
    : text;
}
