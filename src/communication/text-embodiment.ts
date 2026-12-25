import type { Embodiment, ExpressionIntent, FocusPoint } from '../core';

/**
 * A non-particle embodiment: it turns semantic intents into readable text.
 * It serves two purposes:
 *  1. The extensibility test double — proof the runtime doesn't need particles.
 *  2. The accessible text alternative for whatever body is on screen.
 */
export interface TextLine {
  requestId: string;
  text: string;
  kind: ExpressionIntent['kind'] | 'cancel';
}

export class TextEmbodiment implements Embodiment {
  readonly lines: TextLine[] = [];
  /** Every call received, in order — used to compare embodiments in tests. */
  readonly calls: Array<{ op: 'perform'; intent: ExpressionIntent } | { op: 'cancel'; requestId: string }> = [];
  private listener: ((line: TextLine) => void) | null = null;

  /** What the host knows and the intent doesn't (where it is resting, say): its text, or null for the usual. */
  wording: ((intent: ExpressionIntent) => string | null) | null = null;

  constructor(private readonly name = 'The character') {}

  onLine(listener: (line: TextLine) => void): void {
    this.listener = listener;
  }

  perform(intent: ExpressionIntent): void {
    this.calls.push({ op: 'perform', intent });
    this.push({ requestId: intent.requestId, kind: intent.kind, text: this.wording?.(intent) ?? describeIntent(intent, this.name) });
  }

  cancel(requestId: string): void {
    this.calls.push({ op: 'cancel', requestId });
    this.push({ requestId, kind: 'cancel', text: '(interrupted)' });
  }

  setFocus(_focus: FocusPoint | null): void {
    // Focus updates are continuous and not worth narrating.
  }

  dispose(): void {
    this.listener = null;
  }

  private push(line: TextLine): void {
    this.lines.push(line);
    if (this.lines.length > 500) this.lines.shift();
    this.listener?.(line);
  }
}

function side(focus?: FocusPoint): string {
  if (!focus) return '';
  const h = focus.x < 0.4 ? 'left' : focus.x > 0.6 ? 'right' : '';
  const v = focus.y < 0.4 ? 'above' : focus.y > 0.6 ? 'below' : '';
  const where = [v, h].filter(Boolean).join(' and ');
  return where ? ` (${where})` : '';
}

