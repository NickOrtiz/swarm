import type { Why } from './traveler';

/** Why it didn't go, in words. `to`: what the device is called. */
export const WHY: Record<Why | 'text' | 'full', (to: string) => string> = {
  locked: (d) => `The ${d} is locked.`,
  asleep: (d) => `The ${d} is asleep.`,
  quiet: (d) => `The ${d} is in quiet mode.`,
  focus: (d) => `You're focusing on the ${d}.`,
  stopped: (d) => `The ${d} is in privacy stop.`,
  dismissed: (d) => `You put Mote away on the ${d}. Summon it there first.`,
  'out-of-touch': (d) => `The ${d} can't be reached.`,
  'no-answer': (d) => `The ${d} didn't answer.`,
  'not-here': () => "Mote isn't on this device. Summon it first.",
  busy: () => "Mote's already on its way somewhere.",
  unknown: () => "Mote doesn't know that device.",
  text: () => "That's too long to carry (500 characters at most).",
  full: () => 'Too many messages are waiting already.',
};
