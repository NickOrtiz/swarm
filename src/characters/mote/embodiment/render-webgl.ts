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
    // A 1-pixel linear edge adds about π/12 px² to a disc's area (≈ 4% on Mote's
    // 1–2 px dots); shrink the radius to keep the area, as Canvas does.
    float r = sqrt(max(0.0, v_geom.z * v_geom.z - aa * aa / 12.0));
    cov = clamp((r - length(v_local)) / aa + 0.5, 0.0, 1.0);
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

/**
 * Links, pass 1: each bucket's coverage into its own channel of two scratch
 * targets (8 channels; plans have at most 5 buckets), blended with MAX. Canvas
 * strokes a bucket as one path, so where its lines overlap they cover once;
 * MAX gives the same union instead of blending the overlap twice.
 */
const LINK_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_seg;
layout(location = 2) in float a_channel;
uniform vec3 u_xf;
uniform vec2 u_size;
uniform float u_width;
out vec2 v_local;
flat out float v_channel;
void main() {
  float pad = 1.5 / u_xf.z;
  vec2 a = a_seg.xy, b = a_seg.zw;
  vec2 d = b - a;
  float len = max(length(d), 1e-4);
  vec2 t = d / len, n = vec2(-t.y, t.x);
  float along = mix(0.0, len, a_corner.x * 0.5 + 0.5);
  float across = a_corner.y * (u_width * 0.5 + pad);
  vec2 fb = u_xf.xy + (a + t * along + n * across) * u_xf.z;
  gl_Position = vec4(fb.x / u_size.x * 2.0 - 1.0, 1.0 - fb.y / u_size.y * 2.0, 0.0, 1.0);
  v_local = vec2(along, across);
  v_channel = a_channel;
}`;

const LINK_FS = `#version 300 es
precision highp float;
in vec2 v_local;
flat in float v_channel;
uniform vec3 u_xf;
uniform float u_width;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
void main() {
  float cov = clamp((u_width * 0.5 - abs(v_local.y)) * u_xf.z + 0.5, 0.0, 1.0);
  if (cov <= 0.0) discard;
  int c = int(v_channel + 0.5);
  vec4 one = vec4(equal(ivec4(c % 4), ivec4(0, 1, 2, 3)));
  o0 = c < 4 ? one * cov : vec4(0.0);
  o1 = c < 4 ? vec4(0.0) : one * cov;
}`;

/** Links, pass 2: combine the buckets (each one "over" the others) onto the target. */
const RESOLVE_VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() { gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }`;

const RESOLVE_FS = `#version 300 es
precision highp float;
uniform sampler2D u_c0;
uniform sampler2D u_c1;
uniform vec4 u_a0;
uniform vec4 u_a1;
uniform vec3 u_rgb;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 k0 = vec4(1.0) - u_a0 * texelFetch(u_c0, p, 0);
  vec4 k1 = vec4(1.0) - u_a1 * texelFetch(u_c1, p, 0);
  float a = 1.0 - k0.x * k0.y * k0.z * k0.w * k1.x * k1.y * k1.z * k1.w;
  if (a <= 0.0) discard;
  o = vec4(u_rgb * a, a);
}`;

/** Scratch targets for the links (two RGBA8 textures, resized to the framebuffer). */
interface LinkScratch {
  fb: WebGLFramebuffer;
  tex: [WebGLTexture, WebGLTexture];
  w: number;
  h: number;
}

export class MoteGlRenderer {
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly instances: WebGLBuffer;
  private readonly corners: WebGLBuffer;
  private readonly uXf: WebGLUniformLocation | null;
  private readonly uSize: WebGLUniformLocation | null;
  private data = new Float32Array(STRIDE * 1024);
  private count = 0;
  private readonly linkProgram: WebGLProgram;
  private readonly linkVao: WebGLVertexArrayObject;
  private readonly linkBuf: WebGLBuffer;
  private readonly lu: Record<string, WebGLUniformLocation | null> = {};
  private readonly resolveProgram: WebGLProgram;
  private readonly resolveVao: WebGLVertexArrayObject;
  private readonly ru: Record<string, WebGLUniformLocation | null> = {};
  private linkData = new Float32Array(5 * 1024);
  private scratch: LinkScratch | null = null;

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

