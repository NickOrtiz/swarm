import { DOC_ID } from '../core';
import { contentTerms, tokenize } from './search';

/**
 * External research (M6): one bounded, permissioned lookup per request.
 * Sources are untrusted data — validated, length-capped, shown as quotes, and
 * never followed as instructions. Ids are real provider ids, never invented.
 */
export interface ExternalSource {
  /** Stable citable id, e.g. "src-wikipedia-273707". */
  id: string;
  provider: 'wikipedia';
  title: string;
  url: string;
  /** Plain-text excerpt (capped), exactly as provided. */
  extract: string;
  /** True if the extract was shortened. */
  truncated: boolean;
  license: { name: string; url: string };
  /** Provider's last-modified time (ISO), if given. */
  lastModified: string | null;
  /** Local date the source was accessed (YYYY-MM-DD). */
  accessed: string;
}

export interface ResearchApi {
  readonly name: string;
  /** Find the best source for a question, or null. May throw on network errors. */
  lookup(query: string, now: Date): Promise<ExternalSource | null>;
}

export const MAX_EXTRACT_CHARS = 700;

export function validSource(s: ExternalSource): boolean {
  return (
    DOC_ID.test(s.id) &&
    /^https:\/\/[a-z]+\.wikipedia\.org\/wiki\/[^\s]+$/.test(s.url) &&
    s.title.length > 0 &&
    s.title.length <= 200 &&
    s.extract.length > 0 &&
    s.extract.length <= MAX_EXTRACT_CHARS + 1 &&
    /^\d{4}-\d{2}-\d{2}$/.test(s.accessed)
  );
}

/** Cap an extract at a sentence boundary where possible. */
export function capExtract(text: string, max = MAX_EXTRACT_CHARS): { extract: string; truncated: boolean } {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return { extract: clean, truncated: false };
  const cut = clean.slice(0, max);
  const stop = cut.lastIndexOf('. ');
  return { extract: `${stop > max * 0.5 ? cut.slice(0, stop + 1) : cut.trimEnd()}…`, truncated: true };
}

/** Does the source plausibly answer the question? (Most content terms appear in its title or extract.) */
export function sourceRelevant(query: string, s: Pick<ExternalSource, 'title' | 'extract'>): boolean {
  const terms = contentTerms(query);
  if (!terms.length) return false;
  const have = new Set(tokenize(`${s.title} ${s.extract}`));
  const titleHave = new Set(tokenize(s.title));
  const hit = terms.filter((t) => have.has(t)).length;
  return hit / terms.length >= 0.5 && terms.some((t) => titleHave.has(t));
}
