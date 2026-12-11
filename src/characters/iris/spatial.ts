import type { SpatialProfile } from '../../spatial';

/**
 * Iris in a room (docs/SPATIAL.md, "Spatial personalities"): deliberate. It holds a stable
 * observation point at about eye level and ignores small movements (stillness); when it does
 * relocate, it moves quickly and stops exactly (critically damped: no overshoot). Almost no
 * idle drift, in keeping with its composure (IRIS.md). Proposed values, director-tunable.
 */
export const IRIS_SPATIAL: SpatialProfile = {
  stiffness: 36,
  damping: 1,
  followLag: 0.15,
  crossMs: 3200,
  bob: 0.008,
  bobHz: 0.2,
  size: 0.6,
  out: 0.6,
  lift: 0.8,
  deadband: 0.35,
};
