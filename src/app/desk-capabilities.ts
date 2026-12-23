import type { Capabilities, Outcome } from '../capabilities';
import { describeWhen } from '../cognition/when';

/** Everyday actions a desktop host offers. The host enforces the limits; this side asks and reports. */
export interface DeskHost {
  openable(): Promise<Openable[]>;
  open(name: string): Promise<void>;
  addReminder(at: number, text: string): Promise<number>;
  reminders(): Promise<Reminder[]>;
  removeReminders(ids: number[]): Promise<number>;
  /** Clipboard text, once, on request. Rejects with a sentence for the owner. */
  clipboard(): Promise<string>;
}
export interface Openable {
  name: string;
  kind: 'app' | 'site' | 'folder';
}
export interface Reminder {
  id: number;
  at: number;
  text: string;
}

const NEEDS_APP = 'I can only do that from the desktop app.';
const SNOOZE_MS = 10 * 60_000;
const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The one meant: an exact name, else the only one with all those words. Several: ask. */
export function pick<T>(all: readonly T[], label: (t: T) => string, said: string): T[] {
  const want = words(said);
  if (!want.length) return [];
  const exact = all.filter((t) => words(label(t)).join(' ') === want.join(' '));
  return exact.length ? exact.slice(0, 1) : all.filter((t) => want.every((w) => words(label(t)).includes(w)));
}

