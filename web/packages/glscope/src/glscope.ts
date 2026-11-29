import { parseHexColor, type Rgba } from './color.ts';

/** The settings of a chart, given once to the constructor. */
export interface GlscopeOptions {
  /** The colour of the canvas behind the traces, as a CSS hex colour. `#ffffff` when not set. */
  background?: string;
  /** The colour of the trace, as a CSS hex colour. `#000000` when not set. */
  color?: string;
  /** The visible range of y, as the smallest and the largest value. [-1, 1] when not set. */
  yRange?: [number, number];
}

/**
 * The source of the vertex shader, in GLSL ES 3.00, the shader language of WebGL2.
 *
 * The GPU runs it once per point. It moves the point from data units, relative to the origin,
 * into clip space, where the visible area spans -1 to 1 on both axes. A point outside that span is
 * outside the canvas, and the GPU cuts the line at the edge.
 *
 * - `a_point` is an attribute: a value that changes per point. It reads x and y from the buffer.
 * - `u_min` and `u_max` are uniforms: values that are the same for every point of one draw call.
 *   They hold the corner of the visible area at the bottom left and at the top right.
 * - `gl_Position` is the output: the position of the point in clip space. Its third value is the
 *   depth, which a 2D chart does not use, and its fourth must be 1 for a plain 2D point.
 */
const VERTEX_SHADER_SOURCE = `#version 300 es
in vec2 a_point;
uniform vec2 u_min;
uniform vec2 u_max;
void main() {
  gl_Position = vec4((a_point - u_min) / (u_max - u_min) * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * The source of the fragment shader, in GLSL ES 3.00.
 *
 * The GPU runs it once per pixel that the line covers. It gives each pixel the trace colour.
 *
 * - `precision highp float` is required: a fragment shader has no default precision for floats.
 * - `u_color` is a uniform: the colour of the trace, the same for every pixel.
 * - `outColor` is the output: the colour that the GPU writes into the drawing buffer.
 */
const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision highp float;
uniform vec4 u_color;
out vec4 outColor;
void main() {
  outColor = u_color;
}
`;

/**
 * Compiles the source of one shader for the GPU of this context.
 *
 * @param gl The context that owns the shader.
 * @param type `gl.VERTEX_SHADER` or `gl.FRAGMENT_SHADER`.
 * @param source The GLSL source.
 * @returns The compiled shader.
 * @throws When the GPU driver refuses the source. The message holds the log of the compiler.
 */
function compileShader(gl: WebGL2RenderingContext, type: GLenum, source: string): WebGLShader {
  /** The shader object. It is empty until its source is compiled. */
  const shader = gl.createShader(type);
  if (shader === null) {
    throw new Error('glscope could not create a shader');
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    /** The errors of the compiler, with line numbers into the source. */
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`glscope could not compile a shader: ${log}`);
  }
  return shader;
}

/**
 * Compiles both shaders and links them into one program. A program is the pair of shaders that
 * one draw call runs. Linking connects the output of the vertex shader to the input of the
 * fragment shader.
 *
 * @param gl The context that owns the program.
 * @returns The linked program.
 * @throws When a shader does not compile, or when the program does not link.
 */
function linkProgram(gl: WebGL2RenderingContext): WebGLProgram {
  /** The compiled vertex shader. */
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
  /** The compiled fragment shader. */
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
  /** The program that holds both shaders. */
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  // The program keeps the compiled code, so the shaders are no longer needed.
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    /** The errors of the linker. */
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`glscope could not link the shader program: ${log}`);
  }
  return program;
}

/**
 * A chart on one canvas. It draws with WebGL2.
 *
 * The chart holds one WebGL2 context for its whole life. Every GPU resource belongs to that
 * context, so the resources end with it.
 */
export class Glscope {
  /**
   * The WebGL2 context of the canvas: the handle to the GPU for this canvas. Every WebGL call goes
   * through it. It is `null` after `destroy`.
   */
  private gl: WebGL2RenderingContext | null;
  /** The colour that `draw` clears the canvas to, parsed into the form WebGL takes. */
  private readonly background: Rgba;
  /** The colour of the trace, parsed into the form WebGL takes. */
  private readonly color: Rgba;
  /** The visible range of y, as the smallest and the largest value. */
  private readonly yRange: [number, number];

