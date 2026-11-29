/** A colour as red, green, blue and alpha, each from 0 to 1. */
export type Rgba = [number, number, number, number];

export interface GlscopeOptions {
  /** The colour of the canvas behind the traces. White when not set. */
  background?: Rgba;
}

/**
 * A chart on one canvas. It draws with WebGL2.
 *
 * The chart holds one WebGL2 context for its whole life. Every GPU resource belongs to that
 * context, so the resources end with it.
 */
export class Glscope {
  private gl: WebGL2RenderingContext | null;
  private readonly background: Rgba;

  constructor(canvas: HTMLCanvasElement, options: GlscopeOptions = {}) {
    const gl = canvas.getContext('webgl2');
    if (gl === null) {
      throw new Error('glscope needs WebGL2, and this browser or canvas does not provide it');
    }
    this.gl = gl;
    this.background = options.background ?? [1, 1, 1, 1];
  }

  /** Draws the chart. After `destroy`, it draws nothing. */
  draw(): void {
    const gl = this.gl;
    if (gl === null) {
      return;
    }
    gl.clearColor(...this.background);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /**
   * Releases the WebGL2 context. A page allows only a few live contexts, so a page that opens and
   * closes charts runs out of them unless each chart gives its context back.
   */
  destroy(): void {
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this.gl = null;
  }
}
