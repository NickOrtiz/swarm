import type { ExternalSource } from './research';
import { parseNote, type Note } from './note';
import type { KnowledgeIndex } from './search';
import type { VaultFile } from './vault';

/**
 * Turn one external source into a provisional Inbox note (KNOWLEDGE.md format).
 * The note quotes the source with attribution and states it is unverified;
 * it is never marked reviewed. Writing is a separate, confirmed step.
 */
export interface Draft {
  id: string;
  file: VaultFile;
  note: Note;
  source: ExternalSource;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'note';

const yamlStr = (s: string) => JSON.stringify(s.replace(/[\u0000-\u001f]/g, ' '));

export function draftInboxNote(question: string, src: ExternalSource, today: string): Draft {
  const id = `inbox-${slug(src.title)}`;
  const q = question.replace(/[\u0000-\u001f]/g, ' ').slice(0, 300);
  const text = [
    '---',
    `id: ${id}`,
    `title: ${yamlStr(src.title)}`,
    'type: learning',
    'status: provisional',
    'scope: general',
    `created: ${today}`,
    `updated: ${today}`,
    'tags: [research, inbox]',
    `aliases: [${yamlStr(src.title.toLowerCase())}]`,
    'origin: research',
    'sources:',
    `  - url: ${src.url}`,
    `    title: ${yamlStr(src.title)}`,
    `    accessed: ${src.accessed}`,
    `    type: ${src.provider}`,
    `    license: ${yamlStr(src.license.name)}`,
    '---',
    '',
    `# ${src.title}`,
    '',
    '## Summary',
    src.extract,
    '',
    '## Evidence and example',
    `Excerpt from Wikipedia, “${src.title}” (${src.url}), licensed ${src.license.name} (${src.license.url}).${src.truncated ? ' Shortened by Mote (marked …).' : ' Unmodified.'}${src.lastModified ? ` Article last modified ${src.lastModified.slice(0, 10)}.` : ''}`,
    '',
    '## Limitations',
    'Drafted automatically by Mote from a single external source. Not verified: review it, corroborate important claims, and update the status before relying on it.',
    '',
    '## Question that prompted it',
    q,
    '',
  ].join('\n');
  const path = `Inbox/${id}.md`;
  return { id, file: { path, text }, note: parseNote(path, text), source: src };
}

/** An existing note that already covers this source (same URL or same id), if any. */
export function findDuplicate(index: KnowledgeIndex, d: Draft): Note | null {
  for (const n of index.notes.values()) {
    if (n.id === d.id) return n;
    if (n.sources.some((s) => s.url === d.source.url)) return n;
  }
  return null;
}