  /** The linked shader program that draws the trace. */
  private readonly program: WebGLProgram;
  /** The GPU buffer that holds the points of the trace, as 32-bit float pairs (x, y). */
  private readonly buffer: WebGLBuffer;
  /**
   * The vertex array: the recorded setup of how the attribute `a_point` reads `buffer`. Binding it
   * restores that setup in one call.
   */
  private readonly vertexArray: WebGLVertexArrayObject;
  /**
   * Where the uniform `u_min` lives in the program. A uniform is set through its location. The
   * location is `null` when the linker removed a uniform that the shader does not use.
   */
  private readonly uMin: WebGLUniformLocation | null;
  /** Where the uniform `u_max` lives in the program. */
  private readonly uMax: WebGLUniformLocation | null;
  /** Where the uniform `u_color` lives in the program. */
  private readonly uColor: WebGLUniformLocation | null;

  /** The x column on the CPU, in full precision. The draw reads the visible x range from it. */
  private x: Float64Array = new Float64Array(0);
  /**
   * The point, as x and y, that the uploaded data is relative to. The GPU computes in 32-bit
   * floats, which keep about 7 digits, so a large value such as a time in µs keeps its small steps
   * only near 0.
   */
  private origin: [number, number] = [0, 0];

  /** The canvas the chart draws on. The chart sets the size of its drawing buffer. */
  private readonly canvas: HTMLCanvasElement;
  /**
   * Watches the size of the canvas on the page. When the size changes, the chart sizes the drawing
   * buffer to match and draws again.
   */
  private readonly resizeObserver: ResizeObserver;

