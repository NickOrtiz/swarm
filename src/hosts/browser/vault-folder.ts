import type { InboxStore } from '../../app/inbox';
import { INBOX_PATH } from '../../app/inbox';
import type { VaultFile } from '../../knowledge';

/**
 * The owner's Obsidian vault via the File System Access API (Chromium).
 * Opt-in: a folder is read only after the owner picks it. Reading needs
 * "read"; writing asks separately for "readwrite" and Mote only ever creates
 * new files under Inbox/. The handle is remembered in IndexedDB so the owner
 * can reconnect after a reload (the browser asks again); "Forget" deletes it.
 */
type PermMode = { mode: 'read' | 'readwrite' };
interface PermHandle {
  queryPermission(d: PermMode): Promise<PermissionState>;
  requestPermission(d: PermMode): Promise<PermissionState>;
}
type Dir = FileSystemDirectoryHandle & PermHandle & { values(): AsyncIterable<FileSystemHandle> };

export const MAX_FILES = 3000;
const MAX_BYTES = 100_000;
const SKIP_DIRS = /^(\.|node_modules$)/;

export function folderAccessSupported(): boolean {
  return typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export async function pickVaultFolder(): Promise<Dir> {
  const pick = (window as unknown as { showDirectoryPicker(o: object): Promise<Dir> }).showDirectoryPicker;
  return pick({ id: 'swarm-vault', mode: 'read' });
}

export async function ensurePermission(dir: Dir, mode: 'read' | 'readwrite'): Promise<boolean> {
  if ((await dir.queryPermission({ mode })) === 'granted') return true;
  return (await dir.requestPermission({ mode })) === 'granted';
}

export async function readVaultFolder(dir: Dir): Promise<{ files: VaultFile[]; skipped: Array<{ path: string; reason: string }>; truncated: boolean }> {
  const files: VaultFile[] = [];
  const skipped: Array<{ path: string; reason: string }> = [];
  let truncated = false;
  const walk = async (d: Dir, prefix: string): Promise<void> => {
    for await (const entry of d.values()) {
      if (files.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      const path = prefix + entry.name;
      if (entry.kind === 'directory') {
        if (!SKIP_DIRS.test(entry.name)) await walk(entry as Dir, `${path}/`);
      } else if (/\.md$/i.test(entry.name)) {
        const file = await (entry as FileSystemFileHandle).getFile();
        if (file.size > MAX_BYTES) skipped.push({ path, reason: 'larger than 100 KB' });
        else files.push({ path, text: await file.text() });
      }
    }
  };
  await walk(dir, '');
  return { files, skipped, truncated };
}

/** Writes new provisional notes to <vault>/Inbox/ only. */
export class FolderInbox implements InboxStore {
  readonly label: string;
  constructor(private readonly dir: Dir) {
    this.label = `${dir.name}/Inbox (your vault)`;
  }
  list(): VaultFile[] {
    return []; // Inbox notes are read with the rest of the vault.
  }
  async write(file: VaultFile): Promise<'saved' | 'duplicate'> {
    if (!INBOX_PATH.test(file.path)) throw new Error('not an Inbox note');
    if (!(await ensurePermission(this.dir, 'readwrite'))) throw new Error('write permission not granted');
    const inbox = await this.dir.getDirectoryHandle('Inbox', { create: true });
    const name = file.path.slice('Inbox/'.length);
    try {
      await inbox.getFileHandle(name);
      return 'duplicate'; // never overwrite
    } catch {
      /* does not exist: create it */
    }
    const fh = await inbox.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); // written to a swap file, committed atomically on close
    await w.write(file.text);
    await w.close();
    return 'saved';
  }
  async remove(path: string, expectedText: string): Promise<boolean> {
    if (!INBOX_PATH.test(path)) return false;
    try {
      const inbox = await this.dir.getDirectoryHandle('Inbox');
      const name = path.slice('Inbox/'.length);
      const text = await (await (await inbox.getFileHandle(name)).getFile()).text();
      if (text !== expectedText) return false;
      await inbox.removeEntry(name);
      return true;
    } catch {
      return false;
    }
  }
}

// ── remembering the chosen folder (IndexedDB holds only the handle) ─────────
const DB = 'swarm-vault';
const STORE = 'handles';
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
export const rememberFolder = (dir: Dir) => tx('readwrite', (s) => s.put(dir, 'vault')).then(() => undefined);
export const recallFolder = () => tx<Dir | undefined>('readonly', (s) => s.get('vault') as IDBRequest<Dir | undefined>).catch(() => undefined);
export const forgetFolder = () => tx('readwrite', (s) => s.delete('vault')).then(() => undefined);
export type VaultDir = Dir;
