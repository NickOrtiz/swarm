import type { Responder, Response } from './responder';

/**
 * Deterministic, local, honest stand-in until knowledge and models arrive.
 * It recognizes greetings, thanks, help and a few allowlisted commands. For
 * anything that needs knowledge it says so plainly — it never guesses, invents
 * sources or claims to have looked anything up.
 */
const QUESTION_START = /^(what|why|how|when|who|where|which|can|could|does|do|did|is|are|was|were|should|will|would)\b/;

const say = (r: Omit<Response['result'], 'source'>, action?: Response['action']): Response =>
  action ? { result: { ...r, source: 'scripted' }, action } : { result: { ...r, source: 'scripted' } };

export class ScriptedResponder implements Responder {
  async respond(prompt: string): Promise<Response> {
    return respondTo(prompt);
  }
}

export function respondTo(prompt: string): Response {
  const p = prompt
    .toLowerCase()
    .replace(/[^\p{L}\p{N}?' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/\b(go to sleep|sleep|nap|good night|goodnight)\b/.test(p) && !p.endsWith('?')) {
    return say({ tone: 'action', message: 'Okay — going to sleep.' }, { type: 'command.sleep' });
  }
  if (/\b(wake up|wake)\b/.test(p) && !p.endsWith('?')) {
    return say({ tone: 'action', message: "I'm awake." }, { type: 'command.wake' });
  }
  if (/\b(dance|party|celebrate|do a flip|backflip)\b/.test(p) && !p.endsWith('?')) {
    return say({ tone: 'action', message: '(dances)' }, { type: 'command.delight' });
  }
  if (/^(hi|hello|hey|heya|yo|howdy|hiya|good (morning|afternoon|evening))\b/.test(p)) {
    return say({ tone: 'greeting', caption: 'HI!', message: "Hi! I'm here." });
  }
  if (/\b(thanks|thank you|thx|ty|cheers)\b/.test(p)) {
    return say({ tone: 'acknowledge', symbol: 'smile', message: "You're welcome." });
  }
  if (/\b(good job|nice|well done|great job|awesome|love you)\b/.test(p)) {
    return say({ tone: 'acknowledge', symbol: 'smile', message: ':)' });
  }
  if (/\b(help|what can you do|commands)\b/.test(p)) {
    return say({
      tone: 'answer',
      caption: 'TRY THIS',
      message:
        'Right now I understand a few things: say hi, ask me to dance, to go to sleep or to wake up. ' +
        "I can't answer questions yet — that comes when your notes are connected (M5).",
    });
  }
  if (p.endsWith('?') || QUESTION_START.test(p)) {
    return say({
      tone: 'uncertain',
      caption: 'NOT YET',
      message:
        "I can't answer questions yet: no knowledge source or AI is connected, and I won't guess. " +
        "Once your second brain is connected I'll search it first.",
    });
  }
  return say({
    tone: 'uncertain',
    symbol: 'question',
    message: "I heard you, but I only understand a few simple things so far. Try “help”.",
  });
}
