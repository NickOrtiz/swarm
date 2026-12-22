import type { AllowedAction } from '../cognition/responder';

/**
 * Mote's objects (COMPANIONSHIP.md item 23): a list, not a framework. Each one triggers an action that
 * already exists and has no logic of its own. `say` is its plain-words alternative.
 */
export type Place = 'habitat' | 'desktop' | 'stage';
export interface WorldObject {
  id: 'ball' | 'hourglass' | 'nest';
  purpose: string;
  action: AllowedAction;
  say: string;
  places: readonly Place[];
}

export const OBJECTS: readonly WorldObject[] = [
  { id: 'ball', purpose: 'Lies beside it; take it to play catch.', action: { type: 'play.catch' }, say: 'play catch', places: ['habitat', 'desktop'] },
  { id: 'hourglass', purpose: 'Shows a focus session running down.', action: { type: 'timer.start', kind: 'focus', ms: 25 * 60_000 }, say: 'focus', places: ['habitat', 'desktop', 'stage'] },
  { id: 'nest', purpose: 'Where it sleeps, and sits in quiet mode.', action: { type: 'command.sleep' }, say: 'go to sleep', places: ['habitat', 'desktop'] },
];

export const objectIn = (id: WorldObject['id'], place: Place): boolean => OBJECTS.some((o) => o.id === id && o.places.includes(place));
