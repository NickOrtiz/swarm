/**
 * Spatial types: a camera-relative 2.5D space shared by every character.
 * Positions are normalized to the displayed frame (0..1, y down; already
 * mirrored if the display is mirrored). Depth is relative, not metric.
 * No DOM, no camera, no model objects: perception adapters convert to these.
 */
export interface Pt {
  x: number;
  y: number;
}

/** Which way a palm faces, from the hand model. A guess from one camera: noisy. */
export interface PalmFacing {
  /** 1 = straight up, 0 = sideways or towards the camera, -1 = down. */
  up: number;
  /** Tipping to the side, as shown on screen: -1 left, 1 right. */
  lean: number;
  /** Fingertip reach over palm size, measured in 3D (so an edge-on hand doesn't look closed). */
  flat: number;
}

/** A hand, coarsely (from body pose: wrist, index and pinky), in display coordinates. */
export interface HandPoint {
  /** Which of the person's hands (stable while it stays visible): 0 or 1. */
  id: number;
  /** The index fingertip area: what pokes. */
  tip: Pt;
  /** Between the index and pinky: the flat of the hand, what strokes. */
  palm: Pt;
  wrist: Pt;
  /** 0..1 */
  confidence: number;
  /**
   * How open the hand is, from the hand model when it ran on this hand: fingertip reach over
   * palm size (about 2 open, about 1 a fist). Undefined when unknown.
   */
  openness?: number;
  facing?: PalmFacing;
}

/** A hand seen by a hand model (finer than the pose's hand points), in display coordinates. */
export interface HandShape {
  wrist: Pt;
  /** Centre of the palm. */
  palm: Pt;
  /** Fingertip reach over palm size: about 2 open, about 1 a fist. */
  openness: number;
  confidence: number;
  facing?: PalmFacing;
}

/** The parts of a tracked person the spatial layer uses (display coordinates). */
export interface PersonPose {
  nose: Pt;
  /** Shoulders as they appear on screen (left = smaller x), not anatomical left/right. */
  shoulderL: Pt;
  shoulderR: Pt;
  earL?: Pt;
  earR?: Pt;
  /** 0..1: how sure perception is about this pose. */
  confidence: number;
  /** Visible hands (zero to two), in no particular order. */
  hands?: HandPoint[];
}

/**
 * What perception knows about where the person is in the picture, finer than the pose:
 * typically backed by the person mask. Coordinates are normalized display coordinates;
 * r is in frame widths.
 */
export interface PersonOccupancy {
  touches(c: Pt, r: number): boolean;
}

export interface VisionObservation {
  /** Milliseconds on the host clock. */
  t: number;
  person: PersonPose | null;
}
