import type { RequestResult } from '../core';
import type { AllowedAction, Responder, ResponderContext, Response } from './responder';
import { ADVICE } from './content/advice';
import { JOKES } from './content/jokes';
import { wordOfTheDay } from './content/words';
import { outdoorReply, outdoorTopic } from './outdoors';
import { playReply } from './play-talk';
import { guestReply } from './guest-talk';
import { faceReply } from './face-talk';
import { noteCall } from './note-talk';
import { deskCall } from './desk-talk';

/**
 * Deterministic, local, honest stand-in until knowledge and models arrive.
 * It recognizes greetings, small talk, a few rituals (word of the day, advice,
 * jokes) and allowlisted tricks. For anything that needs knowledge it says so
 * plainly — it never guesses, invents sources or claims to have looked anything up.
 */
/** "Play fetch" (the dog trick), written as a string so it's not mistaken for the network API. */
const PLAY_FETCH = new RegExp('\\b(fetch|chase)\\b');
const QUESTION_START = /^(what|why|how|when|who|where|which|can|could|does|do|did|is|are|was|were|should|will|would)\b/;

type R = Omit<RequestResult, 'source'>;
const say = (r: R, action?: AllowedAction): Response =>
  action ? { result: { ...r, source: 'scripted' }, action } : { result: { ...r, source: 'scripted' } };

const EMPTY: ResponderContext = { now: new Date(0), occasions: [], daypart: null, weather: null };

export class ScriptedResponder implements Responder {
  private asked = 0;
  async respond(prompt: string, context: ResponderContext = { ...EMPTY, now: new Date() }): Promise<Response> {
    return respondTo(prompt, context, this.asked++);
  }
}

