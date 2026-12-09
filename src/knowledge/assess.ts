import type { Freshness, Sufficiency } from '../core';
import type { Note } from './note';
import { contentTerms, type Hit, type KnowledgeIndex } from './search';

/**
 * Judge retrieved evidence before answering: is it relevant and sufficient,
 * fresh enough, consistent? A search hit is not automatically evidence, and
 * missing local notes are not a reason to call a claim false.
 */
export interface Assessment {
  query: string;
  terms: string[];
  /** Ranked results (best first) that are relevant enough to show. */
  results: Hit[];
  sufficiency: Sufficiency;
  freshness: Freshness;
  /** Why the best note is stale (status, review date passed). */
  staleReasons: string[];
  /** Ids among the results that disagree with the best note. */
  conflicts: string[];
  /** If the best match was superseded, the note that replaces it. */
  supersededBy: string | null;
}

const DAY = 86_400_000;

export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function staleReasons(note: Note, now: Date): string[] {
  const why: string[] = [];
  if (note.status === 'stale') why.push('it is marked stale');
  if (note.reviewAfter && note.reviewAfter < isoDay(now)) why.push(`its review date (${note.reviewAfter}) has passed`);
  if (note.status === 'superseded') why.push('it has been superseded');
  return why;
}

export function assess(index: KnowledgeIndex, query: string, now: Date): Assessment {
  const terms = contentTerms(query);
  const raw = index.search(query);
  const top = raw[0];
  // Keep results that are plausibly about the question: a strong (title/alias/tag)
  // match, or at least half of the query terms, and not far below the best.
  const relevant = raw.filter(
    (h) => (h.strong.length > 0 || h.matched.length / Math.max(1, terms.length) >= 0.5) && (!top || h.score >= top.score * 0.25),
  );
  const best = relevant[0];
  const note = best ? index.notes.get(best.id)! : null;

  let sufficiency: Sufficiency = 'none';
  if (best && note) {
    const coverage = best.matched.length / Math.max(1, terms.length);
    const strongCover = best.strong.length / Math.max(1, terms.length);
    // A query word the vault has never seen (e.g. "violin") likely names the real subject.
    const unknown = terms.filter((t) => !index.knows(t)).length;
    if (coverage < 0.6 && unknown > 0) sufficiency = 'insufficient';
    else if (coverage >= 0.6 && (strongCover >= 0.34 || coverage >= 0.85)) sufficiency = 'sufficient';
    else if (coverage >= 0.34 || best.strong.length > 0) sufficiency = 'partial';
    else sufficiency = 'insufficient';
  } else if (raw.length) {
    sufficiency = 'insufficient';
  }

  const usable = sufficiency === 'sufficient' || sufficiency === 'partial';
  const reasons = note && usable ? staleReasons(note, now) : [];
  const freshness: Freshness = !note || !usable ? 'unknown' : reasons.length ? 'stale' : note.reviewAfter || note.updated ? 'fresh' : 'unknown';

  const conflicts = note && usable
    ? relevant
        .map((h) => index.notes.get(h.id)!)
        .filter((n) => n.id !== note.id && (note.conflictsWith.includes(n.id) || n.conflictsWith.includes(note.id)))
        .map((n) => n.id)
    : [];

  return {
    query,
    terms,
    results: sufficiency === 'none' || sufficiency === 'insufficient' ? [] : relevant,
    sufficiency,
    freshness,
    staleReasons: reasons,
    conflicts,
    supersededBy: usable && note?.supersededBy && index.notes.has(note.supersededBy) ? note.supersededBy : null,
  };
}

/** Days between two ISO dates (for "updated N days ago" text). */
export function daysBetween(fromIso: string, to: Date): number {
  return Math.floor((to.getTime() - new Date(`${fromIso}T00:00:00`).getTime()) / DAY);
}
