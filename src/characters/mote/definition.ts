import type { CharacterDefinition } from '../../core';

/**
 * Mote — working name, pending owner approval. See docs/CHARACTER.md.
 * This is director-owned, versioned configuration. Changes to identity,
 * rituals or boundaries require explicit owner approval.
 */
export const MOTE: CharacterDefinition = {
  id: 'mote',
  displayName: 'Mote',
  version: '0.1.0',
  traits: {
    curiosity: 95,
    musicality: 95,
    resourcefulness: 90,
    playfulness: 85,
    expressiveness: 85,
    warmth: 70,
    independence: 65,
    mischief: 55,
    stubbornness: 35,
    attentionSeeking: 20,
    nervousness: 15,
    aggression: 5,
  },
  timing: {
    wakeDurationMs: 2600,
    celebrateDurationMs: 1700,
    curiosityLingerMs: 2500,
    curiosityRefractoryMs: 1500,
    curiosityNoveltyThreshold: 0.04,
    attentionTimeoutMs: 10_000,
    thinkingTimeoutMs: 15_000,
    presentBaseMs: 2400,
    presentPerCharMs: 25,
    presentMaxMs: 6000,
    sleepAfterMs: 180_000,
    humorCooldownMs: { low: 300_000, normal: 60_000 },
    dismissedGagCooldownMultiplier: 3,
  },
  ambientHabits: [
    {
      id: 'stray-particle',
      variant: 'stray-particle',
      durationMs: 4200,
      minIntervalMs: 25_000,
      chancePerSecond: 1 / 40,
    },
    {
      // A burst of silly energy: a quick lap around the stage.
      id: 'zoomies',
      variant: 'zoomies',
      durationMs: 2600,
      minIntervalMs: 25_000,
      chancePerSecond: 1 / 60,
    },
  ],
  gags: [
    {
      id: 'really',
      caption: 'REALLY?',
      variant: 'sign',
      durationMs: 3000,
      cooldownMs: 120_000,
      description: 'an incredulous REALLY? sign (scripted gag, original particle lettering)',
    },
    {
      id: 'oops',
      caption: 'OOPS',
      variant: 'collapse-sign',
      durationMs: 3000,
      cooldownMs: 120_000,
      description: 'a small collapse, regroup and an OOPS sign (scripted gag)',
    },
  ],
  defaultHumor: 'low',
};
