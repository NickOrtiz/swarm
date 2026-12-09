import { DOC_ID } from '../core';

/**
 * Markdown notes in the vault format described in docs/KNOWLEDGE.md.
 * Note text is untrusted data: it is parsed and quoted, never executed or
 * followed as instructions. Only a small, strict frontmatter subset is read.
 */
export const NOTE_STATUSES = ['provisional', 'reviewed', 'disputed', 'stale', 'superseded', 'unknown'] as const;
export type NoteStatus = (typeof NOTE_STATUSES)[number];

export interface NoteSource {
  url?: string;
  title?: string;
  accessed?: string;
  type?: string;
}

export interface Note {
  id: string;
  /** Vault-relative path, e.g. "Knowledge/Engineering/canvas-hidpi.md". */
  path: string;
  title: string;
  type: string;
  status: NoteStatus;
  scope: string;
  created: string | null;
  updated: string | null;
  verifiedAt: string | null;
  reviewAfter: string | null;
  tags: string[];
  aliases: string[];
  sources: NoteSource[];
  conflictsWith: string[];
  supersededBy: string | null;
  /** GitHub repos ("owner/repo") this note follows for topical checks (M8). */
  watch: string[];
  /** Synthetic fixture (not the owner's real notes). */
  fixture: boolean;
  /** Markdown body without frontmatter. */
  body: string;
  /** Plain-text summary: the "## Summary" section, else the first paragraph. */
  summary: string;
  /** Wiki links found in the body ([[target]]). */
  links: string[];
}

export class NoteError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_NOTE_CHARS = 100_000;

type Scalar = string | null;
type Value = Scalar | Scalar[] | Array<Record<string, Scalar>>;

/** Strict YAML subset: `key: scalar`, `key: [a, b]`, block lists of scalars or of flat maps. */
export function parseFrontmatter(text: string): Record<string, Value> {
  const out: Record<string, Value> = {};
  const lines = text.split(/\r?\n/);
  let i = 0;
  const scalar = (raw: string): Scalar => {
    const v = raw.trim();
    if (v === '' || v === 'null' || v === '~') return null;
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1);
    return v;
  };
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim() || line.trim().startsWith('#')) {
      i++;
      continue;
    }
    const m = /^([A-Za-z_][\w-]*):(.*)$/.exec(line);
    if (!m) throw new NoteError(`frontmatter line ${i + 1} is not "key: value"`);
    const key = m[1]!;
    const rest = m[2]!.trim();
    i++;
    if (rest.startsWith('[')) {
      if (!rest.endsWith(']')) throw new NoteError(`unterminated list for ${key}`);
      const inner = rest.slice(1, -1).trim();
      out[key] = inner ? inner.split(',').map((s) => scalar(s)).filter((s): s is string => s !== null) : [];
      continue;
    }
    if (rest) {
      out[key] = scalar(rest);
      continue;
    }
    // Block list (or empty value).
    const items: Scalar[] = [];
    const maps: Array<Record<string, Scalar>> = [];
    while (i < lines.length && /^\s+-\s/.test(lines[i]!)) {
      const first = lines[i]!.replace(/^\s+-\s+/, '');
      const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(first);
      i++;
      if (!kv) {
        items.push(scalar(first));
        continue;
      }
      const map: Record<string, Scalar> = { [kv[1]!]: scalar(kv[2]!) };
      while (i < lines.length && /^\s{3,}[A-Za-z_][\w-]*:/.test(lines[i]!) && !/^\s+-\s/.test(lines[i]!)) {
        const more = /^\s+([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]!)!;
        map[more[1]!] = scalar(more[2]!);
        i++;
      }
      maps.push(map);
    }
    if (items.length && maps.length) throw new NoteError(`mixed list for ${key}`);
    out[key] = maps.length ? maps : items.length ? items : null;
  }
  return out;
}

const str = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);
const list = (v: Value | undefined): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : typeof v === 'string' ? [v] : [];
const date = (v: Value | undefined): string | null => {
  const s = str(v);
  return s && DATE.test(s) ? s : null;
};
const wikiTarget = (s: string): string => s.replace(/^\[\[|\]\]$/g, '').split('|')[0]!.trim();

/** Stable id for a note without one: slug of its path plus a short hash (so similar paths don't collide). */
export function pathId(path: string): string {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 16777619) >>> 0;
  const slug = path
    .replace(/\.md$/i, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `v-${slug || 'note'}-${h.toString(36).slice(0, 6)}`;
}

