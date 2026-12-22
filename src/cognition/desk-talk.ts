import type { CapabilityCall } from './note-talk';
import { resolveWhen, splitWhen } from './when';

/** Phrases for everyday actions: reminders, opening things on the owner's list, saving the clipboard. Pure. */
export function deskCall(raw: string, now: Date): CapabilityCall | null {
  const text = raw.replace(/\s+/g, ' ').trim();
  const p = text.toLowerCase().replace(/[.!]+$/, '').replace(/,? please$/, '').replace(/^please /, '');

  const remind = /^(?:please )?(?:(?:can|could) you )?(?:remind me|set a reminder|reminder:)(?: (.+?))?\??$/i.exec(text);
  if (remind) {
    const { what, when } = splitWhen((remind[1] ?? '').replace(/^for (?=\S)/i, ''));
    if (!what && when) return null; // "remind me in 10 minutes": a plain timer
    return { id: 'reminder.add', input: { text: what, at: when ? (resolveWhen(when, now)?.getTime() ?? null) : null } };
  }
  if (/^(?:(?:show|list)(?: me)? )?(?:all )?(?:my |the )?reminders\??$|^what (?:are my reminders|reminders do i have)\??$/.test(p)) return { id: 'reminder.list' };
  if (/^snooze(?: (?:it|that))?$/.test(p)) return { id: 'reminder.snooze' };
  const cancel = /^(?:cancel|delete|remove|forget) (?:my |the |that )?(last |next )?reminder(?: (?:to|about|for) (.+))?$/.exec(p);
  if (cancel) return { id: 'reminder.cancel', input: cancel[2] ? { query: cancel[2] } : { which: cancel[1]?.trim() === 'next' ? 'next' : 'last' } };

  if (/^(?:save|keep|note) (?:(?:my |the )?clipboard|what i (?:just )?copied)(?: (?:to|in|as) .+)?$/.test(p)) return { id: 'note.clip' };

  if (/^what can you (?:open|launch)\??$/.test(p)) return { id: 'launch.list' };
  // Short and not a question: "open questions about tuning?" is something to look up.
  const open = /^(?:open|launch)(?: up)? (?:my |the )?(.+)$/.exec(p);
  if (open && !p.endsWith('?') && open[1]!.split(' ').length <= 4) return { id: 'launch.open', input: { name: open[1] } };
  return null;
}
