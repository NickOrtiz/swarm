import type { RequestResult } from '../core';
import type { AllowedAction, ResponderContext } from './responder';
import { TIMER_LIMITS } from './responder';
import { formatSpan } from '../play/timer';

/**
 * Focus sessions, timers and games, by prompt. Pure. Durations are parsed
 * from the text and bounded; anything odd gets a plain question back, never a guess.
 */
type R = Omit<RequestResult, 'source'>;
export interface PlayReply {
  result: R;
  action?: AllowedAction;
}

const FOCUS_DEFAULT_MS = 25 * 60_000;
const BREAK_DEFAULT_MS = 5 * 60_000;

/** "25 minutes", "1 hour", "90 min", "half an hour", "an hour and a half" → ms (or null). */
export function durationIn(p: string): number | null {
  if (/\bhalf an? hour\b/.test(p)) return 30 * 60_000;
  if (/\ban? hour and a half\b/.test(p)) return 90 * 60_000;
  let ms = 0;
  const h = /(\d+(?:\.\d+)?) ?(?:h|hr|hrs|hour|hours)\b/.exec(p);
  const m = /(\d+) ?(?:m|min|mins|minute|minutes)\b/.exec(p);
  if (h) ms += parseFloat(h[1]!) * 3600_000;
  if (m) ms += parseInt(m[1]!, 10) * 60_000;
  if (!ms && /\b(an|one) hour\b/.test(p)) ms = 3600_000;
  if (!ms && /\ba minute\b/.test(p)) ms = 60_000;
  return ms > 0 ? ms : null;
}

const span = formatSpan;

const outOfRange = (): PlayReply => ({ result: { tone: 'uncertain', symbol: 'hourglass', message: 'I can time anything from 1 minute to 3 hours.' } });

