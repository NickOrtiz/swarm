import type { Freshness, Sufficiency } from '../core';

/**
 * What actually happened during a knowledge request, as plain facts a status
 * reporter can put into words. Built by the app from real retrieval results
 * only: titles here are titles of notes or sources that were really returned.
 */
export interface SearchOutcome {
  query: string;
  /** The notes searched (null = no notes are loaded). */
  notes: { label: string; count: number; fixture: boolean } | null;
  /** Titles of the notes retrieved, best first. */
  matches: string[];
  sufficiency: Sufficiency;
  freshness: Freshness;
  /** Why the best note may be out of date. */
  staleReasons: string[];
  /** Outward research: not permitted, or what it came back with. */
  research: 'off' | 'found' | 'nothing' | 'failed';
  /** The external source used, if research found one. */
  source?: { title: string; site: string };
  /** A provisional Inbox note was drafted from the source. */
  drafted?: boolean;
  /** Further results the owner can step through ("next"). */
  more: number;
}

/** What is switched on right now, for a status check. */
export interface SystemStatus {
  notes: { label: string; count: number; fixture: boolean } | null;
  research: boolean;
  weather: 'live' | 'mock' | 'off';
  microphone: 'off' | 'music' | 'tuner';
  /** No AI model is connected in this build. */
  model: 'none';
  voice: boolean;
  timer: string | null;
  lastSearch: SearchOutcome | null;
}

/** Whether a reporter should speak after a search: 'gaps' = only when the question went unanswered. */
export type ReportMode = 'off' | 'gaps' | 'all';

/**
 * A gap: the notes came up short AND research didn't fill it. An answer found outside the notes
 * (Wikipedia) is not a gap: the reply already says where it came from, so no one needs to step
 * in to explain (director decision, 2026-12-12).
 */
export function isGap(o: SearchOutcome): boolean {
  const short = o.sufficiency === 'none' || o.sufficiency === 'insufficient' || o.sufficiency === 'partial';
  return short && o.research !== 'found';
}
