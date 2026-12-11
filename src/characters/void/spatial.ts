import type { SpatialProfile } from '../../spatial';

/**
 * Void in a room (docs/SPATIAL.md, "Spatial personalities"): fluid. Slow drifts and long,
 * gentle transitions, a closer conversational distance, and a slow breathing sway timed with
 * its breathing light (about every 7 s, VOID.md). Proposed values, director-tunable.
 */
export const VOID_SPATIAL: SpatialProfile = {
  stiffness: 4.5,
  damping: 0.85,
  followLag: 0.6,
  crossMs: 4800,
  bob: 0.09,
  bobHz: 0.14,
  size: 0.7,
  out: 0.35,
  lift: 0.3,
  deadband: 0.08,
};
