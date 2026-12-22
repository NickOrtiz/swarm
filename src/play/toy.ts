/**
 * The ball when nobody is playing catch (COMPANIONSHIP.md item 21): where it lies, and what the character
 * does with it alone. Pure, a function of time; body units relative to home (y down).
 */
export const TOY = {
  /** Where it lies: beside home, on the ground, on the side with room (home may be at a right edge). */
  x: -1.9,
  y: 1.05,
  /** How close a press must be to pick it up. */
  reach: 0.5,
  /** Playing alone, start to finish (s). */
  playS: 5.6,
  /** Farthest it rolls, and the least room worth a chase. */
  roll: 4.6,
  minRoom: 3,
} as const;

export interface SoloFrame {
  ball: { x: number; y: number };
  /** Where the character runs to, or null to stay where it is. */
  character: { x: number; y: number } | null;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (v: number) => {
  const u = clamp01(v);
  return u * u * (3 - 2 * u);
};
const between = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** Bats it away, runs after it, pounces so it squirts back, and trots home. `room`: how far it can go. */
export function chase(t: number, room: number): SoloFrame {
  const far = -Math.min(TOY.roll, room);
  const out = between(t, 0.8, 2.1);
  const back = between(t, 2.8, 4.2);
  const rolled = 1 - (1 - out) ** 2; // fast off the bat, then slowing
  const x = mix(mix(TOY.x, far, rolled), TOY.x, ease(back));
  const bounce = (u: number) => (u > 0 && u < 1 ? 0.55 * (1 - u) * Math.abs(Math.sin(u * Math.PI * 3)) : 0);
  const run = mix(mix(mix(0, -0.9, ease(between(t, 0.1, 0.75))), far + 0.9, ease(between(t, 1.1, 2.5))), 0, ease(between(t, 3.1, 4.7)));
  const pounce = between(t, 2.4, 2.85);
  return { ball: { x, y: TOY.y - bounce(out) - bounce(back) }, character: { x: run, y: -0.7 * Math.sin(Math.PI * pounce) } };
}

/** Where there's no room to run: bounces it on its head, and catches it back in. Relative to the character. */
export function keepUp(t: number): SoloFrame {
  const u = clamp01(t / (TOY.playS - 0.6));
  const height = (0.7 + 0.7 * Math.sin(Math.PI * u)) * Math.abs(Math.sin(u * Math.PI * 5));
  return { ball: { x: 0.18 * Math.sin(u * 9), y: -1.15 - height }, character: null };
}

/** Reduced motion: it only rocks where it lies. */
export function rock(t: number): SoloFrame {
  return { ball: { x: TOY.x + 0.12 * Math.sin(t * 1.6) * Math.sin((Math.PI * clamp01(t / TOY.playS))), y: TOY.y }, character: null };
}