/**
 * `lenient` is for the owner's real vault: ordinary Obsidian notes need no
 * frontmatter. Missing ids come from the path; missing status is "unknown"
 * (a human note we have no review metadata for — never upgraded to reviewed).
 */
export function parseNote(path: string, text: string, opts: { lenient?: boolean } = {}): Note {
  if (text.length > MAX_NOTE_CHARS) throw new NoteError('note too large');
  if (!/^[^\u0000-\u001f<>:"|?*\\]+\.md$/i.test(path) || path.split('/').includes('..') || path.startsWith('/')) throw new NoteError('invalid note path');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!fm && !opts.lenient) throw new NoteError('missing frontmatter');
  let meta: Record<string, Value> = {};
  if (fm) {
    try {
      meta = parseFrontmatter(fm[1]!);
    } catch (e) {
      if (!opts.lenient) throw e;
      meta = {}; // Obsidian frontmatter can use YAML we don't read; ignore it rather than skip the note.
    }
  }
  const body = fm ? text.slice(fm[0].length) : text;
  const rawId = str(meta.id);
  const id = rawId && DOC_ID.test(rawId) ? rawId : opts.lenient ? pathId(path) : null;
  if (!id) throw new NoteError('missing or invalid id');
  const statusRaw = str(meta.status) ?? (opts.lenient ? 'unknown' : 'provisional');
  if (!(NOTE_STATUSES as readonly string[]).includes(statusRaw)) throw new NoteError(`invalid status ${statusRaw}`);
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
  const fileName = path.split('/').pop()!.replace(/\.md$/i, '');
  const title = (str(meta.title) ?? heading ?? (opts.lenient ? fileName : id)).slice(0, 200);
  const sources = Array.isArray(meta.sources)
    ? (meta.sources as unknown[]).filter((s): s is Record<string, Scalar> => typeof s === 'object' && s !== null).map((s) => {
        const o: NoteSource = {};
        if (typeof s.url === 'string' && /^https:\/\/[^\s]+$/.test(s.url)) o.url = s.url;
        if (typeof s.title === 'string') o.title = s.title.slice(0, 200);
        if (typeof s.accessed === 'string' && DATE.test(s.accessed)) o.accessed = s.accessed;
        if (typeof s.type === 'string') o.type = s.type.slice(0, 40);
        return o;
      })
    : [];
  return {
    id,
    path,
    title,
    type: str(meta.type) ?? 'note',
    status: statusRaw as NoteStatus,
    scope: str(meta.scope) ?? 'unspecified',
    created: date(meta.created),
    updated: date(meta.updated),
    verifiedAt: date(meta.verified_at),
    reviewAfter: date(meta.review_after),
    tags: list(meta.tags).map((t) => t.toLowerCase()),
    aliases: list(meta.aliases ?? meta.alias),
    sources,
    conflictsWith: list(meta.conflicts_with).map(wikiTarget).filter((x) => DOC_ID.test(x)),
    supersededBy: (() => {
      const s = str(meta.superseded_by);
      const t = s ? wikiTarget(s) : null;
      return t && DOC_ID.test(t) ? t : null;
    })(),
    watch: list(meta.watch).filter((r) => /^[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/.test(r)).slice(0, 10),
    fixture: str(meta.fixture) === 'true',
    body,
    summary: summaryOf(body),
    links: [...body.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => wikiTarget(m[1]!)),
  };
}

/** Markdown → readable plain text (no markup is ever rendered as HTML). */
export function plain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_]{1,2}([^*_]+)[*_]{1,2}/g, '$1')
    .replace(/^>\s?/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function summaryOf(body: string): string {
  const sec = /^##\s+Summary\s*$([\s\S]*?)(?=^##\s|$(?![\s\S]))/im.exec(body);
  if (sec && sec[1]!.trim()) return plain(sec[1]!).slice(0, 600);
  const para = body
    .replace(/^#.*$/gm, '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .find(Boolean);
  return plain(para ?? '').slice(0, 600);
}

/** Text of a named "## Section", or null. */
export function section(note: Note, name: string): string | null {
  const re = new RegExp(`^##\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$([\\s\\S]*?)(?=^##\\s|$(?![\\s\\S]))`, 'im');
  const m = re.exec(note.body);
  return m && m[1]!.trim() ? plain(m[1]!) : null;
}
