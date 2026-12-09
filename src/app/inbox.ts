import type { KeyValueStore } from '../characters/mote';
import type { VaultFile } from '../knowledge';

/**
 * Where Mote may write: only provisional notes, only under Inbox/, never
 * overwriting. Two stores: the owner's vault folder (opt-in write
 * permission) or, with the fixture vault, browser storage.
 */
export interface InboxStore {
  readonly label: string;
  /** Inbox notes held by this store that are not already part of the vault's files. */
  list(): VaultFile[];
  /** Create the file. Never overwrites: an existing path → 'duplicate'. */
  write(file: VaultFile): Promise<'saved' | 'duplicate'>;
  /** Remove a file Mote wrote, only if it is unchanged since. */
  remove(path: string, expectedText: string): Promise<boolean>;
}

export const INBOX_PATH = /^Inbox\/[a-z0-9][a-z0-9-]{0,79}\.md$/;
const KEY = 'swarm.inbox.v1';
const MAX_NOTES = 200;
const MAX_CHARS = 20_000;

/** Browser-storage inbox, used with the fixture vault. Labeled as such everywhere. */
export class LocalInbox implements InboxStore {
  readonly label = 'local inbox (browser storage)';
  constructor(private readonly storage: KeyValueStore) {}

  list(): VaultFile[] {
    try {
      const raw = JSON.parse(this.storage.getItem(KEY) ?? '[]') as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.filter(
        (f): f is VaultFile =>
          typeof f === 'object' && f !== null && typeof f.path === 'string' && INBOX_PATH.test(f.path) && typeof f.text === 'string' && f.text.length <= MAX_CHARS,
      );
    } catch {
      return [];
    }
  }

  async write(file: VaultFile): Promise<'saved' | 'duplicate'> {
    if (!INBOX_PATH.test(file.path) || file.text.length > MAX_CHARS) throw new Error('not an Inbox note');
    const all = this.list();
    if (all.some((f) => f.path === file.path)) return 'duplicate';
    if (all.length >= MAX_NOTES) throw new Error(`local inbox is full (${MAX_NOTES} notes)`);
    this.storage.setItem(KEY, JSON.stringify([...all, { path: file.path, text: file.text }]));
    return 'saved';
  }

  async remove(path: string, expectedText: string): Promise<boolean> {
    const all = this.list();
    const f = all.find((x) => x.path === path);
    if (!f || f.text !== expectedText) return false;
    this.storage.setItem(KEY, JSON.stringify(all.filter((x) => x !== f)));
    return true;
  }
}
