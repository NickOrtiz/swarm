import { FACE_SYMBOLS, isFaceSymbol, SYMBOLS, type SymbolId } from '../../core';
import { OBJECTS } from './embodiment/objects3d';

/**
 * Mote's display library (docs/DISPLAYS.md): one list of everything its dots can become, with
 * what the Laboratory gallery and the director need to preview and approve each one. Approval is
 * recorded here, as a reviewed code change with a date, never by a click at runtime.
 */
export type DisplayKind = 'face' | 'sign' | 'object' | 'ritual';
export type DisplayStatus = 'approved' | 'proposed';

export interface DisplayEntry {
  id: string;
  kind: DisplayKind;
  label: string;
  /** The readable alternative, for the text line and screen readers. */
  text: string;
  /** Proposed, or approved by the director (with the date, when it was recorded). */
  status: DisplayStatus;
  decided?: string;
  /** `original`, or where it came from and on what terms. */
  provenance: string;
  /** What it does with reduced motion. */
  reducedMotion: string;
  tags: readonly string[];
  /** Comic bits are humor-gated (docs/DISPLAYS.md); none of these are yet. */
  humor: 'none' | 'gated';
}

const FACE_TEXT: Record<(typeof FACE_SYMBOLS)[number], string> = {
  smile: 'Mote forms a smile, then dissolves back.',
  sad: 'Mote forms a sad face, then dissolves back.',
  angry: 'Mote huffs: a comic angry face, never hostile.',
  embarrassed: 'Mote looks embarrassed, then dissolves back.',
  goofy: 'Mote pulls a goofy face.',
  cringe: 'Mote winces at itself.',
};

const SIGN_TEXT: Partial<Record<SymbolId, string>> = {
  question: 'a question mark',
  exclamation: 'an exclamation mark',
  check: 'a check mark',
  cross: 'a cross',
  arrow: 'an arrow',
  ellipsis: 'an ellipsis (still thinking)',
  lightbulb: 'a light bulb (an idea)',
  hourglass: 'an hourglass',
  warning: 'a warning sign',
  stop: 'a stop sign',
  heart: 'a heart',
  star: 'a star',
  snowflake: 'a snowflake',
  sun: 'a sun',
  cloud: 'a cloud',
  raindrop: 'a raindrop',
  note: 'a musical note',
};

const OBJECT_INFO: Record<string, Omit<DisplayEntry, 'id' | 'kind'>> = {
  brain: {
    label: 'Brain',
    text: 'Mote becomes a slowly turning brain made of its dots.',
    status: 'approved',
    decided: '2026-12-16',
    provenance: 'original (generated in code: objects3d.ts)',
    reducedMotion: 'turns at a quarter of the speed',
    tags: ['knowledge', 'notes', 'thinking', 'retrieval', 'saving'],
    humor: 'none',
  },
  mug: {
    label: 'Coffee mug',
    text: 'Mote becomes a slowly turning coffee mug.',
    status: 'approved',
    decided: '2026-12-16',
    provenance: 'original low-poly model (models/mug.obj, 2026-12-16), converted with scripts/obj-to-points.mjs',
    reducedMotion: 'turns at a quarter of the speed',
    tags: ['coffee', 'break', 'morning'],
    humor: 'none',
  },
  umbrella: {
    label: 'Umbrella',
    text: 'Mote becomes a slowly turning umbrella: rain is coming.',
    status: 'approved',
    decided: '2026-12-16',
    provenance: 'original low-poly model (models/umbrella.obj, 2026-12-16), converted with scripts/obj-to-points.mjs',
    reducedMotion: 'turns at a quarter of the speed',
    tags: ['rain', 'weather', 'prop'],
    humor: 'none',
  },
};

const RITUALS: DisplayEntry[] = [
  {
    id: 'ritual-discovery',
    kind: 'ritual',
    label: 'Discovery (searching its notes)',
    text: 'Mote becomes the brain; finders hop through its folds, gather round the answer, and it is drawn into Mote’s centre.',
    status: 'approved',
    decided: '2026-12-16',
    provenance: 'original',
    reducedMotion: 'slower turn and hops; gentle gather',
    tags: ['retrieval', 'notes'],
    humor: 'none',
  },
  {
    id: 'ritual-filing',
    kind: 'ritual',
    label: 'Filing away (a note saved)',
    text: 'Mote becomes the brain; the note’s dot travels in and settles into a fold, with a ripple and signals.',
    status: 'approved',
    decided: '2026-12-16',
    provenance: 'original',
    reducedMotion: 'slower turn; the dot still travels in',
    tags: ['saving', 'notes'],
    humor: 'none',
  },
];

function title(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1);
}

/** Every display in the library: faces, signs, 3D objects and rituals. Logos come from the World (local only). */
export function moteDisplays(): DisplayEntry[] {
  const faces: DisplayEntry[] = FACE_SYMBOLS.map((id) => ({
    id: `face-${id}`,
    kind: 'face',
    label: title(id),
    text: FACE_TEXT[id],
    status: 'approved',
    decided: '2026-12-10',
    provenance: 'original',
    reducedMotion: 'forms and dissolves more gently',
    tags: ['face', id],
    humor: 'none',
  }));
  const signs: DisplayEntry[] = SYMBOLS.filter((id) => !isFaceSymbol(id)).map((id) => ({
    id: `sign-${id}`,
    kind: 'sign',
    label: title(id),
    text: `Mote forms ${SIGN_TEXT[id] ?? id}.`,
    status: 'approved',
    provenance: 'original (in use before the library)',
    reducedMotion: 'forms without the cascade',
    tags: ['sign', id],
    humor: 'none',
  }));
  const objects: DisplayEntry[] = ['brain', ...[...OBJECTS.keys()].filter((id) => id !== 'brain').sort()].map((id) => ({
    id: `object-${id}`,
    kind: 'object',
    ...(OBJECT_INFO[id] ?? {
      label: title(id),
      text: `Mote becomes a slowly turning ${id}.`,
      status: 'proposed' as const,
      provenance: `converted model (objects/${id}.json): record its source and rights before approval`,
      reducedMotion: 'turns at a quarter of the speed',
      tags: [id],
      humor: 'none' as const,
    }),
  }));
  return [...faces, ...signs, ...objects, ...RITUALS];
}

/** The symbol a face or sign entry shows, or null. */
export function displaySymbol(id: string): SymbolId | null {
  const s = id.replace(/^(face|sign)-/, '');
  return id !== s && (SYMBOLS as readonly string[]).includes(s) ? (s as SymbolId) : null;
}

/** The 3D object an object entry shows, or null. */
export function displayObject(id: string): string | null {
  return id.startsWith('object-') ? id.slice('object-'.length) : null;
}
