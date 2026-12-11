import type { SpatialProfile } from '../../spatial';

/**
 * Mote in a room (docs/SPATIAL.md): exploratory and springy. It overshoots a
 * little and bobs while hovering. Director-tunable; Iris and Void get their
 * own profiles (deliberate, fluid) in a later slice.
 */
export const MOTE_SPATIAL: SpatialProfile = {
  stiffness: 14,
  damping: 0.62,
  followLag: 0.45,
  crossMs: 2600,
  bob: 0.06,
  bobHz: 0.45,
  size: 0.62,
  out: 0.55,
  lift: 0.45,
  deadband: 0,
};
