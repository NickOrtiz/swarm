import { describe, expect, it } from 'vitest';
import { FolderInbox, readVaultFolder, type VaultDir } from '../src/hosts/browser/vault-folder';

/** Minimal in-memory stand-in for a File System Access directory. */
function fakeDir(name: string, tree: Record<string, string | Record<string, unknown>>, perm: PermissionState = 'granted'): VaultDir {
  const dir = {
    kind: 'directory' as const,
    name,
    tree,
    async *values() {
      for (const [k, v] of Object.entries(tree)) {
        if (typeof v === 'string') yield { kind: 'file', name: k, getFile: async () => ({ size: v.length, text: async () => v }) };
        else yield fakeDir(k, v as Record<string, string>, perm);
      }
    },
    queryPermission: async () => perm,
    requestPermission: async () => perm,
    async getDirectoryHandle(n: string, o?: { create?: boolean }) {
      if (!(n in tree)) {
        if (!o?.create) throw new Error('NotFound');
        tree[n] = {};
      }
      return fakeDir(n, tree[n] as Record<string, string>, perm);
    },
    async getFileHandle(n: string, o?: { create?: boolean }) {
      if (!(n in tree)) {
        if (!o?.create) throw new Error('NotFound');
        tree[n] = '';
      }
      return {
        getFile: async () => ({ text: async () => tree[n] as string }),
        createWritable: async () => {
          let buf = '';
          return { write: async (t: string) => void (buf += t), close: async () => void (tree[n] = buf) };
        },
      };
    },
    async removeEntry(n: string) {
      delete tree[n];
    },
  };
  return dir as unknown as VaultDir;
}

describe('vault folder adapter', () => {
  it('reads markdown recursively, skips hidden folders, non-markdown and oversized files', async () => {
    const big = 'x'.repeat(100_001);
    const dir = fakeDir('MyVault', {
      'Home.md': '# Home',
      '.obsidian': { 'workspace.md': 'nope' },
      Projects: { 'Guitar.md': '# Guitar', 'cover.png': 'bin', 'Huge.md': big },
    });
    const { files, skipped } = await readVaultFolder(dir);
    expect(files.map((f) => f.path).sort()).toEqual(['Home.md', 'Projects/Guitar.md']);
    expect(skipped).toEqual([{ path: 'Projects/Huge.md', reason: 'larger than 100 KB' }]);
  });

  it('writes only new Inbox notes, never overwrites, removes only unchanged', async () => {
    const tree: Record<string, string | Record<string, unknown>> = { 'Home.md': '# Home' };
    const inbox = new FolderInbox(fakeDir('MyVault', tree));
    expect(inbox.label).toBe('MyVault/Inbox (your vault)');
    expect(await inbox.write({ path: 'Inbox/inbox-a.md', text: 'one' })).toBe('saved');
    expect((tree.Inbox as Record<string, string>)['inbox-a.md']).toBe('one');
    expect(await inbox.write({ path: 'Inbox/inbox-a.md', text: 'two' })).toBe('duplicate');
    expect((tree.Inbox as Record<string, string>)['inbox-a.md']).toBe('one');
    await expect(inbox.write({ path: 'Home.md', text: 'x' })).rejects.toThrow();
    expect(await inbox.remove('Inbox/inbox-a.md', 'changed?')).toBe(false);
    expect(await inbox.remove('Inbox/inbox-a.md', 'one')).toBe(true);
    expect(tree['Home.md']).toBe('# Home');
  });

  it('no write without permission', async () => {
    const inbox = new FolderInbox(fakeDir('V', {}, 'denied'));
    await expect(inbox.write({ path: 'Inbox/inbox-a.md', text: 'x' })).rejects.toThrow(/permission/);
  });
});
