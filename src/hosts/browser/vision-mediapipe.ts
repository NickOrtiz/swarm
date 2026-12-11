import { FilesetResolver, ImageSegmenter, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { HandPoint, PersonPose, Pt } from '../../spatial';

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
    /** Where pose runs; the person mask always runs on the CPU. */
    readonly delegate: 'GPU' | 'CPU',
  ) {}

  static async create(base = '/vision', prefer: 'GPU' | 'CPU' = 'GPU'): Promise<LocalVision> {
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
      return new LocalVision(pose, seg, delegate);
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

  close(): void {
    this.poseTask.close();
    this.seg.close();
  }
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
