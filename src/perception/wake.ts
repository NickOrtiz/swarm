/**
 * Hearing a character's name in a transcribed phrase ("Mote, tune my guitar").
 *
 * The name only counts at the start of a phrase, optionally after a greeting
 * ("hey", "ok", "okay", "hi"), so talk *about* the character ("I named it
 * Mote") is not a command. Recognizers often mishear a short name, so the
 * character supplies the spellings it answers to. Pure and deterministic.
 */
export interface WakeMatch {
  /** The spelling that matched. */
  name: string;
  /** What follows the name, trimmed, without leading punctuation ('' = just the name). */
  command: string;
}

const GREETING = /^(?:(?:hey|hi|hello|ok|okay|yo|oh)[\s,!.]+)?/i;

export function parseWake(transcript: string, names: readonly string[]): WakeMatch | null {
  const text = transcript.replace(/\s+/g, ' ').trim();
  if (!text || !names.length) return null;
  const rest = text.replace(GREETING, '');
  const lower = rest.toLowerCase();
  // Longest spelling first, so "motes" isn't taken as "mote" + "s".
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const n = name.toLowerCase();
    if (!lower.startsWith(n)) continue;
    const after = rest.slice(n.length);
    // A whole word: end of phrase, or followed by punctuation or a space.
    if (after && !/^[\s,.!?:;'’-]/.test(after)) continue;
    // "Mote's tail" is about Mote, not to Mote.
    if (/^['’]s\b/i.test(after)) continue;
    return { name, command: after.replace(/^[\s,.!?:;-]+/, '').trim() };
  }
  return null;
}

/** "let's tune my guitar", "tuner", "help me tune the bass". */
export function isTunerCommand(command: string): boolean {
  return /\b(tune|tuning|tuner)\b/i.test(command);
}

/** "stop", "stop the tuner", "that's enough", "stop listening". */
export function stopCommand(command: string): 'listening' | 'audio' | null {
  const c = command.toLowerCase().replace(/[.!]+$/, '').trim();
  if (/^(stop listening|don'?t listen|stop hearing)\b/.test(c)) return 'listening';
  if (/^(stop|that'?s enough|enough|quiet|stop the (tuner|music)|tuner off|stop tuning)$/.test(c)) return 'audio';
  return null;
}