    this.linkProgram = link(gl, LINK_VS, LINK_FS);
    for (const n of ['u_xf', 'u_size', 'u_width']) this.lu[n] = gl.getUniformLocation(this.linkProgram, n);
    this.linkVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.linkVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.linkBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.linkBuf);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 20, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 20, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);

    this.resolveProgram = link(gl, RESOLVE_VS, RESOLVE_FS);
    for (const n of ['u_c0', 'u_c1', 'u_a0', 'u_a1', 'u_rgb']) this.ru[n] = gl.getUniformLocation(this.resolveProgram, n);
    this.resolveVao = gl.createVertexArray()!;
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
    this.flush(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawLinks(links, xf);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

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

  /**
   * Links in two passes (see LINK_FS): coverage per bucket into scratch with
   * MAX, then one resolve onto the target, limited to the links' bounding box.
   */
  private drawLinks(links: MotePlan['links'], xf: GlTransform): void {
    const gl = this.gl;
    let n = 0;
    for (const b of links.buckets) if (b.alpha > 0) n += b.segs.length / 4;
    if (!n) return;
    if (n * 5 > this.linkData.length) this.linkData = new Float32Array(Math.max(n * 5, this.linkData.length * 2));
    const f = this.linkData;
    const alphas = new Float32Array(8);
    let o = 0;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    links.buckets.forEach((b, bi) => {
      if (b.alpha <= 0) return;
      const ch = Math.min(7, bi);
      alphas[ch] = 1 - (1 - alphas[ch]!) * (1 - Math.min(1, b.alpha)); // > 8 buckets: share a channel (approximate)
      const s = b.segs;
      for (let i = 0; i < s.length; i += 4) {
        f[o++] = s[i]!;
        f[o++] = s[i + 1]!;
        f[o++] = s[i + 2]!;
        f[o++] = s[i + 3]!;
        f[o++] = ch;
        x0 = Math.min(x0, s[i]!, s[i + 2]!);
        x1 = Math.max(x1, s[i]!, s[i + 2]!);
        y0 = Math.min(y0, s[i + 1]!, s[i + 3]!);
        y1 = Math.max(y1, s[i + 1]!, s[i + 3]!);
      }
    });

    // Bounding box in framebuffer pixels (GL scissor counts from the bottom).
    const pad = links.width * xf.k + 3;
    const bx0 = Math.max(0, Math.floor(xf.ox + x0 * xf.k - pad));
    const bx1 = Math.min(xf.width, Math.ceil(xf.ox + x1 * xf.k + pad));
    const by0 = Math.max(0, Math.floor(xf.oy + y0 * xf.k - pad));
    const by1 = Math.min(xf.height, Math.ceil(xf.oy + y1 * xf.k + pad));
    if (bx1 <= bx0 || by1 <= by0) return;

    const target = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const sc = this.ensureScratch(xf.width, xf.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(bx0, xf.height - by1, bx1 - bx0, by1 - by0);

    // Pass 1: coverage, MAX-blended, one channel per bucket.
    gl.bindFramebuffer(gl.FRAMEBUFFER, sc.fb);
    gl.viewport(0, 0, xf.width, xf.height);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
    gl.useProgram(this.linkProgram);
    gl.uniform3f(this.lu.u_xf!, xf.ox, xf.oy, xf.k);
    gl.uniform2f(this.lu.u_size!, xf.width, xf.height);
    gl.uniform1f(this.lu.u_width!, links.width);
    gl.bindVertexArray(this.linkVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.linkBuf);
    gl.bufferData(gl.ARRAY_BUFFER, f.subarray(0, o), gl.STREAM_DRAW);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.blendEquation(gl.FUNC_ADD);

    // Pass 2: the buckets over each other, then over what's already drawn.
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.useProgram(this.resolveProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sc.tex[0]);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sc.tex[1]);
    gl.uniform1i(this.ru.u_c0!, 0);
    gl.uniform1i(this.ru.u_c1!, 1);
    gl.uniform4f(this.ru.u_a0!, alphas[0]!, alphas[1]!, alphas[2]!, alphas[3]!);
    gl.uniform4f(this.ru.u_a1!, alphas[4]!, alphas[5]!, alphas[6]!, alphas[7]!);
    gl.uniform3f(this.ru.u_rgb!, links.rgb[0] / 255, links.rgb[1] / 255, links.rgb[2] / 255);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.resolveVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    gl.activeTexture(gl.TEXTURE0);
  }

  private ensureScratch(w: number, h: number): LinkScratch {
    const gl = this.gl;
    if (this.scratch && this.scratch.w === w && this.scratch.h === h) return this.scratch;
    const sc = this.scratch ?? { fb: gl.createFramebuffer()!, tex: [gl.createTexture()!, gl.createTexture()!], w: 0, h: 0 };
    gl.bindFramebuffer(gl.FRAMEBUFFER, sc.fb);
    sc.tex.forEach((t, i) => {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
    });
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    sc.w = w;
    sc.h = h;
    this.scratch = sc;
    return sc;
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.linkBuf);
    gl.deleteVertexArray(this.linkVao);
    gl.deleteVertexArray(this.resolveVao);
    gl.deleteProgram(this.linkProgram);
    gl.deleteProgram(this.resolveProgram);
    if (this.scratch) {
      gl.deleteFramebuffer(this.scratch.fb);
      for (const t of this.scratch.tex) gl.deleteTexture(t);
    }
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
