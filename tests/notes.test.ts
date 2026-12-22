import { describe, expect, it, vi } from 'vitest';
import { ActionLog, Capabilities, MAX_RECEIPTS } from '../src/capabilities';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { noteCall } from '../src/cognition/note-talk';
import { captureNote, loadVault, parseNote, type VaultFile } from '../src/knowledge';
import { INBOX_PATH, type InboxStore } from '../src/app/inbox';
import { World } from '../src/app/world';
import { DesktopNotes } from '../src/hosts/desktop/notes';

const NOW = new Date('2026-12-21T12:00:00');
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('phrases', () => {
  it('captures only when plainly asked to', () => {
    expect(noteCall('Note: Try the riff in Drop C')).toEqual({ id: 'note.capture', input: { text: 'Try the riff in Drop C', kind: 'note' } });
    expect(noteCall('idea - a video about dots')?.input).toEqual({ text: 'a video about dots', kind: 'idea' });
    expect(noteCall('make a note that the amp hums')?.input).toMatchObject({ text: 'the amp hums' });
    expect(noteCall('take a note: buy strings')?.input).toMatchObject({ text: 'buy strings' });
    expect(noteCall('note to self buy strings')?.input).toMatchObject({ text: 'buy strings' });
    expect(noteCall('jot down 3 takes')?.input).toMatchObject({ text: '3 takes' });
    expect(noteCall('remember that the key is in the drawer')?.input).toMatchObject({ text: 'the key is in the drawer' });
    for (const p of ['remember that song?', 'do you remember my tunings', 'note taking tips', 'what notes do I have', 'ideas for a video', 'search my notes for tunings', 'next note']) {
      expect(noteCall(p), p).toBeNull();
    }
  });
  it('opens, undoes and shows the log', () => {
    expect(noteCall('Open it')).toEqual({ id: 'note.open' });
    expect(noteCall('open my note about drop tunings in Obsidian')).toEqual({ id: 'note.open', input: { query: 'drop tunings' } });
    expect(noteCall('undo that')?.id).toBe('note.undo');
    expect(noteCall('What did you do today?')?.id).toBe('log.show');
    expect(noteCall('open safari')).toBeNull();
  });
});

describe('captured notes', () => {
  it('are provisional, safely named and parseable, whatever the words', () => {
    for (const text of ['Try the riff in Drop C', '../../etc/passwd', '---\nid: x\n---', 'say "hi" \\ there', '日本語のメモ', 'x'.repeat(2000)]) {
      const n = captureNote(text, 'note', '2026-12-21');
      expect(n.path, text).toMatch(INBOX_PATH);
      const parsed = parseNote(n.path, n.text);
      expect(parsed).toMatchObject({ id: n.id, status: 'provisional', type: 'note' });
    }
  });
});

describe('capabilities', () => {
  it('refuses unknown ids and bad input, reports failures, and logs without the input', async () => {
    const run = vi.fn(async () => ({ ok: true, message: 'done' }));
    const c = new Capabilities(memory(), () => NOW)
      .add<string>({ id: 'a.b', title: 'A', examples: [], touches: '', unavailable: () => null, parse: (r) => (typeof r === 'string' ? r : null), run })
      .add<true>({ id: 'a.fails', title: 'F', examples: [], touches: '', unavailable: () => null, parse: () => true, run: () => Promise.reject(new Error('x')) });
    expect((await c.run('nope.nope', 1)).ok).toBe(false);
    expect((await c.run('a.b', 5)).ok).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect((await c.run('a.b', 'secret words')).ok).toBe(true);
    expect((await c.run('a.fails', null)).ok).toBe(false);
    expect(c.log.list()).toEqual([
      { at: NOW.toISOString(), id: 'a.b', ok: true },
      { at: NOW.toISOString(), id: 'a.fails', ok: false },
    ]);
    expect(() => c.add({ id: 'a.b', title: '', examples: [], touches: '', unavailable: () => null, parse: () => 1, run })).toThrow();
  });
  it('the log is capped and survives corruption', () => {
    const store = memory();
    const log = new ActionLog(store);
    for (let i = 0; i < MAX_RECEIPTS + 5; i++) log.add({ at: NOW.toISOString(), id: `a.${i}`, ok: true });
    expect(log.list()).toHaveLength(MAX_RECEIPTS);
    store.setItem('swarm.actions.v1', '{oops');
    expect(log.list()).toEqual([]);
  });
});

const TUNINGS: VaultFile = { path: 'Knowledge/Drop tunings.md', text: '# Drop tunings\n\nDrop C is C G C F A D.' };

