import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNING } from '../src/characters/mote';
import { deskCall } from '../src/cognition/desk-talk';
import { describeWhen, resolveWhen, splitWhen } from '../src/cognition/when';
import { pick, type DeskHost, type Openable, type Reminder } from '../src/app/desk-capabilities';
import { LocalInbox } from '../src/app/inbox';
import { World } from '../src/app/world';
import { captureNote, loadVault, parseNote } from '../src/knowledge';
import { desktopDesk, parseReminders } from '../src/hosts/desktop/desk';

/** A Monday, 1:00 PM. */
const NOW = new Date(2026, 11, 21, 13, 0);
const when = (s: string, now = NOW) => {
  const d = resolveWhen(s, now);
  return d && describeWhen(d, now);
};

describe('times in plain words', () => {
  it('splits what from when, in either order', () => {
    expect(splitWhen('to call mom tomorrow at 9')).toEqual({ what: 'call mom', when: 'tomorrow at 9' });
    expect(splitWhen('tomorrow at 9 to call Mom')).toEqual({ what: 'call Mom', when: 'tomorrow at 9' });
    expect(splitWhen('in 20 minutes to stretch.')).toEqual({ what: 'stretch', when: 'in 20 minutes' });
    expect(splitWhen('to prepare for the 3pm meeting in an hour')).toEqual({ what: 'prepare for the 3pm meeting', when: 'in an hour' });
    expect(splitWhen('to buy 3 strings')).toEqual({ what: 'buy 3 strings', when: null });
    expect(splitWhen('about the show at 7:30 p.m. on Friday')).toEqual({ what: 'the show', when: 'at 7:30 p.m. on Friday' });
    expect(splitWhen('in 10 minutes')).toEqual({ what: '', when: 'in 10 minutes' });
  });
  it.each([
    ['in 20 minutes', 'today at 1:20 PM'],
    ['in an hour and a half', 'today at 2:30 PM'],
    ['in 1 hour and 15 minutes', 'today at 2:15 PM'],
    ['in two days', 'Wed, Dec 23 at 1:00 PM'],
    ['at 3', 'today at 3:00 PM'],
    ['at 11', 'today at 11:00 PM'],
    ['at 1', 'tomorrow at 1:00 PM'],
    ['at 9am', 'tomorrow at 9:00 AM'],
    ['15:30', 'today at 3:30 PM'],
    ['tomorrow', 'tomorrow at 9:00 AM'],
    ['tomorrow at 3', 'tomorrow at 3:00 PM'],
    ['tomorrow at 9', 'tomorrow at 9:00 AM'],
    ['tomorrow evening', 'tomorrow at 6:00 PM'],
    ['tonight', 'today at 8:00 PM'],
    ['tonight at 9', 'today at 9:00 PM'],
    ['on friday at 10', 'Fri, Dec 25 at 10:00 AM'],
    ['monday', 'Mon, Dec 28 at 9:00 AM'],
    ['at noon tomorrow', 'tomorrow at 12:00 PM'],
    ['at midnight', 'tomorrow at 12:00 AM'],
  ])('%s → %s', (said, meant) => expect(when(said)).toBe(meant));
  it('says no to what has passed or makes no sense', () => {
    for (const s of ['today at 9am', 'at 25:00', 'at 14pm', 'today', 'this morning']) expect(when(s), s).toBeNull();
  });
});

describe('phrases', () => {
  it('reminders, opening and the clipboard', () => {
    expect(deskCall('Remind me to call Mom at 3pm', NOW)).toEqual({ id: 'reminder.add', input: { text: 'call Mom', at: new Date(2026, 11, 21, 15).getTime() } });
    expect(deskCall('remind me to call mom', NOW)?.input).toEqual({ text: 'call mom', at: null });
    expect(deskCall('remind me in 10 minutes', NOW)).toBeNull(); // the plain timer
    expect(deskCall('my reminders', NOW)?.id).toBe('reminder.list');
    expect(deskCall('cancel the reminder about the shop', NOW)?.input).toEqual({ query: 'the shop' });
    expect(deskCall('cancel my next reminder', NOW)?.input).toEqual({ which: 'next' });
    expect(deskCall('Open Obsidian please', NOW)).toEqual({ id: 'launch.open', input: { name: 'obsidian' } });
    expect(deskCall('save my clipboard', NOW)?.id).toBe('note.clip');
    for (const p of ['open questions about drop tunings?', 'what is an open tuning', 'how do reminders work', 'save the whales']) expect(deskCall(p, NOW), p).toBeNull();
  });
  it('picks one, or shows the choices', () => {
    const all = ['Swarm', 'Swarm notes', 'GitHub'];
    const id = (s: string) => s;
    expect(pick(all, id, 'swarm')).toEqual(['Swarm']);
    expect(pick(all, id, 'notes')).toEqual(['Swarm notes']);
    expect(pick(['Work mail', 'Home mail'], id, 'mail')).toHaveLength(2);
    expect(pick(all, id, 'safari')).toEqual([]);
  });
});

