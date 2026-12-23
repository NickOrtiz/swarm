import type { AmbientHabit, CharacterDefinition, HabitWhen } from '../../core';

/**
 * Mote — working name, pending owner approval. See docs/characters/MOTE.md.
 * This is director-owned, versioned configuration. Changes to identity,
 * rituals or boundaries require explicit owner approval.
 */
export const MOTE: CharacterDefinition = {
  id: 'mote',
  displayName: 'Mote',
  // How on-device recognizers tend to write a heard "Mote" (only at the start of a phrase).
  heardAs: ['moat', 'mowed', 'mode', 'mot', 'moke'],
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
      drives: { boredom: 0.3 },
    },
    {
      // Plays with its ball by itself (COMPANIONSHIP.md item 21; proposed, pending review).
      id: 'ball',
      variant: 'ball',
      durationMs: 5600,
      minIntervalMs: 25_000,
      chancePerSecond: 1 / 80,
      description: 'plays with its ball for a moment.',
      drives: { boredom: 0.6, energy: 0.4 },
      pastime: 'ball',
    },
    {
      // A burst of silly energy: a quick lap around the stage.
      id: 'zoomies',
      variant: 'zoomies',
      durationMs: 2600,
      minIntervalMs: 25_000,
      chancePerSecond: 1 / 60,
      drives: { energy: 0.8, boredom: 0.4 },
      pastime: 'lively',
    },
    // ── Rare (director request, 2026-12-08). Each is about 1/1500 per idle
    // second: together, roughly one rare moment every five idle minutes.
    // Drive weights (M9.3) are first guesses, to tune with the Laboratory and the 7-day log.
    rare('sneeze', 3200, 'builds up — ah… ah… — sneezes itself apart, regroups and looks a bit embarrassed.'),
    { ...rare('escape', 5200, "loses a dot that makes a break for it, chases it down across the stage and brings it home."), drives: { boredom: 0.5, energy: 0.3 } },
    { ...rare('juggle', 5000, 'juggles three of its own dots, then takes a small bow.'), drives: { boredom: 0.6, social: 0.2 } },
    { ...rare('doze', 6500, 'nods off standing up, jolts awake and looks around to check nobody saw.'), drives: { energy: -0.8 } },
    rare('hiccups', 3500, 'gets the hiccups.'),
    { ...rare('constellation', 4200, 'drifts into a little star, admires it, and lets it go.'), symbol: 'star', drives: { energy: -0.3 }, pastime: 'calm' },

    // ── Proposed gags (COMPANIONSHIP.md item 17, 2026-12-21): rare habits, pending the
    // director's review of how they feel (BEHAVIORS → Proposed).
    { ...rare('failed-jump', 4400, 'eyes something up high, crouches, leaps, hangs straining at the top, drops with a splat, regroups a little embarrassed and gives the spot one last look.'), drives: { energy: 0.6 } },
    { ...rare('hide-peek', 5200, 'glances both ways, ducks out of sight, peeks back up and looks around, ducks again, then pops up with a grin.'), drives: { boredom: 0.3, social: 0.2 } },
    { ...rare('daydream', 6500, 'slows down and drifts off; a shape slowly forms out of its dots, hangs there and dissolves, and it jolts back to the here and now.'), drives: { energy: -0.6, boredom: 0.3 }, pastime: 'calm' },
    { ...rare('shadow-box', 5000, 'divides into two small boxers who trade jabs, lunge at once, bonk back together, and shake it off.'), drives: { energy: 0.5, boredom: 0.4 }, pastime: 'lively' },

    // ── Seasons and holidays (local calendar; no network) ───────────────────
    seasonal('snowman', 'shape-snowman', 4500, 'stacks itself into a little snowman, then shakes off the snow.', { occasions: ['winter'] }),
    { ...seasonal('snowflake', 'shape', 4000, 'forms a snowflake.', { occasions: ['winter'] }), symbol: 'snowflake' },
    seasonal('holiday-tree', 'shape-tree', 4500, 'arranges itself into a tiny holiday tree.', { occasions: ['holiday-season'] }),
    { ...seasonal('new-year', 'firework', 4500, 'shoots up and bursts like a firework: NEW YEAR!', { occasions: ['new-year'] }), caption: 'NEW YEAR!' },
    { ...seasonal('valentine', 'shape', 4000, 'forms a little heart.', { occasions: ['valentines'] }), symbol: 'heart' },
    seasonal('pumpkin', 'shape-pumpkin', 4500, 'turns into a pumpkin.', { occasions: ['halloween'] }),
    { ...seasonal('boo', 'ghost', 4200, 'goes ghostly and wobbly, then: BOO!', { occasions: ['halloween'] }), caption: 'BOO!' },
    { ...seasonal('upside-down', 'upside-down', 4200, 'flips upside down and pretends that is normal. GOTCHA.', { occasions: ['april-fools'] }), caption: 'GOTCHA' },

    // ── Weather (from a weather source; mock until one is approved) ─────────
    seasonal('shake-off', 'shake-off', 2600, 'shakes off the rain like a wet dog.', { weather: ['rain', 'storm'] }),
    { ...seasonal('raindrop', 'shape', 3800, 'forms a raindrop.', { weather: ['rain'] }), symbol: 'raindrop' },
    { ...seasonal('catch-snow', 'shape', 4000, 'catches a snowflake and shows it off.', { weather: ['snow'] }), symbol: 'snowflake' },
    { ...seasonal('sunbathe', 'sunbathe', 5000, 'melts into a warm puddle and soaks up the sun.', { weather: ['clear'], dayparts: ['morning', 'day'] }), drives: { energy: -0.4 } },
    { ...seasonal('stargaze', 'shape', 4200, 'looks up and makes a star.', { weather: ['clear'], dayparts: ['night'] }), symbol: 'star' },
    { ...seasonal('cloud', 'shape', 4000, 'drifts into a little cloud.', { weather: ['clouds', 'fog'] }), symbol: 'cloud' },
    seasonal('thunder', 'thunder-startle', 3200, 'jumps at a thunderclap and huddles small.', { weather: ['storm'] }),
    seasonal('windblown', 'windblown', 3800, 'leans into the wind while its dots stream sideways.', { weather: ['wind'] }),
    seasonal('fog-peer', 'fog-peer', 3600, 'squints into the fog.', { weather: ['fog'] }),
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

function rare(id: string, durationMs: number, description: string): AmbientHabit {
  return { id, variant: id, durationMs, minIntervalMs: 25_000, chancePerSecond: 1 / 1500, description, rare: true };
}

/** Context-gated habits: only eligible in matching season, holiday or weather. */
function seasonal(id: string, variant: string, durationMs: number, description: string, when: HabitWhen): AmbientHabit {
  return { id, variant, durationMs, minIntervalMs: 25_000, chancePerSecond: 1 / 300, description, when };
}
