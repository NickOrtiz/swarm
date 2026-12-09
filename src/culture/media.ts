/**
 * Expressive media policy (CULTURE.md). Mote defaults to original particle
 * formations and signs. An asset is used only with known rights, and never
 * in public mode unless owned or licensed for publication. Anything else
 * falls back to an original formation — no invented assets.
 */
export interface MediaAsset {
  id: string;
  kind: 'formation' | 'still' | 'gif' | 'clip';
  usageRights: 'original' | 'licensed-public' | 'personal-only' | 'unknown';
  altText: string;
  /** For formations: the character's performance variant. */
  variant?: string;
}

export type Expression = { kind: 'formation'; variant: string; caption?: string } | { kind: 'asset'; asset: MediaAsset };

/** Approved local reaction library (fixture). Formations are original choreography. */
export const REACTIONS: readonly MediaAsset[] = [
  { id: 'react-new-release', kind: 'formation', usageRights: 'original', altText: 'Mote forms a star and holds up a NEW! sign', variant: 'constellation' },
  { id: 'react-tada-gif', kind: 'gif', usageRights: 'unknown', altText: 'A ta-da GIF (fixture entry; no file, rights unknown)' },
];

export function chooseExpression(purpose: 'new-release', opts: { publicMode: boolean; allowMedia: boolean }): Expression {
  const fallback: Expression = { kind: 'formation', variant: 'constellation', caption: 'NEW!' };
  if (purpose !== 'new-release') return fallback;
  const ok = (a: MediaAsset) =>
    a.kind === 'formation' ? a.usageRights === 'original' : opts.allowMedia && (opts.publicMode ? a.usageRights === 'licensed-public' : a.usageRights !== 'unknown');
  const media = REACTIONS.find((a) => a.kind !== 'formation' && ok(a));
  if (media) return { kind: 'asset', asset: media };
  const formation = REACTIONS.find((a) => a.kind === 'formation' && ok(a));
  return formation ? { kind: 'formation', variant: formation.variant!, caption: 'NEW!' } : fallback;
}
