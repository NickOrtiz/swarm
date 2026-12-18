/** Keeps a canvas sized to its element at device pixel ratio. */
export class CanvasSurface {
  readonly ctx: CanvasRenderingContext2D;
  width = 0;
  height = 0;
  private readonly observer: ResizeObserver;

  constructor(
    readonly canvas: HTMLCanvasElement,
    onResize: (w: number, h: number) => void,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.observer = new ResizeObserver(() => {
      this.resize();
      onResize(this.width, this.height);
    });
    this.observer.observe(canvas);
    this.resize();
    onResize(this.width, this.height);
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  dispose(): void {
    this.observer.disconnect();
  }
}

/**
 * A canvas kept sized to its element at device pixel ratio, drawn with WebGL2 (Mote's `MoteGlRenderer`).
 * Throws if WebGL2 can't be had (missing, or blocked after GPU resets): fall back to `CanvasSurface`.
 * A canvas holds one kind of context for life, so a fallback needs a fresh canvas element.
 */
export class GlCanvasSurface {
  readonly gl: WebGL2RenderingContext;
  width = 0;
  height = 0;
  private readonly observer: ResizeObserver;

  constructor(
    readonly canvas: HTMLCanvasElement,
    onResize: (w: number, h: number) => void,
  ) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.observer = new ResizeObserver(() => {
      this.resize();
      onResize(this.width, this.height);
    });
    this.observer.observe(canvas);
    this.resize();
    onResize(this.width, this.height);
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
  }

  /** Clear for a new frame; returns the plan → canvas pixels transform for `MoteGlRenderer.draw`. */
  begin(): { ox: number; oy: number; k: number; width: number; height: number } {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { ox: 0, oy: 0, k: this.canvas.width / this.width, width: this.canvas.width, height: this.canvas.height };
  }

  dispose(): void {
    this.observer.disconnect();
  }
}