  /**
   * Creates a chart on a canvas. It takes the WebGL2 context of the canvas and creates the shader
   * program, the buffer and the vertex array.
   *
   * @param canvas The canvas to draw on. A canvas gives out one context for its whole life, so a
   *   canvas whose chart was destroyed cannot hold a new chart.
   * @param options The settings of the chart.
   * @throws When the browser has no WebGL2, when a colour is not a hex colour, or when a shader
   *   does not compile.
   */
  constructor(canvas: HTMLCanvasElement, options: GlscopeOptions = {}) {
    // The options are checked before the context is taken, because a canvas gives out its context
    // only once. A bad option then leaves the canvas free for a corrected chart.
    this.background = parseHexColor(options.background ?? '#ffffff');
    this.color = parseHexColor(options.color ?? '#000000');
    this.yRange = options.yRange ?? [-1, 1];

    /** The WebGL2 context, or `null` when the browser or the canvas has none. */
    const gl = canvas.getContext('webgl2');
    if (gl === null) {
      throw new Error('glscope needs WebGL2, and this browser or canvas does not provide it');
    }
    this.gl = gl;

    this.program = linkProgram(gl);
    this.uMin = gl.getUniformLocation(this.program, 'u_min');
    this.uMax = gl.getUniformLocation(this.program, 'u_max');
    this.uColor = gl.getUniformLocation(this.program, 'u_color');

    // The vertex array records how the attribute a_point reads the buffer: two floats per point,
    // one after the other. Everything between the two bindVertexArray calls goes into the record.
    this.buffer = gl.createBuffer();
    this.vertexArray = gl.createVertexArray();
    gl.bindVertexArray(this.vertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    /** The number that the linker gave the attribute `a_point`. */
    const aPoint = gl.getAttribLocation(this.program, 'a_point');
    gl.enableVertexAttribArray(aPoint);
    // 2 floats per point, not normalised, packed with no gap (stride 0), starting at byte 0.
    gl.vertexAttribPointer(aPoint, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.canvas = canvas;
    this.resizeObserver = new ResizeObserver((entries) => this.resize(entries[0]));
    // The box 'device-pixel-content-box' reports the size in device pixels, exact to the pixel.
    // A browser without it, such as Safari, throws, and the chart watches the CSS size instead.
    try {
      this.resizeObserver.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      this.resizeObserver.observe(canvas, { box: 'content-box' });
    }
  }

  /**
   * Sizes the drawing buffer to the size of the canvas on the page, in device pixels, and draws
   * again. A canvas has two sizes: its size on the page in CSS pixels, and the size of its drawing
   * buffer in pixels that WebGL draws into. When they differ, the browser scales the buffer, and a
   * line turns soft. A screen with a pixel ratio above 1 has more device pixels than CSS pixels.
   *
   * @param entry What the observer reports: the new size of the canvas.
   */
  private resize(entry: ResizeObserverEntry): void {
    /** The width of the canvas in device pixels. */
    let width: number;
    /** The height of the canvas in device pixels. */
    let height: number;
    if (entry.devicePixelContentBoxSize !== undefined) {
      width = entry.devicePixelContentBoxSize[0].inlineSize;
      height = entry.devicePixelContentBoxSize[0].blockSize;
    } else {
      // In CSS pixels, so the size is a guess that can be off by one device pixel.
      width = Math.round(entry.contentBoxSize[0].inlineSize * window.devicePixelRatio);
      height = Math.round(entry.contentBoxSize[0].blockSize * window.devicePixelRatio);
    }
    if (width === this.canvas.width && height === this.canvas.height) {
      return;
    }
    // Setting the size clears the drawing buffer, so the chart must draw again.
    this.canvas.width = width;
    this.canvas.height = height;
    this.draw();
  }

  /**
   * Sets the data: an x column and one trace column of the same length. The x column must be
   * sorted. The chart keeps the x column and uploads the points to the GPU.
   *
   * @param x The x value of each row.
   * @param y The value of the trace in each row.
   * @throws When the two columns differ in length.
   */
  setData(x: Float64Array, y: Float64Array): void {
    if (x.length !== y.length) {
      throw new Error(`glscope needs columns of one length, not ${x.length} and ${y.length}`);
    }
    this.x = x;
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    if (gl === null) {
      return;
    }
    this.origin = [x.length > 0 ? x[0] : 0, (this.yRange[0] + this.yRange[1]) / 2];
    /** The points relative to the origin, as x, y, x, y, … in 32-bit floats. */
    const points = new Float32Array(x.length * 2);
    for (let i = 0; i < x.length; i++) {
      points[i * 2] = x[i] - this.origin[0];
      points[i * 2 + 1] = y[i] - this.origin[1];
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    // STATIC_DRAW tells the driver that the data is written once and drawn many times.
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
  }

  /** Draws the chart: clears the canvas, then draws the trace. After `destroy`, it draws nothing. */
  draw(): void {
    /** The context, or `null` after `destroy`. */
    const gl = this.gl;
    if (gl === null) {
      return;
    }
    // The viewport maps clip space onto the pixels of the drawing buffer: here, all of them.
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(...this.background);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (this.x.length < 2) {
      return;
    }
    /** The origin of the uploaded points, in x and in y. */
    const [x0, y0] = this.origin;
    gl.useProgram(this.program);
    // The visible range, shifted by the same origin as the points.
    gl.uniform2f(this.uMin, this.x[0] - x0, this.yRange[0] - y0);
    gl.uniform2f(this.uMax, this.x[this.x.length - 1] - x0, this.yRange[1] - y0);
    gl.uniform4f(this.uColor, ...this.color);
    gl.bindVertexArray(this.vertexArray);
    // LINE_STRIP connects each point to the next one, so n points draw n - 1 segments.
    gl.drawArrays(gl.LINE_STRIP, 0, this.x.length);
    gl.bindVertexArray(null);
  }

  /**
   * Stops watching the size of the canvas, frees the GPU resources and releases the WebGL2
   * context. A page allows only a few live
   * contexts, so a page that opens and closes charts runs out of them unless each chart gives its
   * context back.
   */
  destroy(): void {
    /** The context, or `null` when the chart is already destroyed. */
    const gl = this.gl;
    if (gl === null) {
      return;
    }
    this.resizeObserver.disconnect();
    gl.deleteVertexArray(this.vertexArray);
    gl.deleteBuffer(this.buffer);
    gl.deleteProgram(this.program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.gl = null;
  }
}
