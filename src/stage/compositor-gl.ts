import type { LensDraw } from '../characters/mote';
import type { SpatialPose } from '../spatial';
import { CONTACT_SHADOW, fitFrame, type Contact, type Frame } from './compositor';

/**
 * Stage compositing on the GPU (WebGL2 renderer test). Same picture as the
 * Canvas 2D Compositor:
 *
 *   video (lensed around Void) → [dark backing] → character → person cut-out × behind
 *
 * Lensing (GPU only): a figure built around an absence bends the video behind
 * it with point-lens optics (see LensDraw), and no light comes from inside its
 * shadow. The person cut-out stays unbent, so someone in front of Void is
 * never distorted.
 *
 * The character draws itself (through `drawCharacter`) into a transparent,
 * premultiplied layer the size of the screen; one full-screen pass then
 * combines the video, the backing, that layer and the person mask.
 *
 * Frames and masks live only in GPU textures for the current frame: nothing
 * is read back, stored or sent anywhere.
 */
export interface CharacterTransform {
  /** Framebuffer pixels from the character's own layer pixels: fb = o + k × layer. */
  ox: number;
  oy: number;
  k: number;
  width: number;
  height: number;
}

const VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() { gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D u_video;
uniform sampler2D u_char;
uniform sampler2D u_mask;
uniform vec2 u_size;      // framebuffer px
uniform vec4 u_frame;     // x, y, w, h (framebuffer px, top-left origin)
uniform bool u_hasVideo;
uniform bool u_mirror;
uniform float u_behind;   // 0..1, 0 = no cut-out
uniform vec3 u_backing;   // cx, cy, r (framebuffer px); r = 0 → off
uniform vec4 u_contact;   // cx, cy, half-width (framebuffer px), darkness; darkness = 0 → off
uniform float u_contactFlat;
uniform vec4 u_lens;      // cx, cy, Einstein radius (framebuffer px), amount; amount = 0 → off
uniform float u_lensShadow; // shadow radius (framebuffer px)
out vec4 o;
vec2 toUv(vec2 p) {
  vec2 f = clamp((p - u_frame.xy) / u_frame.zw, 0.0, 1.0);
  return vec2(u_mirror ? 1.0 - f.x : f.x, f.y);
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y);
  vec2 f = (px - u_frame.xy) / u_frame.zw;
  bool inFrame = all(greaterThanEqual(f, vec2(0.0))) && all(lessThanEqual(f, vec2(1.0)));
  vec2 uv = vec2(u_mirror ? 1.0 - f.x : f.x, f.y);
  vec3 video = u_hasVideo && inFrame ? texture(u_video, uv).rgb : vec3(0.0);
  vec3 col = video;
  if (u_lens.w > 0.0 && u_hasVideo && inFrame) {
    // Point lens: what appears at distance r comes from r − θE²/r (flipped inside θE).
    // Faded out by 6 θE so the room far away stays put.
    vec2 d = px - u_lens.xy;
    float r = max(length(d), 1e-3);
    float te = u_lens.z;
    float k = u_lens.w * (1.0 - smoothstep(3.0 * te, 6.0 * te, r)) * min(te * te / (r * r), 4.0);
    col = texture(u_video, toUv(px - d * k)).rgb;
    // No light escapes from inside the shadow (soft edge so it never looks cut out).
    col *= 1.0 - u_lens.w * (1.0 - smoothstep(0.8 * u_lensShadow, u_lensShadow, r));
  }
  if (u_backing.z > 0.0) {
    float t = length(px - u_backing.xy) / u_backing.z;
    float a = t < 0.55 ? mix(0.42, 0.22, t / 0.55) : t < 1.0 ? mix(0.22, 0.0, (t - 0.55) / 0.45) : 0.0;
    col = mix(col, vec3(4.0, 8.0, 18.0) / 255.0, a);
  }
  if (u_contact.w > 0.0) {
    vec2 q = (px - u_contact.xy) / vec2(u_contact.z, u_contact.z * u_contactFlat);
    col = mix(col, vec3(4.0, 8.0, 18.0) / 255.0, u_contact.w * max(0.0, 1.0 - length(q)));
  }
  vec4 ch = texelFetch(u_char, ivec2(gl_FragCoord.xy), 0);
  col = min(vec3(1.0), ch.rgb + col * (1.0 - ch.a));
  if (u_behind > 0.0 && u_hasVideo && inFrame) {
    float m = texture(u_mask, uv).a * u_behind;
    col = mix(col, video, m);
  }
  o = vec4(col, 1.0);
}`;

export class GlCompositor {
  readonly gl: WebGL2RenderingContext;
  backing = true;
  /** A soft shadow on what the character sits on (frame coordinates), or null. */
  contact: Contact | null = null;
  /** Bend the video around a figure with an unlit centre (Void). */
  lensing = true;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly videoTex: WebGLTexture;
  private readonly maskTex: WebGLTexture;
  private readonly charTex: WebGLTexture;
  private readonly charFb: WebGLFramebuffer;
  private readonly u: Record<string, WebGLUniformLocation | null> = {};
  private charSize = [0, 0];
  private hasMask = false;

  /**
   * Throws if WebGL2 is unavailable. The host handles context loss: on
   * 'webglcontextrestored' it builds a new compositor on the same canvas.
   */
  constructor(readonly canvas: HTMLCanvasElement) {
    let why = '';
    canvas.addEventListener('webglcontextcreationerror', (e) => (why = (e as WebGLContextEvent).statusMessage), { once: true });
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error(why || 'WebGL2 is not available');
    this.gl = gl;
    this.program = link(gl, VS, FS);
    for (const n of ['u_video', 'u_char', 'u_mask', 'u_size', 'u_frame', 'u_hasVideo', 'u_mirror', 'u_behind', 'u_backing', 'u_contact', 'u_contactFlat', 'u_lens', 'u_lensShadow']) this.u[n] = gl.getUniformLocation(this.program, n);
    this.vao = gl.createVertexArray()!;
    this.videoTex = texture(gl, gl.LINEAR);
    this.maskTex = texture(gl, gl.LINEAR);
    this.charTex = texture(gl, gl.NEAREST);
    this.charFb = gl.createFramebuffer()!;
  }

  /** Latest person mask (alpha), in camera orientation. */
  setMask(mask: ImageData | null): void {
    if (!mask || this.gl.isContextLost()) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
    this.hasMask = true;
  }

  clearMask(): void {
    this.hasMask = false;
  }

  /**
   * Draw a frame. Sizes are in CSS pixels, like the Canvas Compositor;
   * `drawCharacter` is called with its layer bound and cleared. `lens` is
   * in the character layer's pixels (like the plan it comes from).
   */
  draw(
    video: HTMLVideoElement | null,
    mirrored: boolean,
    pose: SpatialPose,
    layerPx: number,
    charDiameterPx: number,
    drawCharacter: (xf: CharacterTransform) => void,
    lens: LensDraw | null = null,
  ): Frame {
    const gl = this.gl;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const sw = Math.max(1, this.canvas.clientWidth);
    const sh = Math.max(1, this.canvas.clientHeight);
    const W = Math.round(sw * dpr);
    const H = Math.round(sh * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    if (this.charSize[0] !== W || this.charSize[1] !== H) {
      gl.bindTexture(gl.TEXTURE_2D, this.charTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.charFb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.charTex, 0);
      this.charSize = [W, H];
    }

    const hasVideo = !!(video && video.videoWidth);
    const f = fitFrame(sw, sh, video?.videoWidth || 16, video?.videoHeight || 9);
    const cx = f.x + pose.x * f.w;
    const cy = f.y + pose.y * f.h;
    const dPx = pose.size * f.w;
    const k = dPx / charDiameterPx;
    const side = layerPx * k;

    // 1. The character, into its own layer.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.charFb);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const xf = { ox: (cx - side / 2) * dpr, oy: (cy - side / 2) * dpr, k: k * dpr, width: W, height: H };
    drawCharacter(xf);

    // 2. Everything together, to the screen.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.BLEND);
    gl.useProgram(this.program);
    if (hasVideo) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video!);
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.charTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    const u = this.u;
    gl.uniform1i(u.u_video!, 0);
    gl.uniform1i(u.u_char!, 1);
    gl.uniform1i(u.u_mask!, 2);
    gl.uniform2f(u.u_size!, W, H);
    gl.uniform4f(u.u_frame!, f.x * dpr, f.y * dpr, f.w * dpr, f.h * dpr);
    gl.uniform1i(u.u_hasVideo!, hasVideo ? 1 : 0);
    gl.uniform1i(u.u_mirror!, mirrored ? 1 : 0);
    gl.uniform1f(u.u_behind!, hasVideo && this.hasMask ? Math.min(1, Math.max(0, pose.behind > 0.01 ? pose.behind : 0)) : 0);
    gl.uniform3f(u.u_backing!, cx * dpr, cy * dpr, this.backing ? dPx * 1.1 * dpr : 0);
    const c = this.contact;
    gl.uniform4f(u.u_contact!, (f.x + (c?.x ?? 0) * f.w) * dpr, (f.y + (c?.y ?? 0) * f.h) * dpr, dPx * CONTACT_SHADOW.width * dpr, c ? CONTACT_SHADOW.dark * Math.min(1, Math.max(0, c.amount)) : 0);
    gl.uniform1f(u.u_contactFlat!, CONTACT_SHADOW.flat);
    const L = this.lensing && hasVideo ? lens : null;
    if (L) gl.uniform4f(u.u_lens!, xf.ox + L.x * xf.k, xf.oy + L.y * xf.k, L.einstein * xf.k, Math.min(1, Math.max(0, L.amount)));
    else gl.uniform4f(u.u_lens!, 0, 0, 0, 0);
    gl.uniform1f(u.u_lensShadow!, L ? L.shadow * xf.k : 0);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    return f;
  }
}

function texture(gl: WebGL2RenderingContext, filter: number): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  return t;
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
