import { Capabilities, type Capability, type Outcome } from '../capabilities';
import type { KeyValueStore } from '../characters/mote';
import { assess, captureNote, isoDay, type CaptureKind, type LoadedVault, type Note, type VaultFile } from '../knowledge';
import type { InboxStore } from './inbox';

/** What the note capabilities need from the world around them. */
export interface NotePorts {
  storage: KeyValueStore;
  clock(): Date;
  vault(): LoadedVault | null;
  inbox(): InboxStore | null;
  /** The note the last answer was about. */
  current(): Note | null;
  /** A write was confirmed, or its undo was: update the index and let the character show it. */
  saved(noteId: string, file: VaultFile): void;
  removed(noteId: string, file: VaultFile): void;
  /** Open a note in the owner's editor; null where there is no way to. */
  open: ((path: string) => Promise<boolean>) | null;
  /** The clipboard's text, once; null where there is no way to read it. */
  clipboard: (() => Promise<string>) | null;
}

const MAX_TEXT = 2000;
const MAX_SAME_DAY = 20;

export function noteCapabilities(p: NotePorts): Capabilities {
  let last: { id: string; title: string; file: VaultFile; store: InboxStore } | null = null;

  /** Write a new Inbox note; the next free number if today already has one with the same opening words. */
  async function save(text: string, kind: CaptureKind): Promise<Outcome> {
    const store = p.inbox()!;
    for (let n = 1; n <= MAX_SAME_DAY; n++) {
      const { id, title, ...file } = captureNote(text, kind, isoDay(p.clock()), n);
      if ((await store.write(file)) === 'duplicate') continue;
      last = { id, title, file, store };
      p.saved(id, file);
      return { ok: true, noteId: id, message: `Saved to ${file.path} (${store.label}).`, followUps: [{ label: 'Undo', prompt: 'undo that' }] };
    }
    return { ok: false, message: 'Not saved: there are already many notes like that today.' };
  }
  const noInbox = () => (p.inbox() ? null : 'There is no Inbox to save to. Choose a notes folder first.');

  const clip: Capability<true> = {
    id: 'note.clip',
    title: 'Save the clipboard',
    examples: ['Save my clipboard'],
    touches: 'Reads the clipboard once; adds a new file to Inbox',
    unavailable: () => (p.clipboard ? noInbox() : 'I can only read the clipboard from the desktop app.'),
    parse: () => true,
    async run() {
      let text: string;
      try {
        text = await p.clipboard!();
      } catch (e) {
        return { ok: false, message: typeof e === 'string' ? e : "I couldn't read the clipboard." };
      }
      return save(text, 'clip');
    },
  };

  const capture: Capability<{ text: string; kind: CaptureKind }> = {
    id: 'note.capture',
    title: 'Save a note',
    examples: ['Note: try the riff in drop C', 'Idea: a video about dots', 'Remember that the spare key is in the drawer'],
    touches: 'Adds a new file to Inbox',
    unavailable: noInbox,
    parse(raw) {
      const r = raw as { text?: unknown; kind?: unknown } | null;
      if (typeof r?.text !== 'string' || !r.text.trim() || r.text.length > MAX_TEXT) return null;
      return { text: r.text, kind: r.kind === 'idea' ? 'idea' : 'note' };
    },
    run: ({ text, kind }) => save(text, kind),
  };

  const undo: Capability<true> = {
    id: 'note.undo',
    title: 'Undo the last saved note',
    examples: ['Undo that'],
    touches: 'Deletes the note it just saved, if you have not changed it',
    unavailable: () => (last ? null : "There's no note to undo. I can only undo the last one I saved since starting."),
    parse: () => true,
    async run() {
      const l = last!;
      if (!(await l.store.remove(l.file.path, l.file.text))) {
        return { ok: false, message: `I left ${l.file.path} alone: it has changed since I wrote it, or it's gone.` };
      }
      last = null;
      p.removed(l.id, l.file);
      return { ok: true, message: `Removed “${l.title}”.` };
    },
  };

  const open: Capability<{ query: string | null }> = {
    id: 'note.open',
    title: 'Open a note in Obsidian',
    examples: ['Open it', 'Open my note about tunings'],
    touches: 'Opens Obsidian',
    unavailable: () => (!p.open ? 'I can only open notes from the desktop app.' : !p.vault() || p.vault()!.fixture ? 'Choose your notes folder first (menu → Choose notes folder…).' : null),
    parse(raw) {
      const q = (raw as { query?: unknown } | undefined)?.query;
      return q === undefined ? { query: null } : typeof q === 'string' && q.trim() ? { query: q } : null;
    },
    async run({ query }) {
      let note = p.current();
      if (query) {
        const vault = p.vault()!;
        const a = assess(vault.index, query, p.clock());
        note = a.sufficiency === 'sufficient' ? (vault.index.notes.get(a.results[0]!.id) ?? null) : null;
        if (!note) return { ok: false, message: `I couldn't find a note that is clearly about “${query}”.` };
      }
      if (!note) return { ok: false, message: 'Which note? Ask me something first, or say “open my note about …”.' };
      if (!(await p.open!(note.path))) return { ok: false, message: `I couldn't open ${note.path}. Has it moved?` };
      return { ok: true, noteId: note.id, message: `Opening “${note.title}” in Obsidian.` };
    },
  };

  const all = new Capabilities(p.storage, () => p.clock()).add(capture).add(clip).add(undo).add(open);
  return all
    .add<true>({
      id: 'log.show',
      title: 'Show the action log',
      examples: ['What did you do today?'],
      touches: 'Nothing',
      unavailable: () => null,
      parse: () => true,
      async run() {
        const lines = all.log.list().slice(-8).reverse();
        if (!lines.length) return { ok: true, message: "I haven't done anything yet." };
        const title = (id: string) => all.list().find((c) => c.id === id)?.title ?? id;
        const when = (at: string) => new Date(at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        return { ok: true, message: lines.map((r) => `${when(r.at)}: ${title(r.id)}${r.ok ? '' : ' (didn’t work)'}`).join('. ') + '.', followUps: [{ label: 'Clear', prompt: 'clear the action log' }] };
      },
    })
    .add<true>({
      id: 'log.clear',
      title: 'Clear the action log',
      examples: ['Clear the action log'],
      touches: 'The action log',
      unavailable: () => null,
      parse: () => true,
      async run() {
        all.log.clear();
        return { ok: true, message: 'The action log is empty.' };
      },
    });
}