export function describeIntent(intent: ExpressionIntent, name = 'The character'): string {
  const mock = intent.mock ? ' [mock fixture]' : '';
  const caption = intent.caption ? ` “${intent.caption}”` : '';
  switch (intent.kind) {
    case 'wake':
      return `${name} wakes up and stretches.`;
    case 'idle':
      return `${name} is resting quietly, breathing.`;
    case 'search':
      return `${name} spins up, searching…${intent.mock ? ' [mock preview]' : ''}`;
    case 'discover':
      return intent.variant === 'none'
        ? `${name} found nothing and shrugs.${intent.mock ? ' [mock preview]' : ''}`
        : `${name} found something${intent.alternates ? ` (best of ${intent.alternates + 1} results)` : ''} and zooms in on it, reading…${intent.mock ? ' [mock preview]' : ''}`;
    case 'listen':
      return `${name} is listening.`;
    case 'present': {
      if (intent.variant === 'drumroll') return `${name} does a drumroll and reveals:${caption}${intent.message ? ` ${intent.message}` : ''}`;
      if (intent.variant === 'oracle') return `${name} swirls into a glowing orb, then offers:${intent.message ? ` ${intent.message}` : ''}`;
      if (intent.variant === 'joke') return `${name} tells a joke:${intent.message ? ` ${intent.message}` : ''} (ba-dum-tss)`;
      if (!intent.caption && intent.symbol && FACE_TEXT[intent.symbol]) return `${name} ${FACE_TEXT[intent.symbol]}.${intent.message ? ` ${intent.message}` : ''}`;
      const shown = intent.caption ? `“${intent.caption}”` : intent.symbol ? `a ${intent.symbol} symbol` : 'its answer';
      return `${name} shows ${shown}.${intent.message ? ` ${intent.message}` : ''}`;
    }
    case 'music':
      switch (intent.variant) {
        case 'heavy':
          return `${name} hears something heavy and headbangs.`;
        case 'chill':
          return `${name} sways slowly to something chill.`;
        case 'upbeat':
          return `${name} bounces to something upbeat.`;
        case 'bright':
          return `${name} twinkles along to something bright.`;
        case 'groove':
          return `${name} grooves to the music.`;
        default:
          return `${name} feels the music and starts to dance.`;
      }
    case 'notice':
      return `${name} notices something${side(intent.focus)} and leans in, curious.`;
    case 'attend':
      return `${name} gathers its attention toward you.`;
    case 'celebrate':
      return `${name} bounces with delight.`;
    case 'play':
      if (intent.referenceId) return `${name} shows a sign:${caption} — ${intent.message ?? 'a small joke'}${mock}`;
      if (intent.variant === 'zoomies') return `${name} gets the zoomies and races a lap around.`;
      if (intent.variant === 'stray-particle') return `One of ${name}'s dots wanders off; ${name} notices and fetches it back.`;
      if (intent.message) return `${name} ${intent.message}`;
      return `${name} does a small habit (${intent.variant ?? 'ambient'}).`;
    case 'warn':
      return `Warning: ${intent.message ?? intent.caption ?? 'attention needed'}`;
    case 'rest':
      return intent.variant === 'privacy'
        ? `${name} is paused for privacy. Nothing is being observed.`
        : `${name} curls up and sleeps.`;
    case 'uncertain':
      return `${name} hesitates — not sure.${caption}${intent.message ? ` ${intent.message}` : ''}`;
    case 'think':
      return `${name} is thinking.`;
    case 'touch':
      switch (intent.variant) {
        case 'pet':
          return `You stroke ${name}; it melts into your hand, content.`;
        case 'tickle':
          return `You tickle ${name}; it squirms and giggles.`;
        case 'tickled':
          return `${name} catches its breath, grinning.`;
        case 'hold':
          return `You pick ${name} up; it dangles, kicking a little.`;
        case 'squish':
          return `You squeeze ${name}; it squishes flat.`;
        case 'grasp':
          return `You close your hand around ${name}; it hides inside, and a few dots wriggle out between your fingers.`;
        case 'escaped':
          return `${name} bursts out of your hand, regroups and shakes itself off.`;
        case 'perch':
          return `${name} lands on your open hand and settles there.`;
        case 'slipped':
          return `${name} slides off your hand, wobbles and catches itself in the air.`;
        case 'unsquish':
          return `${name} springs back into shape — boing.`;
        case 'flung':
          return `You throw ${name}! It tumbles through the air, splats, wobbles and grins.`;
        default:
          return `${name} is being handled.`;
      }
    case 'guest':
      return `The swarm circles up and becomes ${intent.speaker ?? 'another character'}.`;
    case 'tune':
      return `${name} listens closely and shows the note you play, leaning left when it's flat and right when it's sharp.`;
    case 'focus':
      return `${name} becomes a quiet hourglass and keeps you company while you focus${intent.timerMs ? ` (${Math.round(intent.timerMs / 60_000)} minutes)` : ''}.`;
    case 'game': {
      const streak = intent.streak ? ` (${intent.streak} in a row)` : '';
      switch (intent.variant) {
        case 'ready':
          return `${name} wants to play catch. Grab the ball when it comes to you, then flick it back.`;
        case 'toss':
          return `${name} tosses you the ball.`;
        case 'owner-caught':
          return `You caught it${streak}! Flick it back to ${name}.`;
        case 'owner-missed':
          return `The ball got past you.`;
        case 'owner-threw':
          return `You throw the ball to ${name}.`;
        case 'caught':
          return `${name} caught it${streak}!`;
        case 'missed':
          return `${name} missed and droops for a moment.`;
        case 'fetch':
          return `${name} runs to fetch the ball.`;
        default:
          return `${name} is playing catch, watching the ball.`;
      }
    }
  }
}

/** Readable text for faces (the text alternative; not claims of feeling). */
const FACE_TEXT: Partial<Record<string, string>> = {
  smile: 'smiles',
  sad: 'makes a sad face and slumps a little',
  angry: 'makes a grumpy face and huffs, puffing up',
  embarrassed: 'blushes and shrinks a little, looking away',
  goofy: 'pulls a goofy face, tongue out, wobbling',
  cringe: 'winces and recoils',
};
