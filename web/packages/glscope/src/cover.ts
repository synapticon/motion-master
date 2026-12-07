/** The number of wide traces that share one cover image: one per colour channel of an RGBA image. */
export const COVER_CHANNELS = 4;

/** The number of cover images that one composite pass reads. */
export const COVER_IMAGES = 4;

/** The number of wide traces that one composite pass lays onto the canvas. */
export const COVER_GROUP = COVER_CHANNELS * COVER_IMAGES;

/** Where one trace of a lane is drawn, and whether its group is laid onto the canvas after it. */
export interface CoverStep {
  /**
   * The channel that takes the coverage of the trace, counted over all cover images, or `null` for
   * a trace of width 1, which is drawn onto the canvas directly. Channel `n` is colour channel
   * `n % COVER_CHANNELS` of cover image `floor(n / COVER_CHANNELS)`.
   */
  channel: number | null;
  /** Whether the group of the trace is laid onto the canvas right after the trace is drawn. */
  composite: boolean;
}

/**
 * Splits the traces of a lane, in drawing order, into groups that share the cover images.
 *
 * A wide trace is drawn into one channel of a cover image, and a group of wide traces is laid onto
 * the canvas together. A group holds up to `COVER_GROUP` wide traces that follow each other. A
 * trace of width 1 ends the group before it, because it is drawn onto the canvas at once, and a
 * trace after it must lie above it. The last wide trace of the lane ends its group too.
 *
 * @param wide Whether each trace is wide, in drawing order.
 * @returns One step per trace, in the same order.
 */
export function coverSteps(wide: readonly boolean[]): CoverStep[] {
  /** The steps so far. */
  const steps: CoverStep[] = [];
  /** The number of wide traces in the open group. */
  let open = 0;
  for (let index = 0; index < wide.length; index++) {
    if (!wide[index]) {
      steps.push({ channel: null, composite: false });
      continue;
    }
    /** Whether the next trace cannot join the group: it is not wide, or there is none. */
    const lastInRun = index + 1 === wide.length || !wide[index + 1];
    /** Whether the trace takes the last channel. */
    const full = open + 1 === COVER_GROUP;
    steps.push({ channel: open, composite: lastInRun || full });
    open = lastInRun || full ? 0 : open + 1;
  }
  return steps;
}

/**
 * The source of the vertex shader of the composite pass, in GLSL ES 3.00. It reads no attribute.
 * Its three vertices, numbered by `gl_VertexID`, make one triangle that covers the whole viewport,
 * which is the lane.
 */
export const COMPOSITE_VERTEX_SHADER_SOURCE = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * The part of the composite fragment shader that lays the traces of one cover image over the
 * result. It reads the image only when the group has a trace in it, so a small group reads one
 * image. GLSL ES 3.00 names a sampler in an array only with a constant index, so each image gets
 * its own part with its own sampler.
 *
 * @param image The number of the cover image.
 * @returns The GLSL code.
 */
function compositeImagePart(image: number): string {
  /** The channel of the first trace in the image, counted over all images. */
  const first = image * COVER_CHANNELS;
  return `
  if (u_count > ${first}) {
    vec4 cover = texelFetch(u_cover${image}, ivec2(gl_FragCoord.xy), 0);
    for (int i = 0; i < ${COVER_CHANNELS}; i++) {
      if (${first} + i >= u_count) {
        break;
      }
      vec4 color = u_colors[${first} + i];
      float alpha = color.a * cover[i];
      result = vec4(color.rgb * alpha, alpha) + result * (1.0 - alpha);
    }
  }`;
}

/**
 * The source of the fragment shader of the composite pass, in GLSL ES 3.00.
 *
 * It lays the traces of one group onto the canvas. Each cover image is the size of the canvas, so
 * `gl_FragCoord` names the texel of the pixel. Each channel holds the coverage of one trace. The
 * shader lays the traces over each other in drawing order, each with its colour times its
 * coverage, and writes one premultiplied colour, which the blending of the canvas lays over what
 * is already there. The sum stays in floats, and the canvas rounds it to 8 bits once per group.
 *
 * - `u_cover0` to `u_cover3` are the cover images.
 * - `u_colors` holds the colour of each trace of the group.
 * - `u_count` is the number of traces in the group.
 */
export const COMPOSITE_FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
${Array.from({ length: COVER_IMAGES }, (_, image) => `uniform sampler2D u_cover${image};`).join('\n')}
uniform vec4 u_colors[${COVER_GROUP}];
uniform int u_count;
out vec4 outColor;
void main() {
  vec4 result = vec4(0.0);${Array.from({ length: COVER_IMAGES }, (_, image) => compositeImagePart(image)).join('')}
  if (result.a <= 0.0) {
    discard;
  }
  outColor = result;
}
`;
