import type { SearchOutcome, SystemStatus } from '../../cognition/status';

/**
 * Iris's register: calm, exact, courteous. Complete sentences without
 * contractions, no exclamation marks, precise numbers, and always a closing
 * line saying what the owner can do next. Every fact comes from the outcome
 * it is given: titles are quoted only if they were really retrieved, and a
 * gap is stated as a gap, never as a false claim.
 */

const MAX_TITLES = 3;

function quote(titles: string[]): string {
  const shown = titles.slice(0, MAX_TITLES).map((t) => `“${t}”`);
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n === 0 ? 'no' : n} ${n === 1 ? one : many}`;
}

function where(o: { notes: SearchOutcome['notes'] }): string {
  if (!o.notes) return '';
  return `${count(o.notes.count, 'note')} in ${o.notes.fixture ? 'the sample vault' : o.notes.label}`;
}

/** After a search: what was searched, what came back, and what it means. */
export function searchReport(o: SearchOutcome): string {
  const lines: string[] = ['Status report.'];
  const q = `“${o.query.length > 60 ? `${o.query.slice(0, 57)}…` : o.query}”`;

  if (!o.notes) lines.push(`No notes are loaded, so I could not search for ${q}.`);
  else lines.push(`I searched ${where(o)} for ${q}.`);

  if (o.notes) {
    if (o.matches.length === 0) lines.push('No note matches.');
    else if (o.sufficiency === 'sufficient') {
      lines.push(`The best match is ${quote(o.matches.slice(0, 1))}, and I returned it with a citation.`);
      if (o.freshness === 'stale') lines.push(`It may be out of date: ${o.staleReasons[0] ?? 'it has not been reviewed recently'}.`);
    } else {
      const n = o.matches.length;
      lines.push(`${n === 1 ? 'One note touches' : `${n} notes touch`} on it: ${quote(o.matches)}. ${n === 1 ? 'It does' : 'They do'} not fully answer the question, so treat my reply as partial.`);
    }
    if (o.more > 0) lines.push(`${count(o.more, 'more result')} ${o.more === 1 ? 'is' : 'are'} available. Say “next” to see ${o.more === 1 ? 'it' : 'them'}.`);
  }

  switch (o.research) {
    case 'off':
      if (o.sufficiency !== 'sufficient') lines.push('Outside research is switched off, so I stopped there. I will not guess an answer.');
      break;
    case 'found':
      lines.push(`I looked further and found ${o.source ? `“${o.source.title}” on ${o.source.site}` : 'a source'}.${o.drafted ? ' I drafted a provisional note for your Inbox. It is unreviewed.' : ''}`);
      break;
    case 'nothing':
      lines.push('I looked further and found no source that clearly answers it. I will not guess.');
      break;
    case 'failed':
      lines.push('I tried to look further, but the lookup failed. I will not guess.');
      break;
  }

  if (o.sufficiency !== 'sufficient' && o.research !== 'found') {
    lines.push(o.research === 'off' ? 'You can add a note on this, or allow research in the Laboratory, and I will look again.' : 'You can add a note on this, and I will look again.');
  }
  return lines.join(' ');
}

/** A status check: what is on, what is off, and the last search. */
export function systemReport(s: SystemStatus): string {
  const lines: string[] = ['Iris here. Status check.'];
  lines.push(s.notes ? `Notes: ${where(s)}.` : 'Notes: none loaded.');
  lines.push(`Outside research: ${s.research ? 'allowed' : 'off'}.`);
  lines.push(`Weather: ${s.weather === 'live' ? 'live' : s.weather === 'mock' ? 'a mock reading, not real' : 'off'}.`);
  lines.push(`Microphone: ${s.microphone === 'off' ? 'off' : s.microphone === 'tuner' ? 'on, for the tuner' : 'on, for music'}.`);
  lines.push('AI model: not connected. I can report status, but I cannot hold a conversation yet.');
  if (s.timer) lines.push(`Timer: ${s.timer}.`);
  if (s.lastSearch) {
    const o = s.lastSearch;
    lines.push(`Last search: “${o.query}”, ${o.matches.length ? `${count(o.matches.length, 'match', 'matches')}, ${o.sufficiency}` : 'no matches'}.`);
  }
  lines.push('All of this is running on this device.');
  return lines.join(' ');
}

/** When asked to talk but no model is connected: an honest introduction. */
export function introduction(): string {
  return 'Iris here. I am the swarm’s status voice. Without an AI model connected, I can tell you what a search found and what is switched on. Ask for a status report.';
}
