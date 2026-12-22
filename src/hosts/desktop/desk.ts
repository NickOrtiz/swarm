import type { DeskHost, Openable, Reminder } from '../../app/desk-capabilities';
import type { Invoke } from './bridge';

/** Everyday actions through the desktop shell (src/launch.rs, reminders.rs, clipboard.rs), answers checked. */
export function desktopDesk(invoke: Invoke): DeskHost {
  return {
    async openable() {
      const raw = await invoke('launch_list');
      return Array.isArray(raw) ? raw.filter((o): o is Openable => typeof o?.name === 'string' && ['app', 'site', 'folder'].includes(o.kind)) : [];
    },
    async open(name) {
      await invoke('launch_open', { name });
    },
    async addReminder(at, text) {
      const id = await invoke('reminder_add', { at, text });
      if (typeof id !== 'number') throw new Error('not confirmed');
      return id;
    },
    reminders: async () => parseReminders(await invoke('reminder_list')),
    async removeReminders(ids) {
      const n = await invoke('reminder_remove', { ids });
      return typeof n === 'number' ? n : 0;
    },
    async clipboard() {
      const text = await invoke('clipboard_text');
      if (typeof text !== 'string') throw new Error('no text');
      return text;
    },
  };
}

export function parseReminders(raw: unknown): Reminder[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r) => Number.isSafeInteger(r?.id) && Number.isSafeInteger(r.at) && typeof r.text === 'string')
    .slice(0, 100)
    .map((r) => ({ id: r.id, at: r.at, text: r.text.slice(0, 200) }));
}
