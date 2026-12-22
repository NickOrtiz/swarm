import type { VaultFile } from './vault';

/** The owner's own words, saved as a provisional Inbox note (docs/KNOWLEDGE.md). */
export type CaptureKind = 'note' | 'idea' | 'clip';

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(.{0,40})(?:-.*)?$/, '$1') // whole words, up to 40 characters
    .slice(0, 40);

/** `attempt` numbers a second note with the same day and opening words. */
export function captureNote(text: string, kind: CaptureKind, today: string, attempt = 1): VaultFile & { id: string; title: string } {
  // Only a clipping keeps its lines.
  const clean = (kind === 'clip' ? text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '') : text.replace(/[\u0000-\u001f]+/g, ' ')).trim();
  const line = clean.split('\n')[0]!.trim();
  const short = line.length <= 60 ? line : `${line.slice(0, 57).replace(/\s+\S*$/, '')}…`;
  const title = short.replace(/["\\]/g, "'").replace(/[.\s]+$/, '') || kind;
  const words = slug(line);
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