describe('clippings', () => {
  it('keep their lines, and their first line names them', () => {
    const n = captureNote('First line\r\nsecond\u0000 line\n---\nid: x', 'clip', '2026-12-21');
    expect(n.text).toContain('First line\nsecond line\n---\nid: x');
    expect(parseNote(n.path, n.text)).toMatchObject({ id: n.id, title: 'First line', type: 'clip' });
  });
});

function setup(list: Openable[] = [{ name: 'GitHub', kind: 'site' }, { name: 'Work mail', kind: 'site' }, { name: 'Home mail', kind: 'site' }]) {
  const opened: string[] = [];
  let kept: Reminder[] = [];
  let clip: string | Error = 'copied words\nmore';
  let time = NOW;
  let n = 0;
  const host: DeskHost = {
    openable: async () => list,
    open: async (name) => void opened.push(name),
    addReminder: async (at, text) => (kept.push({ id: ++n, at, text }), n),
    reminders: async () => [...kept].sort((a, b) => a.at - b.at),
    removeReminders: async (ids) => {
      const before = kept.length;
      kept = kept.filter((r) => !ids.includes(r.id));
      return before - kept.length;
    },
    clipboard: async () => {
      if (clip instanceof Error) throw clip.message; // the shell rejects with a string
      return clip;
    },
  };
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  const world = new World({ seed: 1, tuning: { ...DEFAULT_TUNING }, storage, clock: () => time, desk: host, knowledge: { vault: loadVault([], 'none', true), inbox: new LocalInbox(storage) } });
  const run = async (ms: number) => {
    for (let t = 0; t < ms; t += 50) {
      world.tick(50);
      for (let i = 0; i < 10; i++) await Promise.resolve();
    }
  };
  const ask = async (text: string) => {
    expect(world.submitPrompt(text)).toBeNull();
    await run(4000);
    return world.conversation.at(-1)!;
  };
  world.dispatch({ type: 'command.wake' });
  return { world, run, ask, opened, reminders: () => kept, setClip: (c: string | Error) => (clip = c), setTime: (d: Date) => (time = d), storage };
}

describe('everyday actions in the World', () => {
  it('opens what is listed, asks when unsure, refuses the rest', async () => {
    const d = setup();
    await d.run(3000);
    expect((await d.ask('open github')).text).toBe('Opening GitHub.');
    const which = await d.ask('open mail');
    expect(which.followUps?.map((f) => f.prompt)).toEqual(['open Work mail', 'open Home mail']);
    expect((await d.ask('open terminal')).text).toMatch(/isn't on the list/);
    expect(d.opened).toEqual(['GitHub']);
  });

  it('sets, lists, cancels, shows and snoozes reminders', async () => {
    const d = setup();
    await d.run(3000);
    expect((await d.ask('Remind me to call Mom at 3pm')).text).toBe("I'll remind you today at 3:00 PM: call Mom.");
    expect((await d.ask('remind me to stretch')).text).toMatch(/^When\?/);
    await d.ask('remind me to water the plants tomorrow');
    expect((await d.ask('my reminders')).text).toMatch(/^2 reminders\. today at 3:00 PM: call Mom\. tomorrow at 9:00 AM: water the plants\.$/);
    expect((await d.ask('cancel the reminder about plants')).text).toBe('Cancelled: water the plants.');
    const due = d.reminders();
    d.setTime(new Date(2026, 11, 21, 15, 0));
    expect(d.world.remind(due, 'Mac').text).toBe('Reminder: call Mom (set on the Mac)');
    expect(d.world.remind(due).text).toBe('Reminder: call Mom');
    await d.run(4000);
    expect(d.world.conversation.at(-1)!.followUps?.[0]?.prompt).toBe('snooze'); // the button survives the log line
    expect((await d.ask('snooze')).text).toBe('Again today at 3:10 PM.');
    expect((await d.ask('snooze')).text).toMatch(/nothing to snooze/);
    d.setTime(new Date(2026, 11, 21, 18, 0));
    expect(d.world.remind(due).text).toMatch(/it was due today at 3:00 PM/);
  });

  it('saves the clipboard once asked, passes on a refusal, and never logs the words', async () => {
    const d = setup();
    await d.run(3000);
    expect((await d.ask('save my clipboard')).text).toMatch(/^Saved to Inbox\/clip-2026-12-21-copied-words\.md/);
    d.setClip(new Error('That was marked as a secret, so I left it alone.'));
    expect((await d.ask('save my clipboard')).text).toMatch(/marked as a secret/);
    expect(d.storage.getItem('swarm.actions.v1')).not.toContain('copied');
  });
});

describe('the shell side', () => {
  it('drops malformed answers', async () => {
    expect(parseReminders([{ id: 1, at: 5, text: 'a' }, { id: 'x', at: 5, text: 'b' }, null])).toEqual([{ id: 1, at: 5, text: 'a' }]);
    expect(await desktopDesk(async () => [{ name: 'A', kind: 'app' }, { name: 'B', kind: 'script' }, 3]).openable()).toEqual([{ name: 'A', kind: 'app' }]);
    await expect(desktopDesk(async () => null).addReminder(1, 'x')).rejects.toThrow();
  });
});