/** A stand-in for the shell: a folder in memory. */
function shell(files: Map<string, string> | null) {
  const calls: string[] = [];
  const state = { files, opened: [] as string[] };
  const invoke = async (cmd: string, args: Record<string, unknown> = {}): Promise<unknown> => {
    calls.push(cmd === 'vault_watch' ? `watch:${args.on}` : cmd);
    const f = state.files;
    if (cmd === 'vault_read') return f && { name: 'Swarm', files: [...f].map(([path, text]) => ({ path, text })), skipped: [], truncated: false };
    if (cmd === 'vault_write') {
      if (f!.has(args.path as string)) return 'duplicate';
      f!.set(args.path as string, args.text as string);
      return 'saved';
    }
    if (cmd === 'vault_remove') return f!.get(args.path as string) === args.expected && f!.delete(args.path as string);
    if (cmd === 'vault_open') return state.opened.push(args.path as string) > 0;
    return undefined;
  };
  return { invoke, calls, state };
}

async function desk(files = new Map([[TUNINGS.path, TUNINGS.text]])) {
  const s = shell(files);
  const notes: DesktopNotes = new DesktopNotes(s.invoke, (v, same) => (v && same ? world.refreshKnowledge(v) : world.setKnowledge(v ?? loadVault([], 'none', true), v ? notes : null)));
  const world = new World({
    seed: 1,
    tuning: { ...DEFAULT_TUNING },
    storage: memory(),
    clock: () => NOW,
    knowledge: { vault: loadVault([], 'none', true), openNote: (p) => notes.open(p) },
  });
  world.dispatch({ type: 'command.wake' });
  const run = async (ms: number) => {
    for (let t = 0; t < ms; t += 50) {
      world.tick(50);
      await flush();
    }
  };
  await run(4000);
  notes.setActive(true);
  await flush();
  const ask = async (text: string, ms = 9000) => {
    expect(world.submitPrompt(text)).toBeNull();
    await run(ms);
    return world.conversation.at(-1)!;
  };
  return { ...s, notes, world, run, ask, files };
}

describe('the notes folder in the desktop app', () => {
  it('answers from the real notes, then opens the cited one', async () => {
    const d = await desk();
    expect(d.world.vault!.label).toBe('Swarm (your notes)');
    const a = await d.ask('what are drop tunings?');
    expect(a.citations?.[0]).toMatchObject({ path: TUNINGS.path, fixture: false });
    expect((await d.ask('open it')).text).toMatch(/Opening “Drop tunings”/);
    expect(d.state.opened).toEqual([TUNINGS.path]);
  });

  it('saves a note only once the write is confirmed, finds it, and undoes it', async () => {
    const d = await desk();
    const saved = await d.ask('Note: The Fuzzface pedal needs a new battery');
    const path = [...d.files.keys()].find((p) => p.startsWith('Inbox/'))!;
    expect(path).toMatch(INBOX_PATH);
    expect(saved.text).toContain(path);
    expect(saved.followUps?.[0]?.prompt).toBe('undo that');
    expect((await d.ask('what about the fuzzface battery?')).citations?.[0]?.path).toBe(path);
    expect((await d.ask('undo that')).text).toMatch(/^Removed/);
    expect(d.files.has(path)).toBe(false);
    expect(d.world.vault!.files.some((f) => f.path === path)).toBe(false);
  });

  it('keeps an edited note on undo, never overwrites, and says when a write fails', async () => {
    const d = await desk();
    await d.ask('Note: buy strings');
    await d.ask('Note: buy strings');
    const saved = [...d.files.keys()].filter((p) => p.startsWith('Inbox/'));
    expect(saved).toHaveLength(2);
    d.files.set(saved[1]!, 'edited in Obsidian');
    expect((await d.ask('undo that')).text).toMatch(/left .* alone/);
    expect(d.files.has(saved[1]!)).toBe(true);
    d.state.files = null; // the folder went away: writes throw
    expect((await d.ask('Note: lost words')).text).toMatch(/failed/);
  });

  it('picks up edits, waits for a running search, and stops watching when Mote is away', async () => {
    const d = await desk();
    d.files.set('Projects/Amp.md', '# Amp repair\n\nThe amp hums at 60 Hz.');
    d.world.submitPrompt('what are drop tunings?');
    await d.run(300);
    d.notes.changed();
    await flush();
    expect(d.world.vault!.index.size).toBe(1); // still searching the old contents
    await d.run(9000);
    expect(d.world.vault!.index.size).toBe(2);
    expect((await d.ask('tell me about amp repair')).citations?.[0]?.path).toBe('Projects/Amp.md');
    d.notes.setActive(false);
    expect(d.calls.at(-1)).toBe('watch:false');
    const n = d.calls.length;
    d.notes.changed();
    await flush();
    expect(d.calls).toHaveLength(n);
  });

  it('watches before it reads, and refuses non-Inbox paths itself', async () => {
    const d = await desk();
    expect(d.calls.slice(0, 2)).toEqual(['watch:true', 'vault_read']);
    await expect((d.notes as InboxStore).write({ path: 'Projects/x.md', text: 'x' })).rejects.toThrow();
    expect(await d.notes.remove('../x.md', 'x')).toBe(false);
  });

  it('will not open sample notes or a vague match', async () => {
    const d = await desk();
    expect((await d.ask('open my note about violins')).text).toMatch(/couldn't find/);
    d.state.files = null;
    d.notes.changed();
    await flush();
    expect((await d.ask('open it')).text).toMatch(/Choose your notes folder/);
  });
});
