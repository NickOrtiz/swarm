import { GLOW_STOPS, type MotePlan, type RGB } from './render-plan';

/**
 * WebGL2 renderer for Mote (renderer test, docs/IMPLEMENTATION.md): draws the
 * same per-frame plan as the Canvas renderer, as instanced quads shaded per
 * pixel (discs, glows, soft lights, rings, line segments).
 *
 * Draws into whatever framebuffer is bound, premultiplied alpha, so a host
 * can composite it (the Stage draws it into its own character layer). The
 * caller passes a transform from plan pixels to framebuffer pixels.
 *
 * No DOM here: the host owns the canvas and the context.
 */
export interface GlTransform {
  /** Framebuffer pixels: fb = o + k × plan. */
  ox: number;
  oy: number;
  k: number;
  /** Framebuffer size in pixels. */
  width: number;
  height: number;
}

const enum Kind {
  Disc = 0,
  Glow = 1,
  /** Radial ramp (aura, halo, floor shadow), optionally with an unlit centre. */
  Ramp = 2,
  Ring = 3,
  Segment = 4,
}

/** Floats per instance: geom (4), colour rgba (4), shape (kind, param, 0, 0). */
const STRIDE = 10;

const VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_geom;
layout(location = 2) in vec4 a_color;
layout(location = 3) in vec2 a_shape;
uniform vec3 u_xf;     // ox, oy, k
uniform vec2 u_size;   // framebuffer size
out vec2 v_local;      // plan pixels, relative to the shape (segment: along, across)
flat out vec4 v_geom;
flat out vec4 v_color;
flat out vec2 v_shape;
void main() {
  int kind = int(a_shape.x + 0.5);
  float pad = 1.5 / u_xf.z; // room for one framebuffer pixel of antialiasing
  vec2 p;
  if (kind == 4) {
    vec2 a = a_geom.xy, b = a_geom.zw;
    vec2 d = b - a;
    float len = max(length(d), 1e-4);
    vec2 t = d / len, n = vec2(-t.y, t.x);
    float half_ = a_shape.y * 0.5 + pad;
    float along = mix(0.0, len, a_corner.x * 0.5 + 0.5);
    float across = a_corner.y * half_;
    p = a + t * along + n * across;
    v_local = vec2(along, across);
  } else {
    vec2 ext = a_geom.zw + (kind == 3 ? vec2(a_shape.y) : vec2(0.0)) + pad;
    v_local = a_corner * ext;
    p = a_geom.xy + v_local;
  }
  vec2 fb = u_xf.xy + p * u_xf.z;
  gl_Position = vec4(fb.x / u_size.x * 2.0 - 1.0, 1.0 - fb.y / u_size.y * 2.0, 0.0, 1.0);
  v_geom = a_geom;
  v_color = a_color;
  v_shape = a_shape;
}`;

const g = GLOW_STOPS;
const FS = `#version 300 es
precision highp float;
in vec2 v_local;
flat in vec4 v_geom;
flat in vec4 v_color;
flat in vec2 v_shape;
uniform vec3 u_xf;
out vec4 o;
float glow(float t) {
  if (t >= 1.0) return 0.0;
  if (t < ${g[1]![0].toFixed(3)}) return mix(${g[0]![1].toFixed(3)}, ${g[1]![1].toFixed(3)}, t / ${g[1]![0].toFixed(3)});
  if (t < ${g[2]![0].toFixed(3)}) return mix(${g[1]![1].toFixed(3)}, ${g[2]![1].toFixed(3)}, (t - ${g[1]![0].toFixed(3)}) / ${(g[2]![0] - g[1]![0]).toFixed(3)});
  return mix(${g[2]![1].toFixed(3)}, ${g[3]![1].toFixed(3)}, (t - ${g[2]![0].toFixed(3)}) / ${(g[3]![0] - g[2]![0]).toFixed(3)});
}
void main() {
  int kind = int(v_shape.x + 0.5);
  float aa = 1.0 / u_xf.z; // one framebuffer pixel, in plan pixels
  float cov;
  if (kind == 0) {
    cov = clamp((v_geom.z - length(v_local)) / aa + 0.5, 0.0, 1.0);
  } else if (kind == 1) {
    cov = glow(length(v_local) / v_geom.z);
  } else if (kind == 2) {
    float t = length(v_local / v_geom.zw);
    float hole = v_shape.y;
    if (t >= 1.0) cov = 0.0;
    else if (hole > 0.0) {
      float rim = min(0.95, hole * 1.25);
      cov = t < hole ? 0.0 : t < rim ? (t - hole) / (rim - hole) : 1.0 - (t - rim) / (1.0 - rim);
    } else cov = 1.0 - t;
  } else if (kind == 3) {
    cov = clamp((v_shape.y * 0.5 - abs(length(v_local) - v_geom.z)) / aa + 0.5, 0.0, 1.0);
  } else {
    cov = clamp((v_shape.y * 0.5 - abs(v_local.y)) / aa + 0.5, 0.0, 1.0);
  }
  float a = v_color.a * cov;
  if (a <= 0.0) discard;
  o = vec4(v_color.rgb * a, a);
}`;

export class MoteGlRenderer {
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly instances: WebGLBuffer;
  private readonly corners: WebGLBuffer;
  private readonly uXf: WebGLUniformLocation | null;
  private readonly uSize: WebGLUniformLocation | null;
  private data = new Float32Array(STRIDE * 1024);
  private count = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.program = link(gl, VS, FS);
    this.uXf = gl.getUniformLocation(this.program, 'u_xf');
    this.uSize = gl.getUniformLocation(this.program, 'u_size');
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.corners = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.instances = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    const bytes = STRIDE * 4;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, bytes, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, bytes, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, bytes, 32);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
  }

  /** Draw the plan into the bound framebuffer (premultiplied; the caller clears it). */
  draw(plan: MotePlan, xf: GlTransform): void {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniform3f(this.uXf, xf.ox, xf.oy, xf.k);
    gl.uniform2f(this.uSize, xf.width, xf.height);
    gl.viewport(0, 0, xf.width, xf.height);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);

    // 1. Aura, floor shadow and links: drawn over.
    const { aura, shadow, links, dots, alternates, result } = plan;
    if (aura) this.push(aura.x, aura.y, aura.r, aura.r, aura.rgb, aura.alpha, Kind.Ramp, aura.hole);
    if (shadow) this.push(shadow.x, shadow.y, shadow.rx, shadow.rx * shadow.squash, shadow.rgb, shadow.alpha, Kind.Ramp, 0);
    for (const b of links.buckets) {
      const s = b.segs;
      for (let i = 0; i < s.length; i += 4) this.push(s[i]!, s[i + 1]!, s[i + 2]!, s[i + 3]!, links.rgb, b.alpha, Kind.Segment, links.width);
    }
    this.flush(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // 2. Dots: additive (the Canvas renderer's 'lighter').
    for (const d of dots) {
      if (d.glowAlpha > 0) this.push(d.x, d.y, d.glowR, d.glowR, d.rgb, d.glowAlpha, Kind.Glow, 0);
      this.push(d.x, d.y, d.r, d.r, d.rgb, d.alpha, Kind.Disc, 0);
    }
    this.flush(gl.ONE, gl.ONE);

    // 3. Alternate results and the result dot's signature: drawn over.
    for (const d of alternates) this.push(d.x, d.y, d.r, d.r, d.rgb, d.alpha, Kind.Disc, 0);
    if (result) {
      const { halo, ring, sparks, core, accent } = result;
      if (halo) this.push(halo.x, halo.y, halo.r, halo.r, accent, halo.alpha, Kind.Ramp, 0);
      if (ring) this.push(ring.x, ring.y, ring.r, ring.r, accent, ring.alpha, Kind.Ring, ring.width);
      for (const s of sparks) this.push(s.x, s.y, s.r, s.r, s.rgb, s.alpha, Kind.Disc, 0);
      this.push(core.x, core.y, core.r, core.r, core.rgb, core.alpha, Kind.Disc, 0);
    }
    this.flush(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.instances);
    gl.deleteBuffer(this.corners);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }

  private push(a: number, b: number, c: number, d: number, rgb: RGB, alpha: number, kind: Kind, param: number): void {
    if (alpha <= 0) return;
    if ((this.count + 1) * STRIDE > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    const o = this.count++ * STRIDE;
    const f = this.data;
    f[o] = a;
    f[o + 1] = b;
    f[o + 2] = c;
    f[o + 3] = d;
    f[o + 4] = rgb[0] / 255;
    f[o + 5] = rgb[1] / 255;
    f[o + 6] = rgb[2] / 255;
    f[o + 7] = Math.min(1, alpha);
    f[o + 8] = kind;
    f[o + 9] = param;
  }

  private flush(src: number, dst: number): void {
    if (!this.count) return;
    const gl = this.gl;
    gl.blendFunc(src, dst);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.count * STRIDE), gl.STREAM_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    this.count = 0;
  }
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
  return p;
}