/** Returns a reply if the (normalized) prompt is about timers, focus or games; else null. */
export function playReply(p: string, ctx: ResponderContext): PlayReply | null {
  const timer = ctx.timer ?? null;

  // The tuner needs the microphone, which only the owner's button opens: point to it.
  if (/\b(tune|tuning|tuner)\b.*\b(guitar|bass|ukulele|uke|string|instrument)s?\b|^(guitar )?tuner\b|\bin tune\b.*\?$/.test(p)) {
    return {
      result: {
        tone: 'answer',
        symbol: 'note',
        message: 'Press “🎸 Tuner” and play one string at a time. I show the note, lean left when it’s flat and right when it’s sharp, and glow when it’s in tune. Standard tuning is E A D G B E. The mic stays on this device; Esc stops it.',
      },
    };
  }

  // Stop / status first, so "stop the timer" never starts one.
  if (/\b(stop|cancel|end|quit|finish) (the |my |this )?(focus( session)?|timer|pomodoro|session|break)\b|^stop focusing\b/.test(p)) {
    if (!timer) return { result: { tone: 'acknowledge', symbol: 'hourglass', message: "There's no timer running." } };
    return { result: { tone: 'acknowledge', symbol: 'check', message: timer.kind === 'focus' ? 'Okay, focus session stopped.' : 'Okay, timer stopped.' }, action: { type: 'timer.stop' } };
  }
  if (/\b(how (much|long) (time )?(is )?left|time left|how long (until|till|before)|when (is|will) (my |the )?(timer|focus|break) (be )?(done|over|up))\b/.test(p)) {
    if (!timer) return { result: { tone: 'acknowledge', symbol: 'hourglass', message: "There's no timer running. Say “focus” for a 25-minute session, or “timer 10 minutes”." } };
    const what = timer.kind === 'focus' ? 'of focus' : timer.label === 'break' ? 'of break' : 'on the timer';
    return { result: { tone: 'answer', symbol: 'hourglass', message: `${span(timer.remainingMs)} left ${what}.` } };
  }
  if (/\b(stop playing|stop the game|game over|i'?m done playing|no more catch|enough catch)\b/.test(p)) {
    if (!ctx.playing) return { result: { tone: 'acknowledge', symbol: 'ellipsis', message: "We aren't playing anything right now." } };
    return { result: { tone: 'acknowledge', symbol: 'smile', message: 'Good game!' }, action: { type: 'play.stop' } };
  }

  // Start a focus session.
  if (/^(let'?s |can you |could you |please |start (a |the )?|begin (a |the )?|time to |i want to |i need to |help me )?(focus|pomodoro|deep work)\b|\bfocus (session|mode|time)\b|\bpomodoro\b|\bhelp me focus\b/.test(p) && !/^(what|why|how|who|where|which|is|are|does|do)\b/.test(p)) {
    const ms = durationIn(p) ?? FOCUS_DEFAULT_MS;
    if (ms < TIMER_LIMITS.minMs || ms > TIMER_LIMITS.maxMs) return outOfRange();
    return {
      result: { tone: 'acknowledge', symbol: 'hourglass', message: `Focus session: ${span(ms)}. I'll be a quiet hourglass — no tricks, no interruptions. Say “stop focus” to end early.` },
      action: { type: 'timer.start', kind: 'focus', ms },
    };
  }
  // A break.
  if (/^(let'?s |can i |i'?ll |i'?m going to |time for a |time to |start a |take a |i need a )?(take a )?break\b|\btake a break\b|\bbreak (for|of) \d/.test(p)) {
    const ms = durationIn(p) ?? BREAK_DEFAULT_MS;
    if (ms < TIMER_LIMITS.minMs || ms > TIMER_LIMITS.maxMs) return outOfRange();
    return { result: { tone: 'acknowledge', symbol: 'smile', message: `Break: ${span(ms)}. I'll tell you when it's over.` }, action: { type: 'timer.start', kind: 'timer', ms, label: 'break' } };
  }
  // A plain timer.
  if (/\b(set (a |the )?timer|start (a |the )?timer|timer for|remind me in)\b|^timer\b/.test(p)) {
    const ms = durationIn(p);
    if (!ms) return { result: { tone: 'uncertain', symbol: 'question', message: 'How long? Try “timer 10 minutes”.' } };
    if (ms < TIMER_LIMITS.minMs || ms > TIMER_LIMITS.maxMs) return outOfRange();
    return { result: { tone: 'acknowledge', symbol: 'hourglass', message: `Timer: ${span(ms)}. I'll show you when it's done.` }, action: { type: 'timer.start', kind: 'timer', ms } };
  }

  // Touch, by words (the same performances as the pointer gestures).
  if (!/\?$/.test(p)) {
    const touch: Array<['pet' | 'tickle' | 'squish' | 'throw', RegExp, string]> = [
      ['throw', /\b(throw|toss|fling|yeet) (yourself|mote|you)\b/, '(you throw Mote — wheee)'],
      ['tickle', /^tickle\b|\btickle (mote|you)\b/, '(you tickle Mote)'],
      ['squish', /^(squish|squeeze|hug)\b|\b(squish|squeeze|hug) (mote|you)\b|\bgive (mote|you) a (hug|squeeze)\b/, '(you give Mote a squeeze)'],
      ['pet', /^(pet|stroke|pat|scratch)\b|\b(pet|stroke|pat|scratch) (mote|you)\b|\bgood pet\b/, '(you stroke Mote)'],
    ];
    for (const [kind, re, message] of touch) {
      if (re.test(p)) {
        if (timer?.kind === 'focus' && kind !== 'pet') return { result: { tone: 'acknowledge', symbol: 'hourglass', message: "Shh — we're focusing. (A gentle pet is fine.)" } };
        if (ctx.playing) return { result: { tone: 'acknowledge', symbol: 'smile', message: "I'm busy catching! Say “stop playing” first." } };
        return { result: { tone: 'action', message }, action: { type: 'play.touch', touch: kind } };
      }
    }
  }

  // The ball that lies beside it.
  if (/\b(put|tidy|take) (the |your |that )?ball away\b|\bput away (the |your |that )?ball\b|\bhide (the |your )?ball\b/.test(p)) {
    return { result: { tone: 'acknowledge', symbol: 'check', message: 'Okay, ball put away. Say “get your ball out” when you want it back.' }, action: { type: 'play.ball', out: false } };
  }
  if (/\b(get|take|bring) (the |your )?ball (back )?out\b|\b(get|take|bring) out (the |your )?ball\b/.test(p)) {
    return { result: { tone: 'acknowledge', symbol: 'smile', message: 'Here it is. Grab it any time to play catch.' }, action: { type: 'play.ball', out: true } };
  }
  if (/\bplay with (the |your )?ball\b/.test(p)) {
    if (timer?.kind === 'focus') return { result: { tone: 'acknowledge', symbol: 'hourglass', message: "We're focusing right now. The ball can wait." } };
    if (ctx.playing) return { result: { tone: 'acknowledge', symbol: 'smile', message: "We're already playing! Grab the ball." } };
    return { result: { tone: 'action', message: '(Mote goes for its ball)' }, action: { type: 'habit.trigger', habitId: 'ball' } };
  }

  // Catch.
  if (/\b(play catch|let'?s play|wanna play|want to play|play (a |some )?(game|ball)|throw (me )?(the |a )?ball|catch the ball)\b|^catch\b/.test(p)) {
    if (timer?.kind === 'focus') return { result: { tone: 'acknowledge', symbol: 'hourglass', message: "We're focusing right now. Let's play when the session's done (or say “stop focus”)." } };
    if (ctx.playing) return { result: { tone: 'acknowledge', symbol: 'smile', message: "We're already playing! Grab the ball." } };
    return {
      result: { tone: 'action', message: "Catch! I'll toss you the ball: click it to grab it, then flick it back (or just click to lob it). Say “stop playing” when you're done." },
      action: { type: 'play.catch' },
    };
  }
  return null;
}
