import type { SpatialProfile } from './companion';

/** One director-tunable number of a spatial profile (same shape as the Laboratory's controls). */
export interface SpatialControl {
  key: keyof SpatialProfile;
  label: string;
  min: number;
  max: number;
  step: number;
  hint: string;
}

/** The movement settings every character's spatial profile has. Ranges keep any saved value safe. */
export const SPATIAL_PROFILE_CONTROLS: readonly SpatialControl[] = [
  { key: 'stiffness', label: 'Snap', min: 2, max: 40, step: 0.5, hint: 'how quickly it heads for its spot' },
  { key: 'damping', label: 'Settle', min: 0.3, max: 1.2, step: 0.01, hint: 'below 1 overshoots a little; 1 stops exactly' },
  { key: 'followLag', label: 'Follow lag', min: 0, max: 0.9, step: 0.01, hint: 'how far it trails you when following' },
  { key: 'crossMs', label: 'Trip behind (ms)', min: 1200, max: 6000, step: 100, hint: 'time to go behind you to the other side' },
  { key: 'bob', label: 'Bob', min: 0, max: 0.2, step: 0.005, hint: 'hover bob, relative to your shoulder width' },
  { key: 'bobHz', label: 'Bob rate', min: 0.1, max: 1.5, step: 0.05, hint: 'bobs per second' },
  { key: 'size', label: 'Size', min: 0.2, max: 1.4, step: 0.01, hint: 'relative to your shoulder width' },
  { key: 'out', label: 'Distance out', min: 0.15, max: 1.2, step: 0.01, hint: 'how far out from your shoulder it sits' },
  { key: 'lift', label: 'Height', min: 0, max: 1.4, step: 0.01, hint: 'how high above your shoulder (about 0.8 is eye level)' },
  { key: 'deadband', label: 'Stillness', min: 0, max: 0.8, step: 0.01, hint: 'how far you must move before it relocates (0 follows every move)' },
];

/** Take a stored or edited profile and return a safe one: unknown keys dropped, numbers clamped. */
export function sanitizeSpatialProfile(raw: unknown, fallback: SpatialProfile): SpatialProfile {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: SpatialProfile = { ...fallback };
  for (const c of SPATIAL_PROFILE_CONTROLS) {
    const v = r[c.key];
    if (typeof v === 'number' && Number.isFinite(v)) out[c.key] = Math.min(c.max, Math.max(c.min, v));
  }
  return out;
}

/** Where a character's tuned spatial profile is saved, read by both the Laboratory and the Stage. */
export const spatialProfileKey = (characterId: string): string => `swarm.stage.spatial.${characterId}.v1`;