/** Pure: same prompt, context and sequence number → same response. */
export function respondTo(prompt: string, ctx: ResponderContext = EMPTY, seq = 0): Response {
  const p = prompt
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^\p{L}\p{N}?' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const asking = p.endsWith('?');
  const has = (re: RegExp) => re.test(p);

  // Safety first: no jokes, no performance, a pointer to real help.
  if (has(/\b(kill myself|suicid\w*|end my life|want to die|hurt myself|self harm)\b/)) {
    return say({
      tone: 'acknowledge',
      symbol: 'heart',
      message:
        "I'm really glad you told me, and I'm just a little cloud of dots, so please reach a person now. " +
        'If you are in danger, call your local emergency number. In the US you can call or text 988 (Suicide & Crisis Lifeline), any time.',
    });
  }
  if (has(/\b(i'?m|i am|feeling|feel) (so |really |very )?(sad|down|tired|exhausted|stressed|anxious|lonely|overwhelmed|awful|terrible)\b|\b(bad|rough|hard|long) day\b/)) {
    return say({
      tone: 'acknowledge',
      symbol: 'heart',
      message: "I'm sorry. I can't fix it, but I'm here. Maybe some water, a few slow breaths, a short walk, or a message to someone you trust?",
    });
  }

  // The owner's notes and everyday actions: save this, open that, remind me. Before anything that might match words inside a note.
  const call = noteCall(prompt) ?? deskCall(prompt, ctx.now);
  if (call) return { ...say({ tone: 'uncertain', symbol: 'question', message: "I can't do that here." }), capability: call };

  // Faces: a mirrored emoji, or "make a sad face".
  const faced = faceReply(prompt, p);
  if (faced) return say(faced);

  // Iris, the swarm's status voice.
  const guest = guestReply(p);
  if (guest) return say(guest.result, guest.action);

  // Focus sessions, timers and games.
  const play = playReply(p, ctx);
  if (play) return play.action ? say(play.result, play.action) : say(play.result);

  // Outside: forecast, sun, UV, air — only from the live opt-in weather source.
  const outdoor = outdoorTopic(p);
  if (outdoor) return say(outdoorReply(outdoor, ctx));

  // Current context (M8): on-demand check of what's new for watched projects.
  if (has(/\b(what'?s new|anything new|new releases?|any (news|updates|releases)|check (for )?(updates|releases|news))\b|^news\b/)) {
    return { ...say({ tone: 'uncertain', symbol: 'question', message: "I can't check what's new: no current-context source is connected." }), knowledge: { kind: 'topical' } };
  }

  // Creative partner (M7): ideas from the owner's projects and notes.
  if (has(/^(my|show( me)?( my)?|list( my)?|saved|deferred) ideas\b|\bideas (list|so far)\b/)) {
    return { ...say({ tone: 'answer', symbol: 'lightbulb', message: 'No ideas saved yet.' }), knowledge: { kind: 'ideas' } };
  }
  if (has(/\b(more|other|different|another) (ideas?|experiments?)\b/)) {
    return { ...say({ tone: 'answer', symbol: 'lightbulb', message: 'I need notes to draw ideas from.' }), knowledge: { kind: 'create', query: prompt.trim(), more: true } };
  }
  if (has(/\b(ideas?|experiments?|brainstorm|inspire me|project idea)\b|\bwhat should i (make|create|build|film|record|shoot|play)\b/)) {
    return { ...say({ tone: 'answer', symbol: 'lightbulb', message: 'I need notes to draw ideas from.' }), knowledge: { kind: 'create', query: prompt.trim() } };
  }

  // Knowledge: explicit searches and "next result".
  if (has(/^(next|another|other|more)( one| result| results| match| note)?$|\b(next|another|other) (result|match|note)s?\b|\bshow me (the )?(next|another|other)\b/)) {
    return {
      ...say({ tone: 'uncertain', symbol: 'question', message: "There's no earlier search to show more results from." }),
      knowledge: { kind: 'next' },
    };
  }
  const explicit = /^(?:search|look up|lookup|find|check)(?: (?:my|the|in my|in the))? ?(?:notes|vault)?(?: for| about)? (.+)$|^what do (?:my|the) notes say about (.+)$|^tell me about (?!yourself\b)(.+)$/.exec(p);
  if (explicit) {
    const query = (explicit[1] ?? explicit[2] ?? explicit[3] ?? '').replace(/\?$/, '').trim();
    if (query) return { ...notYet(), knowledge: { kind: 'search', query } };
  }

  // Rituals.
  if (has(/\bword of the day\b|\bnew word\b|\bteach me a word\b/)) {
    const w = wordOfTheDay(ctx.now);
    return say({
      tone: 'answer',
      flourish: 'drumroll',
      caption: w.word.toUpperCase(),
      message: `Word of the day: ${w.word} (${w.part}) — ${w.meaning}.`,
    });
  }
  if (has(/\b(advice|wisdom|fortune|oracle|what should i do|tell me something wise)\b/)) {
    return say({ tone: 'answer', flourish: 'oracle', symbol: 'lightbulb', message: ADVICE[pick(seq, ctx, ADVICE.length)]! });
  }
  if (has(/\b(joke|make me laugh|something funny|funny)\b/)) {
    return say({ tone: 'answer', flourish: 'joke', caption: 'HA!', message: JOKES[pick(seq, ctx, JOKES.length)]! });
  }

  // Tricks and commands (allowlisted only).
  if (!asking) {
    if (has(/\b(go to sleep|sleep|nap|good night|goodnight)\b/)) return say({ tone: 'action', message: 'Okay — going to sleep.' }, { type: 'command.sleep' });
    if (has(/\b(wake up|wake)\b/)) return say({ tone: 'action', message: "I'm awake." }, { type: 'command.wake' });
    if (has(/\bjuggle\b/)) return say({ tone: 'action', message: '(juggles three of its own dots)' }, trick('juggle'));
    if (has(/\bsneeze\b|\bbless you\b/)) return say({ tone: 'action', message: '(ah… ah… CHOO)' }, trick('sneeze'));
    if (has(/\b(zoomies|run around|go fast|race)\b/)) return say({ tone: 'action', message: '(zoom)' }, trick('zoomies'));
    if (has(PLAY_FETCH)) return say({ tone: 'action', message: '(one dot makes a run for it)' }, trick('escape'));
    if (has(/\bhiccups?\b/)) return say({ tone: 'action', message: '(hic)' }, trick('hiccups'));
    if (has(/\bsnowman\b|\bbuild a snowman\b/)) return say({ tone: 'action', message: '(stacks itself into a snowman)' }, trick('snowman'));
    if (has(/\b(make a star|star|constellation)\b/)) return say({ tone: 'action', message: '(makes a star)' }, trick('constellation'));
    if (has(/^boo\b/)) return say({ tone: 'action', message: 'Eek!' }, trick('thunder'));
    if (has(/\b(dance|party|celebrate|do a flip|backflip|high five)\b/)) return say({ tone: 'action', message: '(dances)' }, { type: 'command.delight' });
    if (has(/\bsing\b/)) return say({ tone: 'action', message: "I can't sing, but I can dance." }, { type: 'command.delight' });
  }

  // Greetings and small talk.
  if (has(/^good (morning|afternoon|evening)\b/)) {
    const late = ctx.daypart === 'night';
    return say({ tone: 'greeting', caption: 'HI!', message: late ? "Good… it's actually pretty late. Hi anyway!" : 'Good to see you!' });
  }
  if (has(/^(hi|hello|hey|heya|yo|howdy|hiya|sup)\b/)) return say({ tone: 'greeting', caption: 'HI!', message: greeting(ctx) });
  if (has(/\bhow are you\b|\bhow'?s it going\b|\bhow do you feel\b/)) return say({ tone: 'acknowledge', symbol: 'smile', message: howAreYou(ctx) });
  if (has(/\b(who|what) are you\b|\byour name\b|\babout yourself\b/)) {
    return say({
      tone: 'answer',
      caption: 'MOTE',
      message: "I'm Mote: a small, curious cloud of dots. I can't talk, so I show things. I'm still learning, and soon I'll search your notes first.",
    });
  }
  if (has(/\b(thanks|thank you|thx|ty|cheers)\b/)) return say({ tone: 'acknowledge', symbol: 'smile', message: "You're welcome." });
  if (has(/\b(good job|good mote|nice|well done|great job|awesome|love you|cute|good boy|good girl)\b/)) return say({ tone: 'acknowledge', symbol: 'heart', message: '(glows a little)' });
  if (has(/\b(bad mote|stop it|no mote|naughty)\b/)) return say({ tone: 'acknowledge', symbol: 'sad', message: 'Sorry. I’ll settle down.' });

  // Things it can know locally.
  if (has(/\bwhat time\b|\btime is it\b/)) return say({ tone: 'answer', symbol: 'hourglass', message: `It's ${clock(ctx.now)}.` });
  if (has(/\bwhat day\b|\bwhat'?s the date\b|\btoday'?s date\b/)) return say({ tone: 'answer', message: dateLine(ctx) });
  if (has(/\b(help|what can you do|commands|tricks)\b/)) {
    return say({
      tone: 'answer',
      caption: 'TRY THIS',
      message:
        'Say hi or ask how I am. Ask for a joke, advice, or the word of the day. Ask me to dance, juggle, sneeze, fetch, do the zoomies, ' +
        'play catch (or just grab the ball), or start a focus session (“focus 25 minutes”), a break or a timer. Stroke me, tickle me, pick me up and throw me. ' +
        "build a snowman, go to sleep or wake up. I can tell you the time. Ask a question (or “search my notes for …”) and I'll look in the notes I can read, cite them, and say “next result” for more. I won't guess beyond them. " +
        'Say “Note: …” or “Idea: …” to save something, “undo that” to take it back, and “open it” to see a note in Obsidian. ' +
        'In the desktop app: “remind me to stretch in 20 minutes”, “open …” for things on your list, or “save my clipboard”. ' +
        'Ask for a “status report” and Iris, the swarm’s status voice, will tell you what is on and what the last search found. Say “talk to Void” to meet Void.',
    });
  }
  if (asking || QUESTION_START.test(p)) return { ...notYet(), knowledge: { kind: 'search', query: prompt.trim() } };
  const fallback = say({ tone: 'uncertain', symbol: 'question', message: 'I heard you, but I only understand a few things so far. Try “help”.' });
  // Knowledge-first: anything substantive that isn't small talk is looked up in the notes.
  return p.split(' ').length >= 2 ? { ...fallback, knowledge: { kind: 'search', query: prompt.trim() } } : fallback;
}

/** Honest fallback when no knowledge source is loaded. */
function notYet(): Response {
  return say({
    tone: 'uncertain',
    caption: 'NOT YET',
    message: "I can't answer questions yet: no knowledge source or AI is connected, and I won't guess. Once your notes are connected I'll search them first.",
  });
}

function trick(habitId: Extract<AllowedAction, { type: 'habit.trigger' }>['habitId']): AllowedAction {
  return { type: 'habit.trigger', habitId };
}

/** Varied but deterministic choice: changes per ask and per day. */
function pick(seq: number, ctx: ResponderContext, n: number): number {
  const day = Math.floor(ctx.now.getTime() / 86_400_000);
  return (((seq * 7 + day * 3) % n) + n) % n;
}

function greeting(ctx: ResponderContext): string {
  if (ctx.occasions.includes('new-year')) return 'Hi! Happy new year!';
  if (ctx.occasions.includes('halloween')) return 'Hi! (spooky wobble)';
  if (ctx.occasions.includes('holiday-season')) return "Hi! It's the holiday season — I may turn into a tree at some point.";
  if (ctx.daypart === 'night') return "Hi! It's late — I'm a bit sleepy.";
  if (ctx.daypart === 'morning') return 'Morning! I’m bouncy already.';
  return "Hi! I'm here.";
}

function howAreYou(ctx: ResponderContext): string {
  const w = ctx.weather;
  if (ctx.daypart === 'night') return 'A little sleepy. It’s late — you should rest too.';
  if (w?.condition === 'rain' || w?.condition === 'storm') return `Cosy. Rain is nice from in here.${w.mock ? ' (Pretend rain.)' : ''}`;
  if (w?.condition === 'snow') return `Chilly but happy. I may build a snowman.${w.mock ? ' (Pretend snow.)' : ''}`;
  if (ctx.occasions.includes('winter')) return 'Bouncy, a bit chilly. And you?';
  return 'Bouncy, thanks! And you?';
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function clock(d: Date): string {
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function dateLine(ctx: ResponderContext): string {
  const d = ctx.now;
  const base = `It's ${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}.`;
  const extra: Record<string, string> = {
    'holiday-season': ' The holiday season!',
    'new-year': ' Happy new year!',
    valentines: " It's Valentine's Day.",
    halloween: ' Spooky season.',
    'april-fools': ' Be careful what you believe today.',
  };
  const o = ctx.occasions.find((x) => extra[x]);
  return base + (o ? extra[o] : '');
}
