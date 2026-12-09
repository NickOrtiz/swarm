import type { Note } from './note';

/**
 * Local full-text search (no embeddings): BM25 over weighted fields
 * (title, aliases, tags, summary, body). Deterministic: ties break by id.
 */
const STOP = new Set(
  ('a an and are as at be but by can could did do does for from had has have how i if in into is it its me my of on or our ' +
    'should so that the their them then there these this to was we were what when where which who why will with would you your ' +
    'tell about know notes note say says said any some please explain mean means do does get make use using vs versus').split(' '),
);

/** Lowercase word tokens with light, deterministic stemming. */
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);
}

export function contentTerms(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter((w) => w.length > 1 && !STOP.has(w)).map(stem))];
}

function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

const FIELDS = { title: 3, aliases: 3, tags: 2, summary: 1.5, body: 1 } as const;
type Field = keyof typeof FIELDS;

interface Doc {
  note: Note;
  tf: Record<Field, Map<string, number>>;
  len: number;
}

export interface Hit {
  id: string;
  score: number;
  /** Query terms found anywhere in the note. */
  matched: string[];
  /** Query terms found in title, aliases or tags (strong signal). */
  strong: string[];
}

export class KnowledgeIndex {
  private readonly docs: Doc[];
  private readonly df = new Map<string, number>();
  private readonly avgLen: number;
  readonly notes: ReadonlyMap<string, Note>;

  constructor(notes: readonly Note[]) {
    const byId = new Map<string, Note>();
    for (const n of notes) if (!byId.has(n.id)) byId.set(n.id, n); // first wins; duplicates are reported by the loader
    this.notes = byId;
    this.docs = [...byId.values()].map((note) => {
      const count = (s: string) => {
        const m = new Map<string, number>();
        for (const t of tokenize(s)) m.set(t, (m.get(t) ?? 0) + 1);
        return m;
      };
      const tf: Doc['tf'] = {
        title: count(note.title),
        aliases: count(note.aliases.join(' ')),
        tags: count(note.tags.join(' ')),
        summary: count(note.summary),
        body: count(note.body),
      };
      let len = 0;
      for (const v of tf.body.values()) len += v;
      return { note, tf, len: Math.max(1, len) };
    });
    for (const d of this.docs) {
      const seen = new Set<string>();
      for (const f of Object.keys(FIELDS) as Field[]) for (const t of d.tf[f].keys()) seen.add(t);
      for (const t of seen) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    }
    this.avgLen = this.docs.reduce((s, d) => s + d.len, 0) / Math.max(1, this.docs.length);
  }

  /** True if any note contains the (stemmed) term. */
  knows(term: string): boolean {
    return this.df.has(term);
  }

  get size(): number {
    return this.docs.length;
  }

  search(query: string, limit = 8): Hit[] {
    const terms = contentTerms(query);
    if (!terms.length) return [];
    const N = this.docs.length;
    const k1 = 1.2;
    const b = 0.75;
    const hits: Hit[] = [];
    for (const d of this.docs) {
      let score = 0;
      const matched: string[] = [];
      const strong: string[] = [];
      for (const t of terms) {
        const df = this.df.get(t) ?? 0;
        if (!df) continue;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        let tf = 0;
        for (const f of Object.keys(FIELDS) as Field[]) tf += (d.tf[f].get(t) ?? 0) * FIELDS[f];
        if (!tf) continue;
        matched.push(t);
        if (d.tf.title.has(t) || d.tf.aliases.has(t) || d.tf.tags.has(t)) strong.push(t);
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.len) / this.avgLen)));
      }
      if (!matched.length) continue;
      // Superseded notes stay findable but rank below their replacements.
      if (d.note.status === 'superseded') score *= 0.5;
      hits.push({ id: d.note.id, score, matched, strong });
    }
    hits.sort((a, b2) => b2.score - a.score || (a.id < b2.id ? -1 : 1));
    return hits.slice(0, limit);
  }
}
