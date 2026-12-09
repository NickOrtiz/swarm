import type { RequestResult } from '../core';
import type { Assessment } from './assess';
import type { ExternalSource } from './research';
import type { KnowledgeIndex } from './search';

/**
 * An answer provider turns assessed evidence into a reply. It may only cite
 * ids from the assessment, and must separate note-backed content from its own
 * reasoning. The extractive provider below adds nothing beyond the notes;
 * a model-backed provider (not connected) would implement the same interface.
 */
export interface AnswerProvider {
  readonly name: string;
  answer(a: Assessment, index: KnowledgeIndex, focus?: number): RequestResult;
}

const STATUS_WORD: Record<string, string> = {
  reviewed: 'reviewed note',
  provisional: 'provisional note (not yet reviewed)',
  disputed: 'disputed note',
  stale: 'stale note',
  superseded: 'superseded note',
  unknown: 'note without review status',
};

export const extractiveProvider: AnswerProvider = {
  name: 'extractive (offline, no model)',
  answer(a, index, focus = 0): RequestResult {
    const hit = a.results[focus];
    if (!hit) {
      return {
        tone: 'uncertain',
        caption: 'NOT FOUND',
        source: 'knowledge',
        message:
          a.sufficiency === 'insufficient'
            ? `I searched your notes and found only loose matches, nothing that answers “${a.query}”. That doesn't mean the answer is false, just that it isn't in your notes. Research isn't connected yet, so I won't guess.`
            : `I searched your notes and found nothing about “${a.query}”. That doesn't mean it's false, only that your notes don't cover it. Research isn't connected yet, so I won't guess.`,
      };
    }
    const note = index.notes.get(hit.id)!;
    const parts: string[] = [];
    const rank = focus === 0 ? 'Best match' : `Result ${focus + 1} of ${a.results.length}`;
    parts.push(`${rank} — “${note.title}” (${STATUS_WORD[note.status] ?? note.status}${note.fixture ? ', fixture' : ''}): ${note.summary}`);
    const cites = [note.id];
    if (focus === 0 && a.sufficiency === 'partial') parts.push('This may only partly answer your question.');
    if (focus === 0 && a.freshness === 'stale') parts.push(`Careful: this may be out of date because ${a.staleReasons.join(' and ')}.`);
    if (focus === 0 && a.supersededBy) {
      const next = index.notes.get(a.supersededBy)!;
      parts.push(`It was replaced by “${next.title}”.`);
      cites.push(next.id);
    }
    if (focus === 0 && a.conflicts.length) {
      const other = index.notes.get(a.conflicts[0]!)!;
      parts.push(`Your notes disagree: “${other.title}” says: ${other.summary}`);
      cites.push(other.id);
    }
    const more = a.results.length - 1 - focus;
    if (more > 0) parts.push(`${more} more result${more > 1 ? 's' : ''} — say “next result”.`);
    const uncertain = a.sufficiency !== 'sufficient' || a.freshness === 'stale' || a.conflicts.length > 0 || note.status === 'disputed';
    return {
      tone: uncertain ? 'uncertain' : 'answer',
      symbol: a.conflicts.length ? 'warning' : uncertain ? 'question' : 'lightbulb',
      source: 'knowledge',
      message: parts.join(' ').slice(0, 2000),
      citations: [...new Set(cites)].slice(0, 5),
    };
  },
};

/** Answer from one external source: clearly external, quoted, attributed, unverified. */
export function externalAnswer(query: string, src: ExternalSource, local: Assessment): RequestResult {
  const why = local.sufficiency === 'none' ? "Your notes don't cover this" : 'Your notes only loosely match this';
  return {
    tone: 'answer',
    symbol: 'lightbulb',
    source: 'knowledge',
    message: `${why}, so I looked it up. From Wikipedia (external, ${src.license.name}, not your notes): “${src.extract}” — ${src.title}, ${src.url}`.slice(0, 2000),
    citations: [src.id],
  };
}
