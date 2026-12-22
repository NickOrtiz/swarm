import { INBOX_PATH, type InboxStore } from '../../app/inbox';
import { loadVault, type LoadedVault, type VaultFile } from '../../knowledge';
import type { Invoke } from './bridge';

/**
 * The owner's notes folder in the desktop app. The shell (desktop/src-tauri/src/vault.rs) holds the real
 * path and enforces every limit; this side only sees paths relative to the folder. Read and watched only
 * while active (Mote is out, no privacy stop).
 */
export class DesktopNotes implements InboxStore {
  label = 'your notes';
  private active = false;
  private seen = '';
  private reading = false;
  private again = false;

  constructor(
    private readonly invoke: Invoke,
    /** New contents, or null when no folder is chosen. Called only when something changed. */
    private readonly onNotes: (vault: LoadedVault | null, sameFolder: boolean) => void,
  ) {}

  /** Call often; it acts only on a change. */
  setActive(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    if (on) this.changed();
    else void this.invoke('vault_watch', { on: false }).catch(() => undefined);
  }

  /** The folder, or something in it, may have changed. */
  changed(): void {
    if (!this.active) return; // read afresh next time Mote comes out
    void this.refresh();
  }

  private async refresh(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return;
    }
    this.reading = true;
    try {
      do {
        this.again = false;
        // Watch first, then read, so nothing changed in between is missed. (No folder: nothing to watch.)
        await this.invoke('vault_watch', { on: true }).catch(() => undefined);
        if (!this.active) {
          void this.invoke('vault_watch', { on: false }).catch(() => undefined);
          break;
        }
        const raw = await this.invoke('vault_read');
        const got = parseContents(raw);
        if (raw !== null && !got) break; // malformed: keep what we had
        const key = got ? JSON.stringify(got) : '';
        if (key === this.seen) continue;
        const label = got ? `${got.name} (your notes)` : '';
        const same = got !== null && this.seen !== '' && label === this.label;
        this.seen = key;
        if (got) this.label = label;
        this.onNotes(got ? loadVault(got.files, label, false, { lenient: true }) : null, same);
      } while (this.again && this.active);
    } catch {
      /* the folder is unreadable (unmounted, moved): keep what we had */
    } finally {
      this.reading = false;
    }
  }

  list(): VaultFile[] {
    return []; // Inbox notes are read with the rest.
  }
  async write(file: VaultFile): Promise<'saved' | 'duplicate'> {
    if (!INBOX_PATH.test(file.path)) throw new Error('not an Inbox note');
    const got = await this.invoke('vault_write', { path: file.path, text: file.text });
    if (got !== 'saved' && got !== 'duplicate') throw new Error('the write was not confirmed');
    return got;
  }
  async remove(path: string, expectedText: string): Promise<boolean> {
    return INBOX_PATH.test(path) && (await this.invoke('vault_remove', { path, expected: expectedText })) === true;
  }
  async open(path: string): Promise<boolean> {
    return (await this.invoke('vault_open', { path })) === true;
  }
}

function parseContents(raw: unknown): { name: string; files: VaultFile[] } | null {
  const r = raw as { name?: unknown; files?: unknown } | null;
  if (typeof r?.name !== 'string' || !Array.isArray(r.files)) return null;
  const files = r.files.filter((f): f is VaultFile => typeof f?.path === 'string' && typeof f.text === 'string').map(({ path, text }) => ({ path, text }));
  return { name: r.name.slice(0, 80), files };
}
