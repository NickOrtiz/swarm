import { NoteError, parseNote, type Note } from './note';
import { KnowledgeIndex } from './search';

/** Raw files from any source (bundled fixtures now; a read-only vault folder in M6). */
export interface VaultFile {
  path: string;
  text: string;
}

export interface LoadedVault {
  label: string;
  fixture: boolean;
  index: KnowledgeIndex;
  /** The raw files, so the vault can be rebuilt when Inbox notes are added. */
  files: readonly VaultFile[];
  lenient: boolean;
  /** Files skipped and why (bad frontmatter, duplicate id…). Never fatal. */
  skipped: Array<{ path: string; reason: string }>;
}

export function loadVault(files: readonly VaultFile[], label: string, fixture: boolean, opts: { lenient?: boolean } = {}): LoadedVault {
  const notes: Note[] = [];
  const skipped: LoadedVault['skipped'] = [];
  const seen = new Map<string, string>();
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (/(^|\/)README\.md$/i.test(f.path)) continue;
    try {
      const n = parseNote(f.path, f.text, { lenient: opts.lenient || f.path.startsWith('Inbox/') });
      if (seen.has(n.id)) {
        skipped.push({ path: f.path, reason: `duplicate id ${n.id} (also in ${seen.get(n.id)})` });
        continue;
      }
      seen.set(n.id, f.path);
      notes.push(n);
    } catch (e) {
      skipped.push({ path: f.path, reason: e instanceof NoteError ? e.message : 'unreadable' });
    }
  }
  return { label, fixture, index: new KnowledgeIndex(notes), skipped, files: [...files], lenient: !!opts.lenient };
}
