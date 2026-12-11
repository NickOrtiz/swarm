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
