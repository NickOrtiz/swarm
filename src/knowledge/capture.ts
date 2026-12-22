import { contentTerms } from './search';
import type { VaultFile } from './vault';

/** The owner's own words, saved as a provisional Inbox note (docs/KNOWLEDGE.md). */
export type CaptureKind = 'note' | 'idea';

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');

/** `attempt` numbers a second note with the same day and opening words. */
export function captureNote(text: string, kind: CaptureKind, today: string, attempt = 1): VaultFile & { id: string; title: string } {
  const clean = text.replace(/[\u0000-\u001f]+/g, ' ').trim();
  const short = clean.length <= 60 ? clean : `${clean.slice(0, 57).replace(/\s+\S*$/, '')}…`;
  const title = short.replace(/["\\]/g, "'").replace(/[.\s]+$/, '') || kind;
  const words = slug(contentTerms(clean).slice(0, 5).join(' ')) || slug(clean);
  const id = [kind, today, words, attempt > 1 ? String(attempt) : ''].filter(Boolean).join('-');
  const body = [
    '---',
    `id: ${id}`,
    `title: "${title}"`,
    `type: ${kind}`,
    'status: provisional',
    'scope: personal',
    `created: ${today}`,
    `updated: ${today}`,
    'tags: [inbox]',
    'origin: owner',
    '---',
    '',
    clean,
    '',
  ].join('\n');
  return { id, title, path: `Inbox/${id}.md`, text: body };
}