/** Adds them to the registry. Returns what the host calls when reminders come due. */
export function addDeskCapabilities(all: Capabilities, host: DeskHost | null, clock: () => Date): { due(shown: Reminder[], from?: string): Outcome } {
  const unavailable = () => (host ? null : NEEDS_APP);
  const always = () => true as const;
  let lastSet: number | null = null;
  let lastShown: Reminder[] = [];

  all
    .add<{ name: string }>({
      id: 'launch.open',
      title: 'Open something on your list',
      examples: ['Open Obsidian', 'Open my project'],
      touches: 'Opens an app, website or folder you listed',
      unavailable,
      parse: (raw) => {
        const name = (raw as { name?: unknown } | null)?.name;
        return typeof name === 'string' && name.trim() && name.length <= 80 ? { name } : null;
      },
      async run({ name }) {
        const found = pick(await host!.openable(), (o) => o.name, name);
        if (!found.length) return { ok: false, message: `“${name}” isn't on the list of things I can open. Add it from my menu: Edit what Mote can open…`, followUps: [{ label: 'What can you open?', prompt: 'what can you open?' }] };
        if (found.length > 1) return { ok: false, message: 'Which one?', followUps: found.slice(0, 4).map((o) => ({ label: o.name, prompt: `open ${o.name}` })) };
        try {
          await host!.open(found[0]!.name);
        } catch {
          return { ok: false, message: `I couldn't open ${found[0]!.name}. Check its line in the list: is it installed, or has the folder moved?` };
        }
        return { ok: true, message: `Opening ${found[0]!.name}.` };
      },
    })
    .add<true>({
      id: 'launch.list',
      title: 'Say what I can open',
      examples: ['What can you open?'],
      touches: 'Nothing',
      unavailable,
      parse: always,
      async run() {
        const list = await host!.openable();
        if (!list.length) return { ok: true, message: 'Nothing yet. Add things from my menu: Edit what Mote can open…' };
        return { ok: true, message: `I can open: ${list.map((o) => o.name).join(', ')}.`.slice(0, 1500) };
      },
    })
    .add<{ text: string; at: number | null }>({
      id: 'reminder.add',
      title: 'Set a reminder',
      examples: ['Remind me to stretch in 20 minutes', 'Remind me tomorrow at 9 to call the shop'],
      touches: 'Keeps the reminder on this computer',
      unavailable,
      parse(raw) {
        const r = raw as { text?: unknown; at?: unknown } | null;
        if (typeof r?.text !== 'string' || (r.at !== null && !Number.isSafeInteger(r.at))) return null;
        return { text: r.text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim(), at: r.at as number | null };
      },
      async run({ text, at }) {
        if (!text) return { ok: false, message: 'Remind you of what? Try “remind me to stretch in 20 minutes”.' };
        if (text.length > 200) return { ok: false, message: 'That is long for a reminder. Keep it under 200 characters.' };
        if (at === null) return { ok: false, message: 'When? Try “in 20 minutes”, “at 3pm” or “tomorrow at 9”, with a time still to come.' };
        lastSet = await host!.addReminder(at, text);
        return { ok: true, message: `I'll remind you ${describeWhen(new Date(at), clock())}: ${text}.`, followUps: [{ label: 'Cancel', prompt: 'cancel the last reminder' }] };
      },
    })
    .add<true>({
      id: 'reminder.list',
      title: 'Show reminders',
      examples: ['My reminders'],
      touches: 'Nothing',
      unavailable,
      parse: always,
      async run() {
        const list = await host!.reminders();
        if (!list.length) return { ok: true, message: 'No reminders.' };
        const lines = list.slice(0, 6).map((r) => `${describeWhen(new Date(r.at), clock())}: ${r.text}`);
        return { ok: true, message: `${plural(list.length, 'reminder')}. ${lines.join('. ')}${list.length > 6 ? `, and ${list.length - 6} more` : ''}.` };
      },
    })
    .add<{ query: string } | { which: 'next' | 'last' }>({
      id: 'reminder.cancel',
      title: 'Cancel a reminder',
      examples: ['Cancel the reminder about the shop'],
      touches: 'Removes a reminder',
      unavailable,
      parse(raw) {
        const r = raw as { query?: unknown; which?: unknown } | null;
        if (typeof r?.query === 'string') return { query: r.query };
        return r?.which === 'next' || r?.which === 'last' ? { which: r.which } : null;
      },
      async run(input) {
        const list = await host!.reminders();
        if (!list.length) return { ok: false, message: 'There are no reminders to cancel.' };
        const found = 'query' in input ? pick(list, (r) => r.text, input.query) : input.which === 'next' ? list.slice(0, 1) : list.filter((r) => r.id === lastSet);
        if (found.length !== 1) {
          return { ok: false, message: found.length ? `That fits ${found.length} reminders. Say a bit more of the one you mean.` : 'I’m not sure which one. Try “my reminders”, then “cancel the reminder about …”.' };
        }
        if (!(await host!.removeReminders([found[0]!.id]))) return { ok: false, message: 'That reminder is already gone.' };
        return { ok: true, message: `Cancelled: ${found[0]!.text}.` };
      },
    })
    .add<true>({
      id: 'reminder.snooze',
      title: 'Snooze',
      examples: ['Snooze'],
      touches: 'Sets the reminder again',
      unavailable: () => unavailable() ?? (lastShown.length ? null : "There's nothing to snooze."),
      parse: always,
      async run() {
        const at = clock().getTime() + SNOOZE_MS;
        for (const r of lastShown) lastSet = await host!.addReminder(at, r.text);
        lastShown = [];
        return { ok: true, message: `Again ${describeWhen(new Date(at), clock())}.` };
      },
    });

  return {
    due(shown, from) {
      lastShown = [...shown]; // our own copy: snoozing adds reminders while going through these
      const now = clock();
      const late = (r: Reminder) => (now.getTime() - r.at > 2 * 60_000 ? ` (it was due ${describeWhen(new Date(r.at), now)})` : '');
      return { ok: true, message: `${shown.length === 1 ? 'Reminder' : plural(shown.length, 'reminder')}: ${shown.map((r) => r.text + late(r)).join('; ')}`.slice(0, 1900) + (from ? ` (set on the ${from})` : ''), followUps: [{ label: 'Snooze 10 min', prompt: 'snooze' }] };
    },
  };
}
