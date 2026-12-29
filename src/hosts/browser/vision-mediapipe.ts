import { FilesetResolver, HandLandmarker, ImageSegmenter, PoseLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import { cropInSource, palmFacing, shapeFromCrop, type CropRect, type HandPoint, type HandShape, type PalmFacing, type PersonPose, type Pt } from '../../spatial';

/**
 * Local vision with Google MediaPipe Tasks (Apache-2.0): pose landmarks and a
 * person mask, on this machine, on the main thread (a worker was slower here:
 * see docs/SPATIAL.md, S0 results). Models and WASM are served from
 * /vision/ (pnpm vision:setup), never from a CDN. Converts MediaPipe's results
 * into the neutral spatial types; nothing MediaPipe-specific leaks out.
 */
export class LocalVision {
  private constructor(
    private readonly poseTask: PoseLandmarker,
    private readonly seg: ImageSegmenter,
    private readonly handTask: HandLandmarker,
    /** Where pose runs; the person mask and the hand model always run on the CPU. */
    readonly delegate: 'GPU' | 'CPU',
    /** Hand model mode: one hand in a crop around a pose hand (default), or two in the whole frame. */
    readonly handMode: 'crop' | 'full',
  ) {}

  static async create(base = '/vision', prefer: 'GPU' | 'CPU' = 'GPU', handMode: 'crop' | 'full' = 'crop'): Promise<LocalVision> {
    const fileset = await FilesetResolver.forVisionTasks(`${base}/wasm`);
    const make = async (delegate: 'GPU' | 'CPU') => {
      const pose = await PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${base}/models/pose_landmarker_lite.task`, delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
      });
      // The segmenter always runs on the CPU: on the GPU delegate (tasks-vision 1.3.0, Intel Iris
      // Plus, ANGLE Metal or SwiftShader) it aborts the WASM runtime on the first frame ("tensor
      // can't fit into OpenGL Texture2D View"), an abort that cannot be caught. CPU costs ~23 ms.
      const seg = await ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${base}/models/selfie_segmenter.tflite`, delegate: 'CPU' },
        runningMode: 'VIDEO',
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
      // The hand model runs on the CPU for the same reason as the segmenter (same GPU abort, measured).
      // In crop mode it looks for one hand: MediaPipe keeps running its palm search every frame until
      // it has found numHands hands, so with 2 and one hand in view it never settles into tracking.
      const hands = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${base}/models/hand_landmarker.task`, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands: handMode === 'crop' ? 1 : 2,
      });
      return new LocalVision(pose, seg, hands, delegate, handMode);
    };
    if (prefer === 'CPU') return make('CPU');
    try {
      return await make('GPU');
    } catch {
      return make('CPU');
    }
  }

  private lastPoseT = -1;
  private lastSegT = -1;
  private lastHandT = -1;
  private readonly small = document.createElement('canvas');
  private readonly sctx = this.small.getContext('2d')!;

  /**
   * A downscaled copy of the frame (the models resize internally anyway; this
   * keeps the GPU upload small). Call once per camera frame, then run a task on it.
   */
  prepare(video: HTMLVideoElement, maxW = 640): HTMLCanvasElement {
    const k = Math.min(1, maxW / (video.videoWidth || maxW));
    const w = Math.max(1, Math.round((video.videoWidth || maxW) * k));
    const h = Math.max(1, Math.round((video.videoHeight || maxW * 0.5625) * k));
    if (this.small.width !== w || this.small.height !== h) {
      this.small.width = w;
      this.small.height = h;
    }
    this.sctx.drawImage(video, 0, 0, w, h);
    return this.small;
  }

  /** Pose landmarks for the frame. `mirrored` flips x so results match the display. */
  pose(src: TexImageSource, tMs: number, mirrored: boolean): { person: PersonPose | null; ms: number } {
    const t = (this.lastPoseT = Math.max(tMs, this.lastPoseT + 1)); // MediaPipe needs strictly increasing timestamps
    const t0 = performance.now();
    const res = this.poseTask.detectForVideo(src, t);
    return { person: toPerson(res.landmarks?.[0], mirrored), ms: performance.now() - t0 };
  }

  /** Person mask as alpha, in camera (unmirrored) orientation. */
  mask(src: TexImageSource, tMs: number): { mask: ImageData | null; ms: number } {
    const t = (this.lastSegT = Math.max(tMs, this.lastSegT + 1));
    const t0 = performance.now();
    let mask: ImageData | null = null;
    this.seg.segmentForVideo(src, t, (r) => {
      const m = r.confidenceMasks?.[0];
      if (!m) return;
      const data = m.getAsFloat32Array();
      const img = new ImageData(m.width, m.height);
      for (let i = 0; i < data.length; i++) {
        const o = i * 4;
        img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
        img.data[o + 3] = Math.round(Math.min(1, Math.max(0, data[i]!)) * 255);
      }
      mask = img;
    });
    return { mask, ms: performance.now() - t0 };
  }

  /** Hand shapes (open or closed), for when a hand is near the character. `mirrored` flips x. */
  hands(src: TexImageSource, tMs: number, mirrored: boolean, aspect: number): { hands: HandShape[]; ms: number } {
    const t = (this.lastHandT = Math.max(tMs, this.lastHandT + 1));
    const t0 = performance.now();
    const res = this.handTask.detectForVideo(src, t);
    const hands: HandShape[] = [];
    res.landmarks?.forEach((lm, i) => {
      const shape = toHandShape(lm, mirrored, aspect, res.handedness?.[i]?.[0]?.score ?? 1, facingOf(res, i, aspect, mirrored));
      if (shape) hands.push(shape);
    });
    return { hands, ms: performance.now() - t0 };
  }

  /** Side of the patch the hand model reads, in pixels (its own input is 224×224). */
  static readonly CROP_PX = 256;
  private readonly crop = Object.assign(document.createElement('canvas'), { width: LocalVision.CROP_PX, height: LocalVision.CROP_PX });
  private readonly cctx = this.crop.getContext('2d', { willReadFrequently: false })!;

  /**
   * The hand in a crop (display coordinates, from handCrop), cut from the full-resolution
   * camera picture. Returns at most one hand, in display coordinates. Crop mode only.
   */
  handInCrop(video: HTMLVideoElement, rect: CropRect, tMs: number, mirrored: boolean): { hands: HandShape[]; ms: number } {
    const t = (this.lastHandT = Math.max(tMs, this.lastHandT + 1));
    const t0 = performance.now();
    const src = cropInSource(rect, mirrored);
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const n = LocalVision.CROP_PX;
    this.cctx.drawImage(video, src.x * vw, src.y * vh, src.w * vw, src.h * vh, 0, 0, n, n);
    const res = this.handTask.detectForVideo(this.crop, t);
    const hands: HandShape[] = [];
    res.landmarks?.forEach((lm, i) => {
      // Measured in the (unmirrored, pixel-square) crop, then moved to display coordinates.
      const shape = toHandShape(lm, false, 1, res.handedness?.[i]?.[0]?.score ?? 1, facingOf(res, i, 1, mirrored));
      if (shape) hands.push(shapeFromCrop(shape, rect, mirrored));
    });
    return { hands, ms: performance.now() - t0 };
  }

  close(): void {
    this.handTask.close();
    this.poseTask.close();
    this.seg.close();
  }
}

/**
 * Which way the palm faces. The picture given to the model is never mirrored, and its left/right label is
 * then the person's own hand (checked on MediaPipe's sample photos). Mirrored on screen, the lean flips.
 */
function facingOf(res: HandLandmarkerResult, i: number, aspect: number, mirrored: boolean): PalmFacing | undefined {
  const world = res.worldLandmarks?.[i];
  const side = res.handedness?.[i]?.[0]?.categoryName;
  if (!world || (side !== 'Left' && side !== 'Right')) return undefined;
  const f = palmFacing(world, res.landmarks[i]!.map((p) => ({ x: p.x * aspect, y: p.y })), side === 'Right');
  return f ? { ...f, lean: mirrored ? -f.lean : f.lean } : undefined;
}

type Lm = { x: number; y: number; visibility?: number };

/**
 * MediaPipe pose indices: 0 nose, 7/8 ears, 11/12 shoulders, 15/16 wrists, 17/18 pinkies,
 * 19/20 index fingers (the person's left/right). Hands below this visibility are left out.
 */
const HAND_VISIBILITY = 0.5;
function toPerson(lm: Lm[] | undefined, mirrored: boolean): PersonPose | null {
  if (!lm || lm.length < 13) return null;
  const pt = (i: number): Pt => ({ x: mirrored ? 1 - lm[i]!.x : lm[i]!.x, y: lm[i]!.y });
  const vis = (i: number) => lm[i]!.visibility ?? 1;
  const a = pt(11);
  const b = pt(12);
  const [L, R] = a.x <= b.x ? [a, b] : [b, a];
  const [eL, eR] = pt(7).x <= pt(8).x ? [pt(7), pt(8)] : [pt(8), pt(7)];
  const hands: HandPoint[] = [];
  if (lm.length >= 21) {
    for (const [id, w, p, i] of [[0, 15, 17, 19], [1, 16, 18, 20]] as const) {
      const confidence = Math.min(vis(w), vis(i), vis(p));
      if (confidence < HAND_VISIBILITY) continue;
      const tip = pt(i);
      const pk = pt(p);
      hands.push({ id, tip, palm: { x: (tip.x + pk.x) / 2, y: (tip.y + pk.y) / 2 }, wrist: pt(w), confidence });
    }
  }
  return { nose: pt(0), shoulderL: L, shoulderR: R, earL: eL, earR: eR, confidence: Math.min(vis(0), vis(11), vis(12)), hands };
}

/**
 * MediaPipe hand indices: 0 wrist; 5, 9, 13, 17 the knuckles; 8, 12, 16, 20 the fingertips.
 * Openness = mean fingertip distance from the wrist over the wrist-to-middle-knuckle distance,
 * measured with x scaled by the aspect so it doesn't depend on the frame shape.
 */
function toHandShape(lm: Lm[], mirrored: boolean, aspect: number, confidence: number, facing?: PalmFacing): HandShape | null {
  if (lm.length < 21) return null;
  const pt = (i: number): Pt => ({ x: mirrored ? 1 - lm[i]!.x : lm[i]!.x, y: lm[i]!.y });
  const d = (a: number, b: number) => Math.hypot((lm[a]!.x - lm[b]!.x) * aspect, lm[a]!.y - lm[b]!.y);
  const palmSize = d(0, 9);
  if (palmSize < 1e-4) return null;
  const reach = ([8, 12, 16, 20].reduce((s, i) => s + d(0, i), 0) / 4) / palmSize;
  const palmIdx = [0, 5, 9, 13, 17];
  const palm = palmIdx.map(pt).reduce((s, p) => ({ x: s.x + p.x / palmIdx.length, y: s.y + p.y / palmIdx.length }), { x: 0, y: 0 });
  return { wrist: pt(0), palm, openness: reach, confidence, ...(facing ? { facing } : {}) };
}
