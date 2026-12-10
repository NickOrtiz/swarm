import type { AllowedAction } from './responder';
import type { RequestResult } from '../core';

/**
 * Requests for the guest characters: Iris (a status check, a report on the last
 * search, an introduction, or when it should speak up) and Void (an introduction).
 * The host character acknowledges briefly and hands over; the guest's words
 * are composed from real state by the app, never here.
 */
export function guestReply(p: string): { result: RequestResult; action: AllowedAction } | null {
  const hand = (message: string, action: AllowedAction) => ({ result: { tone: 'acknowledge' as const, message, source: 'scripted' as const }, action });

  if (/\biris\b/.test(p)) {
    if (/\b(off|mute|quiet|silence|stop talking|be quiet)\b/.test(p) && !/\bon\b/.test(p)) return hand('Okay. Iris will stay quiet unless you ask for a status report.', { type: 'guest.mode', mode: 'off' });
    if (/\b(every|all|always|each) (search|question|time|answer)s?\b/.test(p)) return hand('Okay. Iris will report after every search.', { type: 'guest.mode', mode: 'all' });
    if (/\b(on|only when|gaps?|short|default)\b/.test(p) && !/\b(status|report)\b/.test(p)) return hand('Okay. Iris will speak up when your notes come up short.', { type: 'guest.mode', mode: 'gaps' });
  }
  if (/\b(status (report|check|update)|system(s)? (status|check)|diagnostics?|run a (status|system) check|how are (the |your )?systems)\b/.test(p) || /^status\??$/.test(p)) {
    return hand('Handing over to Iris.', { type: 'guest.report', what: 'status' });
  }
  if (/\b(search report|what did (you|the search|it) (find|return|come back with)|report on (the |that |my )?(last )?search|how did (the|that) search go)\b/.test(p)) {
    return hand('Handing over to Iris.', { type: 'guest.report', what: 'search' });
  }
  if (/\b(who is|who's|talk to|speak to|hi|hello|hey|meet|summon|call|bring out)\s+iris\b/.test(p) || /^iris[.!?]*$/.test(p)) {
    return hand('Handing over to Iris.', { type: 'guest.report', what: 'intro' });
  }
  // Void: only when addressed by name ("void" alone is a common word: void pointers, null and void).
  if (/\b(who is|who's|talk to|speak to|hi|hello|hey|meet|summon|call|bring out)\s+(the\s+)?void\b/.test(p) || /^void[.!?]*$/.test(p)) {
    return hand('Handing over to Void.', { type: 'guest.report', what: 'intro', guest: 'void' });
  }
  return null;
}
